import { CheckResult, getExpectedType, getTypeInfo } from 'jul-compiler/out/checker/check-result.js';
import { asParametersType, dereferenceIndexFromObject, dereferenceNameFromObject, getResolvedUpperBound, isFunctionType } from 'jul-compiler/out/checker/type-algebra.js';
import { getCalledParameterNames, getKnownLength } from 'jul-compiler/out/checker/checker.js';
import { Positioned } from 'jul-compiler/out/compiler-errors.js';
import { ArgumentBinder } from 'jul-compiler/out/parser/argument-binding.js';
import { getCheckedEscapableName } from 'jul-compiler/out/parser/parser-utils.js';
import { isAbsolute, relative } from 'jul-compiler/out/path-util.js';
import {
	CompileTimeType,
	ParseFunctionCall,
	PositionedExpression,
	ResolvedType,
	TypeInfo,
	UpperBoundViewOf,
} from 'jul-compiler/out/syntax-tree.js';
import { Range } from 'vscode-languageserver-types';
import { URI } from 'vscode-uri';

export function positionedToRange(positioned: Positioned): Range {
	return {
		start: {
			line: positioned.startRowIndex,
			character: positioned.startColumnIndex,
		},
		end: {
			line: positioned.endRowIndex,
			character: positioned.endColumnIndex,
		},
	};
}

export function pathToUri(path: string): string {
	return URI.file(path).toString();
}

/** Ob die Datei im Ordner oder darunter liegt. */
export function isInFolder(folder: string, filePath: string): boolean {
	const relativePath = relative(folder, filePath);
	// Auf einem anderen Laufwerk bleibt der Pfad absolut.
	return !/^\.\.([\\/]|$)/.test(relativePath) && !isAbsolute(relativePath);
}

/**
 * Für Fragen an den Typ (Felder, Parameter, ist es eine Funktion): die Schranke ohne Alias. Zur
 * Anzeige mit Aliasnamen upperBoundToString.
 */
export function getResolvedType(typeInfo: TypeInfo | undefined): UpperBoundViewOf<ResolvedType> | undefined {
	return typeInfo && getResolvedUpperBound(typeInfo.type);
}

/**
 * Erwarteter Typ des `prefixArgument` bei einem Infix-Aufruf (`a.f(...)`) - der erste Parameter
 * von `f`. Wird von getDeclaredType (Hover, Completion, ...) genutzt, nicht nur von Completion.
 */
export function getPrefixArgumentDeclaredType(checkResult: CheckResult, functionCall: ParseFunctionCall): CompileTimeType | undefined {
	const functionExpression = functionCall.functionExpression;
	if (!functionExpression) {
		return undefined;
	}
	const functionType = getResolvedType(getTypeInfo(checkResult, functionExpression));
	if (!functionType || !isFunctionType(functionType)) {
		return undefined;
	}
	const paramsType = asParametersType(functionType.ParamsType);
	if (!paramsType) {
		return undefined;
	}
	return paramsType.singleNames[0]?.type ?? paramsType.rest?.type;
}

export interface ArgumentPosition {
	/** Position des Parameters, der Empfänger zählt mit. undefined hinter einem Spread unbekannter Länge. */
	position: number | undefined;
	/** Steht an der Stelle schon ein Name (`f(a = |)`)? */
	hasName: boolean;
}

