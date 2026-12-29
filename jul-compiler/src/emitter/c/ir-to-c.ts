import type { BranchTest, LiteralValue, ValueKind } from '../../checker/branch-dispatch.js';
import type { IrExpression, IrField, IrFunction, IrListElement, IrSpread, IrStatement, IrVariable } from '../../lowering/ir.js';
import { getResultType } from '../../lowering/value-types.js';
import { builtins } from './c-builtins.js';
import { AlreadyReportedError, UnsupportedError } from './unsupported.js';
import {
	convertTo,
	type CValue,
	declarationToC,
	emptyValue,
	getRepresentation,
	isCounted,
	isTypeOfTypes,
	ownedDeclarationToC,
	type Representation,
	tags,
	takeOwnership,
	type UntaggedRepresentation,
	withRepresentation,
} from './value-representation.js';

/**
 * Zwischendarstellung → C. C legt nicht fest, in welcher Reihenfolge es Argumente auswertet, deshalb steht jeder Aufruf als
 * eigene Anweisung in einer Variable. Was ein Ausdruck danach liefert, ist nur noch ein Name, eine Konstante oder ein
 * Zugriff und darf an jeder Stelle und mehrmals stehen.
 *
 * Wer einen Wert mit eigenem Speicher behält, nimmt sich einen Verweis (takeOwnership), alles andere ist geliehen: Argumente, Teile
 * eines Werts, Element und Liste einer Schleife. Ein neuer Wert liegt immer sofort in einer Variable, die ihren Verweis am Ende des
 * Blocks abgibt. Die Regeln stehen am Anfang von runtime.c.
 */

//#region Programm

/** Eine Funktion auf oberster Ebene einer Datei. Übersetzt wird sie erst, wenn das Programm sie verwendet. */
export interface TopLevelFunction {
	readonly function: IrFunction;
	readonly type: IrExpression['type'];
	readonly filePath: string;
}

interface CFunction {
	readonly name: string;
	readonly parameters: readonly Representation[];
	readonly rest: Representation | undefined;
	readonly result: Representation;
}

/** Was alle Teile des Programms gemeinsam haben */
export class Program {
	/** Für alle Dateien zusammen: Eine Variable ist ein Objekt und kommt nur in einer vor. */
	readonly variables = new Map<IrVariable, CValue>();
	readonly topLevelFunctions = new Map<IrVariable, TopLevelFunction>();
	/** Ein Import einer Funktion → ihre Definition in der anderen Datei */
	readonly aliases = new Map<IrVariable, IrVariable>();
	/** Definitionen, zu denen schon ein Fehler gemeldet ist */
	readonly failedVariables = new Set<IrVariable>();
	/** Funktionen, die schon einen Namen haben, deren Rumpf aber noch aussteht */
	readonly pendingFunctions: { readonly source: TopLevelFunction; readonly target: CFunction; }[] = [];
	readonly globals: string[] = [];
	/** Gibt die globalen Variablen frei. Das Betriebssystem täte es auch, aber dann fiele ein vergessener Verweis nicht auf. */
	readonly countedGlobals: string[] = [];
	readonly prototypes: string[] = [];
	readonly literals = new Map<string, string>();
	/** Die Schlüssel eines Dictionary-Literals → der Name ihrer Form */
	readonly shapes = new Map<string, { readonly name: string; readonly keys: readonly string[]; }>();
	/** Listen im Aufbau: Sie sind noch kein Wert. */
	readonly builders = new Map<IrVariable, string>();
	readonly #functions = new Map<IrVariable, CFunction>();
	#nameCount = 0;

	/** JUL-Namen dürfen Zeichen enthalten, die C nicht kennt, und C-Schlüsselwörter sein. Die Nummer macht sie eindeutig. */
	createName(name: string | undefined): string {
		return `${(name ?? 'unnamed').replaceAll(/[^A-Za-z0-9]/g, '_')}_${++this.#nameCount}`;
	}

	getFunction(usedVariable: IrVariable): CFunction | undefined {
		const variable = this.getDefinition(usedVariable);
		const known = this.#functions.get(variable);
		const source = this.topLevelFunctions.get(variable);
		if (known || !source) {
			return known;
		}
		const target: CFunction = {
			name: this.createName(variable.name),
			parameters: source.function.parameters.map(parameter => getRepresentation(parameter.type)),
			rest: source.function.rest && getRepresentation(source.function.rest.variable.type),
			result: getRepresentation(source.type && getResultType(source.type)),
		};
		this.#functions.set(variable, target);
		this.pendingFunctions.push({ source: source, target: target });
		return target;
	}

