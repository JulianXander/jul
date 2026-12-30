import { execFileSync } from 'child_process';
import { availableParallelism, totalmem } from 'os';
import { isAbsolute, relative, resolve } from 'path';

import { hasBuildBlockingError } from '../project/project-loader.js';
import { findMutants, Mutant } from '../mutation/find-mutants.js';
import { MutationPlace, parseChangedRows, parseMutationPlace, sampleMutants } from '../mutation/select-mutants.js';
import { getReachingTests, measureTestReach, TestReach } from '../mutation/test-reach.js';
import { formatBundleErrors, getNotFoundErrors, getOutputFolderPaths, Project, reportErrors } from './build.js';
import { colorize, ConsoleColor, durationSuffix, LiveRenderer, pluralize } from './console-output.js';
import { defaultJobsPerWorker, getDefaultWorkerCount, getMutantTimeoutMs, MutantJob, MutantJobOutcome, runMutationPool } from './mutation-pool.js';
import { startMutationProcess } from './mutation-process.js';
import { findTestFiles } from './source-files.js';
import { bundleTests, errorCodesDecidedByRun, loadCoveredFiles, loadTestDocuments, readTestRuntimes, runTestBundle } from './test-bundle.js';
import { formatLoadFailure, formatTestResult, toCliFailure } from './test-runner.js';

export interface MutateProjectOptions {
	/** So viele Mutanten höchstens. Ohne Angabe siehe getSampleCount. */
	count?: number;
	/** Bestimmt, welche Mutanten in die Stichprobe kommen. */
	seed?: number;
	/** Nur diese Ordner, Dateien oder Zeilen (parseMutationPlace), relativ zum Arbeitsverzeichnis oder absolut. */
	at?: string[];
	/** Nur Zeilen, die sich gegenüber diesem Commit geändert haben. */
	changed?: string;
}

const defaultSeed = 1;
const defaultCount = 100;

/**
 * Baut kleine Fehler (Mutanten) in den Code des Projekts ein und meldet die, die kein Test bemerkt. Die Quellen bleiben
 * unverändert, der geänderte Text liegt nur im Speicher. Überlebende sind kein Fehler: Ob ein Test fehlt oder der Mutant nichts
 * bewirkt, zeigt nur ein Blick in den Code. Exit-Code 1 deshalb nur, wenn das Projekt schon ohne Mutation Fehler hat.
 */
