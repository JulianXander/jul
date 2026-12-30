import type { _runTests, _takeCoverageCounters, TestLocation, TestResult, TestRunOptions } from '../runtime/test-runtime.js';

// Welcher Test welche Funktion erreicht, aus den Zählern der Coverage (EmitOptions.coverage). Damit laufen je Mutant
// nur die Tests, die ihn bemerken können. Ohne IO, das geladene Testbundle liefert der Aufrufer.

//#region Typen

/** Name und Stelle zusammen: Gleiche Namen sind erlaubt, und ein Helfer kann an einer Stelle mehrere Tests anlegen. */
export interface ReachingTest {
	name: string;
	location: TestLocation | undefined;
	durationMs: number;
}

export interface TestReach {
	/** Alle Tests in der Reihenfolge des Laufs */
	tests: ReachingTest[];
	/** Je geladener Datei */
	files: Map<string, FileReach>;
}

interface FileReach {
	/** Knoten-Ids der Funktionsliterale, die schon beim Laden liefen */
	loadFunctionIds: Set<number>;
	/** Je Knoten-Id eines Funktionsliterals die Tests, die es aufrufen */
	testsByFunctionId: Map<number, ReachingTest[]>;
}

/** Der Teil von TestBundleExports, den die Messung braucht. */
interface CoveredTestBundle {
	_runTests: typeof _runTests;
	_takeCoverageCounters: typeof _takeCoverageCounters;
}

//#endregion Typen

/**
 * Führt alle Tests eines frisch geladenen Bundles aus und hält je Test fest, welche Funktionen er aufruft.
 */
export function measureTestReach(
	testBundle: CoveredTestBundle,
	report: (result: TestResult) => void,
	options: Pick<TestRunOptions, 'seed' | 'caseCount'>,
): TestReach {
	// Die Module zählen in denselben Arrays weiter, auch nachdem das Register geleert ist.
	const counters = testBundle._takeCoverageCounters();
	const tests: ReachingTest[] = [];
	const files = new Map([...counters].map(([filePath, fileCounters]): [string, FileReach] =>
		[filePath, { loadFunctionIds: new Set(takeCalledIds(fileCounters)), testsByFunctionId: new Map() }]));
	testBundle._runTests(
		result => {
			const reachingTest: ReachingTest = { name: result.name, location: result.location, durationMs: result.durationMs };
			tests.push(reachingTest);
			counters.forEach((fileCounters, filePath) => {
				const { testsByFunctionId } = files.get(filePath)!;
				takeCalledIds(fileCounters).forEach(functionId => {
					const reachingTests = testsByFunctionId.get(functionId);
					if (reachingTests) {
						reachingTests.push(reachingTest);
					}
					else {
						testsByFunctionId.set(functionId, [reachingTest]);
					}
				});
			});
			report(result);
		},
		options);
	return { tests: tests, files: files };
}

/** Die Knoten-Ids mit einem Zähler über 0. Setzt die Zähler auf 0. */
function takeCalledIds(counters: Float64Array): number[] {
	const calledIds: number[] = [];
	counters.forEach((count, functionId) => {
		if (count) {
			calledIds.push(functionId);
		}
	});
	counters.fill(0);
	return calledIds;
}

/**
 * Die Tests, die eine Änderung in der Funktion bemerken können, leer, wenn keiner sie ausführt. Code, der beim Laden
 * läuft (functionId undefined oder eine dort aufgerufene Funktion), kann jeden Test ändern.
 *
 * Ein Test, der die Funktion im unveränderten Code nicht aufruft, tut es auch im geänderten nicht: Bis zum ersten
 * Aufruf läuft beides gleich.
 */
export function getReachingTests(
	{ tests, files }: TestReach,
	filePath: string,
	functionId: number | undefined,
): readonly ReachingTest[] {
	const file = files.get(filePath);
	if (!file) {
		return [];
	}
	return functionId === undefined || file.loadFunctionIds.has(functionId)
		? tests
		: file.testsByFunctionId.get(functionId) ?? [];
}

/** Für TestRunOptions.isSelected: genau diese Tests, auch in einem anderen Bundle derselben Testdateien. */
export function createTestSelection(
	tests: readonly Pick<ReachingTest, 'name' | 'location'>[],
): (test: Pick<ReachingTest, 'name' | 'location'>) => boolean {
	const getKey = ({ name, location }: Pick<ReachingTest, 'name' | 'location'>): string =>
		JSON.stringify([name, location?.file, location?.row, location?.column]);
	const keys = new Set(tests.map(getKey));
	return test => keys.has(getKey(test));
}