	/** Die Variable, unter der eine importierte Funktion definiert ist */
	getDefinition(variable: IrVariable): IrVariable {
		const original = this.aliases.get(variable);
		return original
			? this.getDefinition(original)
			: variable;
	}

	getTextLiteral(text: string): string {
		const known = this.literals.get(text);
		if (known) {
			return known;
		}
		const name = this.createName('text');
		this.literals.set(text, name);
		return name;
	}

	getTextC(text: string): string {
		return `JUL_TEXT(${this.getTextLiteral(text)})`;
	}

	getShape(keys: readonly string[]): string {
		const id = JSON.stringify(keys);
		const known = this.shapes.get(id);
		if (known) {
			return known.name;
		}
		// Die Schlüssel stehen im C vor der Form.
		keys.forEach(key => this.getTextLiteral(key));
		const name = this.createName('shape');
		this.shapes.set(id, { name: name, keys: keys });
		return name;
	}

	/** Eine Variable, die jede Funktion sieht */
	addGlobal(name: string | undefined, representation: Representation): CValue {
		const nameC = this.createName(name);
		if (representation !== 'never') {
			this.globals.push(`static ${declarationToC(representation, nameC)};`);
		}
		if (isCounted(representation)) {
			this.countedGlobals.push(`jul_release_${representation}(${nameC});`);
		}
		return { c: nameC, representation: representation };
	}
}

//#endregion Programm

/** Wohin ein return führt */
type ReturnTarget =
	| { readonly kind: 'function'; readonly result: Representation; }
	/** Der Rumpf einer Funktion, die an Ort und Stelle aufgerufen wird */
	| { readonly kind: 'block'; readonly result: Representation; readonly nameC: string; readonly label: string; };

/** Der Rumpf, zu dem eine Anweisung gehört */
interface Body {
	readonly program: Program;
	/** Auf oberster Ebene einer Datei: Die Variablen sehen auch die Funktionen. */
	readonly isTopLevel: boolean;
	readonly returnTarget: ReturnTarget | undefined;
	/** Die Parameter, die ein restart neu setzt, und wo der Rumpf beginnt */
	readonly start: { readonly parameters: readonly CValue[]; readonly label: string; } | undefined;
	/** Wo das compute einer Variable endet */
	readonly ends: ReadonlyMap<IrVariable, string>;
}

/** Die Zeilen eines Blocks */
export class Block {
	readonly lines: string[] = [];

	add(line: string): void {
		this.lines.push(line);
	}

	addBlock(head: string, inner: Block): void {
		this.lines.push(`${head}{`, ...inner.lines.map(line => `\t${line}`), '}');
	}
}

//#region Anweisungen

/** Der Rumpf einer Funktion samt Kopf */
export function functionToC({ source, target }: Program['pendingFunctions'][number], program: Program): Block {
	const { function: irFunction } = source;
	const parameters = irFunction.parameters.map((parameter, index): CValue =>
		({ c: program.createName(parameter.name), representation: target.parameters[index]! }));
	const rest = target.rest && { c: program.createName(irFunction.rest!.variable.name), representation: target.rest };
	const head = `static ${target.result === 'never' ? '_Noreturn ' : ''}${declarationToC(target.result, target.name)}(${[...parameters, ...rest ? [rest] : []]
		.map(({ c, representation }) => declarationToC(representation, c)).join(', ') || 'void'})`;
	program.prototypes.push(`${head};`);
	const inner = new Block();
	const variables = irFunction.isRepeated
		// Ein restart setzt sie neu. Geliehene ließen sich nicht abgeben.
		? parameters.map((parameter, index) => isCounted(parameter.representation)
			? addVariable(irFunction.parameters[index]!.name, parameter, parameter.representation, program, inner)
			: parameter)
		: parameters;
	addFunctionBody(irFunction, variables, rest, { kind: 'function', result: target.result }, program, inner);
	const block = new Block();
	block.addBlock(`${head} `, inner);
	return block;
}

function addFunctionBody(
	irFunction: IrFunction,
	parameters: readonly CValue[],
	rest: CValue | undefined,
	returnTarget: ReturnTarget,
	program: Program,
	block: Block,
): void {
	irFunction.parameters.forEach((parameter, index) => program.variables.set(parameter, parameters[index]!));
	if (rest) {
		program.variables.set(irFunction.rest!.variable, rest);
	}
	const label = program.createName('start');
	if (irFunction.isRepeated) {
		block.add(`${label}:;`);
	}
	const body: Body = { program: program, isTopLevel: false, returnTarget: returnTarget, start: { parameters: parameters, label: label }, ends: new Map() };
	// Ein eigener Block: Ein restart beginnt ihn von vorn, seine Variablen entstehen dann neu.
	const inner = new Block();
	addStatements(irFunction.body, body, inner);
	block.addBlock('', inner);
	block.add('jul_unreachable();');
}

