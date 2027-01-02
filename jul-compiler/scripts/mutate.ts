import { execFileSync, spawn } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { availableParallelism } from 'os';
import { dirname, join } from 'path';
import { parseArgs } from 'util';
import ts from 'typescript';

import { createRandom } from '../src/test-util.js';

/**
 * Mutationstest für den Compiler: baut kleine Fehler (Mutanten) in den Quelltext ein und lässt je
 * Fehler die Suite laufen. Bleibt sie grün, prüft kein Test das Verhalten dieser Stelle, oder der
 * Mutant ändert kein Verhalten (abgeschalteter Cache, Schnellpfad). Das entscheidet nur ein Blick in
 * den Quelltext, deshalb gibt es kein Test-Gate und keine Zielquote.
 *
 * Aufruf: npm run mutate [-- Optionen]
 *   --area emitter         nur dieser Bereich (wiederholbar), Namen siehe getArea
 *   --count 8              Stichprobe je Bereich
 *   --changed [ref]        nur Zeilen, die sich gegenüber ref (Standard HEAD) geändert haben
 *   --at datei.ts[:zeile]  alle Mutanten dieser Datei oder Zeile (wiederholbar), ohne Stichprobe
 *   --seed 42              gleicher Seed und gleicher Quelltext, gleiche Mutanten
 *   --workers 10           gleichzeitige Testläufe
 *
 * Mutiert werden nur Kopien des Arbeitsverzeichnisses (samt nicht committeter Änderungen) unter
 * .mutate, nie die Quellen selbst. Exit-Code 1 nur, wenn die Suite schon ohne Mutation rot ist.
 */

//#region Typen

interface Mutant {
	/** relativ zu jul-compiler, mit / */
	file: string;
	/** 1-basiert */
	line: number;
	start: number;
	end: number;
	original: string;
	replacement: string;
	/** Quelltextzeile für die Ausgabe */
	context: string;
}

type Outcome = 'killed' | 'timeout' | 'survived';

interface SuiteResult {
	outcome: Outcome;
	output: string;
}

//#endregion Typen

//#region Mutanten suchen

const compilerRoot = join(import.meta.dirname, '..');
const repositoryRoot = join(compilerRoot, '..');
const workFolder = join(compilerRoot, '.mutate');

/** Testhilfen und Zähler ohne Einfluss auf das Verhalten */
const ignoredFiles = new Set([
	'src/test-util.ts',
	'src/emitter/js/emit-test-util.ts',
	'src/checker/checker-stats.ts',
	'src/checker/stress-fixtures.ts',
]);

const { SyntaxKind } = ts;
const operatorReplacements = new Map<ts.SyntaxKind, string>([
	[SyntaxKind.EqualsEqualsEqualsToken, '!=='],
	[SyntaxKind.ExclamationEqualsEqualsToken, '==='],
	[SyntaxKind.AmpersandAmpersandToken, '||'],
	[SyntaxKind.BarBarToken, '&&'],
	[SyntaxKind.LessThanToken, '<='],
	[SyntaxKind.LessThanEqualsToken, '<'],
	[SyntaxKind.GreaterThanToken, '>='],
	[SyntaxKind.GreaterThanEqualsToken, '>'],
	[SyntaxKind.PlusToken, '-'],
	[SyntaxKind.MinusToken, '+'],
]);

/** Der Ordner unter src. Die beiden größten Dateien des Checkers zählen als eigene Bereiche. */
function getArea(file: string): string {
	switch (file) {
		case 'src/checker/checker.ts':
			return 'checker.ts';
		case 'src/checker/type-algebra.ts':
			return 'type-algebra.ts';
		default: {
			const parts = file.split('/');
			return parts.length > 2
				? parts[1]!
				: 'src';
		}
	}
}

function findMutants(file: string): Mutant[] {
	const code = readFileSync(join(compilerRoot, file), { encoding: 'utf8' });
	const rows = code.split('\n');
	const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
	const mutants: Mutant[] = [];
	const add = (node: ts.Node, replacement: string): void => {
		const start = node.getStart(sourceFile);
		const row = sourceFile.getLineAndCharacterOfPosition(start).line;
		mutants.push({
			file: file,
			line: row + 1,
			start: start,
			end: node.end,
			original: node.getText(sourceFile).replace(/\s+/g, ' '),
			replacement: replacement,
			context: rows[row]!.trim(),
		});
	};
	const visit = (node: ts.Node): void => {
		// Typen ändern kein Verhalten, der Text einer Exception ist keinen Test wert
		if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isThrowStatement(node)) {
			return;
		}
		if (ts.isBinaryExpression(node)) {
			const operator = node.operatorToken;
			const replacement = operatorReplacements.get(operator.kind);
			// Textverkettung: Ein Minus ergäbe NaN statt eines naheliegenden Fehlers
			const isTextConcatenation = operator.kind === SyntaxKind.PlusToken
				&& /['`]/.test(node.getText(sourceFile));
			if (replacement && !isTextConcatenation) {
				add(operator, replacement);
			}
		}
		else if (ts.isIfStatement(node)) {
			add(node.expression, 'true');
			add(node.expression, 'false');
		}
		else if (ts.isExpressionStatement(node)) {
			add(node, ';');
		}
		else if (node.kind === SyntaxKind.TrueKeyword) {
			add(node, 'false');
		}
		else if (node.kind === SyntaxKind.FalseKeyword) {
			add(node, 'true');
		}
		else if (ts.isStringLiteral(node) && ['yes', 'no', 'unknown'].includes(node.text)) {
			// Ternary der Typalgebra
			add(node, node.text === 'yes' ? '\'no\'' : '\'yes\'');
		}
		ts.forEachChild(node, visit);
	};
	visit(sourceFile);
	return mutants;
}

