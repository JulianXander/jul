import type { BranchTest, LiteralValue, ValueKind } from '../../checker/branch-dispatch.js';
import type { IrExpression, IrFunction, IrListElement, IrStatement, IrVariable } from '../../lowering/ir.js';
import { getResultType } from '../../lowering/value-types.js';
import { builtins } from './c-builtins.js';
import { AlreadyReportedError, UnsupportedError } from './unsupported.js';
import { type CValue, declarationToC, emptyValue, getRepresentation, type Representation, type ScalarRepresentation, tags, withRepresentation } from './value-representation.js';

/**
 * Zwischendarstellung → C. C legt nicht fest, in welcher Reihenfolge es Argumente auswertet, deshalb steht jeder Aufruf als
 * eigene Anweisung in einer Variable. Was ein Ausdruck danach liefert, ist nur noch ein Name, eine Konstante oder ein
 * Zugriff und darf an jeder Stelle und mehrmals stehen.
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
	readonly prototypes: string[] = [];
	readonly literals = new Map<string, string>();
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
		if (source.function.rest) {
			throw new UnsupportedError(`the rest parameter of '${variable.name}'`);
		}
		const target: CFunction = {
			name: this.createName(variable.name),
			parameters: source.function.parameters.map(parameter => getRepresentation(parameter.type)),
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
	const head = `static ${target.result === 'never' ? '_Noreturn ' : ''}${declarationToC(target.result, target.name)}(${parameters.map(({ c, representation }) =>
		declarationToC(representation, c)).join(', ') || 'void'})`;
	program.prototypes.push(`${head};`);
	const inner = new Block();
	addFunctionBody(irFunction, parameters, { kind: 'function', result: target.result }, program, inner);
	const block = new Block();
	block.addBlock(`${head} `, inner);
	return block;
}

function addFunctionBody(irFunction: IrFunction, parameters: readonly CValue[], returnTarget: ReturnTarget, program: Program, block: Block): void {
	irFunction.parameters.forEach((parameter, index) => program.variables.set(parameter, parameters[index]!));
	const label = program.createName('start');
	if (irFunction.isRepeated) {
		block.add(`${label}:;`);
	}
	const body: Body = { program: program, returnTarget: returnTarget, start: { parameters: parameters, label: label }, ends: new Map() };
	// Ein eigener Block: Ein restart beginnt ihn von vorn, seine Variablen entstehen dann neu.
	const inner = new Block();
	addStatements(irFunction.body, body, inner);
	block.addBlock('', inner);
	block.add('jul_unreachable();');
}

function addStatements(statements: readonly IrStatement[], body: Body, block: Block): void {
	statements.forEach(statement => addStatement(statement, body, block));
}

/** Eine Anweisung auf oberster Ebene einer Datei. Ihre Variablen sehen auch die Funktionen. */
export function addTopLevelStatement(statement: IrStatement, program: Program, block: Block): void {
	const body: Body = { program: program, returnTarget: undefined, start: undefined, ends: new Map() };
	if (statement.kind !== 'define') {
		addStatement(statement, body, block);
		return;
	}
	const { variable } = statement;
	const representation = getRepresentation(variable.type);
	const value = expressionToC(statement.value, body, block);
	const nameC = program.createName(variable.name);
	if (representation !== 'never') {
		program.globals.push(`static ${declarationToC(representation, nameC)};`);
		block.add(`${nameC} = ${withRepresentation(value, representation)};`);
	}
	program.variables.set(variable, { c: nameC, representation: representation });
}