/**
 * true: Hinter diesen Anweisungen geht es nicht weiter. Was dort noch steht, fehlt im C. Es darf Werte verlangen, die es nicht gibt:
 * Ist eine Liste laut Typ immer Empty, läuft der Zweig dafür immer, und die Schleife danach hätte keine Liste.
 */
function addStatements(statements: readonly IrStatement[], body: Body, block: Block): boolean {
	return statements.some(statement => addStatement(statement, body, block));
}

/** Eine Anweisung auf oberster Ebene einer Datei */
export function addTopLevelStatement(statement: IrStatement, program: Program, block: Block): void {
	const inner = new Block();
	addStatement(statement, { program: program, isTopLevel: true, returnTarget: undefined, start: undefined, ends: new Map() }, inner);
	if (inner.lines.some(line => line.includes('JUL_OWNED'))) {
		// Sonst lebten Zwischenergebnisse bis zum Ende des Programms.
		block.addBlock('', inner);
	}
	else {
		block.lines.push(...inner.lines);
	}
}

/** Eine Variable aus der Zwischendarstellung, die ihren Wert erst später bekommt */
function declareIrVariable({ name, type }: IrVariable, { program, isTopLevel }: Body, block: Block): CValue {
	const representation = getRepresentation(type);
	return isTopLevel
		? program.addGlobal(name, representation)
		: declareVariable(name, representation, program, block);
}

function defineIrVariable(variable: IrVariable, value: CValue, body: Body, block: Block): void {
	const { program } = body;
	if (body.isTopLevel) {
		const target = declareIrVariable(variable, body, block);
		addAssignment(target, value, block);
		program.variables.set(variable, target);
		return;
	}
	program.variables.set(variable, addVariable(variable.name, value, getRepresentation(variable.type), program, block));
}

function addAssignment({ c, representation }: CValue, value: CValue, block: Block): void {
	if (representation === 'never') {
		return;
	}
	block.add(isCounted(representation)
		? `jul_assign_${representation}(&${c}, ${takeOwnership(value, representation)});`
		: `${c} = ${withRepresentation(value, representation)};`);
}

