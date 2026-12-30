import { type BranchTest, getBranchDispatch } from '../checker/branch-dispatch.js';
import { type CheckResult, getCalledParameterNames, getTypeInfo } from '../checker/check-result.js';
import { getErasedType, resolveAlias, typesOverlap, upperBoundsFit } from '../checker/type-algebra.js';
import { getAssertCallArguments, getCheckedEscapableName, getJunction, getTestCallArguments, julHasDefaultExport } from '../parser/parser-utils.js';
import { getPathFromImport, isImportFunction, isImportFunctionCall, isNamedFunction, isNativeDefinition } from '../parser/parser.js';
import * as runtime from '../runtime/runtime.js';
import {
	builtinAny,
	builtinBoolean,
	builtinEmpty,
	builtinError,
	builtinNever,
	createCompileTimeFunctionType,
	createCompileTimeListType,
	createCompileTimeTypeOfType,
	createParametersType,
	discardName,
	forEachChild,
	type CompileTimeType,
	type ParseBranching,
	type ParseDestructuringDefinition,
	type ParseDictionaryLiteral,
	type ParseExpression,
	type ParseFunctionCall,
	type ParseFunctionLiteral,
	type ParseListLiteral,
	type ParseListValue,
	type ParseParameterField,
	type ParseParameterFields,
	type ParseReference,
	type ParseSingleDefinition,
	type ParseTextLiteral,
	type ParseValueExpression,
	type PositionedExpression,
} from '../syntax-tree.js';
import { type AssertValues, getAssertValues } from './assert-values.js';
import { classifyCopySource, copyingBuiltinNames } from './copy-sites.js';
import type {
	IrDestructuringField,
	IrExpression,
	IrField,
	IrFoldedFunction,
	IrFunction,
	IrListElement,
	IrModule,
	IrPosition,
	IrRuntimeParameter,
	IrRuntimeParameters,
	IrSpread,
	IrStatement,
	IrTypeField,
	IrVariable,
} from './ir.js';
import { hasNoEffect } from './ir-util.js';
import { replaceTailCalls } from './tail-calls.js';
import { anyValueType, getBuiltListType, getCommonElementType, positionType } from './value-types.js';

/**
 * Senkt den geprüften Syntaxbaum einer Datei in die Zwischendarstellung (ir.ts) ab. Wirft auch bei fehlerhaftem
 * Code nicht, eine Lücke wird missing.
 */

export interface LoweringOptions {
	/** Der Quelltext der Datei, wenn assert geprüft wird: Die Meldung zeigt Ausdrücke daraus. Ohne fällt assert samt Argumenten weg. */
	assertSource?: string;
	/** Für jul test --coverage: Jedes Funktionsliteral zählt, wie oft es läuft. */
	coverage?: boolean;
	measurements?: readonly Measurement[];
}

export type Measurement = Extract<IrExpression, { kind: 'measured'; }>['measurement'];

/** Was beim Absenken einer Datei gleich bleibt */
interface FileContext {
	readonly checkResult: CheckResult;
	/** false mitten in der Prüfung: Typen können fehlen, nichts darf sich auf sie verlassen. */
	readonly isChecked: boolean;
	/** Der Quelltext in Zeilen, siehe LoweringOptions.assertSource */
	readonly assertRows: readonly string[] | undefined;
	/** Mit Coverage die bisher vergebenen Zähler */
	readonly counterIds: Set<number> | undefined;
	readonly measurements: readonly Measurement[];
}

/** Die Stelle, an der ein Ausdruck steht */
interface Place {
	readonly file: FileContext;
	readonly scope: Scope;
	/** Die Anweisung, zu der der Ausdruck gehört */
	readonly position: IrPosition;
	/**
	 * Nimmt auf, was vor dem Ausdruck laufen muss. undefined, wo keine Anweisung davor stehen kann: auf oberster Ebene
	 * der Datei, damit eine Definition dort eine Konstante bleibt, und wo der Ausdruck erst später ausgewertet wird. Was
	 * Anweisungen braucht, wird dort eine Funktion, die sofort aufgerufen wird.
	 */
	readonly statements: IrStatement[] | undefined;
	/** In der Bedingung eines assert: was sie sich merkt */
	readonly assertValues?: AssertValues;
}

/** Eine Stelle, die Anweisungen aufnimmt */
interface StatementPlace extends Place {
	readonly statements: IrStatement[];
}

export function lowerModule(checkResult: CheckResult, expressions: readonly ParseExpression[], options: LoweringOptions): IrModule {
	const file: FileContext = {
		checkResult: checkResult,
		isChecked: true,
		assertRows: options.assertSource?.split('\n'),
		counterIds: options.coverage
			? new Set()
			: undefined,
		measurements: options.measurements ?? [],
	};
	const scope = new Scope();
	defineVariables(expressions, scope, file);
	const lastExpression = julHasDefaultExport([...expressions])
		? expressions.at(-1)
		: undefined;
	const createPlace = (expression: ParseExpression): Place => ({ file: file, scope: scope, position: expression, statements: undefined });
	const statements = expressions.filter(expression => expression !== lastExpression);
	return {
		filePath: checkResult.filePath,
		statements: [
			// Andere Dateien laufen vor dieser.
			...statements.filter(isImportStatement).flatMap(statement => lowerImport(statement, createPlace(statement))),
			...statements.filter(statement => !isImportStatement(statement)).flatMap(statement => lowerStatement(statement, createPlace(statement))),
		],
		value: lastExpression && { position: lastExpression, expression: lowerExpression(lastExpression, createPlace(lastExpression)) },
		exports: expressions.flatMap(expression =>
			expression.type === 'definition' && bindsName(expression)
				? [scope.find(expression.name.name)!]
				: []),
		counterIds: file.counterIds && [...file.counterIds],
	};
}

/**
 * Für das Falten konstanter Aufrufe, mitten in der Prüfung. Ohne Endrekursion: Jeder Aufruf zählt gegen das Budget, eine
 * Schleife liefe endlos.
 */
export function lowerFoldedFunction(checkResult: CheckResult, literal: ParseFunctionLiteral): IrFoldedFunction {
	const file: FileContext = { checkResult: checkResult, isChecked: false, assertRows: undefined, counterIds: undefined, measurements: [] };
	const scope = new Scope();
	const { parent } = literal;
	const variable = parent?.type === 'definition' && parent.value === literal
		? scope.define(parent.name.name, undefined)
		: createVariable('folded', undefined);
	return {
		variable: variable,
		function: lowerFunction(literal, { file: file, scope: scope, position: literal, statements: undefined }, true),
	};
}

/** Der Typ eines Ausdrucks, undefined auch mitten in der Prüfung */
function getType(expression: PositionedExpression, { checkResult, isChecked }: FileContext): CompileTimeType | undefined {
	return isChecked
		? getTypeInfo(checkResult, expression)?.type
		: undefined;
}

//#region Namen

/** Die Namen einer Datei oder einer Funktion. JUL-Namen verdecken einander nur in fehlerhaftem Code. */
class Scope {
	private readonly variables = new Map<string, IrVariable>();