//#endregion Mutanten suchen

//#region Auswahl

function git(...args: string[]): string {
	return execFileSync('git', args, { cwd: repositoryRoot, encoding: 'utf8', maxBuffer: 2 ** 28 });
}

/** Getrackte und neue Dateien, ohne Ignoriertes und ohne Gelöschtes. Pfade relativ zum Repo. */
function listFiles(...folders: string[]): string[] {
	return git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...folders)
		.split('\0')
		.filter(path => path && existsSync(join(repositoryRoot, path)));
}

/** Geänderte Zeilen (1-basiert) je Datei, eine neue Datei gilt als ganz geändert */
function getChangedLines(ref: string): Map<string, Set<number> | 'all'> {
	const changed = new Map<string, Set<number> | 'all'>();
	const prefix = 'jul-compiler/';
	let lines = new Set<number>();
	for (const row of git('diff', '--unified=0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', ref, '--', prefix + 'src').split('\n')) {
		if (row.startsWith('+++ b/')) {
			lines = new Set();
			changed.set(row.slice(('+++ b/' + prefix).length), lines);
			continue;
		}
		const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
		if (hunk) {
			const first = Number(hunk[1]);
			const count = Number(hunk[2] ?? 1);
			for (let line = first; line < first + count; line++) {
				lines.add(line);
			}
		}
	}
	for (const path of git('ls-files', '--others', '--exclude-standard', '--', prefix + 'src').split('\n').filter(Boolean)) {
		changed.set(path.slice(prefix.length), 'all');
	}
	return changed;
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

function parsePositiveInteger(name: string, text: string): number {
	const value = Number(text);
	return Number.isSafeInteger(value) && value > 0
		? value
		: fail(`--${name}: positive ganze Zahl erwartet, nicht "${text}"`);
}

function getOptions() {
	// parseArgs kennt keine Option mit wahlweisem Wert, deshalb der Standard hier
	const argv = process.argv.slice(2).flatMap((arg, index, all) => {
		const next = all[index + 1];
		return arg === '--changed' && (next === undefined || next.startsWith('--'))
			? [arg, 'HEAD']
			: [arg];
	});
	const { values } = parseArgs({
		args: argv,
		options: {
			area: { type: 'string', multiple: true },
			at: { type: 'string', multiple: true },
			changed: { type: 'string' },
			count: { type: 'string', default: '8' },
			seed: { type: 'string', default: String(1 + Date.now() % 1000000) },
			workers: { type: 'string', default: String(Math.max(1, Math.floor(availableParallelism() / 2))) },
		},
	});
	return {
		areas: values.area,
		at: values.at,
		changed: values.changed,
		count: parsePositiveInteger('count', values.count),
		seed: parsePositiveInteger('seed', values.seed),
		workers: parsePositiveInteger('workers', values.workers),
	};
}

type Options = ReturnType<typeof getOptions>;

/** Alle Mutanten, die zu den Optionen passen, je Bereich */
function getCandidates(options: Options): Map<string, Mutant[]> {
	const files = listFiles('jul-compiler/src')
		.map(path => path.slice('jul-compiler/'.length))
		.filter(file => /\.ts$/.test(file) && !/\.(test|d)\.ts$/.test(file) && !ignoredFiles.has(file));
	const areas = new Set(files.map(getArea));
	for (const area of options.areas ?? []) {
		if (!areas.has(area)) {
			fail(`--area ${area}: unbekannt, möglich sind ${[...areas].join(', ')}`);
		}
	}
	const places = options.at?.map(place => {
		const [, path = '', line] = /^(.*?)(?::(\d+))?$/.exec(place.replaceAll('\\', '/'))!;
		const file = path.replace(/^jul-compiler\//, '');
		if (!files.includes(file)) {
			fail(`--at ${place}: ${file} ist keine Quelldatei des Compilers`);
		}
		return { file: file, line: line === undefined ? undefined : Number(line) };
	});
	const changed = options.changed === undefined
		? undefined
		: getChangedLines(options.changed);
	const candidates = files
		.filter(file => !options.areas || options.areas.includes(getArea(file)))
		.flatMap(findMutants)
		.filter(mutant => {
			if (places && !places.some(place =>
				place.file === mutant.file && (place.line === undefined || place.line === mutant.line))) {
				return false;
			}
			const lines = changed?.get(mutant.file);
			return !changed || lines === 'all' || !!lines?.has(mutant.line);
		});
	return Map.groupBy(candidates, mutant => getArea(mutant.file));
}

function sample<T>(items: readonly T[], count: number, random: () => number): T[] {
	const rest = [...items];
	return Array.from({ length: Math.min(count, rest.length) }, () =>
		rest.splice(Math.floor(random() * rest.length), 1)[0]!);
}

//#endregion Auswahl

//#region Testläufe

/**
 * Eine Kopie von Compiler, Beispielen und Bibliotheken (der Checker-Snapshot liest sie). Sie liegt unterhalb von
 * jul-compiler, damit Node dessen node_modules findet.
 */
function createWorkingCopy(index: number, files: readonly string[]): string {
	const folder = join(workFolder, String(index));
	for (const file of files) {
		const target = join(folder, file);
		mkdirSync(dirname(target), { recursive: true });
		copyFileSync(join(repositoryRoot, file), target);
	}
	return join(folder, 'jul-compiler');
}

function runSuite(folder: string, timeout: number): Promise<SuiteResult> {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(process.execPath, [
			'--import=tsx',
			join(compilerRoot, 'node_modules/mocha/bin/mocha.js'),
			'--require', './test-setup.mjs',
			'--bail',
			'src/**/*.test.ts',
		], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] });
		let output = '';
		child.stdout.on('data', data => output += data);
		child.stderr.on('data', data => output += data);
		let isTimeout = false;
		const timer = setTimeout(() => {
			isTimeout = true;
			child.kill();
		}, timeout);
		child.on('error', reject);
		child.on('close', code => {
			clearTimeout(timer);
			resolvePromise({
				outcome: isTimeout
					? 'timeout'
					: code === 0
						? 'survived'
						: 'killed',
				output: output,
			});
		});
	});
}