/** Liefert dasselbe wie addStatements. */
function addStatement(statement: IrStatement, body: Body, block: Block): boolean {
	const { program } = body;
	switch (statement.kind) {
		case 'define': {
			const { variable, value } = statement;
			if (isTypeOfTypes(variable.type)) {
				// Einen Typ zu definieren hat keine Wirkung. Die meisten braucht nur der Checker.
				return false;
			}
			if (value.kind === 'listBuilder') {
				const nameC = program.createName(variable.name);
				program.builders.set(variable, nameC);
				if (body.isTopLevel) {
					program.globals.push(`static JulListBuilder ${nameC};`);
				}
				else {
					block.add(`JUL_OWNED(builder) JulListBuilder ${nameC} = { 0 };`);
				}
				return false;
			}
			const valueC = expressionToC(value, body, block);
			if (valueC.representation === 'never') {
				// Der Wert entsteht nie, das Programm bricht dabei ab.
				return true;
			}
			if (!body.isTopLevel
				&& valueC.owned !== undefined
				&& valueC.representation === getRepresentation(variable.type)) {
				// Der Wert liegt schon in einer Variable, die sonst niemand kennt.
				program.variables.set(variable, { c: valueC.c, representation: valueC.representation });
				return false;
			}
			defineIrVariable(variable, valueC, body, block);
			return false;
		}
		case 'declare':
			defineIrVariable(statement.variable, expressionToC(statement.value, body, block), body, block);
			return false;
		case 'assign': {
			const value = expressionToC(statement.value, body, block);
			addAssignment(program.variables.get(statement.variable)!, value, block);
			return false;
		}
		case 'compute': {
			const { variable } = statement;
			program.variables.set(variable, declareIrVariable(variable, body, block));
			const label = program.createName('end');
			const inner = new Block();
			addStatements(statement.body, { ...body, isTopLevel: false, ends: new Map([...body.ends, [variable, label]]) }, inner);
			block.addBlock('', inner);
			block.add(`${label}:;`);
			return false;
		}
		case 'leave':
			block.add(`goto ${body.ends.get(statement.variable)!};`);
			return true;
		case 'if': {
			const condition = expressionToC(statement.condition, body, block);
			if (condition.c === 'false') {
				// Der Typ schließt den Fall aus. Sein Rumpf darf Werte verlangen, die es nicht gibt.
				return false;
			}
			const inner = new Block();
			const isEnd = addStatements(statement.body, { ...body, isTopLevel: false }, inner);
			if (condition.c === 'true') {
				block.addBlock('', inner);
				return isEnd;
			}
			block.addBlock(`if (${withRepresentation(condition, 'boolean')}) `, inner);
			return false;
		}
		case 'restart': {
			const { parameters, label } = body.start!;
			// Erst alle auswerten: Ein Argument kann einen Parameter lesen, der schon neu gesetzt wäre.
			const values = parameters.map((parameter, index) => {
				const argument = statement.arguments[index];
				const value = argument
					? expressionToC(argument, body, block)
					: emptyValue;
				return addVariable('next', value, parameter.representation, program, block);
			});
			values.forEach((value, index) => addAssignment(parameters[index]!, value, block));
			block.add(`goto ${label};`);
			return true;
		}
		case 'evaluate':
			return expressionToC(statement.value, body, block).representation === 'never';
		case 'return': {
			const value = expressionToC(statement.value, body, block);
			const target = body.returnTarget!;
			if (target.result === 'never' || value.representation === 'never') {
				block.add('jul_unreachable();');
			}
			else if (target.kind === 'function') {
				block.add(`return ${takeOwnership(value, target.result)};`);
			}
			else {
				addAssignment({ c: target.nameC, representation: target.result }, value, block);
				block.add(`goto ${target.label};`);
			}
			return true;
		}
		case 'forEach': {
			const { list, element, index } = statement;
			const listC = program.createName(list.name);
			block.add(`${declarationToC('list', listC)} = ${withRepresentation(program.variables.get(list)!, 'list')};`);
			const indexC = program.createName(index.name);
			program.variables.set(index, { c: indexC, representation: 'integer' });
			const inner = new Block();
			const elementRepresentation = getRepresentation(element.type);
			const elementC = program.createName(element.name);
			program.variables.set(element, { c: elementC, representation: elementRepresentation });
			if (elementRepresentation !== 'never') {
				inner.add(`${declarationToC(elementRepresentation, elementC)} = ${withRepresentation({ c: `${listC}->elements[${indexC} - 1]`, representation: 'tagged' }, elementRepresentation)};`);
			}
			addStatements(statement.body, { ...body, isTopLevel: false }, inner);
			block.addBlock(`for (int64_t ${indexC} = 1; ${indexC} <= ${listC}->length; ${indexC}++) `, inner);
			return false;
		}
		case 'next':
			// Schleifen gibt es im C nur für forEach.
			block.add('continue;');
			return true;
		case 'append': {
			const value = expressionToC(statement.value, body, block);
			block.add(`jul_append(&${program.builders.get(statement.builder)!}, ${takeOwnership(value, 'tagged')});`);
			return false;
		}
		case 'destructure': {
			const value = expressionToC(statement.value, body, block);
			const valueC = withRepresentation(value, 'tagged');
			statement.fields.forEach(({ variable, index, key }) => defineIrVariable(
				variable,
				{ c: `jul_destructure(${valueC}, ${index + 1}, ${program.getTextC(key)})`, representation: 'tagged' },
				body,
				block));
			return false;
		}
		case 'count':
			throw new UnsupportedError('coverage');
	}
}

//#endregion Anweisungen

//#region Ausdrücke

