import { readdirSync, readFileSync, statSync } from 'fs';
import { existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { basename, join, resolve } from 'path';

import { ParsedDocuments } from '../../src/checker/checker.js';
import { checkerStats, resetCheckerStats } from '../../src/checker/checker-stats.js';
import { loadFile, ProjectHost } from '../../src/project/project-loader.js';
import { createFileSystemHost } from '../../src/project/node-host.js';
import { createConfigHost } from '../../src/cli/config.js';
import { parseCode } from '../../src/parser/parser.js';
import { emitToJs } from '../../src/emitter/js/emit-file.js';
import {
	alarmingDeviation,
	appendEntries,
	BenchResult,
	formatResult,
	getDeviation,
	getDrift,
	getMachine,
	isComparable,
	noticeableDeviation,
	parseArgs,
	readPrevious,
	stats,
} from './bench-log.js';

/**
 * Wall-Clock Messung von parse + check und emit. parse + check zweimal: mit gemeinsamen Dokumenten über alle Wurzeln
 * (jede Datei wird einmal geparst und gecheckt, wie bei einem CLI-Lauf, Label 'parse+check geteilt')
 * und je Datei mit frischem Host (jede Wurzel lädt ihre ganze Importkette neu, Label 'parse+check').
 * Dazu 'parse': nur der Parser über alle .jul-Dateien, Quellen vorab gelesen, und 'emit': nur das JS dieser Dateien,
 * vorab geprüft, ohne Bündeln und Schreiben.
 * 'parse+check' läuft nur einmal und zuletzt: Ein Durchlauf dauert auf yugioh etwa 25 s und lädt jede
 * Datei schon vielfach, Wiederholungen streuen weniger als zwei Aufrufe des Benchs untereinander.
 * Aufgewärmt ist der JIT dann durch die Durchläufe davor.
 * Kein Test-Gate, nur Beleg für Umbauten an Parser, Checker und Emitter.
 * Aufruf: npm run bench [--save] [--note "grund"] [ordner...]
 * Mit --save wird die Messung an scripts/bench/bench-log-compiler.tsv angehängt, ohne nur verglichen.
 */

const runCount = 10;
/** Durchläufe vor der Messung, die nicht zählen: danach ist der JIT warm */
const warmupCount = 2;
const logPath = resolve(import.meta.dirname, 'bench-log-compiler.tsv');
const chartScript = resolve(import.meta.dirname, 'bench-chart.mjs');
// jul-examples ist mit 886 Zeilen zu klein: dort schwankt der Median um mehr als die Alarmschwelle
const preferredTarget = resolve('C:/Projects/privat/yugioh');
const fallbackTarget = resolve(import.meta.dirname, '../../../jul-examples');

function findJulFiles(folder: string): string[] {
	return readdirSync(folder).flatMap(entry => {
		const fullPath = join(folder, entry);
		if (statSync(fullPath).isDirectory()) {
			return entry === 'out' || entry === 'node_modules' || entry === '.git'
				? []
				: findJulFiles(fullPath);
		}
		return fullPath.endsWith('.jul')
			? [fullPath]
			: [];
	});
}

function tryLoadFile(filePath: string, documents: ParsedDocuments, host: ProjectHost): void {
	try {
		loadFile(filePath, documents, host);
	}
	catch {
		// Fehlerhafte Beispiele sind im Snapshot festgehalten, hier nur Laufzeit relevant
	}
}

function measureOnce(action: () => void): number {
	const start = performance.now();
	action();
	return performance.now() - start;
}

function measureRuns(action: () => void): number[] {
	const durations = Array.from({ length: warmupCount + runCount }, () => measureOnce(action));
	return durations.slice(warmupCount);
}

function benchFolder(folder: string, save: boolean, note: string): void {
	if (!existsSync(folder)) {
		console.log(`${folder}: nicht gefunden, übersprungen`);
		return;
	}
	const julFiles = findJulFiles(folder);
	const lineCount = julFiles.reduce((sum, filePath) =>
		sum + readFileSync(filePath, { encoding: 'utf8' }).split('\n').length, 0);
	const { libraries } = createConfigHost(undefined, []);
	const createHost = (): ProjectHost => ({ ...createFileSystemHost(), libraries: libraries });
	const sharedDurations = measureRuns(() => {
		const documents = {};
		const host = createHost();
		julFiles.forEach(filePath => tryLoadFile(filePath, documents, host));
	});
	const sources = julFiles.map(filePath => [filePath, readFileSync(filePath, { encoding: 'utf8' })] as const);
	const parseDurations = measureRuns(() =>
		sources.forEach(([filePath, code]) => parseCode(code, filePath)));
	const checkedDocuments: ParsedDocuments = {};
	const checkedHost = createHost();
	julFiles.forEach(filePath => tryLoadFile(filePath, checkedDocuments, checkedHost));
	const emitDurations = measureRuns(() =>
		sources.forEach(([filePath, code]) => {
			const parsed = checkedDocuments[filePath];
			if (parsed) {
				emitToJs(parsed, code, checkedDocuments, { moduleJs: '$$m0', getModuleJs: () => '$$m1', platform: 'node' });
			}
		}));
	resetCheckerStats();
	const separateDuration = measureOnce(() =>
		julFiles.forEach(filePath => tryLoadFile(filePath, {}, createHost())));
	const target = basename(folder);
	const machine = getMachine();
	const results: BenchResult[] = [
		{
			label: 'parse+check',
			values: stats([separateDuration]),
		},
		{
			label: 'parse+check geteilt',
			values: stats(sharedDurations),
		},
		{
			label: 'parse',
			values: stats(parseDurations),
		},
		{
			label: 'emit',
			values: stats(emitDurations),
		},
	];
	const previous = readPrevious(logPath, target, machine);

	console.log(folder);
	console.log(`  ${julFiles.length} Dateien, ${lineCount} Zeilen`);
	results.forEach(({ label, values }) =>
		console.log(formatResult(label, values, previous?.[label])));
	console.log(`  inferType ${checkerStats.inferType}, upperBoundOf ${checkerStats.upperBoundOf}, assignabilityChecks ${checkerStats.assignabilityChecks}, typeComparisons ${checkerStats.typeComparisons}, foldableCall ${checkerStats.foldableCall}`);

	results.forEach(({ label, values }) => {
		const drift = getDrift(logPath, target, machine, label, values);
		if (drift && Math.abs(drift.deviation) >= noticeableDeviation) {
			const sign = drift.deviation >= 0 ? '+' : '';
			console.log(`  seit ${drift.first.timestamp} (${drift.first.commit}):`
				+ ` ${drift.first.median.toFixed(2)} ms -> ${values.median.toFixed(2)} ms`
				+ ` (${sign}${(drift.deviation * 100).toFixed(0)}%)`);
		}
	});

	const alarming = previous
		? results.filter(({ label, values }) =>
			previous[label]
			&& isComparable(values, previous[label]!)
			&& getDeviation(values, previous[label]!) >= alarmingDeviation)
		: [];
	if (alarming.length) {
		console.log(`  ALARM: ${alarming.map(result => result.label).join(', ')}`
			+ ` über ${(alarmingDeviation * 100).toFixed(0)}% langsamer als die letzte Messung.`
			+ ' Wall-Clock schwankt, aber nicht so weit - vor dem Protokollieren prüfen.');
	}

	if (save) {
		appendEntries(logPath, results, target, note);
		console.log(`  protokolliert: ${logPath}`);
	}
	else {
		console.log('  zum Protokollieren: npm run bench -- --save --note "grund"');
	}
}

function generateAllCharts(): void {
	if (!existsSync(logPath)) {
		return;
	}
	const machine = getMachine();
	// Rufe bench-chart OHNE --target auf, dann zeichnet es alle targets in eine SVG
	execFileSync(process.execPath, [chartScript, '--machine', machine], { stdio: 'inherit' });
}

const { save, note, targets: folders } = parseArgs(process.argv.slice(2));
const benchTargets = folders.length
	? folders.map(folder => resolve(folder))
	: [existsSync(preferredTarget) ? preferredTarget : fallbackTarget];
benchTargets.forEach(folder => benchFolder(folder, save, note));
if (save) {
	generateAllCharts();
}
