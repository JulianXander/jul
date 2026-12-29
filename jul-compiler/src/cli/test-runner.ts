import { appendFileSync, writeFileSync } from 'fs';
import { registerHooks } from 'module';
import { isAbsolute, join, relative, resolve } from 'path';
import { RawSourceMap } from 'source-map';
import { fileURLToPath, pathToFileURL } from 'url';
import { format } from 'util';
import { bundle, TestBundleExports } from '../emitter/js/bundler.js';
import type { PropertyCases, TestFailure, TestLocation, TestResult } from '../runtime/test-runtime.js';
import { CoverageTotals, FileCoverage, getCoverageTotals, getFileCoverage } from '../testing/coverage.js';
import { collapseStack } from '../testing/stack-text.js';
import { ParsedDocuments } from '../checker/checker.js';
import { CompilerError, ErrorCode, errorInfos, Positioned } from '../compiler-errors.js';
import { hasBuildBlockingError, loadFile, ProjectHost } from '../project/project-loader.js';
import { createFileSystemHost } from '../project/node-host.js';
import { isTestFilePath, Platform } from '../util.js';
import { executingDirectory } from '../node-util.js';
import { BuildTarget, formatBundleErrors, getNotFoundErrors, getPlatforms, ProjectError, readRuntimeSource, reportErrors, runtimeSourcePath } from './build.js';
import { colorize, ConsoleColor, durationSuffix, LiveRenderer, pluralize } from './console-output.js';
import { findJulFiles, findTestFiles } from './source-files.js';

const testRuntimeSourcePath = join(executingDirectory, 'runtime', 'test-runtime.js');
/**
 * Unter diesem Namen lädt jul test sein Bundle aus dem Projektordner, ohne es zu schreiben.
 */
const testBundleFileName = 'jul-test.bundle.js';

export interface TestProjectOptions {
	/**
	 * Nur diese Testdateien, relativ zum Arbeitsverzeichnis oder absolut.
	 */
	files?: string[];
	/**
	 * Nur die Tests, deren Name genau einer davon ist.
	 */
	names?: string[];
	/**
	 * Schreibt je Ereignis eine JSON-Zeile in diese Datei (TestReportEvent), für Werkzeuge wie den
	 * Test Explorer. Die Terminalausgabe bleibt unverändert.
	 */
	reportPath?: string;
	/**
	 * Zählt, wie oft jedes Funktionsliteral der .jul-Dateien des Projekts lief (ohne *.test.jul und
	 * node_modules), und meldet die Quote in der Schlusszeile und als Report-Ereignis coverage.
	 */
	coverage?: boolean;
	/**
	 * Woraus testProperty seine Werte erzeugt. Ohne Angabe ist er fest, siehe parseSeed.
	 */
	seed?: number;
	/**
	 * Zahl der Fälle für jedes testProperty, geht vor dessen eigene Einstellung.
	 */
	caseCount?: number;
	/**
	 * Hinweise mit ausgeben (--hints), wie beim Build.
	 */
	hints?: boolean;
}

/** Der Wert von --seed: eine ganze Zahl ab 0 oder random, dann ein neu gewürfelter Seed. */
export function parseSeed(text: string): number {
	if (text === 'random') {
		return Math.floor(Math.random() * 2 ** 32);
	}
	return parseWholeNumber('--seed', text, 0, 'a whole number or random');
}

/** Der Wert von --cases */
export function parseCaseCount(text: string): number {
	return parseWholeNumber('--cases', text, 1, 'a positive whole number');
}

function parseWholeNumber(optionName: string, text: string, min: number, expected: string): number {
	const value = Number(text);
	if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < min) {
		throw new Error(`Invalid value for option ${optionName}: ${text}. Expected ${expected}.`);
	}
	return value;
}

/**
 * Die Ziele des Projekts und immer node, weil die Tests dort laufen: Auch ein Projekt nur für den Browser oder nur für
 * native braucht dafür die Implementierungen zu native.
 */
export function getTestPlatforms(targets: BuildTarget[]): Platform[] {
	return [...new Set<Platform>([...getPlatforms(targets), 'node'])];
}