/** Fügt an, was vor dem Wert laufen muss. */
function expressionToC(expression: IrExpression, body: Body, block: Block): CValue {
	const { program } = body;
	switch (expression.kind) {
		case 'constant':
			return constantToC(expression.value);
		case 'text':
			return textToC(expression.parts, body, block);
		case 'variable': {
			const { variable } = expression;
			if (program.failedVariables.has(variable)) {
				throw new AlreadyReportedError();
			}
			const value = program.variables.get(variable);
			if (!value) {
				throw new UnsupportedError(`the ${isTypeOfTypes(variable.type) ? 'type' : 'function'} '${variable.name}' as a value`);
			}
			return value;
		}
		case 'convert':
			return convertTo(expressionToC(expression.value, body, block), getRepresentation(expression.type));
		case 'builtin':
			throw new UnsupportedError(`the core library value '${expression.name}'`);
		case 'call':
			return callToC(expression, body, block);
		case 'and':
		case 'or': {
			const [first, ...others] = expression.operands;
			const result = addVariable(expression.kind, expressionToC(first!, body, block), 'boolean', program, block);
			others.forEach(operand => {
				const inner = new Block();
				const value = expressionToC(operand, body, inner);
				inner.add(`${result.c} = ${withRepresentation(value, 'boolean')};`);
				block.addBlock(`if (${expression.kind === 'and' ? '' : '!'}${result.c}) `, inner);
			});
			return result;
		}
		case 'conditional': {
			const condition = expressionToC(expression.condition, body, block);
			if (condition.c === 'true' || condition.c === 'false') {
				return expressionToC(condition.c === 'true' ? expression.then : expression.else, body, block);
			}
			const result = declareVariable('choice', getRepresentation(expression.type), program, block);
			const addArm = (head: string, arm: IrExpression): void => {
				const inner = new Block();
				addAssignment(result, expressionToC(arm, body, inner), inner);
				block.addBlock(head, inner);
			};
			addArm(`if (${withRepresentation(condition, 'boolean')}) `, expression.then);
			addArm('else ', expression.else);
			return toTemporary(result);
		}
		case 'test':
			return { c: testToC(expression.test, expressionToC(expression.value, body, block), program), representation: 'boolean' };
		case 'unmatched':
			expressionToC(expression.value, body, block);
			block.add('jul_no_branch_matched();');
			return { c: '', representation: 'never' };
		case 'function':
			throw new UnsupportedError('a function as a value');
		case 'fraction':
			throw new UnsupportedError('a fraction');
		case 'regex':
			throw new UnsupportedError('a regex');
		case 'match':
			throw new UnsupportedError('branching that checks the full type at runtime');
		case 'list': {
			const { elements } = expression;
			if (!elements.length) {
				return emptyValue;
			}
			return withType(elements.some(({ kind }) => kind === 'spread')
				? collectToC(elements, body, block)
				: createListToC(elements.map(element => expressionToC(element as IrExpression, body, block)), program, block), expression.type);
		}
		case 'builtList':
			return withType(finishListToC(program.builders.get(expression.builder)!, program, block), expression.type);
		case 'combine': {
			const partsC = expression.values.map(value => expressionToC(value, body, block)).map(value => takeOwnership(value, 'tagged'));
			return withType(addResult({ c: `jul_combine(${partsC.length}, (JulValue[]){${partsC.join(', ')}})`, representation: 'tagged' }, program, block), expression.type);
		}
		case 'element':
			return withType({
				c: `jul_get_element(${withRepresentation(expressionToC(expression.source, body, block), 'tagged')}, ${expression.index})`,
				representation: 'tagged',
			}, expression.type);
		case 'dictionary':
			return dictionaryToC(expression.fields, body, block);
		case 'field':
			return withType({
				c: `jul_get_field(${withRepresentation(expressionToC(expression.source, body, block), 'tagged')}, ${program.getTextC(expression.key)})`,
				representation: 'tagged',
			}, expression.type);
		case 'listBuilder':
			throw new Error('a list builder is only the value of its own variable');
		case 'dictionaryType':
		case 'functionType':
		case 'lazyType':
			throw new UnsupportedError('a type as a value');
		case 'import':
			throw new UnsupportedError(`the import of ${expression.path} as a whole`);
		case 'native':
			throw new UnsupportedError('a function implemented in C');
		case 'registerTest':
			throw new UnsupportedError('a test');
		case 'assert':
		case 'record':
		case 'recordIndex':
			throw new UnsupportedError('checking assert');
		case 'measured':
			throw new UnsupportedError('measuring');
		case 'missing':
			throw new Error('native builds only code without errors');
	}
}

function constantToC(value: undefined | boolean | bigint | number): CValue {
	switch (typeof value) {
		case 'undefined':
			return emptyValue;
		case 'boolean':
			return { c: String(value), representation: 'boolean' };
		case 'bigint':
			return { c: integerToC(value), representation: 'integer' };
		case 'number':
			// 1f ist derselbe Wert wie 1.
			if (Number.isSafeInteger(value)) {
				return { c: integerToC(BigInt(value)), representation: 'integer' };
			}
			throw new UnsupportedError('a Float');
	}
}

function integerToC(value: bigint): string {
	if (BigInt.asIntN(64, value) !== value) {
		throw new UnsupportedError(`the integer ${value} outside of 64 bits`);
	}
	// Das Minus gehört in C nicht zum Literal, 9223372036854775808 allein wäre zu groß.
	return value === -(2n ** 63n)
		? 'INT64_MIN'
		: `INT64_C(${value})`;
}

