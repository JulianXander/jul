import { extname } from 'path';
import { ImportedDependency } from 'jul-compiler/out/syntax-tree.js';
import { Extension } from 'jul-compiler/out/util.js';

/**
 * Wer importiert eine Datei, auch transitiv? ParsedFile.dependencies kennt nur die Vorwärtsrichtung.
 * Gebraucht für die Invalidierung (Typen fließen über Definitionen weiter, b = d) und für die Frage,
 * ob eine .ts/.js-Datei zu einem JUL-Programm gehört.
 */
export class DependencyGraph {
	private readonly dependents = new Map<string, Set<string>>();

	register(filePath: string, dependencies: ImportedDependency[] | undefined): void {
		dependencies?.forEach(({ fullPath }) => {
			let dependentSet = this.dependents.get(fullPath);
			if (!dependentSet) {
				dependentSet = new Set();
				this.dependents.set(fullPath, dependentSet);
			}
			dependentSet.add(filePath);
		});
	}

	unregister(filePath: string, dependencies: ImportedDependency[] | undefined): void {
		dependencies?.forEach(({ fullPath }) => {
			this.dependents.get(fullPath)?.delete(filePath);
		});
	}

	/**
	 * Alle Dateien, die filePath direkt oder transitiv importieren - müssen mit invalidiert
	 * werden, wenn sich filePath ändert (Visited-Set schützt vor zyklischen Importen).
	 */
	getTransitiveDependents(filePath: string): Set<string> {
		const result = new Set<string>();
		const queue = [filePath];
		while (queue.length) {
			const current = queue.shift()!;
			this.dependents.get(current)?.forEach(dependentPath => {
				if (!result.has(dependentPath)) {
					result.add(dependentPath);
					queue.push(dependentPath);
				}
			});
		}
		return result;
	}

	/** Ob eine .jul-Datei die Datei direkt oder transitiv importiert. */
	isImportedFromJul(filePath: string): boolean {
		return [...this.getTransitiveDependents(filePath)].some(dependentPath =>
			extname(dependentPath) === Extension.jul);
	}
}
