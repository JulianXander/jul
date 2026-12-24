// Laufzeit für `jul test`: Register, Instrumentierung und Ausgabe der Tests.
// Getrennt von runtime.ts, damit nichts davon in einen normalen Build gelangt. Importiert wird
// dieses Modul nur von *.test.jul-Dateien (siehe Emitter) und vom Compiler, der _runTests aufruft -
// beide über denselben Pfad, sonst hätten sie getrennte Register.

import { _createFunction, _Function, _shortValueToString, _takeAssertionViolation, _Text } from './runtime.js';
import type { AssertionViolation } from './runtime.js';

/**
 * Stelle des test-Aufrufs im .jul-Quelltext, 1-basiert. Setzt der Emitter als drittes Argument,
 * es gehört nicht zur Signatur in der core-lib.
 */
export interface TestLocation {
	file: string;
	row: number;
	column: number;
}
interface RegisteredTest {
	name: string;
	callback: () => unknown;
	location: TestLocation | undefined;
}
const registeredTests: RegisteredTest[] = [];
/**
 * Registriert nur, ausgeführt wird erst über _runTests. Ein Test ist bestanden, wenn der Callback
 * durchläuft, ohne ein assume oder assert zu verletzen. Was er liefert, zählt nicht.
 */
export const test = /*#__PURE__*/ _createFunction(
	function test(name: string, callback: () => unknown, location?: TestLocation) {
		registeredTests.push({ name, callback, location });
	},
	{
		singleNames: [
			{
				name: 'name',
				type: _Text
			},
			{
				name: 'callback',
				type: _Function
			},
		]
	}
);
//#region Coverage

const coverageCounters = /*#__PURE__*/ new Map<string, Float64Array>();

/**
 * Für jul test --coverage: die Zähler einer Datei, je Funktionsliteral unter seiner Knoten-Id.
 * Ruft das erzeugte Modul beim Laden auf (EmitOptions.coverage). Float64Array statt Uint32Array:
 * Ein Überlauf nach 2^32 Aufrufen fiele auf 0 und meldete das Literal als nicht gelaufen.
 */
export function _coverageCounters(filePath: string, size: number): Float64Array {
	const counters = new Float64Array(size);
	coverageCounters.set(filePath, counters);
	return counters;
}

/**
 * Die Zähler aller bisher geladenen Dateien, unter dem Pfad, den der Emitter eingesetzt hat. Leert
 * das Register.
 */
export function _takeCoverageCounters(): Map<string, Float64Array> {
	const result = new Map(coverageCounters);
	coverageCounters.clear();
	return result;
}

//#endregion Coverage

export interface TestResult {
	name: string;
	location: TestLocation | undefined;
	/**
	 * Nur bei einem Fehlschlag: das verletzte assert oder assume oder die Exception, z.B.
	 * `assert failed: Summe: equal(1 2) returned false`. Mehrzeilig, wenn ein assert seine Zwischenwerte zeigt.
	 */
	failure: string | undefined;
	/**
	 * Nur bei einer Exception: wo sie im .jul-Quelltext entstand (siehe ErrorLocator).
	 */
	failureLocation?: TestLocation;
	durationMs: number;
}

/**
 * Die Stelle im .jul-Quelltext, an der eine Exception entstand. Ohne Angabe die erste Stelle im
 * Stack, die in eine .jul-Datei zeigt. Die gibt es nur, wenn die Laufzeit Source Maps auf den Stack
 * anwendet (Node). Im Browser rechnet der Aufrufer selbst zurück.
 */
export type ErrorLocator = (error: Error) => TestLocation | undefined;

/**
 * Führt alle bisher registrierten Tests aus und entfernt sie aus dem Register. Jedes Ergebnis geht
 * an report, sobald es feststeht; wie es dargestellt wird, entscheidet der Aufrufer.
 * Mit names nur die Tests, deren Name genau einer davon ist, die übrigen werden übersprungen.
 */