	constructor(private readonly parent?: Scope) { }

	define(name: string, type: CompileTimeType | undefined): IrVariable {
		const variable: IrVariable = { name: name, isGenerated: !!this.find(name), type: type };
		this.variables.set(name, variable);
		return variable;
	}

	find(name: string): IrVariable | undefined {
		return this.variables.get(name) ?? this.parent?.find(name);
	}
}

/** purpose sagt, wozu die Variable dient, und steht im Namen, den das Backend vergibt. */
function createVariable(purpose: string, type: CompileTimeType | undefined): IrVariable {
	return { name: purpose, isGenerated: true, type: type };
}

/** Vorab, weil eine Funktion auch nennen darf, was nach ihr definiert ist */
function defineVariables(expressions: readonly ParseExpression[], scope: Scope, file: FileContext): void {
	for (const expression of expressions) {
		if (expression.type === 'definition' && bindsName(expression)) {
			scope.define(expression.name.name, getType(expression, file));
		}
		if (expression.type === 'destructuring') {
			expression.fields.fields.filter(bindsName).forEach(field => scope.define(field.name.name, getType(field, file)));
		}
	}
}

/** _ bindet nichts, ein schon definierter Name (JUL3200) gilt nicht noch einmal. */
function bindsName(definition: { name: { name: string; }; repeatsName?: true; }): boolean {
	return definition.name.name !== discardName
		&& !definition.repeatsName;
}

//#endregion Namen

//#region Anweisungen

/** Eine Anweisung, deren Wert niemand braucht. place ist nur für diese Anweisung da. */
function lowerStatement(expression: ParseExpression, place: Place): IrStatement[] {
	const createStatement = (): IrStatement[] => {
		switch (expression.type) {
			case 'definition':
				return lowerDefinition(expression, place);
			case 'destructuring':
				return lowerDestructuring(expression, place);
			default:
				return isRemovedAssert(expression, place.file)
					? []
					: [{ kind: 'evaluate', position: place.position, value: lowerExpression(expression, place) }];
		}
	};
	// Erst absenken, dann lesen, was davor gehört.
	const statement = createStatement();
	return [...place.statements ?? [], ...statement];
}

function lowerDefinition(definition: ParseSingleDefinition, place: Place): IrStatement[] {
	if (definition.repeatsName) {
		return [];
	}
	const { position, statements } = place;
	const { value, name } = definition;
	if (!bindsName(definition)) {
		return [{ kind: 'evaluate', position: position, value: value ? lowerExpression(value, place) : missing }];
	}
	const variable = place.scope.find(name.name)!;
	if (isNativeDefinition(definition)) {
		return [{ kind: 'define', position: position, variable: variable, value: { kind: 'native', type: getType(definition.value, place.file), name: name.name } }];
	}
	const compound = value && statements && getCompound(value, place);
	if (compound) {
		const inputs = lowerOperands(compound.inputs, place);
		const body: IrStatement[] = [];
		compound.lower(inputs, { ...place, statements: body }, { kind: 'assign', variable: variable, isFinal: true });
		return [{ kind: 'compute', position: position, variable: variable, body: body }];
	}
	const loweredValue = value
		? lowerExpression(value, place)
		: missing;
	return [{
		kind: 'define',
		position: position,
		variable: variable,
		value: loweredValue.kind === 'function' && place.file.isChecked
			? { ...loweredValue, function: replaceTailCalls(loweredValue.function, variable) }
			: loweredValue,
	}];
}

function lowerDestructuring(destructuring: ParseDestructuringDefinition, place: Place): IrStatement[] {
	const { position, scope } = place;
	const { value } = destructuring;
	const fields = destructuring.fields.fields.flatMap((field, index): IrDestructuringField[] =>
		bindsName(field)
			? [{ variable: scope.find(field.name.name)!, index: index, key: field.source?.name ?? field.name.name }]
			: []);
	return value
		? [{ kind: 'destructure', position: position, value: lowerExpression(value, place), fields: fields }]
		: fields.map(field => ({ kind: 'define', position: position, variable: field.variable, value: missing }));
}

//#region Import

type ImportStatement = (ParseSingleDefinition | ParseDestructuringDefinition) & { value: ParseFunctionCall; };

/** Nur auf oberster Ebene. Anderswo ist import ein Fehler (JUL3140), und die Datei ist nicht geladen. */
function isImportStatement(expression: ParseExpression): expression is ImportStatement {
	return (expression.type === 'definition' || expression.type === 'destructuring')
		&& !!expression.value
		&& isImportFunctionCall(expression.value);
}

function lowerImport(statement: ImportStatement, { file, scope, position }: Place): IrStatement[] {
	const { path } = getPathFromImport(statement.value, '');
	const moduleType = getType(statement.value, file);
	const createImport = (type: CompileTimeType | undefined, exportName: string | undefined): IrExpression => path === undefined
		? missing
		: { kind: 'import', type: type, path: path, exportName: exportName };
	if (statement.type === 'definition') {
		const value = createImport(moduleType, undefined);
		if (statement.repeatsName) {
			return [];
		}
		return [bindsName(statement)
			? { kind: 'define', position: position, variable: scope.find(statement.name.name)!, value: value }
			: { kind: 'evaluate', position: position, value: value }];
	}
	const resolvedType = moduleType && resolveAlias(moduleType);
	return statement.fields.fields.filter(bindsName).map(field => {
		const exportName = field.source?.name ?? field.name.name;
		const type = resolvedType?.julType === 'dictionaryLiteral'
			? resolvedType.FieldTypes[exportName]
			: undefined;
		return {
			kind: 'define',
			position: position,
			variable: scope.find(field.name.name)!,
			value: createImport(type ?? builtinAny, exportName),
		};
	});
}

//#endregion Import

/**
 * Der Rumpf einer Funktion oder eines Zweigs: Der letzte Ausdruck ist sein Ergebnis und geht an den Ausgang. counterId
 * zählt die Durchläufe eines Funktionsliterals, das keine eigene Funktion wird.
 */
function lowerBody(expressions: readonly ParseExpression[], scope: Scope, file: FileContext, exit: Exit, counterId?: number): IrStatement[] {
	defineVariables(expressions, scope, file);
	const statements = expressions.flatMap((expression, index) => {
		const place: StatementPlace = { file: file, scope: scope, position: expression, statements: [] };
		if (index < expressions.length - 1) {
			return lowerStatement(expression, place);
		}
		lowerResult(expression, place, exit);
		return place.statements;
	});
	const [first] = expressions;
	return first && counterId !== undefined
		? [{ kind: 'count', position: first, counterId: counterId }, ...statements]
		: statements;
}

/** undefined ohne Coverage */
function createCounter({ id }: ParseFunctionLiteral, { counterIds }: FileContext): number | undefined {
	if (!counterIds
		|| id === undefined) {
		return undefined;
	}
	counterIds.add(id);
	return id;
}

