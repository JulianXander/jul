import { CheckResult, getFileCheckResult, getCalledFunctionType, getTypeInfo } from 'jul-compiler/out/checker/check-result.js';
import { MarkupContent } from 'vscode-languageserver-types';
import { ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { toDisplayType, typeToString } from 'jul-compiler/out/checker/type-algebra.js';
import { ParseBranching, ParsedFile, PositionedExpression, TypeInfo } from 'jul-compiler/out/syntax-tree.js';
import { findExpressionInParsedFile, getSymbolDefinition, getSymbolInfoTypeInfo } from './symbol-lookup.js';
import { getDeclaredType, getResolvedType } from './util.js';

export function getHover(
	parsedFile: ParsedFile,
	rowIndex: number,
	columnIndex: number,
	parsedDocuments: ParsedDocuments,
): MarkupContent | undefined {
	const checkResult = getFileCheckResult(parsedFile);
	const { expression, scopes } = findExpressionInParsedFile(parsedFile, rowIndex, columnIndex);
	if (!expression) {
		return;
	}
	if (isStatementBranching(expression)) {
		return {
			kind: 'markdown',
			value: statementBranchingHint,
		};
	}

	const foundSymbol = getSymbolDefinition(checkResult, expression, scopes, parsedFile.filePath, parsedDocuments);
	if (foundSymbol) {
		const symbol = foundSymbol.symbol;
		// Die aufgerufene Funktion zeigt die Signatur, gegen die dieser Aufruf geprüft wurde.
		const parent = expression.parent;
		const calledFunctionType = parent?.type === 'functionCall' && parent.functionExpression === expression
			? getCalledFunctionType(checkResult, parent)
			: undefined;
		// Der Typ gehört der Stelle, nicht dem Namen: in einem branch ist er hier verengt.
		// Die Beschreibung steht dagegen nur an der Definition.
		// Ein Feld im Zugriff zeigt den Typ des Zugriffs, nicht den der Felddeklaration: Hinter
		// einer womöglich leeren Quelle kommt Empty hinzu.
		const typeInfo = calledFunctionType
			? { type: calledFunctionType }
			: getTypeInfo(checkResult, expression)
			|| (parent?.type === 'access' && getDeclaredType(checkResult, expression))
			|| getSymbolInfoTypeInfo(foundSymbol, checkResult, parsedDocuments);
		return getTypeMarkdown(typeInfo, symbol.description);
	}

	const typeInfo = getNamedParameterType(checkResult, expression) ?? getDeclaredType(checkResult, expression);
	return typeInfo && getTypeMarkdown(typeInfo, undefined);
}

/**
 * Der Typ des Parameters, den der Name eines Arguments meint. Die Funktion hat dazu kein Symbol, wenn sie kein
 * Literal im Quelltext hat, das gilt für jedes Builtin.
 */
function getNamedParameterType(checkResult: CheckResult, expression: PositionedExpression): TypeInfo | undefined {
	const argument = expression.parent;
	const call = argument?.type === 'namedArgument' && argument.name === expression
		? argument.parent?.parent
		: undefined;
	const functionType = call?.type === 'functionCall'
		? getCalledFunctionType(checkResult, call)
		: undefined;
	const paramsType = functionType && getResolvedType({ type: functionType.ParamsType });
	if (expression.type !== 'name' || paramsType?.julType !== 'parameters') {
		return undefined;
	}
	const type = paramsType.singleNames.find(parameter => parameter.name === expression.name)?.type;
	return type && { type: type };
}

//#region Branching als Anweisung

/**
 * Was ein Branching als Anweisung tut, steht nicht im Quelltext: Ein Treffer beendet die Funktion.
 * Der Hover auf dem ? sagt es.
 */
export const statementBranchingHint = 'Passt ein Arm, ist sein Wert das Ergebnis der Funktion und sie endet hier. Sonst geht es mit der nächsten Zeile weiter.';

/**
 * Ein Branching, das als Anweisung im Rumpf einer Funktion steht. Getroffen wird der Knoten selbst
 * nur am ?, sonst liegt ein Kind (Argumente, Arme, Rest) unter dem Cursor.
 */
function isStatementBranching(expression: PositionedExpression): expression is ParseBranching {
	const parent = expression.parent;
	return expression.type === 'branching'
		&& parent?.type === 'functionLiteral'
		&& parent.body.includes(expression);
}

//#endregion Branching als Anweisung

/**
 * Der Typ für den Hover: Ein Parameter steht für seine Schranke, wo sie eine obere Schranke ist
 * (`(x: Integer) -> Integer`), sonst mit seinem Namen (toDisplayType). Die Meldungen des Checkers
 * zeigen dagegen den Typ, mit dem er rechnet.
 */
export function getTypeMarkdown(
	type: TypeInfo | undefined,
	description: string | undefined,
): MarkupContent {
	const typeString = type
		? `\`\`\`jul
${typeToString(toDisplayType(type.type), 0, 0)}
\`\`\`
`
		: '';
	return {
		kind: 'markdown',
		value: typeString + (description ?? ''),
	};
}
