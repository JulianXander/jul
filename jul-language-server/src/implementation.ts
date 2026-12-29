import { getFileCheckResult } from 'jul-compiler/out/checker/check-result.js';
import { ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { ReferenceIndex } from 'jul-compiler/out/checker/reference-index.js';
import { isCoreLibPath, isNativeDefinition } from 'jul-compiler/out/parser/parser.js';
import { dirname } from 'jul-compiler/out/path-util.js';
import { ParsedFile } from 'jul-compiler/out/syntax-tree.js';
import { escapeReservedJsVariableName } from 'jul-compiler/out/util.js';
import { DefinitionLocation, getDefinitionLocations, toDefinitionLocation } from './definition.js';
import { findExpressionInParsedFile, getSymbolDefinition } from './symbol-lookup.js';

/** Eine TypeScript-Datei mit Implementierungen von Builtins. */
export interface RuntimeSource {
	filePath: string;
	code: string;
}

/**
 * Gehe zu Implementierung für den Ausdruck an der Position: für ein Builtin die Stelle in der Runtime,
 * für eine Definition mit native im Projekt der Export in der Datei jedes Ziels, für alles andere dasselbe wie
 * Gehe zu Definition.
 */
export function getImplementationLocations(
	parsedFile: ParsedFile,
	rowIndex: number,
	columnIndex: number,
	parsedDocuments: ParsedDocuments,
	referenceIndex: ReferenceIndex,
	runtimeSources: readonly RuntimeSource[],
): DefinitionLocation[] {
	const builtInName = getBuiltInNameAt(parsedFile, rowIndex, columnIndex, parsedDocuments);
	const implementation = builtInName === undefined
		? undefined
		: findRuntimeImplementation(builtInName, runtimeSources);
	if (implementation) {
		return [implementation];
	}
	return getDefinitionLocations(parsedFile, rowIndex, columnIndex, parsedDocuments, referenceIndex).flatMap(definition => {
		const implementations = findProjectImplementations(definition, parsedDocuments);
		return implementations.length
			? implementations
			: [definition];
	});
}

/** Leer, wenn an der Stelle keine Definition mit native steht oder ihr die Implementierung fehlt. */
function findProjectImplementations(
	{ filePath, startRowIndex, startColumnIndex }: DefinitionLocation,
	parsedDocuments: ParsedDocuments,
): DefinitionLocation[] {
	const file = filePath === undefined
		? undefined
		: parsedDocuments[filePath];
	const definition = file?.syntax.expressions?.find(expression =>
		isNativeDefinition(expression)
		&& expression.startRowIndex === startRowIndex
		&& expression.startColumnIndex === startColumnIndex);
	if (!definition
		|| !isNativeDefinition(definition)) {
		return [];
	}
	const name = definition.name.name;
	return (file?.dependencies ?? []).flatMap(({ fullPath, platforms }) => {
		const symbols = parsedDocuments[fullPath]?.syntax.symbols;
		return platforms && symbols && Object.hasOwn(symbols, name)
			? [toDefinitionLocation(fullPath, symbols[name]!)]
			: [];
	});
}

/** Der Name der Definition aus der core-lib, auf die der Ausdruck verweist. Auch in der core-lib selbst. */
function getBuiltInNameAt(
	parsedFile: ParsedFile,
	rowIndex: number,
	columnIndex: number,
	parsedDocuments: ParsedDocuments,
): string | undefined {
	const { expression, scopes } = findExpressionInParsedFile(parsedFile, rowIndex, columnIndex);
	const foundSymbol = expression
		&& getSymbolDefinition(getFileCheckResult(parsedFile), expression, scopes, dirname(parsedFile.filePath), parsedDocuments);
	if (!foundSymbol
		|| !foundSymbol.isBuiltIn && !isCoreLibPath(parsedFile.filePath)) {
		return undefined;
	}
	// Ein Feld wie message von Error ist keine Definition und hat keine eigene Implementierung.
	const definition = foundSymbol.symbol.definition;
	return definition?.type === 'definition'
		? definition.name.name
		: undefined;
}

/** Der Export eines Builtins in der Runtime. undefined, wenn der Compiler es selbst übersetzt. */
export function findRuntimeImplementation(
	builtInName: string,
	runtimeSources: readonly RuntimeSource[],
): DefinitionLocation | undefined {
	const exportName = escapeReservedJsVariableName(builtInName);
	for (const { filePath, code } of runtimeSources) {
		const rows = code.split('\n');
		for (const [rowIndex, row] of rows.entries()) {
			const match = /^(export (?:const|function|class) )([\w$]+)/.exec(row);
			if (match?.[2] === exportName) {
				const startColumnIndex = match[1]!.length;
				return {
					filePath: filePath,
					startRowIndex: rowIndex,
					startColumnIndex: startColumnIndex,
					endRowIndex: rowIndex,
					endColumnIndex: startColumnIndex + exportName.length,
				};
			}
		}
	}
	return undefined;
}
