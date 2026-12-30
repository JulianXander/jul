import { registerHooks } from 'module';
import { join, relative, resolve } from 'path';
import { RawSourceMap } from 'source-map';
import { pathToFileURL } from 'url';
import { format } from 'util';
import { ParsedDocuments } from '../checker/checker.js';
import { ErrorCode } from '../compiler-errors.js';
import { bundle, BundleResult, RuntimeSource, TestBundleExports } from '../emitter/js/bundler.js';
import { executingDirectory } from '../node-util.js';
import { createFileSystemHost } from '../project/node-host.js';
import { loadFile, ProjectHost } from '../project/project-loader.js';
import { isTestFilePath, Platform } from '../util.js';
import { getPlatforms, LibraryTarget, readRuntimeSource, runtimeSourcePath } from './build.js';
import { createConfigHost } from './config.js';
import { findJulFiles } from './source-files.js';

/*
 * Die Schritte eines Testlaufs ohne Ausgabe: Dateien laden, bündeln, das Bundle im laufenden Prozess ausführen.
 * Es entsteht keine Datei, das Bundle wird über einen Module-Hook aus dem Speicher geladen.
 */

/**
 * Fehler des Checkers, über die erst der Lauf entscheidet: Einen Test, dessen assert statisch scheitert, führt er als
 * fehlgeschlagen, samt Argumentwerten. Steht das assert in einem Zweig, der nie läuft, besteht der Test.
 */
export const errorCodesDecidedByRun: ErrorCode[] = [ErrorCode.testFails];

//#region load

export interface TestDocuments {
	host: ProjectHost;
	documents: ParsedDocuments;
	/**
	 * Testdateien, die es nicht gibt.
	 */
	notFoundPaths: string[];
}

/**
 * Lädt und checkt die Testdateien samt ihrer Importe.
 */
export function loadTestDocuments(
	testFilePaths: string[],
	// Die Tests laufen unter Node, die Importe in .ts/.js werden aber für alle Ziele geprüft wie im Build.
	targets: readonly LibraryTarget[],
	{ configFilePath, hints, sources, ...callbacks }: {
		/** Die Config des Projekts. Ohne Angabe gilt die nächste jul-config.yaml, eine anders benannte (--config) bleibt dann außen vor. */
		configFilePath?: string;
		hints: boolean;
		/** Diese Texte statt der Dateien auf der Platte, soweit vorhanden */
		sources?: ReadonlyMap<string, string>;
	} & Pick<ProjectHost, 'onParsed' | 'onProgress'>,
): TestDocuments {
	const fileSystemHost = createFileSystemHost({ reportBranchingFallback: hints });
	const host: ProjectHost = {
		...fileSystemHost,
		...createConfigHost(configFilePath, getTestPlatforms(targets)),
		readSource: filePath => {
			const code = sources?.get(filePath);
			return code === undefined
				? fileSystemHost.readSource(filePath)
				: { type: 'code', code: code };
		},
		...callbacks,
	};
	const documents: ParsedDocuments = {};
	const notFoundPaths = testFilePaths.filter(filePath => loadFile(filePath, documents, host) === 'notFound');
	return { host: host, documents: documents, notFoundPaths: notFoundPaths };
}

/**
 * Die Ziele des Projekts und immer node, weil die Tests dort laufen: Auch ein Projekt nur für den Browser oder nur für
 * native braucht dafür die Implementierungen zu native.
 */
export function getTestPlatforms(targets: readonly LibraryTarget[]): Platform[] {
	return [...new Set<Platform>([...getPlatforms(targets), 'node'])];
}

/**
 * Lädt alle .jul-Dateien des Projekts (ohne *.test.jul und node_modules) und liefert ihre Pfade. Auch die
 * Dateien, die kein Test importiert: Sie laufen nie und gehen mit 0 in die Quote ein.
 */
export function loadCoveredFiles(
	rootFolder: string,
	outputFolderPaths: string[],
	{ documents, host }: TestDocuments,
): string[] {
	const coveredFilePaths = findJulFiles(rootFolder, outputFolderPaths).filter(filePath =>
		!isTestFilePath(filePath)
		&& !relative(rootFolder, filePath).split(/[\\/]/).some(segment => segment === '..' || segment === 'node_modules'));
	coveredFilePaths.forEach(filePath => {
		loadFile(filePath, documents, host);
	});
	return coveredFilePaths;
}

//#endregion load

