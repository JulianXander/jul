import { ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { ReferenceIndex } from 'jul-compiler/out/checker/reference-index.js';
import { ErrorCode } from 'jul-compiler/out/compiler-errors.js';
import { ParsedFile } from 'jul-compiler/out/syntax-tree.js';
import { CodeAction, CodeActionKind, Diagnostic, TextEdit } from 'vscode-languageserver-types';
import { getRenameEdits, getTargetsAt, hasNameConflict } from './references.js';
import { findExpressionInParsedFile } from './symbol-lookup.js';
import { positionedToRange } from './util.js';

/**
 * Quick Fix für JUL2601: benennt um, hängt `$` an oder nimmt es weg, samt allen Verwendungen.
 * @param toUri wie eine Datei in der WorkspaceEdit benannt wird, im Browser ist das der Pfad selbst
 */
export function getStreamSuffixCodeActions(
	parsedFile: ParsedFile,
	documents: ParsedDocuments,
	referenceIndex: ReferenceIndex,
	diagnostics: readonly Diagnostic[],
	toUri: (filePath: string) => string,
): CodeAction[] {
	return diagnostics.flatMap((diagnostic): CodeAction[] => {
		if (diagnostic.code !== ErrorCode.streamSuffix) {
			return [];
		}
		const { start } = diagnostic.range;
		const targets = getTargetsAt(parsedFile, start.line, start.character, documents, referenceIndex);
		if (!targets?.length) {
			return [];
		}
		const { expression } = findExpressionInParsedFile(parsedFile, start.line, start.character);
		const currentName = expression?.type === 'name'
			? expression.name
			: undefined;
		if (!currentName) {
			return [];
		}
		const newName = currentName.endsWith('$')
			? currentName.slice(0, -1)
			: currentName + '$';
		if (targets.some(target => hasNameConflict(newName, target.filePath, documents))) {
			return [];
		}
		const changes: { [uri: string]: TextEdit[]; } = {};
		getRenameEdits(targets, newName, referenceIndex, documents).forEach(edit => {
			(changes[toUri(edit.filePath)] ??= []).push({ range: positionedToRange(edit), newText: edit.newText });
		});
		return [{
			title: `Rename to ${newName}`,
			kind: CodeActionKind.QuickFix,
			isPreferred: true,
			diagnostics: [diagnostic],
			edit: { changes: changes },
		}];
	});
}