/**
 * Checkt alle *.test.jul unterhalb von rootFolder samt ihrer Importe, bündelt sie im Testmodus
 * (TestBundleOptions) und führt die Tests aus. Anders als compileProject entsteht keine Datei: Das
 * Bundle wird über einen Module-Hook aus dem Speicher geladen, im laufenden Prozess.
 */
export async function testProject(
	rootFolder: string,
	// jul test läuft unter Node, die Importe in .ts/.js werden aber für alle Ziele geprüft wie im
	// Build. Die Ausgabeordner bleiben bei der Suche nach Tests außen vor.
	targets: BuildTarget[],
	{ files, names, reportPath, coverage = false, seed, caseCount, hints = false }: TestProjectOptions = {},
): Promise<void> {
	const startTime = performance.now();
	const renderer = new LiveRenderer();
	const writeReport = reportPath
		? createTestReport(reportPath)
		: () => { };
	const outputFolderPaths = targets.map(target => target.outputFolderPath);
	const allTestFilePaths = findTestFiles(rootFolder, outputFolderPaths);
	let testFilePaths = allTestFilePaths;
	if (files) {
		const resolvedFiles = files.map(file => resolve(file));
		const unknownFiles = resolvedFiles.filter(file =>
			!allTestFilePaths.some(testFilePath => resolve(testFilePath) === file));
		if (unknownFiles.length) {
			throw new Error(`Not a *.test.jul file below ${rootFolder}: ${unknownFiles.join(', ')}`);
		}
		testFilePaths = allTestFilePaths.filter(testFilePath => resolvedFiles.includes(resolve(testFilePath)));
	}
	renderer.start(String(testFilePaths.length), 'test files');

	//#region load
	renderer.startStep('compiling');
	const host: ProjectHost = {
		...createFileSystemHost({ reportBranchingFallback: hints, platforms: getTestPlatforms(targets) }),
		onParsed: parsed => renderer.updateDetail(parsed.filePath),
		onProgress: () => renderer.tick(),
	};
	const documents: ParsedDocuments = {};
	const notFoundPaths = testFilePaths.filter(filePath => loadFile(filePath, documents, host) === 'notFound');
	//#endregion load

	//#region report errors
	// Fehler im Code halten den Lauf nicht auf, nur Projektfehler und Fehler mit blocksBuild (wie im
	// Build). Ein statisch
	// fehlschlagender Test (JUL5200) bleibt ungemeldet: Der Lauf führt ihn als fehlgeschlagen, samt
	// Argumentwerten, die statische Meldung wäre daneben doppelt.
	const projectErrors = getNotFoundErrors(notFoundPaths);
	const { hasError, errorCount, summary } = reportErrors(documents, projectErrors, host, renderer, [ErrorCode.testFails], hints);
	if (projectErrors.length
		|| hasBuildBlockingError(documents)) {
		writeReport({ type: 'compileFailed', errors: getCompileErrors(documents, projectErrors, [ErrorCode.testFails]) });
		renderer.finish([`${colorize('compiling failed', ConsoleColor.lightRed)} ${summary} ${durationSuffix(startTime)}`]);
		process.exitCode = 1;
		return;
	}
	if (!testFilePaths.length) {
		writeReport({ type: 'finished', testCount: 0, failedCount: 0, skippedCount: 0 });
		renderer.finish([`${colorize('no *.test.jul files found', ConsoleColor.lightRed)} in ${rootFolder} ${durationSuffix(startTime)}`]);
		process.exitCode = 1;
		return;
	}
	//#endregion report errors

	//#region coverage load
	// Auch die Dateien, die kein Test importiert: Sie laufen nie und gehen mit 0 in die Quote ein.
	// Erst nach der Fehlerausgabe, die bleibt dieselbe wie ohne Coverage.
	const coveredFilePaths = coverage
		? findJulFiles(rootFolder, outputFolderPaths).filter(filePath =>
			!isTestFilePath(filePath)
			&& !relative(rootFolder, filePath).split(/[\\/]/).some(segment => segment === '..' || segment === 'node_modules'))
		: [];
	coveredFilePaths.forEach(filePath => {
		loadFile(filePath, documents, host);
	});
	//#endregion coverage load

	//#region bundle
	// Im Projektordner, damit Node die externen Pakete wie beim Build über node_modules findet. Die
	// Datei wird nie geschrieben, der Hook unten liefert den Text.
	renderer.startStep('bundling');
	const bundlePath = join(resolve(rootFolder), testBundleFileName);
	const result = bundle({
		entryFilePaths: testFilePaths,
		documents: documents,
		host: host,
		// jul test läuft unter Node.
		platform: 'node',
		cli: false,
		checkAssertions: true,
		runtime: readRuntimeSource(runtimeSourcePath),
		shakeRuntime: true,
		test: {
			runtime: readRuntimeSource(testRuntimeSourcePath),
			coveredFilePaths: coveredFilePaths,
		},
		bundleFilePath: bundlePath,
	});
	if (result.type === 'errors') {
		renderer.finishStep('failed');
		renderer.log(formatBundleErrors(result.errors, host));
		writeReport({ type: 'compileFailed', errors: result.errors.map(error => toReportError(error.filePath, error)) });
		renderer.finish([`${colorize('bundling failed', ConsoleColor.lightRed)} ${summary} ${durationSuffix(startTime)}`]);
		process.exitCode = 1;
		return;
	}
	renderer.finishStep('done');
	//#endregion bundle

	//#region run
	renderer.startStep('testing');
	// Bei --seed random steht er sonst nirgends, wenn alle Tests bestehen.
	if (seed !== undefined) {
		renderer.log(`seed ${seed}`);
	}
	// Was Tests und importierte Dateien ausgeben (log), gehört wie die Testergebnisse ins
	// Scrollback über dem Frame. Direkt auf stdout geschrieben, zerrisse es den Frame.
	const originalConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
	const logAboveFrame = (...args: unknown[]) => renderer.log(format(...args));
	console.log = console.info = console.warn = console.error = logAboveFrame;
	const bundleUrl = pathToFileURL(bundlePath).href;
	// Inline, der Testlauf schreibt nichts auf die Platte.
	const bundleSource = appendSourceMapUrl(result.js, getInlineSourceMapUrl(result.sourceMap));
	const hooks = registerHooks({
		resolve: (specifier, context, nextResolve) =>
			specifier === bundleUrl
				? { url: bundleUrl, shortCircuit: true }
				: nextResolve(specifier, context),
		load: (url, context, nextLoad) =>
			url === bundleUrl
				? { source: bundleSource, format: 'module', shortCircuit: true }
				: nextLoad(url, context),
	});
	let testCount = 0;
	let failedCount = 0;
	let skippedCount = 0;
	let loadFailedCount = 0;
	let counters: Map<string, Float64Array> | undefined;
	// Vor dem import: Node wendet Source Maps nur auf Module an, die danach geladen werden.
	// Stacktraces aus Tests zeigen dann auf die .jul-Stelle.
	process.setSourceMapsEnabled(true);
	// Bei einer Endlosrekursion stünden sonst nur ihre letzten Aufrufe im Stacktrace, nicht der Weg
	// dorthin. Die Wiederholungen fasst collapseStack zusammen.
	const originalStackTraceLimit = Error.stackTraceLimit;
	Error.stackTraceLimit = Infinity;
	try {
		// Registriert die Tests beim Laden, ausgeführt werden sie erst danach gemeinsam. Ein Fehler
		// beim Laden (etwa ein verletztes assert auf oberster Ebene) trifft nur die Testdateien, die
		// das gescheiterte Modul importieren, die übrigen laufen weiter (siehe TestBundleOptions).
		// Wirft der import selbst, fehlt ein externes Paket: Dann lädt keine Testdatei.
		const testBundle: TestBundleExports = await import(bundleUrl);
		testBundle.$$loadFailures.forEach(([testFilePath, loadFailure]) => {
			if (!loadFailure) {
				return;
			}
			loadFailedCount++;
			const failure = toCliFailure(testBundle._getLoadFailure(loadFailure));
			renderer.log(formatLoadFailure(testFilePath, failure));
			writeReport({
				type: 'loadFailed',
				file: resolve(testFilePath),
				failure: failure.failure,
				failureLocation: toAbsoluteLocation(failure.failureLocation),
				stack: failure.stack,
			});
		});
		({ testCount, failedCount, skippedCount } = testBundle._runTests(
			rawResult => {
				const result: TestResult = rawResult.failure === undefined
					? rawResult
					: { ...rawResult, ...toCliFailure(rawResult) };
				renderer.log(formatTestResult(result));
				writeReport(toReportResult(result));
			},
			{ names: names, seed: seed, caseCount: caseCount }));
		counters = testBundle._takeCoverageCounters();
	}
	finally {
		hooks.deregister();
		Error.stackTraceLimit = originalStackTraceLimit;
		Object.assign(console, originalConsole);
	}
	let coverageTotals: CoverageTotals | undefined;
	if (coverage) {
		const fileCoverages = [...result.coverageIds].map(([filePath, coverageIds]) =>
			getFileCoverage(documents[filePath]!, new Set(coverageIds), counters?.get(filePath)));
		coverageTotals = getCoverageTotals(fileCoverages);
		writeReport(toReportCoverage(coverageTotals, fileCoverages));
	}
	writeReport({ type: 'finished', testCount: testCount, failedCount: failedCount, skippedCount: skippedCount, seed: seed });
	// Ohne Treffer wäre der Lauf sonst grün, ein Tippfehler im Namen fiele nicht auf.
	if (names !== undefined && !testCount) {
		renderer.finishStep('failed');
		renderer.finish([`${colorize(`no test named ${names.join(' or ')}`, ConsoleColor.lightRed)} - ${pluralize(skippedCount, 'test')} skipped ${durationSuffix(startTime)}`]);
		process.exitCode = 1;
		return;
	}
	const hasFailure = failedCount > 0 || loadFailedCount > 0;
	renderer.finishStep(hasFailure ? 'failed' : 'done');
	renderer.finish([`${formatTestSummary({
		testCount: testCount,
		failedCount: failedCount,
		skippedCount: skippedCount,
		loadFailedCount: loadFailedCount,
		errorCount: errorCount,
		coverage: coverageTotals,
	})} ${durationSuffix(startTime)}`]);
	if (hasFailure || hasError) {
		process.exitCode = 1;
	}
	//#endregion run
}