/** Welches Argument eines Aufrufs an der Cursorposition steht oder dort als nächstes käme */
export function getArgumentPosition(
	checkResult: CheckResult,
	functionCall: ParseFunctionCall,
	rowIndex: number,
	columnIndex: number,
): ArgumentPosition {
	const functionExpression = functionCall.functionExpression;
	const parameterNames = functionExpression && getCalledParameterNames(checkResult, functionExpression);
	const binder = new ArgumentBinder(parameterNames, functionCall.prefixArgument ? 1 : 0);
	for (const argument of functionCall.arguments?.values ?? []) {
		const isBehindCursor = argument.startRowIndex > rowIndex
			|| (argument.startRowIndex === rowIndex && argument.startColumnIndex > columnIndex);
		if (isBehindCursor) {
			break;
		}
		const isBeforeCursor = argument.endRowIndex < rowIndex
			|| (argument.endRowIndex === rowIndex && argument.endColumnIndex < columnIndex);
		if (argument.type === 'namedArgument') {
			// Hinter `a = ` steht der Cursor noch in diesem Argument.
			if (!isBeforeCursor || !argument.value) {
				return { position: binder.addNamed(argument).position, hasName: true };
			}
			binder.addNamed(argument);
			continue;
		}
		if (!isBeforeCursor) {
			break;
		}
		if (argument.type === 'spread') {
			const spreadType = getTypeInfo(checkResult, argument.value)?.type;
			binder.addSpread(argument, spreadType && getKnownLength(spreadType));
			continue;
		}
		binder.addValue(argument);
	}
	return {
		position: binder.openSpreadPosition === undefined
			? binder.argumentCount
			: undefined,
		hasName: false,
	};
}

export function getDeclaredResolvedType(checkResult: CheckResult, expression: PositionedExpression): ResolvedType | undefined {
	return getResolvedType(getDeclaredType(checkResult, expression));
}

/**
 * Der Typ, den die Stelle verlangt, an der der Ausdruck steht. Den merkt sich der Checker am
 * Ausdruck (expectedType), samt der Zuordnung von Argumenten, Elementen und Feldern. Für
 * Referenzen und Aufrufe ist es dagegen der eigene Typ.
 */
export function getDeclaredType(checkResult: CheckResult, expression: PositionedExpression): TypeInfo | undefined {
	switch (expression.type) {
		case 'functionCall':
			return getTypeInfo(checkResult, expression);
		case 'name': {
			if (expression.parent?.type === 'access') {
				return getDeclaredType(checkResult, expression.parent);
			}
			break;
		}
		case 'access': {
			const nestedKey = expression.key;
			if (!nestedKey) {
				return undefined;
			}
			const sourceType = getDeclaredResolvedType(checkResult, expression.source);
			if (!sourceType) {
				return undefined;
			}
			switch (nestedKey.type) {
				case 'index': {
					const dereferencedType = dereferenceIndexFromObject(nestedKey.name, sourceType);
					if (!dereferencedType) {
						return undefined;
					}
					return { type: dereferencedType };
				}
				case 'name':
				case 'text': {
					const fieldName = getCheckedEscapableName(nestedKey);
					if (fieldName === undefined) {
						return undefined;
					}
					const dereferencedType = dereferenceNameFromObject(fieldName, sourceType);
					if (!dereferencedType) {
						return undefined;
					}
					return { type: dereferencedType };
				}
				default: {
					const assertNever: never = nestedKey;
					throw new Error(`Unexpected nestedKey.type ${(assertNever as PositionedExpression).type}`);
				}
			}
		}
		case 'reference': {
			return getTypeInfo(checkResult, expression);
		}
		default:
			break;
	}
	const expectedType = getExpectedType(checkResult, expression);
	if (expectedType) {
		return { type: expectedType };
	}
	// Stellen, an denen der Checker keinen erwarteten Typ merkt.
	switch (expression.parent?.type) {
		case 'definition':
			// Ohne Typguard verlangt die Definition nichts, angezeigt wird der eigene Typ des Werts.
			return expression.parent.value === expression && !expression.parent.typeGuard
				? getTypeInfo(checkResult, expression)
				: undefined;
		case 'functionCall': {
			// Das Präfix-Argument wird inferiert, bevor die aufgerufene Funktion bekannt ist.
			if (expression.parent.prefixArgument === expression) {
				const prefixArgumentType = getPrefixArgumentDeclaredType(checkResult, expression.parent);
				return prefixArgumentType && { type: prefixArgumentType };
			}
			// Die Argumentliste als Ganzes, z.B. für den Hover auf ihrer Klammer.
			if (expression.parent.arguments !== expression) {
				return undefined;
			}
			const functionType = getResolvedType(getTypeInfo(checkResult, expression.parent.functionExpression));
			if (!functionType || !isFunctionType(functionType)) {
				return undefined;
			}
			return { type: functionType.ParamsType };
		}
		default:
			return undefined;
	}
}

