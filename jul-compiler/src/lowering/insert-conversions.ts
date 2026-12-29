import { getErasedType, getUpperBoundChoices, upperBoundsFit } from '../checker/type-algebra.js';
import type { CompileTimeType } from '../syntax-tree.js';
import type {
	ConvertedIrModule,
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
} from './ir.js';
import { withoutConversions } from './ir-util.js';
import {
	anyValueType,
	getArgumentTypes,
	getCommonElementType,
	getElementAccessType,
	getFieldAccessType,
	getFieldTypes,
	getKnownCallee,
	getListElementTypes,
	getResultType,
	isSameValueType,
} from './value-types.js';

/**
 * Macht jeden Wechsel des Typs sichtbar, für Backends, bei denen der Typ die Darstellung bestimmt (siehe
 * ConvertedIrModule). Ein Durchgang über die fertige Darstellung: Welchen Typ eine Stelle verlangt, steht in ihr selbst.
 * Nur für Code ohne Fehler.
 */
export function insertConversions(module: IrModule): ConvertedIrModule {
	return {
		...module,
		statements: convertStatements(module.statements, undefined),
		value: module.value && { ...module.value, expression: convertExpression(module.value.expression) },
		areConversionsExplicit: true,
	};
}

/** Die Funktion, zu der die Anweisungen gehören, undefined auf oberster Ebene */
type EnclosingFunction = { readonly irFunction: IrFunction; readonly returnType: CompileTimeType | undefined; } | undefined;

function convertStatements(statements: readonly IrStatement[], enclosing: EnclosingFunction): IrStatement[] {
	return statements.map(statement => convertStatement(statement, enclosing));
}

function convertStatement(statement: IrStatement, enclosing: EnclosingFunction): IrStatement {
	switch (statement.kind) {
		case 'define':
		case 'declare':
		case 'assign':
			return { ...statement, value: convertTo(statement.value, statement.variable.type) };
		case 'compute':
		case 'forEach':
			return { ...statement, body: convertStatements(statement.body, enclosing) };
		case 'if':
			return { ...statement, condition: convertExpression(statement.condition), body: convertStatements(statement.body, enclosing) };
		case 'append': {
			const builderType = statement.builder.type;
			return { ...statement, value: convertTo(statement.value, builderType && getCommonElementType(builderType)) };
		}
		case 'restart':
			return {
				...statement,
				arguments: statement.arguments.map((argument, index) => convertTo(argument, enclosing?.irFunction.parameters[index]?.type)),
			};
		case 'return':
			return { ...statement, value: convertTo(statement.value, enclosing?.returnType) };
		case 'destructure':
		case 'evaluate':
			return { ...statement, value: convertExpression(statement.value) };
		case 'leave':
		case 'next':
		case 'count':
			return statement;
	}
}

//#region Ausdrücke

/** Der Wert an einer Stelle, die type verlangt. undefined: Sie verlangt nichts. */
function convertTo(value: IrExpression, type: CompileTimeType | undefined): IrExpression {
	return type
		? withType(convertExpression(moveLiteral(value, type)), type)
		: convertExpression(value);
}

/** Wechselt vom ursprünglichen Typ aus, ohne Umweg über einen, den der Wert dazwischen hatte */
function withType(value: IrExpression, type: CompileTimeType): IrExpression {
	if (value.type?.julType === 'never') {
		// Einen Wert vom Typ Never gibt es nicht, er passt überall.
		return value;
	}
	const original = withoutConversions(value);
	return !original.type
		|| isSameValueType(original.type, type)
		? original
		: { kind: 'convert', type: type, value: original };
}

/**
 * Baut ein Listen- oder Dictionary-Literal in dem Glied von type, zu dem es gehört: So wechseln seine Teile den Typ, bevor
 * die Liste entsteht, und nicht die fertige Liste danach. Ist das Glied nicht eindeutig, bleibt das Literal, wie es ist.
 */
function moveLiteral(value: IrExpression, type: CompileTimeType): IrExpression {
	if ((value.kind !== 'list' && value.kind !== 'dictionary')
		|| !value.type
		|| isSameValueType(value.type, type)) {
		return value;
	}
	const { type: ownType } = value;
	const choices = getUpperBoundChoices(getErasedType(type));
	const [choice, ...others] = choices.length > 1
		// Die Form allein genügt nicht: [4 ...pair] kann ein Tupel sein, auch wenn daneben eine Liste von Paaren steht.
		? choices.filter(candidate => hasShapeOf(value, candidate) && upperBoundsFit(ownType, candidate))
		: choices.filter(candidate => hasShapeOf(value, candidate));
	return choice && !others.length
		? { ...value, type: choice }
		: value;
}

/** Kann das Literal in diesem Typ entstehen? Ohne Blick in die Teile */
function hasShapeOf(literal: Extract<IrExpression, { kind: 'list' | 'dictionary'; }>, choice: CompileTimeType): boolean {
	if (literal.kind === 'list') {
		return choice.julType === 'list'
			|| (choice.julType === 'tuple'
				&& choice.ElementTypes.length === literal.elements.length
				&& literal.elements.every(element => element.kind !== 'spread'));
	}
	switch (choice.julType) {
		case 'dictionary':
			return true;
		case 'dictionaryLiteral': {
			const { Fields } = choice;
			const hasSpread = literal.fields.some(field => field.kind === 'spread');
			const keys = new Set(literal.fields.flatMap(field => field.kind === 'spread' ? [] : [field.key]));
			return [...keys].every(key => Object.hasOwn(Fields, key))
				&& (hasSpread || Object.keys(Fields).every(key => Fields[key]!.optional || keys.has(key)));
		}
		default:
			return false;
	}
}