/**
 * Die Schlusszeile von jul test ohne Dauer.
 */
export function formatTestSummary(counts: {
	testCount: number;
	failedCount: number;
	skippedCount: number;
	loadFailedCount: number;
	/**
	 * Fehler im Code (ohne Warnungen und Hinweise).
	 */
	errorCount: number;
	/**
	 * Nur mit jul test --coverage.
	 */
	coverage?: CoverageTotals;
}): string {
	const { testCount, failedCount, skippedCount, loadFailedCount, errorCount, coverage } = counts;
	const hasFailure = failedCount > 0 || loadFailedCount > 0;
	const testSummary = [
		`- ${pluralize(testCount, 'test')}`,
		...failedCount ? [`${failedCount} failed`] : [],
		...skippedCount ? [`${skippedCount} skipped`] : [],
		...loadFailedCount ? [`${pluralize(loadFailedCount, 'file')} failed to load`] : [],
		...errorCount ? [pluralize(errorCount, 'error')] : [],
		...coverage ? [formatCoverage(coverage)] : [],
	].join(', ');
	// Bei Fehlern im Code kein "passed", auch wenn alle Tests grün sind: Wer die Zeile überfliegt
	// oder nach "passed" filtert, hielte den Lauf sonst für grün.
	return hasFailure
		? `${colorize('tests failed', ConsoleColor.lightRed)} ${testSummary}`
		: errorCount
			? `${colorize('tests finished with errors', ConsoleColor.lightRed)} ${testSummary}`
			: `${colorize('tests passed', ConsoleColor.green)} ${testSummary}`;
}

