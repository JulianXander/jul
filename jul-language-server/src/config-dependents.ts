import { dirname } from 'path';
import { ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { isCoreLibPath } from 'jul-compiler/out/parser/parser.js';
import { splitLibraryImport } from 'jul-compiler/out/project/project-loader.js';
import { isInFolder } from './util.js';

/**
 * Die geladenen Dateien, für die eine geänderte jul-config.yaml etwas anderes bedeuten kann: alle in ihrem Ordner
 * (Ziele, Namen der Bibliotheken) und alle, die eine Bibliothek importieren, denn es kann diese sein.
 */
export function findConfigDependents(configFilePath: string, parsedDocuments: ParsedDocuments): string[] {
	const folder = dirname(configFilePath);
	return Object.values(parsedDocuments)
		.filter(({ filePath, imports }) => filePath !== configFilePath
			&& !isCoreLibPath(filePath)
			&& (isInFolder(folder, filePath)
				|| !!imports?.some(({ path }) => splitLibraryImport(path))))
		.map(({ filePath }) => filePath);
}
