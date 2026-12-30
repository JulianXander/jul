import { getFileCheckResult } from 'jul-compiler/out/checker/check-result.js';
import { getUnnamedLiterals } from 'jul-compiler/out/checker/checker.js';
import { ErrorCode } from 'jul-compiler/out/compiler-errors.js';
import { getNameInsertion } from 'jul-compiler/out/parser/argument-binding.js';
import { ParsedFile, ParseFunctionCall } from 'jul-compiler/out/syntax-tree.js';
import { CodeAction, CodeActionKind, Diagnostic } from 'vscode-languageserver-types';
import { findExpressionInParsedFile } from './symbol-lookup.js';

/**
 * Quick Fix für JUL2509: schreibt den Namen des Parameters vor jedes Literal, das ihn braucht. Einer je Aufruf für alle
 * seine Literale: Wer eines benennt, benennt auch die anderen.
 */
export function getNameLiteralsCodeActions(
	documentUri: string,
	parsedFile: ParsedFile,
	diagnostics: readonly Diagnostic[],
): CodeAction[] {
	const diagnosticsByCall = new Map<ParseFunctionCall, Diagnostic[]>();
	diagnostics.forEach(diagnostic => {
		const call = diagnostic.code === ErrorCode.unnamedLiteralArgument
			? findCallOfArgument(parsedFile, diagnostic)
			: undefined;
		if (call) {
			diagnosticsByCall.set(call, [...diagnosticsByCall.get(call) ?? [], diagnostic]);
		}
	});
	return [...diagnosticsByCall].map(([call, callDiagnostics]) => {
		const literals = getUnnamedLiterals(getFileCheckResult(parsedFile), call);
		return {
			title: `Name the literals: ${literals.map(({ parameterName }) => parameterName).join(', ')}`,
			kind: CodeActionKind.QuickFix,
			isPreferred: true,
			diagnostics: callDiagnostics,
			edit: {
				changes: {
					[documentUri]: literals.map(getNameInsertion).map(({ rowIndex, columnIndex, text }) => {
						const position = { line: rowIndex, character: columnIndex };
						return { range: { start: position, end: position }, newText: text };
					}),
				},
			},
		};
	});
}

/** Der Aufruf, in dessen Argumentliste die Meldung ein Literal nennt */
function findCallOfArgument(parsedFile: ParsedFile, { range: { start } }: Diagnostic): ParseFunctionCall | undefined {
	const { expression } = findExpressionInParsedFile(parsedFile, start.line, start.character);
	const argumentList = expression?.parent;
	return argumentList?.type === 'arguments' && argumentList.parent?.type === 'functionCall'
		? argumentList.parent
		: undefined;
}