function lowerResult(expression: ParseExpression, place: StatementPlace, exit: Exit): void {
	const { scope, statements } = place;
	switch (expression.type) {
		case 'definition': {
			// Ein Fehler, wenn der Name nichts bindet (JUL3206)
			const variable = expression.name.name === discardName
				? undefined
				: scope.find(expression.name.name);
			statements.push(...lowerDefinition(expression, place));
			pushExit(exit, variable ? readVariable(variable) : missing, place);
			return;
		}
		case 'destructuring':
			// Kein Wert (JUL3207)
			statements.push(...lowerDestructuring(expression, place));
			pushExit(exit, missing, place);
			return;
		default: {
			const compound = getCompound(expression, place);
			// Eine Schleife im Callback einer Schleife legt ihr Ergebnis in eine Variable: next gilt der innersten.
			if (compound && !(compound.isLoop && exit.kind === 'step')) {
				compound.lower(lowerOperands(compound.inputs, place), place, exit);
				return;
			}
			pushExit(exit, lowerExpression(expression, place), place);
			return;
		}
	}
}

/** Ein assert ohne Prüfung. Sein Wert ist Empty. */
function isRemovedAssert(expression: ParseExpression, { assertRows }: FileContext): boolean {
	return !assertRows
		&& expression.type === 'functionCall'
		&& !!expression.functionExpression
		&& isNamedFunction(expression.functionExpression, 'assert');
}

//#endregion Anweisungen

//#region Ausgänge

/**
 * Wohin das Ergebnis eines Rumpfs geht. isFinal: Danach endet der umgebende Rumpf ohnehin, sonst verlässt ihn eine
 * eigene Anweisung.
 */
type Exit =
	| { readonly kind: 'return'; }
	/** In die Variable des umgebenden compute */
	| { readonly kind: 'assign'; readonly variable: IrVariable; readonly isFinal: boolean; }
	/** Das Ergebnis des Callbacks einer Listenschleife für ein Element */
	| { readonly kind: 'step'; readonly pushStep: (result: IrExpression, place: StatementPlace) => void; readonly isFinal: boolean; };

function pushExit(exit: Exit, value: IrExpression, place: StatementPlace): void {
	const { statements, position } = place;
	switch (exit.kind) {
		case 'return':
			statements.push({ kind: 'return', position: position, value: value });
			return;
		case 'assign':
			statements.push({ kind: 'assign', position: position, variable: exit.variable, value: value });
			if (!exit.isFinal) {
				statements.push({ kind: 'leave', position: position, variable: exit.variable });
			}
			return;
		case 'step':
			exit.pushStep(value, place);
			if (!exit.isFinal) {
				statements.push({ kind: 'next', position: position });
			}
			return;
	}
}

function toNonFinal(exit: Exit): Exit {
	return exit.kind === 'return'
		? exit
		: { ...exit, isFinal: false };
}

/** `if (condition) { … }`, der Rumpf gibt value an den Ausgang. */
function pushConditionalExit(condition: IrExpression, exit: Exit, value: IrExpression, place: StatementPlace): void {
	const body: IrStatement[] = [];
	pushExit(toNonFinal(exit), value, { ...place, statements: body });
	place.statements.push({ kind: 'if', position: place.position, condition: condition, body: body });
}

//#endregion Ausgänge

//#region Ausdrücke aus Anweisungen

/** Ein Ausdruck, der als Anweisungen entsteht: eine Verzweigung oder eine Listenschleife */
interface Compound {
	readonly isLoop: boolean;
	/** Was vorher ausgewertet wird */
	readonly inputs: readonly ParseExpression[];
	readonly receiverName: string;
	/** Jeder Weg durch die Anweisungen endet am Ausgang. inputs sind die Werte zu inputs oben. */
	readonly lower: (inputs: readonly IrExpression[], place: StatementPlace, exit: Exit) => void;
}

function getCompound(expression: ParseExpression, { file, assertValues }: Place): Compound | undefined {
	switch (expression.type) {
		case 'branching':
			return getBranchingCompound(expression, file);
		case 'functionCall':
			return getListLoop(expression, file, assertValues);
		default:
			return undefined;
	}
}

/** Mitten in einem Ausdruck: Die Anweisungen stehen davor, außer es sind nur Tests und Werte (conditional). */
function lowerCompound(compound: Compound, type: CompileTimeType | undefined, place: Place): IrExpression {
	const { statements } = place;
	if (!statements) {
		const body: IrStatement[] = [];
		const bodyPlace: StatementPlace = { ...place, statements: body };
		compound.lower(lowerOperands(compound.inputs, bodyPlace), bodyPlace, { kind: 'return' });
		return getExitValue(body, type) ?? createImmediateCall(body, compound.receiverName, type);
	}
	const inputs = lowerOperands(compound.inputs, place);
	const variable = createVariable('result', type);
	const body: IrStatement[] = [];
	compound.lower(inputs, { ...place, statements: body }, { kind: 'assign', variable: variable, isFinal: true });
	// Nur Variablen des Compilers dürfen aus dem Block heraus. Der Name einer anderen könnte sich dort wiederholen.
	const testsStart = body.findIndex(statement => !(statement.kind === 'define' && statement.variable.isGenerated));
	const value = getExitValue(body.slice(testsStart), type);
	if (value) {
		statements.push(...body.slice(0, testsStart));
		return value;
	}
	statements.push({ kind: 'compute', position: place.position, variable: variable, body: body });
	return readVariable(variable);
}

/** Der Wert, den die Anweisungen an ihren Ausgang geben, wenn sie sonst nur testen */
function getExitValue(statements: readonly IrStatement[], type: CompileTimeType | undefined): IrExpression | undefined {
	const [first, ...rest] = statements;
	switch (first?.kind) {
		case 'return':
		case 'assign':
			return first.value;
		case 'if': {
			const thenValue = getExitValue(first.body, type);
			const elseValue = thenValue && getExitValue(rest, type);
			return elseValue && { kind: 'conditional', type: type, condition: first.condition, then: thenValue, else: elseValue };
		}
		default:
			return undefined;
	}
}

/** Eine Funktion mit diesem Rumpf, sofort aufgerufen */
function createImmediateCall(body: readonly IrStatement[], receiverName: string, type: CompileTimeType | undefined): IrExpression {
	return {
		kind: 'call',
		type: type,
		callee: {
			kind: 'function',
			type: type && createCompileTimeFunctionType(createParametersType([]), type, 'unknown'),
			function: { parameters: [], body: body, receiverName: receiverName, isRepeated: false },
		},
		arguments: [],
	};
}

/**
 * Senkt Operanden ab, die der Reihe nach ausgewertet werden. Braucht einer Anweisungen, laufen die davor schon vorher und
 * stehen in Variablen. Ohne Ausdruck bleibt eine Lücke.
 */
function lowerOperands(operands: readonly (ParseExpression | undefined)[], place: Place): IrExpression[] {
	const { statements } = place;
	const values: IrExpression[] = [];
	for (const operand of operands) {
		const { value, statements: ownStatements } = lowerSeparately(operand, place);
		if (statements && ownStatements.length) {
			values.forEach((earlier, index) => values[index] = evaluateNow(earlier, { ...place, statements: statements }));
			statements.push(...ownStatements);
		}
		values.push(value);
	}
	return values;
}