export async function mutateProject(project: Project, { count, seed = defaultSeed, at, changed }: MutateProjectOptions): Promise<void> {
	const startTime = performance.now();
	const { rootFolder } = project;
	const places = at?.map(parseMutationPlace);
	const changedRows = changed === undefined
		? undefined
		: getChangedRows(rootFolder, changed);
	const renderer = new LiveRenderer();
	const fail = (text: string): void => {
		renderer.finish([`${colorize(text, ConsoleColor.lightRed)} ${durationSuffix(startTime)}`]);
		process.exitCode = 1;
	};
	const outputFolderPaths = getOutputFolderPaths(project);
	const testFilePaths = findTestFiles(rootFolder, outputFolderPaths);
	renderer.start(String(testFilePaths.length), 'test files');

	//#region load
	renderer.startStep('compiling');
	const testDocuments = loadTestDocuments(testFilePaths, project.targets, {
		configFilePath: project.configFilePath,
		hints: false,
		onParsed: parsed => renderer.updateDetail(parsed.filePath),
		onProgress: () => renderer.tick(),
	});
	const { host, documents, notFoundPaths } = testDocuments;
	const projectErrors = getNotFoundErrors(notFoundPaths);
	const { hasError } = reportErrors(documents, projectErrors, host, renderer, errorCodesDecidedByRun);
	if (hasError || hasBuildBlockingError(documents)) {
		fail('fix the errors before mutating');
		return;
	}
	if (!testFilePaths.length) {
		fail(`no *.test.jul files found in ${rootFolder}`);
		return;
	}
	renderer.startStep('bundling');
	// Was kein Test importiert, läuft nie: Seine Fehler hielten die Mutanten nicht auf, gefunden wird dort auch keiner.
	const coveredFilePaths = loadCoveredFiles(rootFolder, outputFolderPaths, testDocuments);
	const isSelectedPlace = createPlaceFilter(places, coveredFilePaths);
	//#endregion load

	//#region run without mutation
	const runtimes = readTestRuntimes();
	const result = bundleTests(rootFolder, testFilePaths, coveredFilePaths, testDocuments, runtimes);
	if (result.type === 'errors') {
		renderer.finishStep('failed');
		renderer.log(formatBundleErrors(result.errors, host));
		fail('bundling failed');
		return;
	}
	renderer.finishStep('done');
	renderer.startStep('testing');
	let failedCount = 0;
	const reach = await runTestBundle(result, rootFolder, () => { }, (testBundle): TestReach | undefined => {
		testBundle.$$loadFailures.forEach(([testFilePath, loadFailure]) => {
			if (loadFailure) {
				failedCount++;
				renderer.log(formatLoadFailure(testFilePath, toCliFailure(testBundle._getLoadFailure(loadFailure))));
			}
		});
		return measureTestReach(
			testBundle,
			testResult => {
				if (testResult.failure !== undefined) {
					failedCount++;
					renderer.log(formatTestResult({ ...testResult, ...toCliFailure(testResult) }));
				}
				renderer.tick();
			},
			{});
	});
	renderer.finishStep(failedCount ? 'failed' : 'done');
	if (failedCount || !reach) {
		fail('the tests must pass before mutating');
		return;
	}
	//#endregion run without mutation

	//#region select
	const found = coveredFilePaths.flatMap(filePath => {
		const absolutePath = resolve(filePath);
		const rows = changedRows?.get(absolutePath);
		if (changedRows && !rows) {
			return [];
		}
		const source = host.readSource(filePath);
		if (source.type !== 'code') {
			throw new Error(`Cannot read ${filePath}`);
		}
		return findMutants(documents[filePath]!, source.code)
			.filter(({ startRowIndex }) =>
				isSelectedPlace(absolutePath, startRowIndex)
				&& (!rows || rows === 'all' || rows.has(startRowIndex)))
			.map((mutant): MutantJob => ({
				filePath: filePath,
				mutant: mutant,
				tests: getReachingTests(reach, filePath, mutant.functionId),
			}));
	});
	const candidates = found.filter(({ tests }) => tests.length);
	const jobs = sampleMutants(candidates, count ?? getSampleCount(places, changedRows !== undefined), seed);
	const untestedText = formatUntested(found.length - candidates.length);
	if (!jobs.length) {
		renderer.finish([`no mutants${untestedText} ${durationSuffix(startTime)}`]);
		return;
	}
	//#endregion select

	//#region mutate
	renderer.startStep('mutating');
	const outcomes = new Map<MutantJob, MutantJobOutcome>();
	// Überlebende sofort, aber in der Reihenfolge der Mutanten: Der gleiche Aufruf gibt dann das Gleiche aus.
	let printedCount = 0;
	const printSurvivors = (): void => {
		for (; printedCount < jobs.length; printedCount++) {
			const job = jobs[printedCount]!;
			const outcome = outcomes.get(job);
			if (!outcome) {
				return;
			}
			if (outcome.type === 'survived') {
				const source = host.readSource(job.filePath);
				renderer.log(formatSurvivor(job.filePath, job.mutant, source.type === 'code' ? source.code : ''));
			}
		}
	};
	const sources = new Map(Object.keys(documents).flatMap((filePath): [string, string][] => {
		const source = host.readSource(filePath);
		return source.type === 'code'
			? [[filePath, source.code]]
			: [];
	}));
	await runMutationPool(jobs, {
		workerCount: getDefaultWorkerCount(availableParallelism(), totalmem()),
		jobsPerWorker: defaultJobsPerWorker,
		startWorker: () => startMutationProcess({
			rootFolder: rootFolder,
			configFilePath: project.configFilePath,
			testFilePaths: testFilePaths,
			targets: project.targets,
			propertyOptions: {},
			sources: sources,
		}),
		getTimeoutMs: getMutantTimeoutMs,
		onOutcome: (job, outcome) => {
			outcomes.set(job, outcome);
			printSurvivors();
			renderer.updateProgress(`${outcomes.size}/${jobs.length}`);
		},
	});
	renderer.finishStep('done');
	renderer.finish([`${formatMutationSummary([...outcomes.values()], candidates.length, seed)}${untestedText} ${durationSuffix(startTime)}`]);
	//#endregion mutate
}

/** Eine Datei, eine Zeile und eine Änderung sind überschaubar, dort laufen alle Mutanten. Sonst eine Stichprobe. */
function getSampleCount(places: MutationPlace[] | undefined, isChangedOnly: boolean): number {
	return isChangedOnly || places?.every(({ path }) => path.endsWith('.jul'))
		? Infinity
		: defaultCount;
}