/**
 * Abgerundet, damit 100 % nur dasteht, wenn wirklich alles lief.
 */
function formatCoverage({ coveredCount, functionCount }: CoverageTotals): string {
	if (!functionCount) {
		return 'coverage - (0 functions)';
	}
	return `coverage ${Math.floor(coveredCount / functionCount * 100)} % (${coveredCount}/${functionCount} functions)`;
}

/**
 * Bestandene Tests grün, fehlgeschlagene rot samt Stelle, darunter eingerückt, was stattdessen
 * herauskam.
 */
export function formatTestResult(result: TestResult): string {
	if (result.failure === undefined) {
		return colorize(`✓ ${result.name}`, ConsoleColor.green) + (result.cases ? ` - ${formatPropertyCases(result.cases)}` : '');
	}
	return `${colorize(`✗ ${result.name}${formatTestLocation(result.location)}`, ConsoleColor.lightRed)}\n${formatFailure(result)}`;
}

function formatPropertyCases({ count, isComplete }: PropertyCases): string {
	return (isComplete ? 'all ' : '') + pluralize(count, 'case');
}

/**
 * Eine Testdatei, die sich nicht laden ließ, wie ein fehlgeschlagener Test.
 */
export function formatLoadFailure(testFilePath: string, failure: TestFailure): string {
	return `${colorize(`✗ ${testFilePath} failed to load`, ConsoleColor.lightRed)}\n${formatFailure(failure)}`;
}