/** Was vor dem Ausdruck laufen muss, kommt nicht an die Stelle, sondern ins Ergebnis. */
function lowerSeparately(expression: ParseExpression | undefined, place: Place): { value: IrExpression; statements: readonly IrStatement[]; } {
	const statements: IrStatement[] = [];
	const value = expression
		? lowerExpression(expression, { ...place, statements: place.statements && statements })
		: missing;
	return { value: value, statements: statements };
}

/** Der Wert, ausgewertet vor den Anweisungen, die noch folgen */
function evaluateNow(value: IrExpression, place: StatementPlace): IrExpression {
	return hasNoEffect(value)
		? value
		: defineVariable('value', value, place);
}

function defineVariable(purpose: string, value: IrExpression, { statements, position }: StatementPlace): VariableExpression {
	const variable = createVariable(purpose, value.type);
	statements.push({ kind: 'define', position: position, variable: variable, value: value });
	return readVariable(variable);
}

function readVariable(variable: IrVariable): VariableExpression {
	return { kind: 'variable', type: variable.type, variable: variable };
}

type VariableExpression = Extract<IrExpression, { kind: 'variable'; }>;

//#endregion Ausdrücke aus Anweisungen

//#region Verzweigung

/** undefined ohne billigen Test je Zweig, dann entscheidet die Laufzeit (match). */
function getBranchingCompound(branching: ParseBranching, file: FileContext): Compound | undefined {
	const dispatch = file.isChecked
		? getBranchDispatch(file.checkResult, branching)
		: undefined;
	if (!dispatch) {
		return undefined;
	}
	// Mit Dispatch hat die Verzweigung genau ein Argument, und jeder Zweig ist ein Funktionsliteral mit höchstens einem
	// Parameter ohne Rest.
	const type = getType(branching, file);
	// Der Checker weiß mehr als die Tests: Nennt er keinen Error, bleibt kein Wert übrig.
	const unmatchedType = type && !upperBoundsFit(builtinError, getErasedType(type))
		? builtinNever
		: builtinError;
	const argumentExpression = (branching.args as { values: ParseValueExpression[]; }).values[0]!;
	return {
		isLoop: false,
		inputs: [argumentExpression],
		receiverName: 'branching',
		lower: ([input], place, exit) => {
			const argument = argumentExpression.type === 'reference' && input!.kind !== 'record'
				? input!
				: defineVariable('argument', input!, place);
			for (const [index, test] of dispatch.tests.entries()) {
				if (test.kind === 'never') {
					continue;
				}
				const branch = branching.branches[index] as ParseFunctionLiteral;
				if (test.kind === 'always') {
					lowerBranch(branch, argument, place, exit);
					return;
				}
				const body: IrStatement[] = [];
				lowerBranch(branch, argument, { ...place, statements: body }, toNonFinal(exit));
				place.statements.push({
					kind: 'if',
					position: place.position,
					condition: { kind: 'test', type: builtinBoolean, test: test, value: argument },
					body: body,
				});
			}
			pushExit(exit, { kind: 'unmatched', type: unmatchedType, value: argument }, place);
		},
	};
}

function lowerBranch(
	branch: ParseFunctionLiteral,
	argument: IrExpression,
	{ file, scope: outerScope, position, statements }: StatementPlace,
	exit: Exit,
): void {
	const scope = new Scope(outerScope);
	const { params, body } = branch;
	const parameter = params.type === 'parameters'
		? params.singleFields[0]
		: undefined;
	if (parameter && bindsName(parameter)) {
		// Ohne eigenen Typ bekommt der Parameter den des Arguments.
		const variable = scope.define(parameter.name.name, parameter.typeGuard ? getType(parameter, file) : argument.type);
		statements.push({ kind: 'define', position: position, variable: variable, value: argument });
	}
	statements.push(...lowerBody(body, scope, file, exit, createCounter(branch, file)));
}

//#endregion Verzweigung

//#region Listenschleifen

/** Was ein Parameter des Callbacks bekommt */
type ListParameter = 'accumulator' | 'value' | 'index';

/** Eine Listenfunktion, die mit einem Funktionsliteral als Callback zur Schleife wird, damit keine Closure entsteht */
interface ListFunction {
	/** Die Parameter des Callbacks der Reihe nach, ein Literal darf weniger nehmen */
	readonly parameters: readonly ListParameter[];
	/** Argumente zwischen der Liste und dem Callback */
	readonly extraArgumentCount: number;
	/** Das Ergebnis, wenn kein Element die Schleife vorzeitig beendet */
	readonly result: 'list' | 'accumulator' | undefined | boolean;
	/** Was mit dem Ergebnis des Callbacks für ein Element geschieht */
	readonly pushStep: (step: ListStep) => void;
}

interface ListStep {
	readonly result: IrExpression;
	readonly element: IrExpression;
	/** Die Liste oder der Akkumulator, je nach ListFunction.result */
	readonly target: IrVariable;
	/** Beendet die Schleife mit value, wenn condition gilt. */
	readonly endIf: (condition: IrExpression, value: IrExpression) => void;
	readonly place: StatementPlace;
}

const listFunctions: { readonly [name: string]: ListFunction | undefined; } = {
	exists: {
		parameters: ['value', 'index'],
		extraArgumentCount: 0,
		result: false,
		pushStep: ({ result, endIf }) => endIf(result, createBoolean(true)),
	},
	all: {
		parameters: ['value', 'index'],
		extraArgumentCount: 0,
		result: true,
		pushStep: ({ result, endIf }) => endIf(createNot(result), createBoolean(false)),
	},
	findFirst: {
		parameters: ['value', 'index'],
		extraArgumentCount: 0,
		result: undefined,
		pushStep: ({ result, element, endIf }) => endIf(result, element),
	},
	filter: {
		parameters: ['value', 'index'],
		extraArgumentCount: 0,
		result: 'list',
		pushStep: ({ result, element, target, place }) => pushAppendIf(result, element, target, place),
	},
	map: {
		parameters: ['value', 'index'],
		extraArgumentCount: 0,
		result: 'list',
		pushStep: ({ result, target, place: { statements, position } }) =>
			statements.push({ kind: 'append', position: position, builder: target, value: result }),
	},
	filterMap: {
		parameters: ['value', 'index'],
		extraArgumentCount: 0,
		result: 'list',
		pushStep: ({ result, target, place }) => {
			const mapped = defineVariable('mapped', result, place);
			pushAppendIf(createEmptyTest(mapped, true), mapped, target, place);
		},
	},
	aggregate: {
		parameters: ['accumulator', 'value', 'index'],
		// Der Typ des Akkumulators und sein Startwert
		extraArgumentCount: 2,
		result: 'accumulator',
		pushStep: ({ result, target, place: { statements, position } }) =>
			statements.push({ kind: 'assign', position: position, variable: target, value: result }),
	},
};

