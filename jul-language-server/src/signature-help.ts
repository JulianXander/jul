import { getCalledFunctionType, getFileCheckResult, getTypeInfo } from 'jul-compiler/out/checker/check-result.js';
import { ParameterInformation, SignatureHelp } from 'vscode-languageserver-types';
import { findSymbolInScopesWithBuiltIns, getCalledParameterNames, getScopeSymbolTypeInfo } from 'jul-compiler/out/checker/checker.js';
import { toDisplayType, typeToString } from 'jul-compiler/out/checker/type-algebra.js';
import { ParseFunctionCall, ParsedFile, SymbolDefinition, SymbolTable } from 'jul-compiler/out/syntax-tree.js';
import { getTypeMarkdown } from './hover.js';
import { findExpressionInParsedFile } from './symbol-lookup.js';
import { getArgumentPosition, getResolvedType } from './util.js';

/**
 * Die Signaturhilfe für den Funktionsaufruf, in dem der Cursor steht. Keine Hilfe gibt es, wenn
 * der Cursor in keinem Aufruf steht, die Funktion kein Symbol ist oder ihr Wert schon als Fehler
 * gemeldet ist: Eine Signatur dazu wäre erfunden.
 */
export function getSignatureHelp(
	parsed: ParsedFile,
	rowIndex: number,
	columnIndex: number,
): SignatureHelp | undefined {
	const checkResult = getFileCheckResult(parsed);
	// TODO find functiontLiteral, show param + return type
	const { expression, scopes } = findExpressionInParsedFile(parsed, rowIndex, columnIndex);
	if (expression?.parent?.type !== 'functionCall') {
		return undefined;
	}
	const functionCall = expression.parent;
	const functionSymbol = getFunctionSymbolFromFunctionCall(functionCall, scopes);
	if (!functionSymbol) {
		return undefined;
	}
	const normalizedFunctionType = getResolvedType(getScopeSymbolTypeInfo(checkResult, functionSymbol.symbol));
	if (normalizedFunctionType?.julType === 'invalid') {
		return undefined;
	}
	const functionType = functionSymbol.symbol.typeExpression;
	const parameterResults: ParameterInformation[] = [];
	if (functionType?.type === 'functionLiteral') {
		const paramsType = functionType.params;
		if (paramsType.type === 'parameters') {
			paramsType.singleFields.forEach(singleField => {
				parameterResults.push({
					label: singleField.name.name,
					documentation: getTypeMarkdown(getTypeInfo(checkResult, singleField), singleField.description),
				});
			});
			const rest = paramsType.rest;
			if (rest) {
				parameterResults.push({
					label: rest.name.name,
					documentation: getTypeMarkdown(getTypeInfo(checkResult, rest), rest.description),
				});
			}
		}
	}
	const signatureType = getCalledFunctionType(checkResult, functionCall)
		?? getScopeSymbolTypeInfo(checkResult, functionSymbol.symbol)?.type;
	const parameterNames = getCalledParameterNames(checkResult, functionCall.functionExpression!);
	const parameterCount = parameterNames
		? parameterNames.singleNames.length + (parameterNames.restName === undefined ? 0 : 1)
		: 0;
	// Der Rest-Parameter nimmt alles, was hinter den übrigen steht.
	const lastParameterIndex = Math.max(parameterCount - 1, 0);
	const { position } = getArgumentPosition(checkResult, functionCall, rowIndex, columnIndex);
	return {
		signatures: [{
			// Die Signatur, gegen die dieser Aufruf geprüft wurde, mit seinen Argumenten eingesetzt. Für die
			// Anzeige wie im Hover.
			label: signatureType
				? typeToString(toDisplayType(signatureType), 0, 0)
				: functionSymbol.name,
			documentation: functionSymbol.symbol.description,
			parameters: parameterResults,
		}],
		activeParameter: Math.min(position ?? lastParameterIndex, lastParameterIndex),
		activeSignature: 0,
	};
}

function getFunctionSymbolFromFunctionCall(functionCall: ParseFunctionCall, scopes: SymbolTable[]): {
	name: string;
	isBuiltIn: boolean;
	symbol: SymbolDefinition;
} | undefined {
	const functionExpression = functionCall.functionExpression;
	if (functionExpression?.type === 'reference') {
		const functionName = functionExpression.name.name;
		const functionSymbol = findSymbolInScopesWithBuiltIns(functionName, scopes);
		return functionSymbol && {
			...functionSymbol,
			name: functionName,
		};
	}
	return undefined;
}
