import { ParsedDocuments } from '../checker/checker.js';
import { loadFile, ProjectHost, recheckFile } from './project-loader.js';
import { recheckAllInDependencyOrder } from './stale-files.js';

/**
 * Das geladene Projekt, als stünde in filePath der Text code. documents und host bleiben, wie sie sind: Geprüft wird in
 * Kopien, die Datei selbst und alle, die sie direkt oder über andere importieren. Die übrigen Dateien sind dieselben.
 */
export function replaceSource(
	documents: ParsedDocuments,
	host: ProjectHost,
	filePath: string,
	code: string,
): {
	documents: ParsedDocuments;
	/** Liefert zu filePath den neuen Text, auch beim Bündeln. */
	host: ProjectHost;
	/** Die neu geprüften Dateien, filePath zuerst */
	checkedPaths: string[];
} {
	const newDocuments = { ...documents };
	const newHost: ProjectHost = {
		...host,
		readSource: path => path === filePath
			? { type: 'code', code: code }
			: host.readSource(path),
	};
	const importers = getImporters(documents, filePath);
	importers.forEach(path => {
		// Der Syntaxbaum bleibt nach dem Parsen unverändert, eine flache Kopie nimmt das neue Prüfergebnis auf.
		newDocuments[path] = { ...documents[path]! };
	});
	loadFile(filePath, newDocuments, newHost, code);
	recheckAllInDependencyOrder(
		new Set(importers),
		path => newDocuments[path]?.dependencies?.map(dependency => dependency.fullPath) ?? [],
		path => recheckFile(newDocuments[path]!, newDocuments, newHost));
	return { documents: newDocuments, host: newHost, checkedPaths: [filePath, ...importers] };
}

/** Alle Dateien, die filePath direkt oder über andere importieren, ohne filePath selbst. */
function getImporters(documents: ParsedDocuments, filePath: string): Set<string> {
	const importersByPath = new Map<string, string[]>();
	Object.values(documents).forEach(document => {
		document.dependencies?.forEach(({ fullPath }) => {
			const importers = importersByPath.get(fullPath);
			if (importers) {
				importers.push(document.filePath);
			}
			else {
				importersByPath.set(fullPath, [document.filePath]);
			}
		});
	});
	const reached = new Set([filePath]);
	// Ein Set läuft auch über Einträge, die während des Durchlaufs dazukommen.
	reached.forEach(path => importersByPath.get(path)?.forEach(importer => reached.add(importer)));
	reached.delete(filePath);
	return reached;
}