function pushAppendIf(condition: IrExpression, value: IrExpression, builder: IrVariable, { statements, position }: StatementPlace): void {
	statements.push({
		kind: 'if',
		position: position,
		condition: condition,
		body: [{ kind: 'append', position: position, builder: builder, value: value }],
	});
}

function createBoolean(value: boolean): IrExpression {
	return { kind: 'constant', type: builtinBoolean, value: value };
}

function createNot(value: IrExpression): IrExpression {
	return { kind: 'call', type: builtinBoolean, callee: { kind: 'builtin', type: builtinAny, name: 'not' }, arguments: [value] };
}

function createEmptyTest(value: IrExpression, isNegated: boolean): IrExpression {
	const test: BranchTest = { kind: 'literals', values: [undefined] };
	return { kind: 'test', type: builtinBoolean, test: isNegated ? { kind: 'not', test: test } : test, value: value };
}

/** Der Name allein genügt, Namen der core-lib lassen sich nicht überdecken. undefined: Es bleibt beim Aufruf. */
function getListLoop(call: ParseFunctionCall, file: FileContext, assertValues: AssertValues | undefined): Compound | undefined {
	const { functionExpression, prefixArgument, arguments: args } = call;
	const listFunction = functionExpression?.type === 'reference' && Object.hasOwn(listFunctions, functionExpression.name.name)
		? listFunctions[functionExpression.name.name]
		: undefined;
	if (!listFunction
		|| args?.type !== 'list'
		|| args.values.some(value => value.type === 'spread')) {
		return undefined;
	}
	const values = args.values as ParseValueExpression[];
	const [list, ...others] = prefixArgument
		? [prefixArgument, ...values]
		: values;
	const callback = others.at(-1);
	if (!list
		|| others.length !== listFunction.extraArgumentCount + 1
		|| callback?.type !== 'functionLiteral'
		// Ein assert merkt sich den Index an der Funktion.
		|| assertValues?.indexIds.has(callback)
		|| !callback.body.length) {
		return undefined;
	}
	const { params } = callback;
	if (params.type !== 'parameters'
		|| params.rest
		|| params.singleFields.length > listFunction.parameters.length
		|| params.singleFields.some(field => field.typeGuard)) {
		return undefined;
	}
	return {
		isLoop: true,
		inputs: listFunction.result === 'accumulator'
			? [list, others.at(-2)!]
			: [list],
		receiverName: (functionExpression as ParseReference).name.name,
		lower: (inputs, place, exit) => lowerListLoop(listFunction, params.singleFields, callback, inputs, getType(call, file), place, exit),
	};
}

function lowerListLoop(
	{ parameters, result, pushStep }: ListFunction,
	fields: readonly ParseParameterField[],
	callback: ParseFunctionLiteral,
	[list, initialValue]: readonly IrExpression[],
	type: CompileTimeType | undefined,
	place: StatementPlace,
	exit: Exit,
): void {
	const { file, scope: outerScope, position, statements } = place;
	const values = defineVariable('values', list!, place);
	const builderType = type && createCompileTimeListType(getCommonElementType(type) ?? anyValueType);
	const target = result === 'accumulator'
		? createVariable('accumulator', type)
		: createVariable('list', builderType);
	const targetValue = readVariable(target);
	if (result === 'accumulator') {
		statements.push({ kind: 'declare', position: position, variable: target, value: initialValue! });
	}
	const [emptyResult, loopResult]: [IrExpression, IrExpression] = result === 'list'
		? [emptyConstant, { kind: 'builtList', type: builderType && getBuiltListType(builderType), builder: target }]
		: result === 'accumulator'
			? [targetValue, targetValue]
			: result === undefined
				? [emptyConstant, emptyConstant]
				: [createBoolean(result), createBoolean(result)];
	pushConditionalExit(createEmptyTest(values, false), exit, emptyResult, place);
	if (result === 'list') {
		statements.push({ kind: 'define', position: position, variable: target, value: { kind: 'listBuilder', type: builderType } });
	}
	const scope = new Scope(outerScope);
	const element = readVariable(createVariable('element', (list!.type && getCommonElementType(list!.type)) ?? anyValueType));
	const index = readVariable(createVariable('index', positionType));
	const parameterValues: { readonly [parameter in ListParameter]: IrExpression; } = {
		accumulator: targetValue,
		value: element,
		index: index,
	};
	const bindings = fields.flatMap((field, fieldIndex): IrStatement[] => bindsName(field)
		? [{ kind: 'define', position: position, variable: scope.define(field.name.name, getType(field, file)), value: parameterValues[parameters[fieldIndex]!] }]
		: []);
	const body = lowerBody(callback.body, scope, file, {
		kind: 'step',
		isFinal: true,
		pushStep: (stepResult, stepPlace) => pushStep({
			result: stepResult,
			element: element,
			target: target,
			endIf: (condition, value) => pushConditionalExit(condition, exit, value, stepPlace),
			place: stepPlace,
		}),
	}, createCounter(callback, file));
	statements.push({
		kind: 'forEach',
		position: position,
		list: values.variable,
		element: element.variable,
		index: index.variable,
		body: [...bindings, ...body],
	});
	pushExit(exit, loopResult, place);
}

//#endregion Listenschleifen

//#region Ausdrücke

const missing: IrExpression = { kind: 'missing', type: undefined };
const emptyConstant: IrExpression = { kind: 'constant', type: builtinEmpty, value: undefined };
/** Der Typ eines Felds ohne Typangabe */
const anyType: IrExpression = { kind: 'builtin', type: createCompileTimeTypeOfType(builtinAny), name: 'Any' };

function lowerExpression(expression: ParseExpression, place: Place): IrExpression {
	const value = lowerUnrecordedExpression(expression, place);
	const { ids, indexIds } = place.assertValues ?? {};
	const id = ids?.get(expression);
	const recordedValue: IrExpression = id === undefined
		? value
		: { kind: 'record', type: value.type, id: id, value: value };
	const indexId = indexIds?.get(expression);
	return indexId === undefined
		? recordedValue
		: { kind: 'recordIndex', type: value.type, id: indexId, value: recordedValue };
}