function addStatement(statement: IrStatement, body: Body, block: Block): void {
	const { program } = body;
	switch (statement.kind) {
		case 'define':
		case 'declare': {
			const value = expressionToC(statement.value, body, block);
			program.variables.set(statement.variable, addVariable(statement.variable.name, value, getRepresentation(statement.variable.type), program, block));
			return;
		}
		case 'assign': {
			const { c, representation } = program.variables.get(statement.variable)!;
			const value = expressionToC(statement.value, body, block);
			if (representation !== 'never') {
				block.add(`${c} = ${withRepresentation(value, representation)};`);
			}
			return;
		}
		case 'compute': {
			const { variable } = statement;
			const target = declareVariable(variable.name, getRepresentation(variable.type), program, block);
			program.variables.set(variable, target);
			const label = program.createName('end');
			const inner = new Block();
			addStatements(statement.body, { ...body, ends: new Map([...body.ends, [variable, label]]) }, inner);
			block.addBlock('', inner);
			block.add(`${label}:;`);
			return;
		}
		case 'leave':
			block.add(`goto ${body.ends.get(statement.variable)!};`);
			return;
		case 'if': {
			const condition = expressionToC(statement.condition, body, block);
			const inner = new Block();
			addStatements(statement.body, body, inner);
			block.addBlock(`if (${withRepresentation(condition, 'boolean')}) `, inner);
			return;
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
			values.forEach(({ c, representation }, index) => {
				if (representation !== 'never') {
					block.add(`${parameters[index]!.c} = ${c};`);
				}
			});
			block.add(`goto ${label};`);
			return;
		}
		case 'evaluate':
			expressionToC(statement.value, body, block);
			return;
		case 'return': {
			const value = expressionToC(statement.value, body, block);
			const target = body.returnTarget!;
			if (target.result === 'never' || value.representation === 'never') {
				block.add('jul_unreachable();');
			}
			else if (target.kind === 'function') {
				block.add(`return ${withRepresentation(value, target.result)};`);
			}
			else {
				block.add(`${target.nameC} = ${withRepresentation(value, target.result)};`);
				block.add(`goto ${target.label};`);
			}
			return;
		}
		case 'forEach':
		case 'next':
		case 'append':
			throw new UnsupportedError('a list');
		case 'destructure':
			throw new UnsupportedError('destructuring');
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
				throw new UnsupportedError(`the function '${variable.name}' as a value`);
			}
			return value;
		}
		case 'convert': {
			const value = expressionToC(expression.value, body, block);
			const representation = getRepresentation(expression.type);
			return representation === 'never'
				? { c: '', representation: 'never' }
				: { c: withRepresentation(value, representation), representation: representation };
		}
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
			const result = declareVariable('choice', getRepresentation(expression.type), program, block);
			const addArm = (head: string, arm: IrExpression): void => {
				const inner = new Block();
				const value = expressionToC(arm, body, inner);
				if (result.representation !== 'never') {
					inner.add(`${result.c} = ${withRepresentation(value, result.representation)};`);
				}
				block.addBlock(head, inner);
			};
			addArm(`if (${withRepresentation(condition, 'boolean')}) `, expression.then);
			addArm('else ', expression.else);
			return result;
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
		case 'list':
		case 'listBuilder':
		case 'builtList':
		case 'element':
			throw new UnsupportedError('a list');
		case 'dictionary':
		case 'field':
			throw new UnsupportedError('a dictionary');
		case 'combine':
			throw new UnsupportedError('a spread');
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
	const literalToC = (text: string): string => `JUL_TEXT(${program.getTextLiteral(text)})`;
	const [first = '', ...others] = parts;
	if (typeof first === 'string' && !others.length) {
		return { c: literalToC(first), representation: 'text' };
	}
	const partsC = parts.map(part => {
		if (typeof part === 'string') {
			return literalToC(part);
		}
		const value = expressionToC(part, body, block);
		switch (value.representation) {
			case 'text':
				return value.c;
			case 'integer':
				return `jul_integer_to_text(${value.c})`;
			case 'never':
				return withRepresentation(value, 'text');
			default:
				throw new UnsupportedError('a value other than Text or Integer inside of a text');
		}
	});
	return addVariable('text', { c: `jul_combine_texts(${partsC.length}, (const JulText *[]){${partsC.join(', ')}})`, representation: 'text' }, 'text', program, block);
}

