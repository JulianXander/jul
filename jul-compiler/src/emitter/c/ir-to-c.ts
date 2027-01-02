import type { BranchTest, LiteralValue, ValueKind } from '../../checker/branch-dispatch.js';
import { resolveAlias } from '../../checker/type-algebra.js';
import type { IrExpression, IrField, IrFunction, IrListElement, IrRuntimeParameters, IrSpread, IrStatement, IrVariable } from '../../lowering/ir.js';
import { hasNoEffect, withoutConversions } from '../../lowering/ir-util.js';
import { getHeadTypes, getKnownCallee, getResultType, getFixedArgumentTypes } from '../../lowering/value-types.js';
import type { CompileTimeType } from '../../syntax-tree.js';
import { builtins, builtinValues, integerOrderToC, typeArgumentIndexes } from './c-builtins.js';
import { AlreadyReportedError, UnsupportedError } from './unsupported.js';
import {
	canBePartOfText,
	canChangeRepresentation,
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
	/** Die Variablen auf oberster Ebene aller Dateien. Eine Variable ist ein Objekt und kommt nur in einer vor. */
	readonly variables = new Map<IrVariable, CValue>();
	readonly topLevelFunctions = new Map<IrVariable, TopLevelFunction>();
	/** Ein Import einer Funktion → ihre Definition in der anderen Datei */
	readonly aliases = new Map<IrVariable, IrVariable>();
	/** Variablen, deren Wert ein Typ ist. Im Programm gibt es sie nicht. */
	readonly types = new Set<IrVariable>();
	/** Definitionen, zu denen schon ein Fehler gemeldet ist */
	readonly failedVariables = new Set<IrVariable>();
	/** Funktionen, die schon einen Namen haben, deren Rumpf aber noch aussteht */
	readonly pendingFunctions: { readonly source: TopLevelFunction; readonly target: CFunction; }[] = [];
	readonly globals: string[] = [];
	/** Gibt die globalen Variablen frei. Das Betriebssystem täte es auch, aber dann fiele ein vergessener Verweis nicht auf. */
	readonly countedGlobals: string[] = [];
	readonly prototypes: string[] = [];
	readonly literals = new Map<string, string>();
	readonly largeIntegers = new Map<bigint, string>();
	/** Zähler/Nenner → der Name des Bruchs und seine Teile */
	readonly fractions = new Map<string, { readonly name: string; readonly partsC: string; }>();
	/** Die Schlüssel eines Dictionary-Literals → der Name ihrer Form */
	readonly shapes = new Map<string, { readonly name: string; readonly keys: readonly string[]; }>();
	/** Eine Liste oder ein Dictionary aus einer Datendatei → der Name in C */
	readonly dataNames = new Map<object, string>();
	/** Die Zeilen dazu, jedes Teil vor dem Ganzen */
	readonly data: string[] = [];
	/** Ein Import einer ganzen Datei → ihre Definitionen */
	readonly importedFiles = new Map<IrVariable, readonly IrVariable[]>();
	/** Listen im Aufbau: Sie sind noch kein Wert. */
	readonly builders = new Map<IrVariable, string>();
	/** Die Rümpfe der Funktionen, die als Wert entstehen */
	readonly functionBlocks: Block[] = [];
	/** Die Namen der Funktionen auf oberster Ebene und der core-lib, die das Programm als Wert verwendet */
	readonly #functionValues = new Map<IrVariable | string, string>();
	readonly #functions = new Map<IrVariable, CFunction>();
	/** Funktionen aus einer .c-Datei, deren Signatur es nativ noch nicht gibt. Gemeldet wird erst, wer sie verwendet. */
	readonly #unsupportedFunctions = new Map<IrVariable, UnsupportedError>();
	/** Die .c-Dateien des Projekts → die Deklarationen, die der Compiler davor schreibt. So prüft der C-Compiler jede Signatur. */
	readonly foreignFiles = new Map<string, string[]>();
	/** Ein zusammengesetzter Typ → der Name der C-Funktion, die einen Wert gegen ihn prüft */
	readonly #typeTests = new Map<CompileTimeType, string>();
	#nameCount = 0;

	/** JUL-Namen dürfen Zeichen enthalten, die C nicht kennt, und C-Schlüsselwörter sein. Die Nummer macht sie eindeutig. */
	createName(name: string | undefined): string {
		return `${(name ?? 'unnamed').replaceAll(/[^A-Za-z0-9]/g, '_')}_${++this.#nameCount}`;
	}

	/** variable = native(type): In der .c-Datei heißt die Funktion wie in JUL. */
	addForeignFunction(variable: IrVariable, type: IrExpression['type'], filePath: string): void {
		const prototypes = this.foreignFiles.get(filePath) ?? [];
		this.foreignFiles.set(filePath, prototypes);
		try {
			const target = createForeignFunction(variable.name!, type);
			if ([...this.#functions.values()].some(({ name }) => name === target.name)) {
				// Alle .c-Dateien eines Projekts sind für den C-Compiler eine.
				throw new UnsupportedError(`a second function with the name '${target.name}' implemented in C`);
			}
			prototypes.push(`${functionHeadToC(target, target.parameters.map((representation, index) => ({ c: `parameter_${index + 1}`, representation: representation })))};`);
			this.#functions.set(variable, target);
		}
		catch (error) {
			if (!(error instanceof UnsupportedError)) {
				throw error;
			}
			this.#unsupportedFunctions.set(variable, error);
		}
	}

	isFunction(usedVariable: IrVariable): boolean {
		const variable = this.getDefinition(usedVariable);
		return [this.topLevelFunctions, this.#functions, this.#unsupportedFunctions].some(functions => functions.has(variable));
	}

	getFunction(usedVariable: IrVariable): CFunction | undefined {
		const variable = this.getDefinition(usedVariable);
		const unsupported = this.#unsupportedFunctions.get(variable);
		if (unsupported) {
			throw unsupported;
		}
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

	/**
	 * Eine Funktion auf oberster Ebene oder der core-lib als Wert. Es gibt ihn einmal, er zählt keine Verweise. addBody schreibt den
	 * Rumpf nach der Aufrufregel für Werte.
	 */
	getFunctionValue(id: IrVariable | string, name: string | undefined, addBody: (block: Block) => void): CValue {
		const known = this.#functionValues.get(id);
		const valueC = known ?? this.createName(name);
		if (!known) {
			const block = new Block();
			addBody(block);
			const codeC = this.createName(name);
			this.addFunctionBlock(codeC, block);
			this.prototypes.push(`JUL_FUNCTION_LITERAL(${valueC}, ${codeC});`);
			this.#functionValues.set(id, valueC);
		}
		return { c: `&${valueC}`, representation: 'function', owned: `&${valueC}` };
	}

	/**
	 * Der Name der Funktion, die ihren Parameter value gegen type prüft. Der Name steht fest, bevor addBody läuft: Ein Typ, der sich
	 * selbst enthält, ruft sie wieder auf.
	 */
	getTypeTest(type: CompileTimeType, addBody: (block: Block) => void): string {
		const known = this.#typeTests.get(type);
		if (known) {
			return known;
		}
		const nameC = this.createName('is_of_type');
		this.#typeTests.set(type, nameC);
		const inner = new Block();
		try {
			addBody(inner);
		}
		catch (error) {
			// Die nächste Stelle mit diesem Typ meldet ihn auch.
			this.#typeTests.delete(type);
			throw error;
		}
		const head = `static bool ${nameC}(JulValue value)`;
		this.prototypes.push(`${head};`);
		const block = new Block();
		block.addBlock(`${head} `, inner);
		this.functionBlocks.push(block);
		return nameC;
	}

	/** Der Code eines Funktionswerts. Im Rumpf heißen seine Parameter self, count und arguments. */
	addFunctionBlock(nameC: string, body: Block): void {
		const head = `static JulValue ${nameC}(JulFunction *self, int64_t count, const JulValue *arguments)`;
		this.prototypes.push(`${head};`);
		const block = new Block();
		block.addBlock(`${head} `, body);
		this.functionBlocks.push(block);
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

	/** Der Name eines Integers aus dem Quellcode, der nicht in 64 Bit passt */
	getLargeInteger(value: bigint): string {
		const known = this.largeIntegers.get(value);
		const name = known ?? this.createName('integer');
		this.largeIntegers.set(value, name);
		return name;
	}

	/** Ein Integer als Teil eines Werts, der schon beim Start da ist */
	getStaticInteger(value: bigint): string {
		return fitsInto64Bits(value)
			? `JUL_STATIC_INTEGER(${smallIntegerToC(value)})`
			: `JUL_STATIC_LARGE_INTEGER(${this.getLargeInteger(value)})`;
	}

	/** Ein Bruch aus dem Quellcode */
	getFraction(numerator: bigint, denominator: bigint): CValue {
		const c = `&${this.getFractionName(numerator, denominator)}`;
		return { c: c, representation: 'fraction', owned: c };
	}

	getFractionName(numerator: bigint, denominator: bigint): string {
		const id = `${numerator}/${denominator}`;
		const known = this.fractions.get(id);
		const name = known?.name ?? this.createName('fraction');
		if (!known) {
			// Im C stehen große Integer vor den Brüchen.
			this.fractions.set(id, { name: name, partsC: `${this.getStaticInteger(numerator)}, ${this.getStaticInteger(denominator)}` });
		}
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

/**
 * Die Variablen einer C-Funktion. Verwendet eine Funktion, die als Wert entsteht, eine der Funktion ringsum, bekommt sie beim Entstehen
 * eine Kopie: Danach ändert sich hier nichts mehr, und die Funktion ringsum darf enden.
 */
class Scope {
	readonly #variables = new Map<IrVariable, CValue>();
	/** source: die Variable ringsum */
	readonly captures: { readonly source: CValue; readonly target: CValue; }[] = [];

	constructor(readonly program: Program, readonly outer?: Scope) { }

	set(variable: IrVariable, value: CValue): void {
		this.#variables.set(variable, value);
	}

	get(variable: IrVariable): CValue | undefined {
		return this.getLocal(variable) ?? this.program.variables.get(variable);
	}

	private getLocal(variable: IrVariable): CValue | undefined {
		const known = this.#variables.get(variable);
		if (known) {
			return known;
		}
		const source = this.outer?.getLocal(variable);
		if (!source) {
			return undefined;
		}
		const target: CValue = { c: this.program.createName(variable.name), representation: source.representation };
		this.captures.push({ source: source, target: target });
		this.set(variable, target);
		return target;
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
	readonly scope: Scope;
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

/** parameters: samt Rest */
function functionHeadToC({ name, result }: CFunction, parameters: readonly CValue[]): string {
	const parametersC = withoutNever(parameters).map(({ c, representation }) => declarationToC(representation, c)).join(', ');
	return `static ${result === 'never' ? '_Noreturn ' : ''}${declarationToC(result, name)}(${parametersC || 'void'})`;
}

/** Eine Funktion aus einer .c-Datei. Jeder JUL-Name ist auch in C einer, clang erlaubt das $ am Ende. */
function createForeignFunction(name: string, type: IrExpression['type']): CFunction {
	const parameterTypes = type && getFixedArgumentTypes(type);
	if (!parameterTypes) {
		throw new UnsupportedError(`the function '${name}' implemented in C with any number of arguments`);
	}
	return {
		name: name,
		parameters: parameterTypes.map(getRepresentation),
		rest: undefined,
		result: getRepresentation(getResultType(type)),
	};
}

/** Der Rumpf einer Funktion samt Kopf */
export function functionToC({ source, target }: Program['pendingFunctions'][number], program: Program): Block {
	const { function: irFunction } = source;
	const parameters = irFunction.parameters.map((parameter, index): CValue =>
		({ c: program.createName(parameter.name), representation: target.parameters[index]! }));
	const rest = target.rest && { c: program.createName(irFunction.rest!.variable.name), representation: target.rest };
	const head = functionHeadToC(target, [...parameters, ...rest ? [rest] : []]);
	program.prototypes.push(`${head};`);
	const inner = new Block();
	const variables = irFunction.isRepeated
		// Ein restart setzt sie neu. Geliehene ließen sich nicht abgeben.
		? parameters.map((parameter, index) => isCounted(parameter.representation)
			? addVariable(irFunction.parameters[index]!.name, parameter, parameter.representation, program, inner)
			: parameter)
		: parameters;
	addFunctionBody(irFunction, variables, rest, { kind: 'function', result: target.result }, new Scope(program), inner);
	const block = new Block();
	block.addBlock(`${head} `, inner);
	return block;
}

function addFunctionBody(
	irFunction: IrFunction,
	parameters: readonly CValue[],
	rest: CValue | undefined,
	returnTarget: ReturnTarget,
	scope: Scope,
	block: Block,
): void {
	const { program } = scope;
	irFunction.parameters.forEach((parameter, index) => scope.set(parameter, parameters[index]!));
	if (rest) {
		scope.set(irFunction.rest!.variable, rest);
	}
	const label = program.createName('start');
	if (irFunction.isRepeated) {
		block.add(`${label}:;`);
	}
	const body: Body = { program: program, scope: scope, isTopLevel: false, returnTarget: returnTarget, start: { parameters: parameters, label: label }, ends: new Map() };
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
	addStatement(statement, { program: program, scope: new Scope(program), isTopLevel: true, returnTarget: undefined, start: undefined, ends: new Map() }, inner);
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
	body.scope.set(variable, addVariable(variable.name, value, getRepresentation(variable.type), program, block));
}

function addAssignment({ c, representation }: CValue, value: CValue, block: Block): void {
	if (representation === 'never') {
		return;
	}
	block.add(isCounted(representation)
		? `jul_assign_${representation}(&${c}, ${takeOwnership(value, representation)});`
		: `${c} = ${withRepresentation(value, representation)};`);
}

/** Ist der Wert ein Typ? Auch eine Liste, in der einer steht: [Integer Text] und [§a§ Integer] beschreiben ein Tupel. */
function isTypeDefinition(value: IrExpression): boolean {
	const original = withoutConversions(value);
	return (isTypeOfTypes(original.type) && hasNoEffect(original, isPureCall))
		|| (original.kind === 'list'
			&& original.elements.some(element => element.kind !== 'spread' && isTypeDefinition(element))
			// Was etwas bewirkt, muss trotzdem laufen.
			&& original.elements.every(element => element.kind !== 'spread' && (isTypeDefinition(element) || hasNoEffect(element))));
}

/** Bewirkt die Funktion laut Typ nichts? */
function isPureCall({ callee }: Extract<IrExpression, { kind: 'call'; }>): boolean {
	const { type } = getKnownCallee(callee);
	const calleeType = type && resolveAlias(type);
	return calleeType?.julType === 'function'
		&& calleeType.purity === 'pure';
}

/** Liefert dasselbe wie addStatements. */
function addStatement(statement: IrStatement, body: Body, block: Block): boolean {
	const { program, scope } = body;
	switch (statement.kind) {
		case 'define': {
			const { variable, value } = statement;
			if (isTypeDefinition(value)) {
				// Einen Typ zu definieren hat keine Wirkung. Die meisten braucht nur der Checker.
				program.types.add(variable);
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
			const original = withoutConversions(value);
			const valueC = original.kind === 'function'
				? functionValueToC(original.function, variable, body, block)
				: expressionToC(value, body, block);
			if (valueC.representation === 'never') {
				// Der Wert entsteht nie, das Programm bricht dabei ab.
				return true;
			}
			if (!body.isTopLevel
				&& valueC.owned !== undefined
				&& valueC.representation === getRepresentation(variable.type)) {
				// Der Wert liegt schon in einer Variable, die sonst niemand kennt.
				scope.set(variable, { c: valueC.c, representation: valueC.representation });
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
			addAssignment(scope.get(statement.variable)!, value, block);
			return false;
		}
		case 'compute': {
			const { variable } = statement;
			const target = declareIrVariable(variable, body, block);
			if (body.isTopLevel) {
				program.variables.set(variable, target);
			}
			else {
				scope.set(variable, target);
			}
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
			block.add(`${declarationToC('list', listC)} = ${withRepresentation(scope.get(list)!, 'list')};`);
			const indexC = program.createName(index.name);
			scope.set(index, { c: indexC, representation: 'integer' });
			const inner = new Block();
			const elementRepresentation = getRepresentation(element.type);
			const elementC = program.createName(element.name);
			scope.set(element, { c: elementC, representation: elementRepresentation });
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
			return constantToC(expression.value, program);
		case 'text':
			return textToC(expression.parts, body, block);
		case 'variable': {
			const { variable } = expression;
			if (program.failedVariables.has(variable)) {
				throw new AlreadyReportedError();
			}
			if (program.types.has(variable)) {
				throw new UnsupportedError(`the type '${variable.name}' as a value`);
			}
			const definitions = program.importedFiles.get(variable);
			if (definitions) {
				return dictionaryToC(definitions.map(definition => ({
					kind: 'singleField',
					key: definition.name!,
					value: { kind: 'variable', type: definition.type, variable: definition },
				})), body, block);
			}
			const value = body.scope.get(variable) ?? topLevelFunctionToC(variable, program);
			if (!value) {
				throw new UnsupportedError(`'${variable.name}' inside of its own definition`);
			}
			return value;
		}
		case 'convert': {
			const value = expressionToC(expression.value, body, block);
			const target = getRepresentation(expression.type);
			if (!canChangeRepresentation(value.representation, target)) {
				// Kein Wert hat beide Typen, das Programm kommt hier nicht an: das Ergebnis von findFirst mit einem Prädikat, das nie zutrifft.
				block.add('jul_unreachable();');
				return { c: '', representation: 'never' };
			}
			return convertTo(value, target);
		}
		case 'builtin': {
			const value = builtinValues[expression.name];
			// Ein Wert entsteht bei jeder Verwendung neu, die Variable gibt ihn wieder frei.
			return value
				? addResult(value, program, block)
				: builtinFunctionToC(expression.name, expression.type, program);
		}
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
		case 'unmatched': {
			const value = expressionToC(expression.value, body, block);
			if (getRepresentation(expression.type) === 'never') {
				block.add('jul_unreachable();');
				return { c: '', representation: 'never' };
			}
			return addResult({ c: `jul_no_branch_matched(${withRepresentation(value, 'tagged')})`, representation: 'error' }, program, block);
		}
		case 'function':
			return functionValueToC(expression.function, undefined, body, block);
		case 'fraction':
			return program.getFraction(expression.numerator, expression.denominator);
		case 'regex':
			throw new UnsupportedError('a regex');
		case 'match':
			return matchToC(expression, body, block);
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
		case 'field': {
			const definition = getImportedDefinition(expression, program);
			if (definition !== expression) {
				return withType(expressionToC(definition, body, block), expression.type);
			}
			return withType({
				c: `jul_get_field(${withRepresentation(expressionToC(expression.source, body, block), 'tagged')}, ${program.getTextC(expression.key)})`,
				representation: 'tagged',
			}, expression.type);
		}
		case 'listBuilder':
			throw new Error('a list builder is only the value of its own variable');
		case 'dictionaryType':
		case 'functionType':
		case 'lazyType':
			throw new UnsupportedError('a type as a value');
		case 'import':
			throw new Error('an import is only the value of its own statement');
		case 'native':
			throw new Error('native is only the value of its own statement');
		case 'registerTest':
		case 'registerProperty':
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

export function constantToC(value: undefined | boolean | bigint | number, program: Program): CValue {
	switch (typeof value) {
		case 'undefined':
			return emptyValue;
		case 'boolean':
			return { c: String(value), representation: 'boolean' };
		case 'bigint':
			return integerToC(value, program);
		case 'number':
			// 1f ist derselbe Wert wie 1.
			if (Number.isSafeInteger(value)) {
				return integerToC(BigInt(value), program);
			}
			return { c: floatToC(value), representation: 'float' };
	}
}

/** Die kürzeste Schreibweise, die JS wieder als denselben Wert läse, liest auch C so. */
function floatToC(value: number): string {
	const text = String(value);
	return /[.e]/.test(text)
		? text
		: `${text}.0`;
}

function integerToC(value: bigint, program: Program): CValue {
	if (fitsInto64Bits(value)) {
		return { c: smallIntegerToC(value), representation: 'integer' };
	}
	const c = `jul_tag_large_integer(JUL_LARGE_INTEGER(${program.getLargeInteger(value)}))`;
	return { c: c, representation: 'tagged', owned: c };
}

function fitsInto64Bits(value: bigint): boolean {
	return BigInt.asIntN(64, value) === value;
}

function smallIntegerToC(value: bigint): string {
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
		if (typeof part !== 'string' && !canBePartOfText(part.type)) {
			throw new UnsupportedError('a value other than a Text or a number inside of a text');
		}
		return withRepresentation(typeof part === 'string'
			? textLiteralToC(part, program)
			: expressionToC(part, body, block), 'tagged');
	});
	return addResult({ c: `jul_join_texts((JulValue[]){${partsC.join(', ')}}, ${partsC.length}, NULL)`, representation: 'text' }, program, block);
}

/** Ein Text aus dem Quellcode zählt seine Verweise nicht, er gehört jedem. */
export function textLiteralToC(text: string, program: Program): CValue {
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

/** file/name meint die Definition selbst. Das Dictionary aller Definitionen entsteht nur, wo das Programm es als Ganzes braucht. */
function getImportedDefinition(expression: IrExpression, program: Program): IrExpression {
	if (expression.kind !== 'field') {
		return expression;
	}
	const source = withoutConversions(expression.source);
	const definition = source.kind === 'variable'
		? program.importedFiles.get(source.variable)?.find(({ name }) => name === expression.key)
		: undefined;
	return definition
		? { kind: 'variable', type: definition.type, variable: definition }
		: expression;
}

/** Entsteht der Wert laut Typ nie, auch vor einem Wechsel des Typs? */
function hasNoValue(expression: IrExpression): boolean {
	const { type } = expression;
	return (type !== undefined && !isTypeOfTypes(type) && getRepresentation(type) === 'never')
		|| (expression.kind === 'convert' && hasNoValue(expression.value));
}

function callToC({ type, callee: usedCallee, arguments: args }: Extract<IrExpression, { kind: 'call'; }>, body: Body, block: Block): CValue {
	const { program, scope } = body;
	const callee = getImportedDefinition(usedCallee, program);
	const argumentValues = args.map(argument => argument.kind === 'spread' ? argument.value : argument);
	const neverIndex = argumentValues.findIndex(hasNoValue);
	if (neverIndex >= 0) {
		// Das Programm bricht schon bei diesem Argument ab. Der Aufruf findet nie statt, deshalb dürfen ihm auch Pflichtargumente fehlen.
		if (!hasNoEffect(callee)) {
			expressionToC(callee, body, block);
		}
		argumentValues.slice(0, neverIndex + 1).forEach(value => expressionToC(value, body, block));
		block.add('jul_unreachable();');
		return { c: '', representation: 'never' };
	}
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
		const typeArgumentIndex = typeArgumentIndexes[callee.name];
		const result = builtin(args.map((argument, index) => index === typeArgumentIndex
			? emptyValue
			: expressionToC(argument as IrExpression, body, block)), () => getRepresentation(type));
		const value = result.isBorrowed
			? addBorrowed(result, program, block)
			: addResult(result, program, block);
		return value.representation === 'tagged'
			? withType(value, type)
			: value;
	}
	const target = callee.kind === 'variable' && !scope.get(callee.variable) && !program.failedVariables.has(callee.variable)
		? program.getFunction(callee.variable)
		: undefined;
	if (!target) {
		return withType(callValueToC(expressionToC(callee, body, block), args, body, block), type);
	}
	const { values, rest } = argumentsToC(args, target.parameters.length, target.rest, body, block);
	return addResult(callFunctionToC(target, values, rest), program, block);
}

/** Ein Parameter vom Typ Never bekommt nie einen Wert: Wer ihn erzeugen soll, bricht vorher ab. C kennt dafür keinen Typ. */
function withoutNever<T extends { readonly representation: Representation; }>(parameters: readonly T[]): T[] {
	return parameters.filter(({ representation }) => representation !== 'never');
}

function callFunctionToC(target: CFunction, values: readonly CValue[], rest: CValue | undefined): CValue {
	const parameters = target.parameters.map((representation, index) => ({ representation: representation, value: values[index]! }));
	if (rest) {
		parameters.push({ representation: target.rest!, value: rest });
	}
	const argumentsC = withoutNever(parameters).map(({ representation, value }) => withRepresentation(value, representation));
	return { c: `${target.name}(${argumentsC.join(', ')})`, representation: target.result };
}

/** Der Aufruf einer Funktion, die erst zur Laufzeit feststeht. Argumente und Ergebnis sind immer tagged. */
function callValueToC(callee: CValue, args: readonly IrListElement[], body: Body, block: Block): CValue {
	const { program } = body;
	const calleeC = withRepresentation(callee, 'function');
	if (args.some(({ kind }) => kind === 'spread')) {
		const all = withRepresentation(collectToC(args, body, block), 'tagged');
		return addResult({ c: `jul_call_with(${calleeC}, ${all})`, representation: 'tagged' }, program, block);
	}
	const argumentsC = args.map(argument => withRepresentation(expressionToC(argument as IrExpression, body, block), 'tagged'));
	return addResult({
		c: `jul_call(${calleeC}, ${argumentsC.length}, ${argumentsC.length ? `(JulValue[]){${argumentsC.join(', ')}}` : 'NULL'})`,
		representation: 'tagged',
	}, program, block);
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
	addFunctionBody(irFunction, parameters, restVariable, { kind: 'block', result: result, nameC: target.c, label: label }, body.scope, inner);
	block.addBlock('', inner);
	block.add(`${label}:;`);
	return toTemporary(target);
}

//#region Verzweigung nach dem vollen Typ

/** Die Argumente einer Verzweigung, alle tagged */
interface MatchArguments {
	/** Alle zusammen, wie sie ein Kopf sieht, der die ganze Kollektion beschreibt */
	readonly getCollection: () => string;
	/** Stehen mindestens so viele Argumente der Reihe nach da? */
	readonly hasPositions: (count: number) => string;
	/** index ist 0-basiert. Ein weggelassenes Argument ist Empty. name: So heißt es in einem Dictionary. */
	readonly getSingle: (index: number, name: string) => string;
	/** Was ab start (0-basiert) übrig bleibt, als Liste oder Empty */
	readonly getRest: (start: number, name: string, block: Block) => CValue;
	/** Was die Meldung nennt, wenn kein Zweig passt */
	readonly getUnmatched: () => string;
}

/** Der erste Zweig, dessen Kopf zu den Argumenten passt. Sein Rumpf steht wie bei inlineCallToC an Ort und Stelle. */
function matchToC({ arguments: args, branches }: Extract<IrExpression, { kind: 'match'; }>, body: Body, block: Block): CValue {
	const { program } = body;
	const matchArguments = matchArgumentsToC(args, body, block);
	const result = declareVariable('result', 'tagged', program, block);
	const label = program.createName('end');
	const isComplete = branches.some(branch => {
		if (branch.kind !== 'function') {
			throw new UnsupportedError('a branch that is not a function literal');
		}
		const { function: irFunction, type } = branch;
		// Ein eigener Block: Der Rest entsteht schon für den Test und lebt nur, bis der Zweig entschieden ist.
		const branchBlock = new Block();
		const rest = irFunction.rest && matchArguments.getRest(irFunction.parameters.length, irFunction.rest.variable.name ?? '', branchBlock);
		const testC = headTestToC(irFunction, type, matchArguments, rest, program);
		if (testC === 'false') {
			return false;
		}
		const inner = new Block();
		const parameters = irFunction.parameters.map((parameter, index) => {
			const value: CValue = { c: matchArguments.getSingle(index, getArgumentName(irFunction.runtimeParameters, index)), representation: 'tagged' };
			return addVariable(parameter.name, value, getRepresentation(parameter.type), program, inner);
		});
		const restVariable = rest && addVariable(irFunction.rest!.variable.name, rest, getRepresentation(irFunction.rest!.variable.type), program, inner);
		addFunctionBody(irFunction, parameters, restVariable, { kind: 'block', result: 'tagged', nameC: result.c, label: label }, body.scope, inner);
		branchBlock.addBlock(testC === 'true' ? '' : `if (${testC}) `, inner);
		block.addBlock('', branchBlock);
		return testC === 'true';
	});
	if (!isComplete) {
		const inner = new Block();
		addAssignment(result, addResult({ c: `jul_no_branch_matched(${matchArguments.getUnmatched()})`, representation: 'error' }, program, inner), inner);
		block.addBlock('', inner);
	}
	block.add(`${label}:;`);
	return toTemporary(result);
}

function matchArgumentsToC(args: IrExpression, body: Body, block: Block): MatchArguments {
	const { program } = body;
	const addTagged = (value: CValue): string => {
		const nameC = program.createName('argument');
		addDeclaration(nameC, value, 'tagged', block);
		return nameC;
	};
	if (args.kind !== 'list' || args.elements.some(({ kind }) => kind === 'spread')) {
		// Erst zur Laufzeit steht fest, welche Argumente es gibt.
		const all = addTagged(expressionToC(args, body, block));
		return {
			getCollection: () => all,
			hasPositions: count => `${all}.tag == JUL_TAG_LIST && ${all}.value.list->length >= ${count}`,
			getSingle: (index, name) => `jul_destructure(${all}, ${index + 1}, ${program.getTextC(name)})`,
			getRest: (start, name, restBlock) =>
				addResult({ c: `jul_get_rest_argument(${all}, ${start + 1}, ${program.getTextC(name)})`, representation: 'tagged' }, program, restBlock),
			getUnmatched: () => all,
		};
	}
	const values = args.elements
		.map(element => expressionToC(element as IrExpression, body, block))
		.map(value => ({ c: addTagged(value), representation: 'tagged' }) satisfies CValue);
	// Eine Liste entsteht nur, wenn sie jemand braucht. Sie steht vor allen Zweigen, danach verwendet sie jeder.
	let collection: string | undefined;
	const start = block.lines.length;
	const getCollection = (): string => {
		if (collection === undefined) {
			const listBlock = new Block();
			collection = program.createName('arguments');
			addDeclaration(collection, createListToC(values, program, listBlock), 'tagged', listBlock);
			block.lines.splice(start, 0, ...listBlock.lines);
		}
		return collection;
	};
	return {
		getCollection: getCollection,
		hasPositions: count => String(values.length >= count),
		getSingle: index => (values[index]?.c) ?? withRepresentation(emptyValue, 'tagged'),
		getRest: (restStart, _name, restBlock) => convertTo(values.length > restStart
			? createListToC(values.slice(restStart), program, restBlock)
			: emptyValue, 'tagged'),
		getUnmatched: () => values.length === 1
			? values[0]!.c
			: getCollection(),
	};
}

/** Unter diesem Namen steht das Argument des Parameters in einem Dictionary. */
function getArgumentName(runtimeParameters: IrRuntimeParameters | undefined, index: number): string {
	const parameter = runtimeParameters?.kind === 'parameters'
		? runtimeParameters.single[index]
		: undefined;
	return parameter?.source ?? parameter?.name ?? '';
}

/** Passt der Kopf eines Zweigs zu den Argumenten? Was er verlangt, steht im Typ der Funktion. */
function headTestToC(
	{ runtimeParameters }: IrFunction,
	functionType: IrExpression['type'],
	matchArguments: MatchArguments,
	rest: CValue | undefined,
	program: Program,
): string {
	const headTypes = functionType && getHeadTypes(functionType);
	if (!headTypes || !runtimeParameters) {
		throw new UnsupportedError('a branch without a known type');
	}
	if (headTypes.kind === 'collection') {
		// Bei Any und ohne Argumente braucht niemand die Liste.
		return headTypes.type.julType === 'any'
			? 'true'
			: typeTestToC(headTypes.type, matchArguments.getCollection(), program);
	}
	const { single } = headTypes;
	if (runtimeParameters.kind !== 'parameters') {
		return bothOf(
			matchArguments.hasPositions(single.length),
			allOf(single.map((type, index) => typeTestToC(type, matchArguments.getSingle(index, ''), program))));
	}
	// Ohne eigenen Typ nimmt ein Parameter alles, auch wenn der Checker ihn aus dem Argument genauer kennt.
	return allOf([
		...single.map((type, index) => runtimeParameters.single[index]?.type
			? typeTestToC(type, matchArguments.getSingle(index, getArgumentName(runtimeParameters, index)), program)
			: 'true'),
		...rest
			? [
				anyOf([hasRepresentation(rest, 'empty'), hasRepresentation(rest, 'list')]),
				runtimeParameters.rest?.type ? typeTestToC(headTypes.rest!, rest.c, program) : 'true',
			]
			: [],
	]);
}

//#endregion Verzweigung nach dem vollen Typ

//#region Funktionen als Wert

/**
 * Ein neuer Funktionswert: der Code und Kopien der Variablen ringsum, die er verwendet.
 * ownVariable: So heißt die Funktion in ihrem eigenen Rumpf. Dort ist sie der Wert, der gerade läuft, eine Kopie enthielte sich selbst.
 */
function functionValueToC(irFunction: IrFunction, ownVariable: IrVariable | undefined, { program, scope: outer }: Body, block: Block): CValue {
	const nameC = program.createName(ownVariable?.name ?? irFunction.receiverName ?? 'function');
	const scope = new Scope(program, outer);
	if (ownVariable) {
		scope.set(ownVariable, { c: 'self', representation: 'function' });
	}
	const start = new Block();
	const { parameters, rest } = parametersToC(
		irFunction.parameters.map(({ name, type }) => ({ name: name, representation: getRepresentation(type) })),
		irFunction.rest && { name: irFunction.rest.variable.name, representation: getRepresentation(irFunction.rest.variable.type) },
		irFunction.isRepeated,
		program,
		start);
	const inner = new Block();
	addFunctionBody(irFunction, parameters, rest, { kind: 'function', result: 'tagged' }, scope, inner);
	// Welche Kopien er braucht, steht erst nach dem Rumpf fest.
	const { captures } = scope;
	const whole = new Block();
	captures.forEach(({ target }, index) => addDeclaration(target.c, { c: `self->captures[${index}]`, representation: 'tagged' }, target.representation, whole));
	whole.lines.push(...start.lines, ...inner.lines);
	program.addFunctionBlock(nameC, whole);
	const capturesC = captures.map(({ source }) => takeOwnership(source, 'tagged'));
	return addResult({
		c: `jul_create_function(${nameC}, ${capturesC.length}, ${capturesC.length ? `(JulValue[]){${capturesC.join(', ')}}` : 'NULL'})`,
		representation: 'function',
	}, program, block);
}

interface CParameter {
	readonly name: string | undefined;
	readonly representation: Representation;
}

/** Die Parameter im Rumpf eines Funktionswerts. isOwned: mit eigenem Verweis, weil ein restart sie neu setzt */
function parametersToC(
	parameters: readonly CParameter[],
	rest: CParameter | undefined,
	isOwned: boolean,
	program: Program,
	block: Block,
): { readonly parameters: readonly CValue[]; readonly rest: CValue | undefined; } {
	return {
		parameters: parameters.map(({ name, representation }, index) => {
			const value: CValue = { c: `jul_get_argument(count, arguments, ${index})`, representation: 'tagged' };
			if (isOwned && isCounted(representation)) {
				return addVariable(name, value, representation, program, block);
			}
			const nameC = program.createName(name);
			addDeclaration(nameC, value, representation, block);
			return { c: nameC, representation: representation };
		}),
		rest: rest && convertTo(
			addResult({ c: `jul_get_rest(count, arguments, ${parameters.length})`, representation: 'tagged' }, program, block),
			rest.representation),
	};
}

/** Der Wert einer Funktion, die sonst direkt aufgerufen wird. undefined: variable ist keine Funktion auf oberster Ebene. */
function topLevelFunctionToC(variable: IrVariable, program: Program): CValue | undefined {
	const target = program.getFunction(variable);
	return target && program.getFunctionValue(program.getDefinition(variable), variable.name, block => {
		const { parameters, rest } = parametersToC(
			target.parameters.map(representation => ({ name: 'argument', representation: representation })),
			target.rest && { name: 'rest', representation: target.rest },
			false,
			program,
			block);
		addReturn(callFunctionToC(target, parameters, rest), program, block);
	});
}

/** Der Wert einer Funktion der core-lib. Ihr Typ legt fest, wie sie ihre Argumente bekommt. */
function builtinFunctionToC(name: string, type: IrExpression['type'], program: Program): CValue {
	const builtin = builtins[name];
	const parameterTypes = type && getFixedArgumentTypes(type);
	if (!builtin || !parameterTypes) {
		throw new UnsupportedError(`the core library value '${name}'`);
	}
	const representations = parameterTypes.map(getRepresentation);
	return program.getFunctionValue(name, name, block => {
		const { parameters } = parametersToC(
			representations.map(representation => ({ name: 'argument', representation: representation })),
			undefined,
			false,
			program,
			block);
		// Jeder Aufruf kann einen anderen Typ haben, hier gilt der allgemeinste.
		const result = builtin(parameters, () => 'tagged');
		if (result.isBorrowed) {
			block.add(`return ${takeOwnership(result, 'tagged')};`);
		}
		else {
			addReturn(result, program, block);
		}
	});
}

/** Gibt das Ergebnis eines Aufrufs zurück, das schon dem Aufrufer gehört. */
function addReturn(call: CValue, program: Program, block: Block): void {
	const result = addResult(call, program, block);
	block.add(result.representation === 'never'
		? 'jul_unreachable();'
		: `return ${takeOwnership(result, 'tagged')};`);
}

//#endregion Funktionen als Wert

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
			return valueKindsTestToC(test.kinds, test.otherKinds, value);
		case 'literal':
			return literalTestToC(test.value, value, program);
		case 'literals':
			return anyOf(test.values.map(literal => literalTestToC(literal, value, program)));
		case 'bound': {
			const { family, relation, value: bound } = test;
			if (!['tagged', 'integer', 'float'].includes(value.representation)) {
				return 'false';
			}
			const compareC = boundTestToC(family, relation, bound as bigint | number, value, program);
			return test.guarded
				? bothOf(valueKindsTestToC(family === 'integer' ? numberKinds : ['number'], [], value), compareC)
				: compareC;
		}
		case 'not':
			return not(testToC(test.test, value, program));
		case 'field': {
			const field: CValue = { c: `jul_get_field(${withRepresentation(value, 'tagged')}, ${program.getTextC(test.name)})`, representation: 'tagged' };
			return anyOf(test.values.map(literal => literalTestToC(literal, field, program)));
		}
	}
}

/** Der Wert ist eine Zahl aus family. */
function boundTestToC(family: 'integer' | 'float', relation: 'greater' | 'less', bound: bigint | number, value: CValue, program: Program): string {
	const operator = relation === 'greater' ? '>' : '<';
	const boundValue = constantToC(bound, program);
	return family === 'integer'
		? integerOrderToC(value, operator, boundValue)
		: `${withRepresentation(value, family)} ${operator} ${withRepresentation(boundValue, family)}`;
}

/** otherKinds: Sonst ist der Wert von einer dieser Arten. */
function valueKindsTestToC(kinds: readonly ValueKind[], otherKinds: readonly ValueKind[], value: CValue): string {
	const tests = kinds.filter(kind => !numberKinds.includes(kind)).map(kind => {
		switch (kind) {
			case 'empty':
			case 'boolean':
			case 'fraction':
			case 'text':
			case 'list':
			case 'dictionary':
			case 'function':
			case 'stream':
			case 'error':
				return hasRepresentation(value, kind);
			default:
				// Einen solchen Wert kann das Programm nicht erzeugen.
				return 'false';
		}
	});
	if (kinds.some(kind => numberKinds.includes(kind))) {
		tests.push(numberTestToC(kinds, otherKinds, value));
	}
	return anyOf(tests);
}

function numberTestToC(kinds: readonly ValueKind[], otherKinds: readonly ValueKind[], value: CValue): string {
	const { representation } = value;
	if (!['tagged', 'integer', 'float'].includes(representation)) {
		return 'false';
	}
	if (!otherKinds.some(kind => numberKinds.includes(kind))) {
		return representation === 'tagged'
			? `jul_is_number(${value.c})`
			: 'true';
	}
	return `${kinds.includes('number') ? 'jul_is_float' : 'jul_is_large_integer'}(${withRepresentation(value, 'tagged')})`;
}

function literalTestToC(literal: LiteralValue | undefined, value: CValue, program: Program): string {
	const constant = typeof literal === 'string'
		? textLiteralToC(literal, program)
		: constantToC(literal, program);
	if (constant.representation === 'tagged') {
		// Ein Integer, der nicht in 64 Bit passt
		return value.representation === 'tagged'
			? `jul_values_equal(${value.c}, ${constant.c})`
			: 'false';
	}
	const representation = constant.representation as UntaggedRepresentation;
	if (representation === 'integer' && value.representation === 'float') {
		// Eine größere ganze Zahl ist entweder ein Float oder ein Integer.
		return Number.isSafeInteger(Number(literal))
			? `${value.c} == ${Number(literal)}.0`
			: 'false';
	}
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
				: [first, second].map(test => test.includes(' || ') ? `(${test})` : test).join(' && ');
}

function allOf(tests: readonly string[]): string {
	return tests.reduce(bothOf, 'true');
}

function not(test: string): string {
	return test === 'false'
		? 'true'
		: test === 'true'
			? 'false'
			: `!(${test})`;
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
			: `${value.c}.value.${representation === 'float' ? 'floating' : representation}`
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

//#region Test gegen einen Typ

/**
 * Erfüllt ein beliebiger Wert (tagged) den Typ? Anders als bei testToC ist über ihn nichts bekannt. Entspricht _isOfType in runtime.ts,
 * nur dass der Typ hier beim Übersetzen feststeht. valueC darf mehrmals dastehen.
 */
function typeTestToC(rawType: CompileTimeType, valueC: string, program: Program): string {
	const type = resolveAlias(rawType);
	const value: CValue = { c: valueC, representation: 'tagged' };
	const callTest = (addBody: (block: Block) => void): string => `${program.getTypeTest(type, addBody)}(${valueC})`;
	switch (type.julType) {
		case 'any':
			return 'true';
		case 'never':
		// Einen solchen Wert kann das Programm nicht erzeugen.
		case 'date':
		case 'blob':
		case 'regex':
			return 'false';
		case 'empty':
		case 'boolean':
		case 'text':
		case 'error':
		case 'fraction':
		// Die Signatur einer Funktion und den Werttyp eines Streams kennt die Laufzeit nicht.
		case 'function':
		case 'stream':
			return hasRepresentation(value, type.julType);
		case 'integer':
			return `jul_is_integer(${valueC})`;
		case 'float':
			return `jul_is_float(${valueC})`;
		case 'decimal':
			return `jul_is_decimal(${valueC})`;
		case 'booleanLiteral':
		case 'integerLiteral':
		case 'floatLiteral':
		case 'textLiteral':
			return literalTestToC(type.value, value, program);
		case 'fractionLiteral':
			return `jul_values_equal(${valueC}, ${withRepresentation(program.getFraction(type.numerator, type.denominator), 'tagged')})`;
		case 'bound': {
			const bound = resolveAlias(type.Value);
			if (bound.julType !== 'integerLiteral' && bound.julType !== 'floatLiteral') {
				throw new UnsupportedError('a branch with a bound that is only known at runtime');
			}
			return bothOf(
				type.Family === 'integer' ? `jul_is_integer(${valueC})` : `jul_is_float(${valueC})`,
				boundTestToC(type.Family, type.Relation, bound.value, value, program));
		}
		case 'or':
			return anyOf(type.ChoiceTypes.map(choice => typeTestToC(choice, valueC, program)));
		case 'and':
			return allOf(type.ChoiceTypes.map(choice => typeTestToC(choice, valueC, program)));
		case 'not':
			return not(typeTestToC(type.SourceType, valueC, program));
		case 'list':
			return resolveAlias(type.ElementType).julType === 'any'
				? hasRepresentation(value, 'list')
				: callTest(block => {
					addReturnUnless('value.tag == JUL_TAG_LIST', block);
					addElementsTest(type.ElementType, 'value.value.list->length', 'value.value.list->elements', program, block);
				});
		case 'dictionary':
			return resolveAlias(type.ElementType).julType === 'any'
				? hasRepresentation(value, 'dictionary')
				: callTest(block => {
					addReturnUnless('value.tag == JUL_TAG_DICTIONARY', block);
					addElementsTest(type.ElementType, 'value.value.dictionary->shape->length', 'value.value.dictionary->values', program, block);
				});
		case 'tuple':
			return callTest(block => {
				addReturnUnless(`value.tag == JUL_TAG_LIST && value.value.list->length == ${type.ElementTypes.length}`, block);
				type.ElementTypes.forEach((elementType, index) =>
					addReturnUnless(typeTestToC(elementType, `value.value.list->elements[${index}]`, program), block));
				block.add('return true;');
			});
		case 'dictionaryLiteral':
			return callTest(block => {
				addReturnUnless('value.tag == JUL_TAG_DICTIONARY', block);
				block.add('int64_t count = 0;');
				Object.entries(type.Fields).forEach(([name, { type: fieldType, optional }]) => {
					const fieldC = program.createName('field');
					block.add(`const JulValue *${fieldC} = jul_find_field(value, ${program.getTextC(name)});`);
					if (!optional) {
						addReturnUnless(fieldC, block);
					}
					const inner = new Block();
					addReturnUnless(typeTestToC(fieldType, `(*${fieldC})`, program), inner);
					inner.add('count++;');
					block.addBlock(optional ? `if (${fieldC}) ` : '', inner);
				});
				// Ein Record-Typ ist geschlossen: Ein weiteres Feld passt nicht.
				block.add('return count == value.value.dictionary->shape->length;');
			});
		case 'predicate':
			throw new UnsupportedError('a function as a type in a branch');
		default:
			throw new UnsupportedError('a branch with a type that is only known at runtime');
	}
}

function addElementsTest(elementType: CompileTimeType, lengthC: string, elementsC: string, program: Program, block: Block): void {
	const inner = new Block();
	addReturnUnless(typeTestToC(elementType, `${elementsC}[index]`, program), inner);
	block.addBlock(`for (int64_t index = 0; index < ${lengthC}; index++) `, inner);
	block.add('return true;');
}

function addReturnUnless(testC: string, block: Block): void {
	if (testC !== 'true') {
		const inner = new Block();
		inner.add('return false;');
		block.addBlock(`if (${not(testC)}) `, inner);
	}
}

//#endregion Test gegen einen Typ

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
function addBorrowed(value: CValue, program: Program, block: Block): CValue {
	const { representation } = value;
	const nameC = program.createName('part');
	addDeclaration(nameC, value, representation, block);
	return { c: nameC, representation: representation };
}

/** Eine Variable, die ihren Wert nur leiht */
function addDeclaration(nameC: string, value: CValue, representation: Representation, block: Block): void {
	if (representation !== 'never') {
		block.add(`${declarationToC(representation, nameC)} = ${withRepresentation(value, representation)};`);
	}
}

//#endregion Variablen in C