/** Der Wert mit seinem eigenen Typ, die Teile sind umgewandelt */
function convertExpression(expression: IrExpression): IrExpression {
	const { type } = expression;
	switch (expression.kind) {
		case 'constant':
		case 'fraction':
		case 'builtin':
		case 'functionType':
		case 'listBuilder':
		case 'builtList':
		case 'import':
		case 'native':
		case 'missing':
		case 'convert':
			return expression;
		case 'variable':
			return known(expression, expression.variable.type);
		case 'text':
			return { ...expression, parts: expression.parts.map(part => typeof part === 'string' ? part : convertExpression(part)) };
		case 'regex':
			return { ...expression, patterns: expression.patterns.map(convertExpression) };
		case 'call':
			return convertCall(expression);
		case 'and':
		case 'or':
			return { ...expression, operands: expression.operands.map(convertExpression) };
		case 'conditional':
			return {
				...expression,
				condition: convertExpression(expression.condition),
				then: convertTo(expression.then, type),
				else: convertTo(expression.else, type),
			};
		case 'match':
			// Welcher Zweig läuft, weiß erst die Laufzeit.
			return known({ ...expression, arguments: convertExpression(expression.arguments), branches: expression.branches.map(convertExpression) }, anyValueType);
		case 'list':
			return { ...expression, elements: convertElements(expression.elements, type ? getListElementTypes(type, expression.elements) : []) };
		case 'dictionary': {
			const types = type
				? getFieldTypes(type, expression.fields)
				: [];
			return {
				...expression,
				fields: expression.fields.map((field, index): IrField | IrSpread => ({ ...field, value: convertTo(field.value, types[index]) })),
			};
		}
		case 'dictionaryType':
			return { ...expression, fields: expression.fields.map((field): IrTypeField | IrSpread => ({ ...field, value: convertExpression(field.value) })) };
		case 'combine':
			return { ...expression, values: expression.values.map(convertExpression) };
		case 'field': {
			const source = convertSource(expression.source);
			return known({ ...expression, source: source }, source.type && getFieldAccessType(source.type, expression.key));
		}
		case 'element': {
			const source = convertSource(expression.source);
			return known({ ...expression, source: source }, source.type && getElementAccessType(source.type, expression.index));
		}
		case 'function':
			return { ...expression, function: convertFunction(expression.function, type) };
		case 'registerTest':
			return { ...expression, name: convertExpression(expression.name), callback: convertExpression(expression.callback) };
		case 'registerProperty':
			return {
				...expression,
				name: convertExpression(expression.name),
				callback: convertExpression(expression.callback),
				settings: expression.settings && convertExpression(expression.settings),
			};
		case 'assert':
			return { ...expression, condition: convertExpression(expression.condition), message: convertExpression(expression.message) };
		case 'record':
		case 'recordIndex':
		case 'measured':
		case 'test':
		case 'unmatched':
		case 'lazyType':
			return { ...expression, value: convertExpression(expression.value) };
	}
}

/**
 * Die Quelle eines Zugriffs. Kennt der Checker sie nur in ihren Teilen genauer (ein eingeengtes Feld), wird aus dem Wert
 * gelesen, wie er ist, und nur das Gelesene wechselt den Typ. Eine Union muss vorher ihr Glied hergeben.
 */
function convertSource(expression: IrExpression): IrExpression {
	const source = convertExpression(expression);
	const original = withoutConversions(source);
	return original.type && getUpperBoundChoices(getErasedType(original.type)).length === 1
		? original
		: source;
}

/**
 * Ein Wert, der ownType trägt, den der Checker hier aber genauer kennt (type des Ausdrucks), etwa nach einer Verzweigung
 * oder als Ergebnis einer generischen Funktion
 */
function known(expression: IrExpression, ownType: CompileTimeType | undefined): IrExpression {
	const { type } = expression;
	return type && ownType && !isSameValueType(ownType, type)
		? withType({ ...expression, type: ownType }, type)
		: expression;
}

function convertCall(call: Extract<IrExpression, { kind: 'call'; }>): IrExpression {
	const callee = getKnownCallee(convertExpression(call.callee));
	return callee.kind === 'builtin' || !callee.type
		? { ...call, callee: callee, arguments: convertElements(call.arguments, []) }
		: known(
			{ ...call, callee: callee, arguments: convertElements(call.arguments, getArgumentTypes(callee.type, call.arguments)) },
			getResultType(callee.type));
}

function convertElements(elements: readonly IrListElement[], types: readonly (CompileTimeType | undefined)[]): IrListElement[] {
	return elements.map((element, index) => element.kind === 'spread'
		? { ...element, value: convertExpression(element.value) }
		: convertTo(element, types[index]));
}

//#endregion Ausdrücke

//#region Funktionen

function convertFunction(irFunction: IrFunction, type: CompileTimeType | undefined): IrFunction {
	const { body, runtimeParameters } = irFunction;
	return {
		...irFunction,
		body: convertStatements(body, { irFunction: irFunction, returnType: type && getResultType(type) }),
		runtimeParameters: runtimeParameters && convertRuntimeParameters(runtimeParameters),
	};
}

function convertRuntimeParameters(parameters: IrRuntimeParameters): IrRuntimeParameters {
	if (parameters.kind !== 'parameters') {
		return { ...parameters, type: convertExpression(parameters.type) };
	}
	const convertParameter = (parameter: IrRuntimeParameter): IrRuntimeParameter =>
		({ ...parameter, type: parameter.type && convertExpression(parameter.type) });
	return { ...parameters, single: parameters.single.map(convertParameter), rest: parameters.rest && convertParameter(parameters.rest) };
}

//#endregion Funktionen