function callToC({ callee, arguments: args }: Extract<IrExpression, { kind: 'call'; }>, body: Body, block: Block): CValue {
	const { program } = body;
	if (callee.kind === 'function') {
		return inlineCallToC(callee.function, getRepresentation(callee.type && getResultType(callee.type)), argumentsToC(args, body, block), program, block);
	}
	if (callee.kind === 'builtin') {
		const builtin = builtins[callee.name];
		if (!builtin) {
			throw new UnsupportedError(`the core library function '${callee.name}'`);
		}
		const result = builtin(argumentsToC(args, body, block));
		return addResult(result, program, block);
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
	const argumentsC = withParameters(argumentsToC(args, body, block), target.parameters);
	return addResult({ c: `${target.name}(${argumentsC.join(', ')})`, representation: target.result }, program, block);
}

function argumentsToC(args: readonly IrListElement[], body: Body, block: Block): CValue[] {
	return args.map(argument => {
		if (argument.kind === 'spread') {
			throw new UnsupportedError('a spread');
		}
		return expressionToC(argument, body, block);
	});
}

/** Ein weggelassenes Argument ist Empty, ein überzähliges fällt weg. */
function withParameters(args: readonly CValue[], parameters: readonly Representation[]): string[] {
	return parameters.map((representation, index) => withRepresentation(args[index] ?? emptyValue, representation));
}

/** Eine Funktion, die nur dieser Aufruf kennt: Ihr Rumpf steht an seiner Stelle und sieht so alle Variablen ringsum. */
function inlineCallToC(irFunction: IrFunction, result: Representation, args: readonly CValue[], program: Program, block: Block): CValue {
	if (irFunction.rest) {
		throw new UnsupportedError('a rest parameter');
	}
	const target = declareVariable('result', result, program, block);
	const label = program.createName('end');
	const inner = new Block();
	const parameters = irFunction.parameters.map((parameter, index) =>
		addVariable(parameter.name, args[index] ?? emptyValue, getRepresentation(parameter.type), program, inner));
	addFunctionBody(irFunction, parameters, { kind: 'block', result: result, nameC: target.c, label: label }, program, inner);
	block.addBlock('', inner);
	block.add(`${label}:;`);
	return target;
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
				: `(${hasRepresentation(value, 'integer')} && ${integerC} ${test.relation === 'greater' ? '>' : '<'} ${integerToC(test.value)})`;
		}
		case 'not':
			return `!${testToC(test.test, value, program)}`;
		case 'field':
			throw new UnsupportedError('a dictionary');
	}
}

function valueKindsTestToC(kinds: readonly ValueKind[], value: CValue): string {
	const tests = kinds.filter(kind => !numberKinds.includes(kind)).map(kind => {
		switch (kind) {
			case 'empty':
			case 'boolean':
			case 'text':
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
		? { c: `JUL_TEXT(${program.getTextLiteral(literal)})`, representation: 'text' as const }
		: constantToC(literal);
	const representation = constant.representation as ScalarRepresentation;
	const scalarC = scalarOf(value, representation);
	return scalarC === undefined
		? 'false'
		: `(${hasRepresentation(value, representation)} && ${scalarsEqualToC(representation, scalarC, constant.c)})`;
}

function anyOf(tests: readonly string[]): string {
	return `(${tests.join(' || ') || 'false'})`;
}

function hasRepresentation(value: CValue, representation: ScalarRepresentation): string {
	return value.representation === 'tagged'
		? `${value.c}.tag == ${tags[representation]}`
		: String(value.representation === representation);
}

/** Der Wert, nachdem hasRepresentation ihn festgestellt hat. undefined, wenn er nie diese Darstellung hat. */
function scalarOf(value: CValue, representation: ScalarRepresentation): string | undefined {
	return value.representation === 'tagged'
		? representation === 'empty'
			? 'JUL_EMPTY'
			: `${value.c}.value.${representation}`
		: value.representation === representation
			? value.c
			: undefined;
}

function scalarsEqualToC(representation: ScalarRepresentation, firstC: string, secondC: string): string {
	return representation === 'text'
		? `jul_texts_equal(${firstC}, ${secondC})`
		: `${firstC} == ${secondC}`;
}

//#endregion Test eines Zweigs

//#region Variablen in C

function declareVariable(name: string | undefined, representation: Representation, program: Program, block: Block): CValue {
	const nameC = program.createName(name);
	if (representation !== 'never') {
		block.add(`${declarationToC(representation, nameC)};`);
	}
	return { c: nameC, representation: representation };
}

function addVariable(name: string | undefined, value: CValue, representation: Representation, program: Program, block: Block): CValue {
	const nameC = program.createName(name);
	if (representation !== 'never') {
		block.add(`${declarationToC(representation, nameC)} = ${withRepresentation(value, representation)};`);
	}
	return { c: nameC, representation: representation };
}

/** Das Ergebnis eines Aufrufs. Er läuft genau hier. */
function addResult(value: CValue, program: Program, block: Block): CValue {
	if (value.representation === 'never') {
		block.add(`${value.c};`);
		return value;
	}
	return addVariable('result', value, value.representation, program, block);
}

//#endregion Variablen in C