/**
 * Eingerückt, die Stelle hinter der ersten Zeile: Darunter stehen die Zwischenwerte eines assert und der
 * Stacktrace.
 */
function formatFailure(failure: TestFailure): string {
	const [firstRow, ...otherRows] = failure.failure.split('\n');
	return [
		firstRow + formatTestLocation(failure.failureLocation),
		...otherRows,
		...isStackShown(failure)
			? failure.stack.split('\n')
			: [],
	]
		.map(row => `    ${row}`)
		.join('\n');
}

/**
 * Bei einem assert direkt im Test sagt der Stacktrace nicht mehr als die Stelle: Er zeigt nur, wenn
 * weitere .jul-Stellen darin stehen, von wo die Funktion aufgerufen wurde.
 */
function isStackShown(failure: TestFailure): failure is TestFailure & { stack: string; } {
	if (failure.stack === undefined) {
		return false;
	}
	return failure.failureKind === 'threw'
		|| new Set(failure.stack.match(/[^\s()]+\.jul:\d+:\d+/g)).size > 1;
}

/**
 * Wie die CLI einen Fehlschlag zeigt und protokolliert: die Stelle relativ zum Arbeitsverzeichnis, der Stacktrace
 * ohne Wiederholungen.
 */
function toCliFailure({ failureLocation, stack, ...failure }: TestFailure): TestFailure {
	return {
		...failure,
		...failureLocation && { failureLocation: toCwdRelativeLocation(failureLocation) },
		...stack !== undefined && { stack: collapseStack(stack) },
	};
}

function formatTestLocation(location: TestLocation | undefined): string {
	return location
		? ` (${location.file}:${location.row}:${location.column})`
		: '';
}

//#region test report

/**
 * Eine Zeile der Report-Datei von jul test --report. Pfade sind absolut, Positionen 1-basiert.
 */
export type TestReportEvent =
	| {
		type: 'result';
		/**
		 * Die Testdatei.
		 */
		file: string | undefined;
		name: string;
		location: TestLocation | undefined;
		failure: string | undefined;
		failureLocation: TestLocation | undefined;
		/**
		 * Der Stacktrace, Wiederholungen zusammengefasst.
		 */
		stack: string | undefined;
		/**
		 * Bei einem bestandenen testProperty.
		 */
		cases?: PropertyCases;
		durationMs: number;
	}
	| {
		type: 'compileFailed';
		errors: (TestLocation & { message: string; })[];
	}
	| {
		/**
		 * Die Testdatei ließ sich nicht laden. Tests, die sie vor dem Fehler registriert hat, laufen
		 * trotzdem und melden eigene Ergebnisse.
		 */
		type: 'loadFailed';
		file: string;
		failure: string;
		failureLocation: TestLocation | undefined;
		stack: string | undefined;
	}
	| ({
		/**
		 * Nur mit --coverage, vor finished. Dateien ohne instrumentiertes Funktionsliteral stehen
		 * trotzdem darin, mit ihren Zeilen.
		 */
		type: 'coverage';
		files: ReportFileCoverage[];
	} & CoverageTotals)
	| {
		type: 'finished';
		testCount: number;
		failedCount: number;
		skippedCount: number;
		/**
		 * Nur mit --seed, bei random der gewürfelte.
		 */
		seed?: number;
	};

/**
 * Eine Stelle ohne Datei, 1-basiert wie TestLocation.
 */
export interface ReportPosition {
	row: number;
	column: number;
}

/**
 * FileCoverage im Format des Reports: absoluter Pfad, 1-basiert.
 */