function textToC(parts: readonly (string | IrExpression)[], body: Body, block: Block): CValue {
	const { program } = body;
	const [first = '', ...others] = parts;
	if (typeof first === 'string' && !others.length) {
		return textLiteralToC(first, program);
	}
	const partsC = parts.map(part => {
		const value = typeof part === 'string'
			? textLiteralToC(part, program)
			: expressionToC(part, body, block);
		switch (value.representation) {
			case 'text':
			case 'integer':
			case 'never':
				return withRepresentation(value, 'tagged');
			default:
				throw new UnsupportedError('a value other than Text or Integer inside of a text');
		}
	});
	return addResult({ c: `jul_join_texts((JulValue[]){${partsC.join(', ')}}, ${partsC.length}, NULL)`, representation: 'text' }, program, block);
}

/** Ein Text aus dem Quellcode zählt seine Verweise nicht, er gehört jedem. */
function textLiteralToC(text: string, program: Program): CValue {
	const c = program.getTextC(text);
	return { c: c, representation: 'text', owned: c };
}

/** Was eine Liste enthält, liegt dort immer mit Kennung (tagged). Welche Art es ist, sagt der Typ des Ausdrucks. */
function withType(value: CValue, type: IrExpression['type']): CValue {
	return convertTo(value, getRepresentation(type));
}

function createListToC(elements: readonly CValue[], program: Program, block: Block): CValue {
	const elementsC = elements.map(element => takeOwnership(element, 'tagged'));
	return addResult({ c: `jul_create_list(${elementsC.length}, (JulValue[]){${elementsC.join(', ')}})`, representation: 'list' }, program, block);
}

/** Eine Liste mit Spreads, Empty ohne Elemente */
function collectToC(elements: readonly IrListElement[], body: Body, block: Block): CValue {
	const { program } = body;
	const builderC = program.createName('builder');
	block.add(`JUL_OWNED(builder) JulListBuilder ${builderC} = { 0 };`);
	elements.forEach(element => {
		if (element.kind === 'spread') {
			block.add(`jul_append_all(&${builderC}, ${withRepresentation(expressionToC(element.value, body, block), 'tagged')});`);
		}
		else {
			block.add(`jul_append(&${builderC}, ${takeOwnership(expressionToC(element, body, block), 'tagged')});`);
		}
	});
	return finishListToC(builderC, program, block);
}

function finishListToC(builderC: string, program: Program, block: Block): CValue {
	return addResult({ c: `jul_finish_list(&${builderC})`, representation: 'tagged' }, program, block);
}

function dictionaryToC(fields: readonly (IrField | IrSpread)[], body: Body, block: Block): CValue {
	const { program } = body;
	const values = fields.map(field => expressionToC(field.value, body, block)).map(value => takeOwnership(value, 'tagged'));
	const keys = fields.flatMap(field => field.kind === 'spread' ? [] : [field.key]);
	const c = keys.length === fields.length && new Set(keys).size === keys.length
		? `jul_create_dictionary(JUL_SHAPE(${program.getShape(keys)}), (JulValue[]){${values.join(', ')}})`
		: `jul_combine_fields(${fields.length}, (JulField[]){${fields.map((field, index) =>
			`{ ${field.kind === 'spread' ? 'NULL' : program.getTextC(field.key)}, ${values[index]} }`).join(', ')}})`;
	return addResult({ c: c, representation: 'dictionary' }, program, block);
}

function callToC({ type, callee, arguments: args }: Extract<IrExpression, { kind: 'call'; }>, body: Body, block: Block): CValue {
	const { program } = body;
	if (callee.kind === 'function') {
		return inlineCallToC(callee.function, getRepresentation(callee.type && getResultType(callee.type)), args, body, block);
	}
	if (callee.kind === 'builtin') {
		const builtin = builtins[callee.name];
		if (!builtin) {
			throw new UnsupportedError(`the core library function '${callee.name}'`);
		}
		if (args.some(({ kind }) => kind === 'spread')) {
			throw new UnsupportedError(`a spread in a call of '${callee.name}'`);
		}
		const result = builtin(args.map(argument => expressionToC(argument as IrExpression, body, block)));
		const value = result.isBorrowed
			? addBorrowed(result, program, block)
			: addResult(result, program, block);
		return value.representation === 'tagged'
			? withType(value, type)
			: value;
	}
	if (callee.kind !== 'variable') {
		throw new UnsupportedError('a call of a computed function');
	}
	const { variable } = callee;
	if (program.failedVariables.has(variable)) {
		throw new AlreadyReportedError();
	}
	const target = program.getFunction(variable);
	if (!target) {
		throw new UnsupportedError(`a call of '${variable.name}', which is not a function definition at the top level of a file,`);
	}
	const { values, rest } = argumentsToC(args, target.parameters.length, target.rest, body, block);
	const argumentsC = target.parameters.map((representation, index) => withRepresentation(values[index]!, representation));
	if (rest) {
		argumentsC.push(withRepresentation(rest, target.rest!));
	}
	return addResult({ c: `${target.name}(${argumentsC.join(', ')})`, representation: target.result }, program, block);
}