function lowerUnrecordedExpression(expression: ParseExpression, place: Place): IrExpression {
	const { file, scope } = place;
	const type = getType(expression, file);
	const compound = getCompound(expression, place);
	if (compound) {
		return lowerCompound(compound, type, place);
	}
	switch (expression.type) {
		case 'empty':
			return { kind: 'constant', type: type, value: undefined };
		case 'integer':
		case 'float':
			return { kind: 'constant', type: type, value: expression.value };
		case 'fraction':
			return {
				kind: 'fraction',
				type: type,
				numerator: runtime._toBigInt(expression.numerator),
				denominator: runtime._toBigInt(expression.denominator),
			};
		case 'text':
			return lowerText(expression, type, place);
		case 'reference':
			return lowerReference(expression, type, scope);
		case 'functionCall':
			return lowerCall(expression, type, place);
		case 'functionLiteral':
			return { kind: 'function', type: type, function: lowerFunction(expression, place) };
		case 'functionTypeLiteral':
			return { kind: 'functionType', type: type };
		case 'list':
			return { kind: 'list', type: type, elements: lowerListValues(expression, place) };
		case 'dictionary': {
			const values = lowerOperands(expression.fields.map(field => field.value), place);
			return {
				kind: 'dictionary',
				type: type,
				fields: expression.fields.flatMap((field, index): (IrField | IrSpread)[] => {
					const value = values[index]!;
					if (field.type === 'spread') {
						return [{ kind: 'spread', value: field.value ? measureCopy(value, field.value, expression, 'dictSpread', file) : value }];
					}
					const key = getCheckedEscapableName(field.name);
					// Ein ungültiger Name (JUL2302), das Feld fällt weg.
					return key === undefined
						? []
						: [{ kind: 'singleField', key: key, value: value }];
				}),
			};
		}
		case 'dictionaryType': {
			const values = lowerOperands(expression.fields.map(field => field.type === 'spread' ? field.value : field.typeGuard), place);
			return {
				kind: 'dictionaryType',
				type: type,
				fields: expression.fields.flatMap((field, index): (IrTypeField | IrSpread)[] => {
					if (field.type === 'spread') {
						return [{ kind: 'spread', value: values[index]! }];
					}
					const key = getCheckedEscapableName(field.name);
					return key === undefined
						? []
						: [{
							kind: 'singleField',
							key: key,
							value: field.typeGuard ? values[index]! : anyType,
							optional: !!field.optional,
						}];
				}),
			};
		}
		case 'object':
			return { kind: 'combine', type: type, values: lowerOperands(expression.values.map(({ value }) => value), place) };
		case 'access': {
			const { key } = expression;
			if (!key) {
				return missing;
			}
			if (key.type === 'index') {
				return { kind: 'element', type: type, source: lowerExpression(expression.source, place), index: key.name };
			}
			const name = getCheckedEscapableName(key);
			return name === undefined
				? missing
				: { kind: 'field', type: type, source: lowerExpression(expression.source, place), key: name };
		}
		case 'branching': {
			const [args, ...branches] = lowerOperands([expression.args, ...expression.branches], place);
			return { kind: 'match', type: type, arguments: args!, branches: branches };
		}
		// Eine Klammer, deren Inhalt nichts Gültiges ergibt, der Parser hat sie gemeldet.
		case 'binding':
		case 'data':
		case 'field':
		// Nur im Rückgabetyp erlaubt, und der wird nicht abgesenkt.
		case 'typeBranching':
		// Nur als eigene Anweisung
		case 'definition':
		case 'destructuring':
			return missing;
		default: {
			const assertNever: never = expression;
			throw new Error(`Unexpected expression.type: ${(assertNever as ParseExpression).type}`);
		}
	}
}

function lowerListValues(list: ParseListLiteral, place: Place): IrListElement[] {
	const { values } = list;
	const loweredValues = lowerOperands(values.map(getListValueExpression), place).map((value, index) => {
		const written = values[index]!;
		return written.type === 'spread'
			? measureCopy(value, written.value, list, 'listSpread', place.file)
			: value;
	});
	return toListElements(values, loweredValues);
}

function getListValueExpression(value: ParseListValue): ParseValueExpression {
	return value.type === 'spread'
		? value.value
		: value;
}

function toListElements(values: readonly ParseListValue[], loweredValues: readonly IrExpression[]): IrListElement[] {
	return loweredValues.map((value, index) => values[index]!.type === 'spread'
		? { kind: 'spread', value: value }
		: value);
}

function lowerText(literal: ParseTextLiteral, type: CompileTimeType | undefined, place: Place): IrExpression {
	const values = lowerOperands(literal.values.map(value => value.type === 'textToken' ? undefined : value), place);
	if (literal.language !== 'regex') {
		return {
			kind: 'text',
			type: type,
			parts: literal.values.map((value, index) => value.type === 'textToken'
				? value.value
				: values[index]!),
		};
	}
	const sources = [''];
	const patterns: IrExpression[] = [];
	for (const [index, value] of literal.values.entries()) {
		if (value.type === 'textToken') {
			sources[sources.length - 1] += value.value;
			continue;
		}
		patterns.push(values[index]!);
		sources.push('');
	}
	return { kind: 'regex', type: type, sources: sources, patterns: patterns };
}

function lowerReference(reference: ParseReference, type: CompileTimeType | undefined, scope: Scope): IrExpression {
	if (isImportFunction(reference) || isNamedFunction(reference, 'native')) {
		// Beide gibt es zur Laufzeit nicht, ohne Aufruf sind sie ein Fehler (JUL3140, JUL3208).
		return missing;
	}
	const name = reference.name.name;
	if (name === 'true' || name === 'false') {
		return { kind: 'constant', type: type, value: name === 'true' };
	}
	const variable = scope.find(name);
	if (!variable) {
		return { kind: 'builtin', type: type, name: name };
	}
	const value: IrExpression = { kind: 'variable', type: type, variable: variable };
	// Die Selbstreferenz eines rekursiven Typs würde ausgewertet, bevor die Definition fertig ist.
	return isEvaluatedDuringOwnDefinition(reference, name)
		? { kind: 'lazyType', type: type, name: name, value: value }
		: value;
}

/**
 * Steht die Referenz im Wert der Definition dieses Namens, ohne Funktionsliteral dazwischen? Ein Funktionsrumpf
 * läuft erst beim Aufruf, bis dahin ist die Definition fertig.
 */
function isEvaluatedDuringOwnDefinition(reference: ParseReference, name: string): boolean {
	for (let current = reference.parent; current; current = current.parent) {
		if (current.type === 'functionLiteral') {
			return false;
		}
		if (current.type === 'definition' && current.name.name === name) {
			return true;
		}
	}
	return false;
}

//#endregion Ausdrücke

//#region Aufrufe

function lowerCall(call: ParseFunctionCall, type: CompileTimeType | undefined, place: Place): IrExpression {
	const { functionExpression } = call;
	// Beide sind nur als Wert einer Definition auf oberster Ebene erlaubt (JUL3140, JUL3208).
	if (!functionExpression
		|| isImportFunction(functionExpression)
		|| isNamedFunction(functionExpression, 'native')) {
		return missing;
	}
	if (isNamedFunction(functionExpression, 'assert')) {
		return lowerAssert(call, type, place);
	}
	if (isNamedFunction(functionExpression, 'test')) {
		const { name, callback } = getTestCallArguments(call);
		if (!name || !callback) {
			return missing;
		}
		const [loweredName, loweredCallback] = lowerOperands([name, callback], place);
		return { kind: 'registerTest', type: type, position: call, name: loweredName!, callback: loweredCallback! };
	}
	if (isNamedFunction(functionExpression, 'testProperty')) {
		const { name, callback, settings } = getTestCallArguments(call);
		if (!name || !callback) {
			return missing;
		}
		const [loweredName, loweredCallback, loweredSettings] = lowerOperands(settings ? [name, callback, settings] : [name, callback], place);
		return { kind: 'registerProperty', type: type, position: call, name: loweredName!, callback: loweredCallback!, settings: loweredSettings };
	}
	return lowerJunction(call, type, place)
		?? measureCall(call, lowerSelfAppliedType(call, functionExpression, type, place)
			?? lowerEvaluatedCall(call, functionExpression, type, place), place.file);
}

