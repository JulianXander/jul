import { type CheckResult, getCalledParameterNames, getTypeInfo } from '../checker/check-result.js';
import { typesOverlap } from '../checker/type-algebra.js';
import { getCheckedEscapableName, getJunction, julHasDefaultExport } from '../parser/parser-utils.js';
import { isImportFunction, isImportFunctionCall, isNamedFunction } from '../parser/parser.js';
import * as runtime from '../runtime/runtime.js';
import {
	builtinAny,
	builtinEmpty,
	createCompileTimeTypeOfType,
	discardName,
	forEachChild,
	type CompileTimeType,
	type ParseDestructuringDefinition,
	type ParseDictionaryLiteral,
	type ParseExpression,
	type ParseFunctionCall,
	type ParseFunctionLiteral,
	type ParseListValue,
	type ParseParameterField,
	type ParseParameterFields,
	type ParseReference,
	type ParseSingleDefinition,
	type ParseTextLiteral,
	type ParseValueExpression,
	type PositionedExpression,
} from '../syntax-tree.js';
import type {
	IrDestructuringField,
	IrExpression,
	IrField,
	IrFunction,
	IrListElement,
	IrModule,
	IrRuntimeParameter,
	IrRuntimeParameters,
	IrSpread,
	IrStatement,
	IrTypeField,
	IrVariable,
} from './ir.js';

/**
 * Senkt den geprüften Syntaxbaum einer Datei in die Zwischendarstellung (ir.ts) ab. Wirft auch bei fehlerhaftem
 * Code nicht, eine Lücke wird missing.
 *
 * Noch unvollständig: Verzweigungen, Listenfunktionen mit Funktionsliteral, Endaufrufe, Importe, test und das
 * geprüfte assert werfen NotLoweredError.
 */

/** Ein Konstrukt, das die Absenkung noch nicht kennt */
export class NotLoweredError extends Error {
	constructor(readonly construct: string) {
		super(`not lowered yet: ${construct}`);
	}
}

export interface LoweringOptions {
	/** Ohne fällt assert samt Argumenten weg. */
	checkAssertions: boolean;
	/** Die Definitionen der ganzen Datei, wenn nur ein Teil davon abgesenkt wird */
	fileExpressions?: readonly ParseExpression[];
}

/** Was beim Absenken einer Datei gleich bleibt */
interface LoweringContext {
	readonly checkResult: CheckResult;
	readonly checkAssertions: boolean;
}

export function lowerModule(checkResult: CheckResult, expressions: readonly ParseExpression[], options: LoweringOptions): IrModule {
	const context: LoweringContext = { checkResult: checkResult, checkAssertions: options.checkAssertions };
	const scope = new Scope();
	defineVariables(options.fileExpressions ?? expressions, scope);
	const lastExpression = julHasDefaultExport([...expressions])
		? expressions.at(-1)
		: undefined;
	const statements = expressions
		.filter(expression => expression !== lastExpression)
		.flatMap(expression => lowerStatement(expression, scope, context));
	return {
		statements: statements,
		value: lastExpression && { position: lastExpression, expression: lowerExpression(lastExpression as ParseValueExpression, scope, context) },
		exports: expressions.flatMap(expression =>
			expression.type === 'definition' && bindsName(expression)
				? [scope.find(expression.name.name)!]
				: []),
	};
}

//#region Namen

/** Die Namen einer Datei oder einer Funktion. JUL-Namen verdecken einander nur in fehlerhaftem Code. */
class Scope {
	private readonly variables = new Map<string, IrVariable>();

	constructor(private readonly parent?: Scope) { }

	define(name: string): IrVariable {
		const variable: IrVariable = { name: name };
		this.variables.set(name, variable);
		return variable;
	}

	find(name: string): IrVariable | undefined {
		return this.variables.get(name) ?? this.parent?.find(name);
	}
}