async function runMutant(folder: string, mutant: Mutant, timeout: number): Promise<Outcome> {
	const path = join(folder, mutant.file);
	const original = readFileSync(path, { encoding: 'utf8' });
	writeFileSync(path, original.slice(0, mutant.start) + mutant.replacement + original.slice(mutant.end));
	try {
		return (await runSuite(folder, timeout)).outcome;
	}
	finally {
		writeFileSync(path, original);
	}
}

//#endregion Testläufe

//#region Hauptprogramm

async function main(): Promise<void> {
	const options = getOptions();
	const candidates = getCandidates(options);
	const random = createRandom(options.seed);
	const samples = new Map([...candidates].map(([area, mutants]) =>
		[area, options.at ? mutants : sample(mutants, options.count, random)]));
	const queue = [...samples.values()].flat();
	if (!queue.length) {
		console.log('Keine Mutanten in dieser Auswahl');
		return;
	}

	rmSync(workFolder, { recursive: true, force: true });
	const files = listFiles('jul-compiler', 'jul-examples', 'jul-libraries');
	const folders = Array.from({ length: Math.min(options.workers, queue.length) }, (_, index) =>
		createWorkingCopy(index, files));
	try {
		const start = performance.now();
		const baseline = await runSuite(folders[0]!, 120_000);
		if (baseline.outcome !== 'survived') {
			console.error(`Die Suite ist schon ohne Mutation rot (${baseline.outcome}):\n${baseline.output.slice(-3000)}`);
			process.exitCode = 1;
			return;
		}
		// Gleichzeitige Läufe bremsen sich gegenseitig, deshalb viel Abstand zur Dauer eines einzelnen
		const timeout = Math.max(30_000, 10 * (performance.now() - start));
		console.log(`${queue.length} Mutanten, Seed ${options.seed}, ${folders.length} Worker`);

		const outcomes = new Map<Mutant, Outcome>();
		await Promise.all(folders.map(async folder => {
			for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
				outcomes.set(mutant, await runMutant(folder, mutant, timeout));
			}
		}));

		const survivors: Mutant[] = [];
		for (const [area, mutants] of samples) {
			const alive = mutants.filter(mutant => outcomes.get(mutant) === 'survived');
			const timeouts = mutants.filter(mutant => outcomes.get(mutant) === 'timeout').length;
			survivors.push(...alive);
			console.log(`  ${area}: ${mutants.length - alive.length}/${mutants.length} bemerkt`
				+ (timeouts ? `, davon ${timeouts} durch Timeout` : '')
				+ ` (von ${candidates.get(area)!.length} möglichen)`);
		}
		console.log(`${outcomes.size - survivors.length}/${outcomes.size} bemerkt in ${((performance.now() - start) / 1000).toFixed(0)} s`);
		if (survivors.length) {
			console.log('\nÜberlebt:');
			for (const mutant of survivors) {
				console.log(`${mutant.file}:${mutant.line}  ${mutant.original}  ->  ${mutant.replacement}`);
				if (mutant.original !== mutant.context) {
					console.log(`    ${mutant.context}`);
				}
			}
		}
	}
	finally {
		rmSync(workFolder, { recursive: true, force: true });
	}
}

await main();

//#endregion Hauptprogramm