//#region bundle

const testRuntimeSourcePath = join(executingDirectory, 'runtime', 'test-runtime.js');

export interface TestRuntimes {
	runtime: RuntimeSource;
	testRuntime: RuntimeSource;
}

export function readTestRuntimes(): TestRuntimes {
	return {
		runtime: readRuntimeSource(runtimeSourcePath),
		testRuntime: readRuntimeSource(testRuntimeSourcePath),
	};
}

/**
 * Bündelt die Testdateien im Testmodus (TestBundleOptions).
 */
export function bundleTests(
	rootFolder: string,
	testFilePaths: string[],
	coveredFilePaths: string[],
	{ documents, host }: Pick<TestDocuments, 'documents' | 'host'>,
	{ runtime, testRuntime }: TestRuntimes,
): BundleResult {
	return bundle({
		entryFilePaths: testFilePaths,
		documents: documents,
		host: host,
		// Die Tests laufen unter Node.
		platform: 'node',
		cli: false,
		checkAssertions: true,
		runtime: runtime,
		shakeRuntime: true,
		test: {
			runtime: testRuntime,
			coveredFilePaths: coveredFilePaths,
		},
		bundleFilePath: getTestBundlePath(rootFolder),
	});
}

/**
 * Im Projektordner, damit Node die externen Pakete wie beim Build über node_modules findet. Die Datei wird nie
 * geschrieben, runTestBundle liefert den Text.
 */
function getTestBundlePath(rootFolder: string): string {
	return join(resolve(rootFolder), 'jul-test.bundle.js');
}

//#endregion bundle

//#region run

/**
 * Macht die URL jedes Laufs eindeutig: Node behält ein geladenes ES-Modul, ein zweites Bundle unter derselben URL
 * bekäme die Exporte des ersten.
 */
let runCount = 0;

/**
 * Lädt das Bundle und ruft run mit seinen Exporten auf. Die Tests registrieren sich beim Laden, ausgeführt werden
 * sie erst in run. Ein Fehler beim Laden (etwa ein verletztes assert auf oberster Ebene) trifft nur die Testdateien,
 * die das gescheiterte Modul importieren (siehe TestBundleOptions). Wirft der import selbst, fehlt ein externes
 * Paket: Dann lädt keine Testdatei.
 * Was Tests und importierte Dateien währenddessen auf die Konsole schreiben, geht an log.
 */
export async function runTestBundle<T>(
	/** Ohne sourceMap zeigen Stacktraces ins Bundle. */
	{ js, sourceMap }: { js: string; sourceMap?: RawSourceMap; },
	rootFolder: string,
	log: (text: string) => void,
	// Synchron, nach run gelten Konsole und Stacktrace-Länge wieder wie zuvor.
	run: (testBundle: TestBundleExports) => T,
): Promise<T> {
	runCount++;
	const bundleUrl = `${pathToFileURL(getTestBundlePath(rootFolder)).href}?run=${runCount}`;
	// Inline, der Testlauf schreibt nichts auf die Platte.
	const bundleSource = sourceMap
		? appendSourceMapUrl(js, getInlineSourceMapUrl(sourceMap))
		: js;
	const originalConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
	console.log = console.info = console.warn = console.error = (...args: unknown[]) => log(format(...args));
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
	// Vor dem import: Node wendet Source Maps nur auf Module an, die danach geladen werden.
	// Stacktraces aus Tests zeigen dann auf die .jul-Stelle.
	process.setSourceMapsEnabled(true);
	// Bei einer Endlosrekursion stünden sonst nur ihre letzten Aufrufe im Stacktrace, nicht der Weg
	// dorthin. Die Wiederholungen fasst collapseStack zusammen.
	const originalStackTraceLimit = Error.stackTraceLimit;
	Error.stackTraceLimit = Infinity;
	try {
		const testBundle: TestBundleExports = await import(bundleUrl);
		return run(testBundle);
	}
	finally {
		hooks.deregister();
		Error.stackTraceLimit = originalStackTraceLimit;
		Object.assign(console, originalConsole);
	}
}

function appendSourceMapUrl(js: string, url: string): string {
	return `${js}\n//# sourceMappingURL=${url}\n`;
}

function getInlineSourceMapUrl(sourceMap: RawSourceMap): string {
	return `data:application/json;base64,${Buffer.from(JSON.stringify(sourceMap)).toString('base64')}`;
}

//#endregion run