/** Je Parameter sein Argument. Ein weggelassenes ist Empty, ein überzähliges fällt weg, wenn kein Rest es aufnimmt. */
function argumentsToC(
	args: readonly IrListElement[],
	parameterCount: number,
	restRepresentation: Representation | undefined,
	body: Body,
	block: Block,
): { readonly values: readonly CValue[]; readonly rest: CValue | undefined; } {
	const { program } = body;
	const indexes = Array.from({ length: parameterCount }, (_, index) => index);
	if (args.some(({ kind }) => kind === 'spread')) {
		// Erst zur Laufzeit steht fest, welches Element zu welchem Parameter gehört.
		const all = withRepresentation(collectToC(args, body, block), 'tagged');
		return {
			values: indexes.map(index => ({ c: `jul_get_element(${all}, ${index + 1})`, representation: 'tagged' })),
			rest: restRepresentation && addResult({ c: `jul_get_range(${all}, ${parameterCount + 1}, INT64_MAX)`, representation: 'tagged' }, program, block),
		};
	}
	const values = args.map(argument => expressionToC(argument as IrExpression, body, block));
	const restValues = values.slice(parameterCount);
	return {
		values: indexes.map(index => values[index] ?? emptyValue),
		rest: restRepresentation && (restValues.length
			? createListToC(restValues, program, block)
			: emptyValue),
	};
}

/** Eine Funktion, die nur dieser Aufruf kennt: Ihr Rumpf steht an seiner Stelle und sieht so alle Variablen ringsum. */
function inlineCallToC(irFunction: IrFunction, result: Representation, args: readonly IrListElement[], body: Body, block: Block): CValue {
	const { program } = body;
	const restRepresentation = irFunction.rest && getRepresentation(irFunction.rest.variable.type);
	const { values, rest } = argumentsToC(args, irFunction.parameters.length, restRepresentation, body, block);
	const target = declareVariable('result', result, program, block);
	const label = program.createName('end');
	const inner = new Block();
	const parameters = irFunction.parameters.map((parameter, index) =>
		addVariable(parameter.name, values[index]!, getRepresentation(parameter.type), program, inner));
	const restVariable = rest && addVariable(irFunction.rest!.variable.name, rest, restRepresentation!, program, inner);
	addFunctionBody(irFunction, parameters, restVariable, { kind: 'block', result: result, nameC: target.c, label: label }, program, inner);
	block.addBlock('', inner);
	block.add(`${label}:;`);
	return toTemporary(target);
}

//#endregion Ausdrücke

//#region Test eines Zweigs

const numberKinds: readonly ValueKind[] = ['number', 'largeInteger'];

function testToC(test: BranchTest, value: CValue, program: Program): string {
	switch (test.kind) {
		case 'always':
			return 'true';
		case 'never':
			return 'false';
		case 'valueKind':
			return valueKindsTestToC(test.kinds, value);
		case 'literal':
			return literalTestToC(test.value, value, program);
		case 'literals':
			return anyOf(test.values.map(literal => literalTestToC(literal, value, program)));
		case 'bound': {
			if (typeof test.value !== 'bigint') {
				throw new UnsupportedError('a comparison with a Float');
			}
			const integerC = scalarOf(value, 'integer');
			return integerC === undefined
				? 'false'
				: bothOf(hasRepresentation(value, 'integer'), `${integerC} ${test.relation === 'greater' ? '>' : '<'} ${integerToC(test.value)}`);
		}
		case 'not': {
			const testC = testToC(test.test, value, program);
			return testC === 'false'
				? 'true'
				: testC === 'true'
					? 'false'
					: `!(${testC})`;
		}
		case 'field': {
			const field: CValue = { c: `jul_get_field(${withRepresentation(value, 'tagged')}, ${program.getTextC(test.name)})`, representation: 'tagged' };
			return anyOf(test.values.map(literal => literalTestToC(literal, field, program)));
		}
	}
}