/** Wirft bei einer Stelle, zu der es keine Datei gibt: Ein Tippfehler sähe sonst aus wie eine Datei ohne Mutanten. */
function createPlaceFilter(
	places: MutationPlace[] | undefined,
	filePaths: string[],
): (absolutePath: string, rowIndex: number) => boolean {
	if (!places) {
		return () => true;
	}
	const isInPlace = (absolutePath: string, { path }: MutationPlace): boolean => {
		const relativePath = relative(resolve(path), absolutePath);
		// Ein leerer Pfad ist die Datei selbst. Von einem Laufwerk aufs andere ist der Pfad absolut.
		return !isAbsolute(relativePath) && !/^\.\.(?:[\\/]|$)/.test(relativePath);
	};
	places.forEach(place => {
		if (!filePaths.some(filePath => isInPlace(resolve(filePath), place))) {
			throw new Error(`No *.jul file (without tests) at ${place.path}`);
		}
	});
	return (absolutePath, rowIndex) => places.some(place =>
		isInPlace(absolutePath, place)
		&& (place.rowIndex === undefined || place.rowIndex === rowIndex));
}

/** Je Datei (absolut) die Zeilen, die sich gegenüber dem Commit geändert haben, all bei einer neuen, nicht versionierten. */
function getChangedRows(rootFolder: string, commit: string): Map<string, ReadonlySet<number> | 'all'> {
	const git = (...args: string[]): string => execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
		cwd: resolve(rootFolder),
		encoding: 'utf8',
		maxBuffer: 1e9,
		stdio: ['ignore', 'pipe', 'ignore'],
	});
	let commitHash: string;
	try {
		commitHash = git('rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`).trim();
	}
	catch {
		throw new Error(`Unknown git commit for option --changed: ${commit}`);
	}
	const diff = git('diff', '--unified=0', '--no-color', '--no-ext-diff', '--relative', '--src-prefix=a/', '--dst-prefix=b/', commitHash, '--', '.');
	const newFiles = git('ls-files', '--others', '--exclude-standard', '-z', '--', '.').split('\0').filter(Boolean);
	return new Map<string, ReadonlySet<number> | 'all'>([
		...[...parseChangedRows(diff)].map(([path, rows]): [string, ReadonlySet<number>] => [resolve(rootFolder, path), rows]),
		...newFiles.map((path): [string, 'all'] => [resolve(rootFolder, path), 'all']),
	]);
}

//#region Ausgabe

/** Die Stelle klickbar, was geändert wurde, darunter die Zeile. */
export function formatSurvivor(filePath: string, mutant: Mutant, code: string): string {
	const rows = code.split('\n');
	const { startRowIndex, startColumnIndex, endRowIndex, endColumnIndex } = mutant;
	const row = rows[startRowIndex]!;
	const isBranch = mutant.kind === 'branch';
	// Ein Zweig fällt mit ganzen Zeilen weg, sein Text beginnt hinter der Einrückung.
	const columnIndex = isBranch
		? row.search(/\S/)
		: startColumnIndex;
	const change = isBranch
		? 'branch removed'
		: `${rows[endRowIndex]!.slice(startColumnIndex, endColumnIndex)} -> ${mutant.replacement}`;
	const position = colorize(`${filePath}:${startRowIndex + 1}:${columnIndex + 1}`, ConsoleColor.cyan);
	return `${colorize('survived', ConsoleColor.yellow)} ${position}  ${change}\n    ${row.trim()}`;
}

export function formatMutationSummary(outcomes: readonly MutantJobOutcome[], candidateCount: number, seed: number): string {
	const survivedCount = outcomes.filter(({ type }) => type === 'survived').length;
	const timeoutCount = outcomes.filter(({ type }) => type === 'timeout').length;
	const isSample = outcomes.length < candidateCount;
	return [
		`${colorize('mutation test finished', ConsoleColor.green)} - ${isSample ? `${outcomes.length} of ` : ''}${pluralize(candidateCount, 'mutant')}`,
		`${outcomes.length - survivedCount} noticed${timeoutCount ? ` (${timeoutCount} by timeout)` : ''}`,
		`${survivedCount} survived`,
		...isSample ? [`seed ${seed}`] : [],
	].join(', ');
}

function formatUntested(untestedCount: number): string {
	return untestedCount
		? `, ${untestedCount} more in code no test runs`
		: '';
}

//#endregion Ausgabe