/** Die Bedingung und die Meldung sind eigene Funktionen, nichts daraus darf vor das assert. */
function lowerAssert(call: ParseFunctionCall, type: CompileTimeType | undefined, place: Place): IrExpression {
	const { checkResult, assertRows } = place.file;
	if (!assertRows) {
		return emptyConstant;
	}
	const { message, condition } = getAssertCallArguments(call);
	if (!message || !condition) {
		return missing;
	}
	const assertValues = getAssertValues(checkResult, condition, assertRows);
	const { ids, indexIds, line, tree, comparisons, entries, source } = assertValues;
	return {
		kind: 'assert',
		type: type,
		position: call,
		condition: lowerExpression(condition, { ...place, statements: undefined, assertValues: assertValues }),
		recordedCount: ids.size + indexIds.size,
		message: lowerExpression(message, { ...place, statements: undefined, assertValues: undefined }),
		description: { line: line, tree: tree, comparisons: comparisons, entries: entries, source: source },
	};
}

function lowerSelfAppliedType(
	call: ParseFunctionCall,
	functionExpression: ParseExpression,
	type: CompileTimeType | undefined,
	place: Place,
): IrExpression | undefined {
	// Der Checker hat den Aufruf einer Typfunktion im eigenen Rumpf als Anwendung markiert. Sofort ausgewertet
	// riefe jeder Aufruf den nächsten auf.
	const checkedType = getTypeInfo(place.file.checkResult, call)?.type;
	return checkedType?.julType === 'typeOf'
		&& checkedType.value.julType === 'alias'
		&& checkedType.value.args
		? {
			kind: 'lazyType',
			type: type,
			name: checkedType.value.name,
			value: lowerEvaluatedCall(call, functionExpression, type, { ...place, statements: undefined }),
		}
		: undefined;
}

/** Ein Aufruf von and oder or, dessen Operanden einzeln dastehen */
function lowerJunction(call: ParseFunctionCall, type: CompileTimeType | undefined, place: Place): IrExpression | undefined {
	const junction = getJunction(call);
	const [first, ...others] = junction?.operands ?? [];
	if (!junction || !first) {
		return undefined;
	}
	const firstValue = lowerExpression(first, place);
	const conditionalOperands = others.map(operand => lowerSeparately(operand, place));
	const { position, statements } = place;
	if (!statements
		|| conditionalOperands.every(operand => !operand.statements.length)) {
		return {
			kind: junction.sharedResult ? 'and' : 'or',
			type: type,
			operands: [firstValue, ...conditionalOperands.map(({ value }) => value)],
		};
	}
	// Die Anweisungen eines späteren Operanden laufen nur, wenn die früheren nicht schon entscheiden.
	const variable = createVariable('junction', type);
	const result = readVariable(variable);
	statements.push({ kind: 'declare', position: position, variable: variable, value: firstValue });
	for (const operand of conditionalOperands) {
		statements.push({
			kind: 'if',
			position: position,
			condition: junction.sharedResult ? result : createNot(result),
			body: [...operand.statements, { kind: 'assign', position: position, variable: variable, value: operand.value }],
		});
	}
	return result;
}

function lowerEvaluatedCall(call: ParseFunctionCall, functionExpression: ParseExpression, type: CompileTimeType | undefined, place: Place): IrExpression {
	const { prefixArgument, arguments: args } = call;
	if (args?.type === 'dictionary') {
		return lowerNamedCall(call, functionExpression, args, type, place);
	}
	const values: ParseListValue[] = [
		...prefixArgument ? [prefixArgument] : [],
		...args?.type === 'list' || args?.type === 'object'
			? args.values
			// Keine Argumente, oder eine Klammer, die der Parser gemeldet hat (JUL2104, JUL2106)
			: [],
	];
	const [callee, ...loweredValues] = lowerOperands([functionExpression, ...values.map(getListValueExpression)], place);
	return { kind: 'call', type: type, callee: callee!, arguments: toListElements(values, loweredValues) };
}

/**
 * Benannte Argumente an ihre Position. Die Namen stehen in Parameterreihenfolge (JUL2501), ausgewertet wird also wie
 * geschrieben. Ein ausgelassener Parameter ist Empty.
 */
function lowerNamedCall(
	call: ParseFunctionCall,
	functionExpression: ParseExpression,
	args: ParseDictionaryLiteral,
	type: CompileTimeType | undefined,
	place: Place,
): IrExpression {
	const { prefixArgument } = call;
	const prefix = prefixArgument
		? [prefixArgument]
		: [];
	const createCall = (callee: IrExpression, callArguments: readonly IrListElement[]): IrExpression =>
		({ kind: 'call', type: type, callee: callee, arguments: callArguments });
	const parameterNames = getCalledParameterNames(place.file.checkResult, call);
	const fields = args.fields.map(field => field.type === 'singleDictionaryField' && field.value
		? { name: getCheckedEscapableName(field.name), value: field.value }
		: undefined);
	const operands = [functionExpression, ...prefix, ...fields.map(field => field?.value)];
	if (!parameterNames
		|| fields.some(field => field?.name === undefined)) {
		// Ohne bekannte Parameter (JUL5011) oder mit ungültigem Feld (JUL2502) der Reihe nach
		const [callee, ...values] = lowerOperands(operands, place);
		return createCall(callee!, values);
	}
	const { singleNames, restName } = parameterNames;
	const allNames = restName === undefined
		? singleNames
		: [...singleNames, restName];
	/** Der Parameter je Operand, bei der Funktion selbst und ohne Parameter negativ */
	const parameterIndexes = [
		-1,
		...prefix.map(() => 0),
		...fields.map(field => {
			const index = allNames.indexOf(field!.name!);
			// Der Empfänger belegt schon den ersten Parameter.
			return prefixArgument && !index
				? -1
				: index;
		}),
	];
	const lowerValues = (valuePlace: Place): IrExpression => {
		const values = lowerOperands(operands, valuePlace);
		const lastDroppedIndex = values.findLastIndex((value, index) => index && parameterIndexes[index]! < 0 && !hasNoEffect(value));
		const { statements } = valuePlace;
		if (lastDroppedIndex >= 0 && !statements) {
			const body: IrStatement[] = [];
			const value = lowerValues({ ...valuePlace, statements: body });
			return createImmediateCall([...body, { kind: 'return', position: valuePlace.position, value: value }], 'fn', type);
		}
		// Ein Argument ohne Parameter wird trotzdem ausgewertet, wie geschrieben nach denen davor.
		for (let index = 0; statements && index <= lastDroppedIndex; index++) {
			values[index] = evaluateNow(values[index]!, { ...valuePlace, statements: statements });
		}
		const slots: (IrListElement | undefined)[] = allNames.map(() => undefined);
		values.forEach((value, index) => {
			const parameterIndex = parameterIndexes[index]!;
			if (parameterIndex >= 0) {
				// Unter seinem Namen bekommt der Rest eine Liste, der Empfänger ist ein einzelnes Element.
				slots[parameterIndex] = parameterIndex === singleNames.length && operands[index] !== prefixArgument
					? { kind: 'spread', value: value }
					: value;
			}
		});
		return createCall(values[0]!, slots
			.slice(0, slots.findLastIndex(slot => slot) + 1)
			.map(slot => slot ?? emptyConstant));
	};
	return lowerValues(place);
}