export function _runTests(
	report: (result: TestResult) => void,
	names?: string[],
	getErrorLocation: ErrorLocator = getJulStackLocation,
): { testCount: number; failedCount: number; skippedCount: number; } {
	const allTests = registeredTests.splice(0);
	const tests = names === undefined
		? allTests
		: allTests.filter(candidate => names.includes(candidate.name));
	let failedCount = 0;
	for (const registered of tests) {
		// Ein Bruch aus dem Laden der Module oder einem früheren Test gehört nicht zu diesem.
		_takeAssertionViolation();
		let thrown: { error: unknown; } | undefined;
		const startTime = performance.now();
		try {
			registered.callback();
		}
		catch (error) {
			thrown = { error };
		}
		const durationMs = performance.now() - startTime;
		// Auch wenn JS-Code die Exception abgefangen hat und der Test danach durchläuft.
		const violation = _takeAssertionViolation();
		const passed = !violation && !thrown;
		if (!passed) {
			failedCount++;
		}
		const failureLocation = violation
			? getViolationLocation(violation)
			: thrown?.error instanceof Error
				? getErrorLocation(thrown.error)
				: undefined;
		report({
			name: registered.name,
			location: registered.location,
			failure: passed
				? undefined
				: violation
					? getAssertionViolationText(violation)
					: getThrownText(thrown!.error),
			...failureLocation && { failureLocation: failureLocation },
			durationMs: durationMs,
		});
	}
	return {
		testCount: tests.length,
		failedCount: failedCount,
		skippedCount: allTests.length - tests.length,
	};
}

function getThrownText(error: unknown): string {
	return `threw ${error instanceof Error ? error.message : String(error)}`;
}

function getAssertionViolationText(violation: AssertionViolation): string {
	if (violation.kind === 'assume') {
		return `assume violated: ${_shortValueToString(violation.value)} is not ${violation.typeText}`;
	}
	return violation.text;
}

function getViolationLocation(violation: AssertionViolation): TestLocation {
	return { file: violation.file, row: violation.row, column: violation.column };
}

/**
 * Ein Modul, das beim Laden scheiterte: die Exception und der Bruch eines assume oder assert, der
 * sie auslöste.
 */
export interface LoadFailure {
	error: unknown;
	violation: AssertionViolation | undefined;
}

/**
 * Im catch um ein Modul des Bundles: Holt den Bruch sofort ab. Später gehörte er nicht mehr sicher
 * zu diesem Fehler, weil danach weitere Module laufen und scheitern können.
 */
export function _catchLoadFailure(error: unknown): LoadFailure {
	return { error: error, violation: _takeAssertionViolation() };
}

/**
 * Was beim Laden einer Testdatei schiefging, im Format eines fehlgeschlagenen Tests: ein verletztes
 * assume oder assert auf oberster Ebene eines geladenen Moduls oder eine andere Exception.
 */
export function _getLoadFailure(
	{ error, violation }: LoadFailure,
	getErrorLocation: ErrorLocator = getJulStackLocation,
): { failure: string; failureLocation?: TestLocation; } {
	if (violation) {
		return { failure: getAssertionViolationText(violation), failureLocation: getViolationLocation(violation) };
	}
	const failureLocation = error instanceof Error
		? getErrorLocation(error)
		: undefined;
	return {
		failure: getThrownText(error),
		...failureLocation && { failureLocation: failureLocation },
	};
}

/**
 * Die erste Stelle im Stack, die in eine .jul-Datei zeigt. Die gibt es nur mit Source Maps (siehe
 * testProject). Frames in der Runtime und im Compiler fallen so von selbst heraus. Die erste Zeile
 * des Stacks ist die Meldung und wird übergangen. Die Datei steht so da wie im Stack, als Pfad oder
 * file-URL: Die Runtime läuft auch im Browser und kennt kein Arbeitsverzeichnis, relativ macht sie
 * der Aufrufer.
 */
function getJulStackLocation(error: Error): TestLocation | undefined {
	const frames = error.stack?.split('\n').slice(1) ?? [];
	for (const frame of frames) {
		const match = /((?:file:\/\/)?[^\s()]+\.jul):(\d+):(\d+)/.exec(frame);
		if (match) {
			const [, pathOrUrl, row, column] = match;
			return {
				file: pathOrUrl!,
				row: Number(row),
				column: Number(column),
			};
		}
	}
	return undefined;
}
