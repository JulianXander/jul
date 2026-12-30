import { globSync } from 'fs';
import { basename, dirname, join, relative, sep } from 'path';

import { configFileName } from './config.js';

/**
 * Relativ zum Arbeitsverzeichnis wie rootFolder selbst, damit die Pfade zu denen passen, die der
 * Loader für Importe bildet (join mit dem Ordner der Datei). Ausgelassen werden node_modules,
 * die Ausgabeordner aller Ziele, Ordner mit eigener jul-config.yaml und Ordner mit . am Anfang (.git, .vscode),
 * dort liegen keine eigenen Quellen. Ordner mit . am Anfang lässt globSync von selbst aus. Ausgelassene Ordner
 * betritt globSync gar nicht erst - bei node_modules oder .git ist das der Großteil der Laufzeit. Nur Ordner mit
 * eigener jul-config.yaml fallen erst danach heraus.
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
	const relativePaths = globSync([pattern, `**/${configFileName}`], {
		cwd: rootFolder,
		exclude: ['node_modules', ...outputFolderPaths.map(outputFolderPath => relative(rootFolder, outputFolderPath))],
	});
	return selectProjectFiles(relativePaths)
		.map(relativePath => join(rootFolder, relativePath))
		.sort();
}

/**
 * Die Quelldateien, die zum Projekt gehören. Ein Unterordner mit eigener jul-config.yaml ist ein eigenes Projekt mit eigenen Zielen
 * und Bibliotheken, seine Dateien prüft und testet nur jul in diesem Ordner.
 * @param relativePaths Quelldateien und jul-config.yaml, relativ zum Ordner des Projekts
 */
export function selectProjectFiles(relativePaths: readonly string[]): string[] {
	const nestedProjectFolders = relativePaths
		.filter(relativePath => basename(relativePath) === configFileName && relativePath !== configFileName)
		.map(configFilePath => dirname(configFilePath) + sep);
	return relativePaths.filter(relativePath =>
		basename(relativePath) !== configFileName
		&& !nestedProjectFolders.some(folder => relativePath.startsWith(folder)));
}