function valueKindsTestToC(kinds: readonly ValueKind[], value: CValue): string {
	const tests = kinds.filter(kind => !numberKinds.includes(kind)).map(kind => {
		switch (kind) {
			case 'empty':
			case 'boolean':
			case 'text':
			case 'list':
			case 'dictionary':
				return hasRepresentation(value, kind);
			default:
				// Einen solchen Wert kann das Programm nicht erzeugen.
				return 'false';
		}
	});
	const requiredNumberKinds = numberKinds.filter(kind => kinds.includes(kind));
	if (requiredNumberKinds.length === numberKinds.length) {
		tests.push(hasRepresentation(value, 'integer'));
	}
	else if (requiredNumberKinds.length) {
		throw new UnsupportedError('a distinction between Integer and Float');
	}
	return anyOf(tests);
}

function literalTestToC(literal: LiteralValue | undefined, value: CValue, program: Program): string {
	const constant = typeof literal === 'string'
		? textLiteralToC(literal, program)
		: constantToC(literal);
	const representation = constant.representation as UntaggedRepresentation;
	const scalarC = scalarOf(value, representation);
	return scalarC === undefined
		? 'false'
		: bothOf(hasRepresentation(value, representation), representation === 'empty' ? 'true' : scalarsEqualToC(representation, scalarC, constant.c));
}

/** Steht das Ergebnis schon fest, ist es genau true oder false: Dann fällt der Zweig weg oder läuft immer. */
function anyOf(tests: readonly string[]): string {
	const openTests = tests.filter(test => test !== 'false');
	return openTests.includes('true')
		? 'true'
		: openTests.length > 1
			? openTests.map(test => `(${test})`).join(' || ')
			: openTests[0] ?? 'false';
}

function bothOf(first: string, second: string): string {
	return first === 'false' || second === 'false'
		? 'false'
		: first === 'true'
			? second
			: second === 'true'
				? first
				: `${first} && ${second}`;
}

function hasRepresentation(value: CValue, representation: UntaggedRepresentation): string {
	return value.representation === 'tagged'
		? `${value.c}.tag == ${tags[representation]}`
		: String(value.representation === representation);
}

/** Der Wert, nachdem hasRepresentation ihn festgestellt hat. undefined, wenn er nie diese Darstellung hat. */
function scalarOf(value: CValue, representation: UntaggedRepresentation): string | undefined {
	return value.representation === 'tagged'
		? representation === 'empty'
			? 'JUL_EMPTY'
			: `${value.c}.value.${representation}`
		: value.representation === representation
			? value.c
			: undefined;
}

function scalarsEqualToC(representation: UntaggedRepresentation, firstC: string, secondC: string): string {
	return representation === 'text'
		? `jul_texts_equal(${firstC}, ${secondC})`
		: `${firstC} == ${secondC}`;
}

//#endregion Test eines Zweigs

//#region Variablen in C

/** Hier ändert niemand die Variable mehr, und nur wer dieses Ergebnis bekommt, kennt sie: Er darf ihren Verweis übernehmen. */
function toTemporary({ c, representation }: CValue): CValue {
	return isCounted(representation)
		? { c: c, representation: representation, owned: `jul_take_${representation}(&${c})` }
		: { c: c, representation: representation };
}

/** Ohne Wert: Bis zur ersten Zuweisung verweist sie auf nichts. */
function declareVariable(name: string | undefined, representation: Representation, program: Program, block: Block): CValue {
	const nameC = program.createName(name);
	if (representation !== 'never') {
		block.add(`${ownedDeclarationToC(representation, nameC)}${isCounted(representation) ? ' = { 0 }' : ''};`);
	}
	return { c: nameC, representation: representation };
}

function addVariable(name: string | undefined, value: CValue, representation: Representation, program: Program, block: Block): CValue {
	const nameC = program.createName(name);
	if (representation !== 'never') {
		block.add(`${ownedDeclarationToC(representation, nameC)} = ${takeOwnership(value, representation)};`);
	}
	return { c: nameC, representation: representation };
}

/** Das Ergebnis eines Aufrufs, es gehört dem Aufrufer. Er läuft genau hier. */
function addResult({ c, representation }: CValue, program: Program, block: Block): CValue {
	if (representation === 'never') {
		block.add(`${c};`);
		return { c: c, representation: representation };
	}
	const nameC = program.createName('result');
	block.add(`${ownedDeclarationToC(representation, nameC)} = ${c};`);
	return toTemporary({ c: nameC, representation: representation });
}

/** Ein Teil eines Werts, der noch lebt */
function addBorrowed({ c, representation }: CValue, program: Program, block: Block): CValue {
	const nameC = program.createName('part');
	block.add(`${declarationToC(representation, nameC)} = ${c};`);
	return { c: nameC, representation: representation };
}

//#endregion Variablen in C
