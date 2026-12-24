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

/**
 * Warum ein Test fehlschlug oder eine Testdatei sich nicht laden ließ.
 */
export interface TestFailure {
	/**
	 * Das verletzte assert oder assume oder die Exception, z.B.
	 * `assert failed: Summe: equal(1 2) returned false`. Mehrzeilig, wenn ein assert seine Zwischenwerte zeigt.
	 */
	failure: string;
	/**
	 * threw: eine andere Exception als die eines verletzten assert oder assume.
	 */
	failureKind: 'assert' | 'assume' | 'threw';
	/**
	 * Das verletzte assert oder assume. Bei threw, wo die Exception im .jul-Quelltext entstand (siehe
	 * ErrorLocator).
	 */
	failureLocation?: TestLocation;
	/**
	 * Der Stacktrace der Exception, wie ihn die Laufzeit liefert, ohne die Meldung davor.
	 */
	stack?: string;
}

interface TestPass {
	failure: undefined;
	failureKind?: undefined;
	failureLocation?: undefined;
	stack?: undefined;
}

export type TestResult = {
	name: string;
	location: TestLocation | undefined;
	durationMs: number;
} & (TestPass | TestFailure);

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
		const failure = violation
			? getViolationFailure(violation)
			: thrown
				? getThrownFailure(thrown.error, getErrorLocation)
				: undefined;
		if (failure) {
			failedCount++;
		}
		report({
			name: registered.name,
			location: registered.location,
			...failure ?? { failure: undefined },
			durationMs: durationMs,
		});
	}
	return {
		testCount: tests.length,
		failedCount: failedCount,
		skippedCount: allTests.length - tests.length,
	};
}

function getViolationFailure(violation: AssertionViolation): TestFailure {
	return {
		failure: getAssertionViolationText(violation),
		failureKind: violation.kind,
		failureLocation: { file: violation.file, row: violation.row, column: violation.column },
		...getStack(violation.error),
	};
}

function getThrownFailure(error: unknown, getErrorLocation: ErrorLocator): TestFailure {
	const failureLocation = error instanceof Error
		? getErrorLocation(error)
		: undefined;
	return {
		failure: `threw ${String(error)}`,
		failureKind: 'threw',
		...failureLocation && { failureLocation: failureLocation },
		...error instanceof Error && getStack(error),
	};
}

function getStack(error: Error): Pick<TestFailure, 'stack'> {
	const frames = getStackFrames(error);
	return frames.length
		? { stack: frames.join('\n') }
		: {};
}

/**
 * Die Zeilen des Stacktrace ohne die Meldung davor, die selbst mehrzeilig sein kann.
 */
function getStackFrames(error: Error): string[] {
	const stack = error.stack ?? '';
	const head = `${String(error)}\n`;
	return stack.startsWith(head)
		? stack.slice(head.length).split('\n')
		: stack.split('\n').slice(1);
}

function getAssertionViolationText(violation: AssertionViolation): string {
	if (violation.kind === 'assume') {
		return `assume violated: ${_shortValueToString(violation.value)} is not ${violation.typeText}`;
	}
	return violation.text;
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
): TestFailure {
	return violation
		? getViolationFailure(violation)
		: getThrownFailure(error, getErrorLocation);
}

/**
 * Die erste Stelle im Stack, die in eine .jul-Datei zeigt. Die gibt es nur mit Source Maps (siehe
 * testProject). Frames in der Runtime und im Compiler fallen so von selbst heraus. Die Datei steht so
 * da wie im Stack, als Pfad oder file-URL: Die Runtime läuft auch im Browser und kennt kein
 * Arbeitsverzeichnis, relativ macht sie der Aufrufer.
 */
function getJulStackLocation(error: Error): TestLocation | undefined {
	for (const frame of getStackFrames(error)) {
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