export interface ReportFileCoverage {
	file: string;
	functions: {
		name: string | undefined;
		start: ReportPosition;
		end: ReportPosition;
		count: number;
	}[];
	branchings: {
		start: ReportPosition;
		end: ReportPosition;
		/**
		 * Indizes in functions.
		 */
		arms: number[];
	}[];
	lines: {
		row: number;
		count: number;
	}[];
}

export function toReportCoverage(totals: CoverageTotals, files: readonly FileCoverage[]): TestReportEvent {
	const toStart = (range: Positioned): ReportPosition => ({ row: range.startRowIndex + 1, column: range.startColumnIndex + 1 });
	const toEnd = (range: Positioned): ReportPosition => ({ row: range.endRowIndex + 1, column: range.endColumnIndex + 1 });
	return {
		type: 'coverage',
		...totals,
		files: files.map(file => ({
			file: resolve(file.filePath),
			functions: file.functions.map(coveredFunction => ({
				name: coveredFunction.name,
				start: toStart(coveredFunction),
				end: toEnd(coveredFunction),
				count: coveredFunction.count,
			})),
			branchings: file.branchings.map(branching => ({
				start: toStart(branching),
				end: toEnd(branching),
				arms: branching.arms,
			})),
			lines: file.lines.map(line => ({ row: line.rowIndex + 1, count: line.count })),
		})),
	};
}

/**
 * Leert die Datei und liefert eine Funktion, die je Ereignis sofort eine Zeile anhängt. Bis zu
 * einem Absturz bleibt so jedes Ergebnis erhalten.
 */
export function createTestReport(reportPath: string): (event: TestReportEvent) => void {
	writeFileSync(reportPath, '');
	return event => {
		appendFileSync(reportPath, JSON.stringify(event) + '\n');
	};
}

export function toReportResult(result: TestResult): TestReportEvent {
	const location = toAbsoluteLocation(result.location);
	return {
		type: 'result',
		file: location?.file,
		name: result.name,
		location: location,
		failure: result.failure,
		failureLocation: toAbsoluteLocation(result.failureLocation),
		stack: result.stack,
		...result.cases && { cases: result.cases },
		durationMs: result.durationMs,
	};
}

/**
 * Eine Stelle aus dem Stack (file-URL oder absoluter Pfad) relativ zum Arbeitsverzeichnis, wie die
 * Stellen, die der Emitter einsetzt.
 */
export function toCwdRelativeLocation(location: TestLocation | undefined): TestLocation | undefined {
	if (!location) {
		return undefined;
	}
	const path = location.file.startsWith('file://')
		? fileURLToPath(location.file)
		: location.file;
	return isAbsolute(path)
		? { ...location, file: relative(process.cwd(), path) }
		: location;
}

function toAbsoluteLocation(location: TestLocation | undefined): TestLocation | undefined {
	return location && { ...location, file: resolve(location.file) };
}

/**
 * Die Fehler, die einen Testlauf verhindern, wie reportErrors sie zählt, aber strukturiert.
 */
function getCompileErrors(
	documents: ParsedDocuments,
	projectErrors: ProjectError[],
	ignoredCodes: ErrorCode[],
): (TestLocation & { message: string; })[] {
	return [
		...projectErrors.map(error => ({ file: resolve(error.file), row: 1, column: 1, message: error.message })),
		...Object.values(documents).flatMap(document =>
			(document.checked?.errors ?? document.syntax.errors)
				.filter(error => errorInfos[error.code].severity === 'error'
					&& !ignoredCodes.includes(error.code))
				.map(error => toReportError(document.filePath, error))),
	];
}

function toReportError(filePath: string, error: CompilerError): TestLocation & { message: string; } {
	return {
		file: resolve(filePath),
		row: error.startRowIndex + 1,
		column: error.startColumnIndex + 1,
		message: `JUL${error.code}: ${error.message}`,
	};
}

//#endregion test report

function appendSourceMapUrl(js: string, url: string): string {
	return `${js}\n//# sourceMappingURL=${url}\n`;
}

function getInlineSourceMapUrl(sourceMap: RawSourceMap): string {
	return `data:application/json;base64,${Buffer.from(JSON.stringify(sourceMap)).toString('base64')}`;
}
