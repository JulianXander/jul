import { chmodSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import { bundle, BundleError, BundleOptions, readCode, RuntimeSource } from '../emitter/js/bundler.js';
import { ParsedDocuments } from '../checker/checker.js';
import { ErrorCode, errorInfos } from '../compiler-errors.js';
import { hasBuildBlockingError, loadFile, ProjectHost } from '../project/project-loader.js';
import { createFileSystemHost } from '../project/node-host.js';
import { changeExtension, isTestFilePath, JsPlatform, Platform } from '../util.js';
import { executingDirectory, tryCreateDirectory } from '../node-util.js';
import { type ConfigHost, createConfigHost, type NativeMachine } from './config.js';
import { findJulFiles } from './source-files.js';
import { buildNative } from './native-build.js';
import { colorize, ConsoleColor, durationSuffix, formatBytes, formatErrors, formatSummary, LiveRenderer } from './console-output.js';

/**
 * Die Runtime des Compilers, Build und Testlauf bündeln sie mit.
 */
export const runtimeSourcePath = join(executingDirectory, 'runtime', 'runtime.js');
const bundleFileName = 'bundle.js';

/**
 * Ein Ziel des Builds mit Ausgabeordner, relativ zum Arbeitsverzeichnis aufgelöst.
 */
export type BuildTarget = JsBuildTarget | NativeBuildTarget;

interface JsBuildTarget {
	platform: JsPlatform;
	outputFolderPath: string;
	cli: boolean;
}

interface NativeBuildTarget {
	platform: 'native';
	outputFolderPath: string;
	machine: NativeMachine;
	hasConsole: boolean;
}

/** Ein Ordner mit einer jul-config.yaml. Die Pfade sind relativ zum Arbeitsverzeichnis aufgelöst. */
export type Project = Program | LibraryProject;

interface ProjectBase {
	configFilePath: string;
	rootFolder: string;
}

export interface Program extends ProjectBase {
	type: 'program';
	entryFilePath: string;
	targets: BuildTarget[];
	checkAssertions: boolean;
}

/** Quelltext für andere Projekte, prüfen und testen lässt er sich auch allein. */
export interface LibraryProject extends ProjectBase {
	type: 'library';
	targets: LibraryTarget[];
}

/** Eine Plattform, für die es die Bibliothek gibt. Gebaut wird dafür erst im Projekt, das sie verwendet. */
export interface LibraryTarget {
	platform: Platform;
}

/** Die Ordner, in denen jul baut. Dort liegt kein Quelltext. */
export function getOutputFolderPaths(project: Project): string[] {
	return project.type === 'program'
		? project.targets.map(target => target.outputFolderPath)
		: [];
}

/**
 * Prüft ein Programm vom Einstieg aus, eine Bibliothek ganz, ohne *.test.jul.
 */
export function checkProject(
	project: Project,
	hints: boolean,
): void {
	const renderer = new LiveRenderer();
	const { hasError, summary, startTime } = project.type === 'program'
		? loadProject(project, [project.entryFilePath], hints, renderer)
		: loadProject(
			project,
			findJulFiles(project.rootFolder, []).filter(filePath => !isTestFilePath(filePath)),
			hints,
			renderer);
	if (hasError) {
		finishFailedCompiling(renderer, summary, startTime);
		return;
	}
	renderer.finish([`${colorize('check finished successfully', ConsoleColor.green)} ${summary} ${durationSuffix(startTime)}`]);
}

function finishFailedCompiling(renderer: LiveRenderer, summary: string, startTime: number): void {
	renderer.finish([`${colorize('compiling failed', ConsoleColor.lightRed)} ${summary} ${durationSuffix(startTime)}`]);
	process.exitCode = 1;
}

interface LoadedProject {
	documents: ParsedDocuments;
	host: ProjectHost & ConfigHost;
	hasError: boolean;
	hasProjectError: boolean;
	summary: string;
	startTime: number;
}

/**
 * Lädt und prüft die Dateien samt Abhängigkeiten und gibt die Fehler aus.
 */
function loadProject(
	project: Project,
	entryFilePaths: string[],
	// Hinweise mit ausgeben (--hints), sonst sieht sie nur der Editor.
	hints: boolean,
	renderer: LiveRenderer,
): LoadedProject {
	const startTime = performance.now();
	if (project.type === 'program') {
		renderer.start(project.entryFilePath);
	}
	else {
		renderer.start(String(entryFilePaths.length), 'library files');
	}
	//#region load
	// Parst und checkt alle Dateien samt Abhängigkeiten, jede Endung - derselbe Weg wie im
	// Language Server (project-loader.ts). Der Host cacht die gelesenen Texte, Fehlerausgabe und
	// Emit bekommen sie von dort, ohne erneut zu lesen.
	renderer.startStep('compiling');
	// Einzelne Dateien sind kein eigener Checklisten-Schritt (das bleibt den großen Schritten wie
	// "compiling" und "bundling" vorbehalten), sondern nur die Detailanzeige neben dem laufenden
	// Schritt.
	const host: ProjectHost & ConfigHost = {
		...createFileSystemHost({ reportBranchingFallback: hints }),
		...createConfigHost(project.configFilePath, getPlatforms(project.targets)),
		onParsed: parsed => renderer.updateDetail(parsed.filePath),
		// Der Checker blockiert den Event-Loop, der Frame-Timer kommt währenddessen nicht dran.
		onProgress: () => renderer.tick(),
	};
	const documents: ParsedDocuments = {};
	const notFoundPaths = entryFilePaths.filter(filePath => loadFile(filePath, documents, host) === 'notFound');
	//#endregion load
	const { hasError, summary } = reportErrors(documents, getNotFoundErrors(notFoundPaths), host, renderer, [], hints);
	return {
		documents: documents,
		host: host,
		hasError: hasError,
		hasProjectError: notFoundPaths.length > 0,
		summary: summary,
		startTime: startTime,
	};
}

/**
 * Prüft das Programm einmal und baut dann jedes Ziel in seinen Ausgabeordner.
 */
export function buildProgram(program: Program, hints: boolean): void {
	const { entryFilePath, targets, checkAssertions } = program;
	targets.forEach(target => {
		rmSync(target.outputFolderPath, { recursive: true, force: true });
	});
	const renderer = new LiveRenderer();
	const { documents, host, hasError, hasProjectError, summary, startTime } = loadProject(program, [entryFilePath], hints, renderer);
	// Fehler im Code halten den Build nicht auf, das Ergebnis tut an der Fehlerstelle irgendetwas.
	// Projektfehler schon: Ohne Einstieg gibt es nichts zu bauen. Ebenso Fehler mit blocksBuild
	// (zyklischer Import, nicht auflösbarer Import in fremdem Code).
	if (hasProjectError || hasBuildBlockingError(documents)) {
		finishFailedCompiling(renderer, summary, startTime);
		return;
	}

	//#region build targets
	// Pfad und Größe je Bundle, damit ein unerwartet großes Bundle (z.B. ein versehentlich
	// mitgebündelter Import) sofort auffällt.
	const outputLines: string[] = [];
	const runtime = readRuntimeSource(runtimeSourcePath);
	for (const target of targets) {
		if (target.platform === 'native' && hasError) {
			// Anders als in JS wird aus einem falschen Typ dort ein falscher Speicherzugriff.
			outputLines.push(`${relative(process.cwd(), target.outputFolderPath)}  ${colorize('not built, platform native needs code without errors', ConsoleColor.lightRed)}`);
			continue;
		}
		const outputPath = target.platform === 'native'
			? buildNativeTarget(target, entryFilePath, documents, host, checkAssertions, renderer)
			: buildJsTarget(target, entryFilePath, documents, host, checkAssertions, runtime, renderer);
		if (!outputPath) {
			renderer.finish([`${colorize('build failed', ConsoleColor.lightRed)} ${summary} ${durationSuffix(startTime)}`]);
			process.exitCode = 1;
			return;
		}
		outputLines.push(`${relative(process.cwd(), outputPath)}  ${colorize(formatBytes(statSync(outputPath).size), ConsoleColor.cyan)}`);
	}
	if (hasError) {
		process.exitCode = 1;
	}
	renderer.finish([
		`${hasError
			? colorize('build finished with errors', ConsoleColor.lightRed)
			: colorize('build finished successfully', ConsoleColor.green)} ${summary} ${durationSuffix(startTime)}`,
		...outputLines,
	]);
	//#endregion build targets
}

/**
 * Jede Plattform der Ziele einmal.
 */
export function getPlatforms(targets: readonly LibraryTarget[]): Platform[] {
	return [...new Set(targets.map(target => target.platform))];
}

/**
 * Bündelt das Projekt für ein Ziel und schreibt Bundle und Map in dessen Ausgabeordner. Liefert den
 * Pfad des Bundles, undefined, wenn das Bündeln scheitert (die Fehler sind dann ausgegeben).
 */
function buildJsTarget(
	target: JsBuildTarget,
	entryFilePath: string,
	documents: ParsedDocuments,
	host: ProjectHost,
	checkAssertions: boolean,
	runtime: BundleOptions['runtime'],
	renderer: LiveRenderer,
): string | undefined {
	const { outputFolderPath, platform, cli } = target;
	renderer.startStep(`bundling ${relative(process.cwd(), outputFolderPath)}`);
	const bundlePath = join(resolve(outputFolderPath), bundleFileName);
	const result = bundle({
		entryFilePaths: [entryFilePath],
		documents: documents,
		host: host,
		platform: platform,
		cli: cli,
		checkAssertions: checkAssertions,
		runtime: runtime,
		shakeRuntime: true,
		bundleFilePath: bundlePath,
	});
	if (result.type === 'errors') {
		renderer.finishStep('failed');
		renderer.log(formatBundleErrors(result.errors, host));
		return undefined;
	}
	tryCreateDirectory(outputFolderPath);
	const mapFileName = bundleFileName + '.map';
	writeFileSync(bundlePath, `${result.js}//# sourceMappingURL=${mapFileName}\n`);
	writeFileSync(join(resolve(outputFolderPath), mapFileName), JSON.stringify(result.sourceMap));
	if (cli) {
		chmodSync(bundlePath, 0o755);
	}
	renderer.finishStep('done');
	return bundlePath;
}

/** Der Pfad des Programms, undefined, wenn sich das Projekt für native nicht übersetzen lässt (die Fehler sind dann ausgegeben). */
function buildNativeTarget(
	{ outputFolderPath, machine, hasConsole }: NativeBuildTarget,
	entryFilePath: string,
	documents: ParsedDocuments,
	host: ProjectHost & ConfigHost,
	checkAssertions: boolean,
	renderer: LiveRenderer,
): string | undefined {
	renderer.startStep(`building ${relative(process.cwd(), outputFolderPath)}`);
	const getAssertSource = checkAssertions
		? (filePath: string): string => readCode(host, filePath)
		: undefined;
	const result = buildNative(entryFilePath, documents, outputFolderPath, machine, getAssertSource, host.nativeLibraries, hasConsole);
	if (result.type === 'errors') {
		renderer.finishStep('failed');
		renderer.log(formatBundleErrors(result.errors, host));
		return undefined;
	}
	renderer.finishStep('done');
	return result.filePath;
}

/**
 * Die Runtime fürs Bundle: runtime.bundle.js neben runtime.js (scripts/prepare-bundle-runtime.mjs),
 * mit der Map von runtime.js, die für beide gilt.
 */
export function readRuntimeSource(filePath: string): RuntimeSource {
	return {
		js: readFileSync(changeExtension(filePath, '.bundle.js'), 'utf8'),
		filePath: filePath,
		sourceMap: JSON.parse(readFileSync(filePath + '.map', 'utf8')),
	};
}

/**
 * Wie die Fehler der geladenen Dateien, je Datei gruppiert. Die Dateien eines npm-Pakets liest der
 * Host für den Ausschnitt nach.
 */
export function formatBundleErrors(errors: BundleError[], host: ProjectHost): string {
	const errorsByFile = Map.groupBy(errors, error => error.filePath);
	return [...errorsByFile].map(([filePath, fileErrors]) => formatErrors(filePath, fileErrors, host)).join('\n');
}

/**
 * Fehler, die keiner Stelle im Code gehören, sondern dem Projekt: eine nicht gefundene Datei. file
 * ist die Datei, unter der der Fehler gemeldet wird.
 */
export interface ProjectError {
	file: string;
	message: string;
}

export function getNotFoundErrors(notFoundPaths: string[]): ProjectError[] {
	return notFoundPaths.map(path => ({ file: path, message: `File not found: ${path}` }));
}

/**
 * Die Fehler aller Dateien, nicht nur die der ersten fehlerhaften (wie tsc), und die Abschlusszeile
 * des Schritts "compiling". Hinweise zählen nicht mit, sie sind keine Beanstandung.
 */
export function reportErrors(
	documents: ParsedDocuments,
	projectErrors: ProjectError[],
	host: ProjectHost,
	renderer: LiveRenderer,
	// Codes, die der Aufrufer selbst abdeckt: weder gemeldet noch Abbruchgrund.
	ignoredCodes: ErrorCode[] = [],
	// Hinweise sind für den Editor, der sie an der Stelle zeigt. In der Ausgabe gingen die
	// Beanstandungen darin unter, deshalb nur auf Wunsch (--hints), etwa für Werkzeuge ohne Editor.
	showHints: boolean = false,
): { hasError: boolean; errorCount: number; summary: string; } {
	// checked enthält die Parse-Fehler schon (das CheckResult kopiert syntax.errors), deshalb nicht
	// beide Listen.
	let errorCount = projectErrors.length;
	let warningCount = 0;
	let hintCount = 0;
	const formattedErrors = projectErrors.map(error => error.message);
	Object.values(documents).forEach(document => {
		const errors = (document.checked?.errors ?? document.syntax.errors)
			.filter(error => (showHints || errorInfos[error.code].severity !== 'hint')
				&& !ignoredCodes.includes(error.code));
		if (!errors.length) {
			return;
		}
		// Warnungen sagen etwas über den Code, machen das Ergebnis aber nicht unbrauchbar.
		errors.forEach(error => {
			const { severity } = errorInfos[error.code];
			if (severity === 'error') {
				errorCount++;
			}
			else if (severity === 'warning') {
				warningCount++;
			}
			else {
				hintCount++;
			}
		});
		formattedErrors.push(formatErrors(document.filePath, errors, host));
	});
	const hasError = errorCount > 0;
	renderer.finishStep(hasError ? 'failed' : 'done');
	// Mehrzeiliger, detaillierter Fehlertext gehört wie Warnungen ins Scrollback oberhalb des
	// Frames (siehe log()) - nur die kurze Statuszeile (mit Dauer) steht im Frame, analog zu
	// "build/check finished successfully" im Erfolgsfall.
	if (formattedErrors.length) {
		renderer.log(formattedErrors.join('\n'));
	}
	return {
		hasError: hasError,
		errorCount: errorCount,
		summary: formatSummary(
			Object.keys(documents).length,
			Object.values(documents).reduce((sum, document) => sum + document.lineCount, 0),
			errorCount,
			warningCount,
			hintCount),
	};
}
