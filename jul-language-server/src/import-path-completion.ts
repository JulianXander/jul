import { dirname, extname, join } from 'path';
import { CompletionItem, CompletionItemKind } from 'vscode-languageserver-types';
import { Library, splitLibraryImport } from 'jul-compiler/out/project/project-loader.js';
import { isDefined, isValidExtension } from 'jul-compiler/out/util.js';

export interface FolderEntry {
	name: string;
	isFolder: boolean;
}

/**
 * Vorschläge im Pfad eines Imports: die Namen der Bibliotheken, solange der Pfad noch einer werden kann, dazu
 * die Dateien und Ordner im Ordner, den er schon nennt.
 */
export function getImportPathCompletionItems(
	/** Der Pfad, wie er im Code steht */
	importPath: string,
	documentPath: string,
	libraries: ReadonlyMap<string, Library>,
	/** Undefined, wenn es den Ordner nicht gibt. */
	readFolder: (folderPath: string) => FolderEntry[] | undefined,
): CompletionItem[] {
	const libraryImport = splitLibraryImport(importPath);
	if (libraryImport) {
		const library = libraries.get(libraryImport.libraryName);
		return library?.type === 'library'
			? getFileItems(library.folder, libraryImport.path, '', documentPath, readFolder)
			: [];
	}
	const libraryItems = /[./\\]/.test(importPath)
		? []
		: [...libraries]
			.filter(([, library]) => library.type === 'library')
			.map(([name]): CompletionItem => ({
				label: `${name}:`,
				insertText: `${name}:`,
				kind: CompletionItemKind.Module,
			}));
	return [
		...libraryItems,
		...getFileItems(dirname(documentPath), importPath, importPath ? '' : './', documentPath, readFolder),
	];
}

function getFileItems(
	rootFolder: string,
	/** Relativ zu rootFolder, ein Ordner oder ein angefangener Name darin */
	path: string,
	insertPrefix: string,
	documentPath: string,
	readFolder: (folderPath: string) => FolderEntry[] | undefined,
): CompletionItem[] {
	const candidates = [join(rootFolder, path), join(rootFolder, dirname(path)), rootFolder];
	for (const folder of candidates) {
		const entries = readFolder(folder);
		if (entries) {
			return entries
				.map(entry => getFileItem(entry, join(folder, entry.name) === documentPath, insertPrefix))
				.filter(isDefined);
		}
	}
	return [];
}

function getFileItem({ name, isFolder }: FolderEntry, isDocument: boolean, insertPrefix: string): CompletionItem | undefined {
	// TODO nur Ordner, die importierbare Dateien enthalten vorschlagen
	if (!isFolder && (isDocument || !isValidExtension(extname(name)))) {
		return undefined;
	}
	return {
		label: name,
		insertText: insertPrefix + name,
		kind: isFolder
			? CompletionItemKind.Folder
			: CompletionItemKind.File,
	};
}
