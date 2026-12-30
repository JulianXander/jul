import { _createRandom } from '../runtime/test-runtime.js';
import { Mutant, MutationKind } from './find-mutants.js';

// Welche der gefundenen Mutanten jul mutate ausführt. Ohne IO.

/** Eine Stelle aus --at: eine Datei, ein Ordner oder eine Zeile einer Datei. */
export interface MutationPlace {
	path: string;
	/** 0-basiert */
	rowIndex?: number;
}

/** pfad oder pfad:zeile, die Zeile 1-basiert. Der Doppelpunkt eines Windows-Laufwerks trennt keine Zeile ab. */
export function parseMutationPlace(text: string): MutationPlace {
	const match = /^(.+):(\d+)$/.exec(text);
	if (!match) {
		return { path: text };
	}
	const row = Number(match[2]);
	if (!row) {
		throw new Error(`Invalid value for option --at: ${text}. Rows start at 1.`);
	}
	const path = match[1]!;
	if (!path.endsWith('.jul')) {
		throw new Error(`Invalid value for option --at: ${text}. Only a *.jul file has rows.`);
	}
	return { path: path, rowIndex: row - 1 };
}

/**
 * Die neuen Zeilen (0-basiert) je Datei aus git diff --unified=0. Gelöschte Zeilen haben keine Stelle mehr, eine Datei, aus der
 * nur gelöscht wurde, hat eine leere Menge.
 */
export function parseChangedRows(diff: string): Map<string, Set<number>> {
	const changedRows = new Map<string, Set<number>>();
	let rows = new Set<number>();
	// Eine hinzugefügte Zeile kann selbst wie ein Dateikopf aussehen, deshalb zählt die Länge des Hunks.
	let hunkRowCount = 0;
	diff.split('\n').forEach(line => {
		if (hunkRowCount && /^[-+]/.test(line)) {
			hunkRowCount--;
			return;
		}
		if (line.startsWith('+++ b/')) {
			rows = new Set();
			// git hängt an einen Pfad mit Leerzeichen einen Tab an.
			changedRows.set(line.slice('+++ b/'.length).replace(/\t$/, ''), rows);
			return;
		}
		const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
		if (hunk) {
			const addedCount = Number(hunk[3] ?? 1);
			const firstRowIndex = Number(hunk[2]) - 1;
			hunkRowCount = Number(hunk[1] ?? 1) + addedCount;
			for (let index = 0; index < addedCount; index++) {
				rows.add(firstRowIndex + index);
			}
		}
	});
	return changedRows;
}

/**
 * Höchstens count Mutanten, gleichmäßig über die Arten verteilt: Eine seltene Art ist ganz dabei, den Rest teilen sich die
 * übrigen. Gleicher Seed und gleiche Mutanten ergeben dieselbe Auswahl, in der Reihenfolge von candidates.
 */
export function sampleMutants<T extends { mutant: Mutant; }>(candidates: readonly T[], count: number, seed: number): T[] {
	const random = _createRandom(seed);
	const groups = [...Map.groupBy(candidates, ({ mutant }): MutationKind => mutant.kind).values()]
		.toSorted((a, b) => a.length - b.length);
	let restCount = count;
	const selected = new Set(groups.flatMap((group, index) => {
		const groupCount = Math.min(group.length, Math.ceil(restCount / (groups.length - index)));
		restCount -= groupCount;
		const rest = [...group];
		return Array.from({ length: groupCount }, () =>
			rest.splice(Math.floor(random() * rest.length), 1)[0]!);
	}));
	return candidates.filter(candidate => selected.has(candidate));
}
