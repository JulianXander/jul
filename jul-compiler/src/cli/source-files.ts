import { globSync } from 'fs';
import { join, relative } from 'path';

/**
 * Relativ zum Arbeitsverzeichnis wie rootFolder selbst, damit die Pfade zu denen passen, die der
 * Loader für Importe bildet (join(sourceFolder, importedPath)). Ausgelassen werden node_modules,
 * die Ausgabeordner aller Ziele und Ordner mit . am Anfang (.git, .vscode), dort liegen keine eigenen Quellen.
 * Ordner mit . am Anfang lässt globSync von selbst aus. Ausgelassene Ordner betritt globSync gar
 * nicht erst - bei node_modules oder .git ist das der Großteil der Laufzeit.
 */
export function findTestFiles(rootFolder: string, outputFolderPaths: string[]): string[] {
	return findFiles('**/*.test.jul', rootFolder, outputFolderPaths);
}

/**
 * Alle .jul-Dateien, mit denselben Ausnahmen wie findTestFiles.
 */
export function findJulFiles(rootFolder: string, outputFolderPaths: string[]): string[] {
	return findFiles('**/*.jul', rootFolder, outputFolderPaths);
}

function findFiles(pattern: string, rootFolder: string, outputFolderPaths: string[]): string[] {
	return globSync(pattern, {
		cwd: rootFolder,
		exclude: ['node_modules', ...outputFolderPaths.map(outputFolderPath => relative(rootFolder, outputFolderPath))],
	})
		.map(relativePath => join(rootFolder, relativePath))
		.sort();
}