/** Vorab, weil eine Funktion auch nennen darf, was nach ihr definiert ist */
function defineVariables(expressions: readonly ParseExpression[], scope: Scope): void {
	for (const expression of expressions) {
		if (expression.type === 'definition' && bindsName(expression)) {
			scope.define(expression.name.name);
		}
		if (expression.type === 'destructuring') {
			expression.fields.fields.filter(bindsName).forEach(field => scope.define(field.name.name));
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

function lowerStatement(expression: ParseExpression, scope: Scope, context: LoweringContext): IrStatement[] {
	switch (expression.type) {
		case 'definition':
			return lowerDefinition(expression, scope, context);
		case 'destructuring':
			return lowerDestructuring(expression, scope, context);
		default:
			return isRemovedAssert(expression, context)
				? []
				: [{ kind: 'evaluate', position: expression, value: lowerExpression(expression, scope, context) }];
	}
}

function lowerDefinition(definition: ParseSingleDefinition, scope: Scope, context: LoweringContext): IrStatement[] {
	if (definition.repeatsName) {
		return [];
	}
	const { value, name } = definition;
	if (value && isImportFunctionCall(value)) {
		throw new NotLoweredError('import');
	}
	const loweredValue = value
		? lowerExpression(value, scope, context)
		: missing;
	return [bindsName(definition)
		? { kind: 'define', position: definition, variable: scope.find(name.name)!, value: loweredValue }
		: { kind: 'evaluate', position: definition, value: loweredValue }];
}

function lowerDestructuring(destructuring: ParseDestructuringDefinition, scope: Scope, context: LoweringContext): IrStatement[] {
	const { value } = destructuring;
	if (value && isImportFunctionCall(value)) {
		throw new NotLoweredError('import');
	}
	const fields = destructuring.fields.fields.flatMap((field, index): IrDestructuringField[] =>
		bindsName(field)
			? [{ variable: scope.find(field.name.name)!, index: index, key: field.source?.name ?? field.name.name }]
			: []);
	return value
		? [{ kind: 'destructure', position: destructuring, value: lowerExpression(value, scope, context), fields: fields }]
		: fields.map(field => ({ kind: 'define', position: destructuring, variable: field.variable, value: missing }));
}

/** Der Rumpf einer Funktion: Der letzte Ausdruck ist ihr Ergebnis. */
function lowerBody(expressions: readonly ParseExpression[], scope: Scope, context: LoweringContext): IrStatement[] {
	defineVariables(expressions, scope);
	return expressions.flatMap((expression, index) =>
		index < expressions.length - 1
			? lowerStatement(expression, scope, context)
			: lowerResult(expression, scope, context));
}

function lowerResult(expression: ParseExpression, scope: Scope, context: LoweringContext): IrStatement[] {
	switch (expression.type) {
		case 'definition': {
			// Ein Fehler, wenn der Name nichts bindet (JUL3206)
			const variable = expression.name.name === discardName
				? undefined
				: scope.find(expression.name.name);
			const type = expression.value && getTypeInfo(context.checkResult, expression.value)?.type;
			return [
				...lowerDefinition(expression, scope, context),
				{ kind: 'return', position: expression, value: variable ? { kind: 'variable', type: type, variable: variable } : missing },
			];
		}
		case 'destructuring':
			// Kein Wert (JUL3207)
			return [...lowerDestructuring(expression, scope, context), { kind: 'return', position: expression, value: missing }];
		default:
			return [{ kind: 'return', position: expression, value: lowerExpression(expression, scope, context) }];
	}
}

/** Ein assert ohne checkAssertions. Sein Wert ist Empty. */
function isRemovedAssert(expression: ParseExpression, { checkAssertions }: LoweringContext): boolean {
	return !checkAssertions
		&& expression.type === 'functionCall'
		&& !!expression.functionExpression
		&& isNamedFunction(expression.functionExpression, 'assert');
}

//#endregion Anweisungen

//#region Ausdrücke

const missing: IrExpression = { kind: 'missing', type: undefined };
/** Der Typ eines Felds ohne Typangabe */
const anyType: IrExpression = { kind: 'builtin', type: createCompileTimeTypeOfType(builtinAny), name: 'Any' };

function lowerExpression(expression: ParseExpression, scope: Scope, context: LoweringContext): IrExpression {
	const type = getTypeInfo(context.checkResult, expression)?.type;
	const lower = (child: ParseExpression): IrExpression => lowerExpression(child, scope, context);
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
			return lowerText(expression, type, lower);
		case 'reference':
			return lowerReference(expression, type, scope);
		case 'functionCall':
			return lowerCall(expression, type, scope, context);
		case 'functionLiteral':
			return { kind: 'function', type: type, function: lowerFunction(expression, scope, context) };
		case 'functionTypeLiteral':
			return { kind: 'functionType', type: type };
		case 'list':
			return { kind: 'list', type: type, elements: lowerListValues(expression.values, lower) };
		case 'dictionary':
			return {
				kind: 'dictionary',
				type: type,
				fields: expression.fields.flatMap((field): (IrField | IrSpread)[] => {
					if (field.type === 'spread') {
						return [{ kind: 'spread', value: lower(field.value) }];
					}
					const key = getCheckedEscapableName(field.name);
					// Ein ungültiger Name (JUL2302), das Feld fällt weg.
					return key === undefined
						? []
						: [{ kind: 'singleField', key: key, value: field.value ? lower(field.value) : missing }];
				}),
			};
		case 'dictionaryType':
			return {
				kind: 'dictionaryType',
				type: type,
				fields: expression.fields.flatMap((field): (IrTypeField | IrSpread)[] => {
					if (field.type === 'spread') {
						return [{ kind: 'spread', value: lower(field.value) }];
					}
					const key = getCheckedEscapableName(field.name);
					return key === undefined
						? []
						: [{
							kind: 'singleField',
							key: key,
							value: field.typeGuard ? lower(field.typeGuard) : anyType,
							optional: !!field.optional,
						}];
				}),
			};
		case 'object':
			return { kind: 'combine', type: type, values: expression.values.map(({ value }) => lower(value)) };
		case 'access': {
			const { key } = expression;
			if (!key) {
				return missing;
			}
			if (key.type === 'index') {
				return { kind: 'element', type: type, source: lower(expression.source), index: key.name };
			}
			const name = getCheckedEscapableName(key);
			return name === undefined
				? missing
				: { kind: 'field', type: type, source: lower(expression.source), key: name };
		}
		case 'branching':
			throw new NotLoweredError('branching');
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

function lowerListValues(values: readonly ParseListValue[], lower: (value: ParseValueExpression) => IrExpression): IrListElement[] {
	return values.map(value => value.type === 'spread'
		? { kind: 'spread', value: lower(value.value) }
		: lower(value));
}

function lowerText(literal: ParseTextLiteral, type: CompileTimeType | undefined, lower: (value: ParseValueExpression) => IrExpression): IrExpression {
	if (literal.language !== 'regex') {
		return {
			kind: 'text',
			type: type,
			parts: literal.values.map(value => value.type === 'textToken'
				? value.value
				: lower(value)),
		};
	}
	const sources = [''];
	const patterns: IrExpression[] = [];
	for (const value of literal.values) {
		if (value.type === 'textToken') {
			sources[sources.length - 1] += value.value;
			continue;
		}
		patterns.push(lower(value));
		sources.push('');
	}
	return { kind: 'regex', type: type, sources: sources, patterns: patterns };
}

function lowerReference(reference: ParseReference, type: CompileTimeType | undefined, scope: Scope): IrExpression {
	if (isImportFunction(reference)) {
		// import gibt es zur Laufzeit nicht, ohne Aufruf ist es ein Fehler (JUL3140).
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

/** Mit einem Funktionsliteral als Callback werden sie zur Schleife. */
const listFunctionNames: ReadonlySet<string> = new Set(['exists', 'all', 'findFirst', 'filter', 'map', 'filterMap', 'aggregate']);

function lowerCall(call: ParseFunctionCall, type: CompileTimeType | undefined, scope: Scope, context: LoweringContext): IrExpression {
	const { functionExpression, prefixArgument } = call;
	// import ist nur als Wert einer Definition auf oberster Ebene erlaubt (JUL3140).
	if (!functionExpression
		|| isImportFunction(functionExpression)) {
		return missing;
	}
	if (isNamedFunction(functionExpression, 'assert')) {
		if (context.checkAssertions) {
			throw new NotLoweredError('assert');
		}
		return { kind: 'constant', type: builtinEmpty, value: undefined };
	}
	if (isNamedFunction(functionExpression, 'test')) {
		throw new NotLoweredError('test');
	}
	if (functionExpression.type === 'reference'
		&& listFunctionNames.has(functionExpression.name.name)
		&& call.arguments?.type === 'list'
		&& call.arguments.values.some(value => value.type === 'functionLiteral')) {
		throw new NotLoweredError('Listenschleife');
	}
	const lower = (expression: ParseExpression): IrExpression => lowerExpression(expression, scope, context);
	const junction = getJunction(call);
	if (junction?.operands.length) {
		return { kind: junction.sharedResult ? 'and' : 'or', type: type, operands: junction.operands.map(lower) };
	}
	const callee = lower(functionExpression);
	const lowered: IrExpression = {
		kind: 'call',
		type: type,
		callee: callee,
		arguments: call.arguments?.type === 'dictionary'
			? lowerNamedArguments(call, call.arguments, lower, context)
			: [
				...prefixArgument ? [lower(prefixArgument)] : [],
				...lowerPositionalArguments(call.arguments, lower),
			],
	};
	// Der Checker hat den Aufruf einer Typfunktion im eigenen Rumpf als Anwendung markiert. Sofort ausgewertet
	// riefe jeder Aufruf den nächsten auf.
	return type?.julType === 'typeOf'
		&& type.value.julType === 'alias'
		&& type.value.args
		? { kind: 'lazyType', type: type, name: type.value.name, value: lowered }
		: lowered;
}

function lowerPositionalArguments(args: ParseFunctionCall['arguments'], lower: (value: ParseValueExpression) => IrExpression): IrListElement[] {
	return args?.type === 'list' || args?.type === 'object'
		? lowerListValues(args.values, lower)
		// Keine Argumente, oder eine Klammer, die der Parser gemeldet hat (JUL2104, JUL2106)
		: [];
}

/**
 * Benannte Argumente an ihre Position. Die Namen stehen in Parameterreihenfolge (JUL2501), ausgewertet wird also wie
 * geschrieben. Ein ausgelassener Parameter ist Empty.
 */
function lowerNamedArguments(
	call: ParseFunctionCall,
	args: ParseDictionaryLiteral,
	lower: (value: ParseValueExpression) => IrExpression,
	{ checkResult }: LoweringContext,
): IrListElement[] {
	const { prefixArgument } = call;
	const prefix = prefixArgument
		? [lower(prefixArgument)]
		: [];
	const parameterNames = getCalledParameterNames(checkResult, call);
	const fields = args.fields.map(field => field.type === 'singleDictionaryField' && field.value
		? { name: getCheckedEscapableName(field.name), value: field.value }
		: undefined);
	if (!parameterNames
		|| fields.some(field => field?.name === undefined)) {
		// Ohne bekannte Parameter (JUL5011) oder mit ungültigem Feld (JUL2502) der Reihe nach
		return [...prefix, ...fields.map(field => field ? lower(field.value) : missing)];
	}
	const { singleNames, restName } = parameterNames;
	const allNames = restName === undefined
		? singleNames
		: [...singleNames, restName];
	const slots: (IrListElement | undefined)[] = allNames.map(() => undefined);
	for (const field of fields) {
		const index = allNames.indexOf(field!.name!);
		const value = lower(field!.value);
		// Der Empfänger belegt schon den ersten Parameter.
		if (index < 0 || (prefixArgument && !index)) {
			if (hasNoEffect(value)) {
				continue;
			}
			// Trotzdem auszuwerten, das braucht eine Anweisung davor.
			throw new NotLoweredError('Argument ohne Parameter');
		}
		// Unter seinem Namen bekommt der Rest eine Liste.
		slots[index] = index === singleNames.length
			? { kind: 'spread', value: value }
			: value;
	}
	if (prefix.length) {
		slots[0] = prefix[0];
	}
	const lastIndex = slots.findLastIndex(slot => slot);
	return slots.slice(0, lastIndex + 1).map(slot => slot ?? { kind: 'constant', type: builtinEmpty, value: undefined });
}

/** Ein Wert, der dasteht: Ob man ihn auswertet, ist nicht zu merken. */
function hasNoEffect(expression: IrExpression): boolean {
	switch (expression.kind) {
		case 'constant':
		case 'fraction':
		case 'variable':
		case 'builtin':
			return true;
		case 'text':
			return expression.parts.every(part => typeof part === 'string');
		default:
			return false;
	}
}

//#endregion Aufrufe

//#region Funktionen

function lowerFunction(literal: ParseFunctionLiteral, outerScope: Scope, context: LoweringContext): IrFunction {
	if (isTailRecursive(literal)) {
		throw new NotLoweredError('Endaufruf');
	}
	const scope = new Scope(outerScope);
	const { params } = literal;
	const lowerParameter = (field: ParseParameterField): IrVariable => bindsName(field)
		? scope.define(field.name.name)
		: { name: undefined };
	const parameters = params.type === 'parameters'
		? params.singleFields.map(lowerParameter)
		: [];
	const rest = params.type === 'parameters' && params.rest
		? { variable: lowerParameter(params.rest), mayBeEmpty: mayRestBeEmpty(params.rest, context) }
		: undefined;
	return {
		parameters: parameters,
		rest: rest,
		runtimeParameters: needsRuntimeParameters(literal)
			? lowerRuntimeParameters(params, parameters, scope, context)
			: undefined,
		body: lowerBody(literal.body, scope, context),
		receiverName: getReceiverName(literal),
	};
}

function mayRestBeEmpty(rest: ParseParameterField, { checkResult }: LoweringContext): boolean {
	const type = getTypeInfo(checkResult, rest)?.type;
	return bindsName(rest)
		&& (!type || typesOverlap(type, builtinEmpty) !== 'no');
}

/**
 * Liest die Laufzeit die Parameterliste? Nur für ein Prädikat in Typposition und für die Zweige einer Verzweigung ohne
 * billigen Test, und dort nur die Typen: Ohne sie bindet sie der Reihe nach, wie ein direkter Aufruf.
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
	scope: Scope,
	context: LoweringContext,
): IrRuntimeParameters {
	if (params.type !== 'parameters') {
		// Ein Listenliteral, dem der Checker einen Tupeltyp gegeben hat, ist eine Parameterliste ohne Namen. Jeder
		// andere Kopf ist ein Typ und beschreibt die ganze Argumentkollektion.
		const isPositional = params.type === 'list'
			&& getTypeInfo(context.checkResult, params)?.type.julType === 'tuple';
		return { kind: isPositional ? 'positions' : 'collection', type: lowerExpression(params, scope, context) };
	}
	const { singleFields, rest } = params as ParseParameterFields;
	const lowerParameter = (field: ParseParameterField, index: number): IrRuntimeParameter => {
		const { typeGuard } = field;
		return {
			name: field.name.name,
			source: field.source?.name,
			type: typeGuard && lowerExpression(typeGuard, scope, context),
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

/** Ohne Verzweigung ist das eine Rekursion ohne Ende. */
function isTailRecursive(literal: ParseFunctionLiteral): boolean {
	const { parent, body } = literal;
	const result = body.at(-1);
	return parent?.type === 'definition'
		&& parent.value === literal
		&& result?.type === 'functionCall'
		&& !!result.functionExpression
		&& isNamedFunction(result.functionExpression, parent.name.name);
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