//#endregion Aufrufe

//#region Messinstrumente

/** value ist die Quelle einer Kopie, source ihr Ausdruck, copy der kopierende Ausdruck. */
function measureCopy(
	value: IrExpression,
	source: ParseExpression,
	copy: ParseExpression,
	kind: string,
	{ checkResult, measurements }: FileContext,
): IrExpression {
	return measurements.includes('copy')
		? {
			kind: 'measured',
			type: value.type,
			measurement: 'copy',
			site: `${checkResult.filePath}:${copy.startRowIndex + 1}:${kind}:${classifyCopySource(source, copy)}`,
			value: value,
		}
		: value;
}

/** Zählt Vergleiche und die Kopien der Builtins, die ihr erstes Argument kopieren. */
function measureCall(call: ParseFunctionCall, value: IrExpression, file: FileContext): IrExpression {
	if (value.kind !== 'call'
		|| value.callee.kind !== 'builtin') {
		return value;
	}
	const { name } = value.callee;
	if (name === 'equal' && file.measurements.includes('comparison')) {
		return {
			kind: 'measured',
			type: value.type,
			measurement: 'comparison',
			site: `${file.checkResult.filePath}:${call.startRowIndex + 1}`,
			value: value,
		};
	}
	const { prefixArgument, arguments: args } = call;
	const source = prefixArgument ?? (args?.type === 'list' ? args.values[0] : undefined);
	const [first, ...others] = value.arguments;
	return copyingBuiltinNames.has(name)
		&& source && source.type !== 'spread'
		&& first && first.kind !== 'spread'
		? { ...value, arguments: [measureCopy(first, source, call, name, file), ...others] }
		: value;
}

//#endregion Messinstrumente

//#region Funktionen

/** hasRuntimeParameters: Die Laufzeit bekommt die Parameterliste, auch wenn sie nur Namen nennt. */
function lowerFunction(
	literal: ParseFunctionLiteral,
	{ file, scope: outerScope, position }: Place,
	hasRuntimeParameters: boolean = needsRuntimeParameters(literal),
): IrFunction {
	const scope = new Scope(outerScope);
	const { params } = literal;
	const lowerParameter = (field: ParseParameterField): IrVariable => bindsName(field)
		? scope.define(field.name.name, getType(field, file))
		: { name: undefined, isGenerated: false, type: getType(field, file) };
	const parameters = params.type === 'parameters'
		? params.singleFields.map(lowerParameter)
		: [];
	const rest = params.type === 'parameters' && params.rest
		? { variable: lowerParameter(params.rest), mayBeEmpty: mayRestBeEmpty(params.rest, file) }
		: undefined;
	return {
		parameters: parameters,
		rest: rest,
		runtimeParameters: hasRuntimeParameters
			// Die Typen entstehen neben der Funktion, manche erst beim Aufruf.
			? lowerRuntimeParameters(params, parameters, { file: file, scope: scope, position: position, statements: undefined })
			: undefined,
		body: lowerBody(literal.body, scope, file, { kind: 'return' }),
		receiverName: getReceiverName(literal),
		isRepeated: false,
		counterId: createCounter(literal, file),
	};
}

function mayRestBeEmpty(rest: ParseParameterField, file: FileContext): boolean {
	const type = getType(rest, file);
	return bindsName(rest)
		&& (!type || typesOverlap(type, builtinEmpty) !== 'no');
}

/**
 * Liest die Laufzeit die Parameterliste? Nur für ein Prädikat in Typposition, für die Zweige einer Verzweigung ohne
 * billigen Test und für den Callback von testProperty, und dort nur die Typen: Ohne sie bindet sie der Reihe nach, wie
 * ein direkter Aufruf.
 */
function needsRuntimeParameters(literal: ParseFunctionLiteral): boolean {
	const { params } = literal;
	return literal.parent?.type === 'branching'
		|| params.type !== 'parameters'
		|| params.singleFields.some(field => field.typeGuard)
		|| !!params.rest?.typeGuard;
}

function lowerRuntimeParameters(
	params: ParseFunctionLiteral['params'],
	variables: readonly IrVariable[],
	place: Place,
): IrRuntimeParameters {
	if (params.type !== 'parameters') {
		// Ein Listenliteral, dem der Checker einen Tupeltyp gegeben hat, ist eine Parameterliste ohne Namen. Jeder
		// andere Kopf ist ein Typ und beschreibt die ganze Argumentkollektion.
		const isPositional = params.type === 'list'
			&& getTypeInfo(place.file.checkResult, params)?.type.julType === 'tuple';
		return { kind: isPositional ? 'positions' : 'collection', type: lowerExpression(params, place) };
	}
	const { singleFields, rest } = params as ParseParameterFields;
	const lowerParameter = (field: ParseParameterField, index: number): IrRuntimeParameter => {
		const { typeGuard } = field;
		return {
			name: field.name.name,
			source: field.source?.name,
			type: typeGuard && lowerExpression(typeGuard, place),
			typeDependencies: variables.slice(0, index).map((variable, variableIndex) =>
				typeGuard && isNameEvaluatedIn(typeGuard, singleFields[variableIndex]!.name.name)
					? variable
					: undefined),
		};
	};
	return {
		kind: 'parameters',
		single: singleFields.map(lowerParameter),
		rest: rest && lowerParameter(rest, singleFields.length),
	};
}

/** Kommt der Name im Typ zur Laufzeit vor? Von einem Funktionstyp bleibt dort nur „ist eine Funktion“. */
function isNameEvaluatedIn(expression: PositionedExpression, name: string): boolean {
	switch (expression.type) {
		case 'functionTypeLiteral':
			return false;
		case 'reference':
			return expression.name.name === name;
		default:
			return !!forEachChild(expression, child => isNameEvaluatedIn(child, name) || undefined);
	}
}

/** Auch über benannte Argumente und Literale hinweg: f([a = () => 1]) */
function getReceiverName(literal: ParseFunctionLiteral): string | undefined {
	let current = literal.parent;
	while (current?.type === 'list'
		|| current?.type === 'dictionary'
		|| current?.type === 'singleDictionaryField') {
		current = current.parent;
	}
	switch (current?.type) {
		case 'branching':
		case 'typeBranching':
			return 'branch';
		case 'functionCall':
			return current.functionExpression?.type === 'reference'
				? current.functionExpression.name.name
				: undefined;
		default:
			return undefined;
	}
}

//#endregion Funktionen
