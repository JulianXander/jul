import { spawnSync } from 'child_process';
import { globSync, mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';
import type { ParsedDocuments } from '../../src/checker/checker.js';
import { readRuntimeSource } from '../../src/cli/build.js';
import { buildNative, compileC, getOwnPlatform } from '../../src/cli/native-build.js';
import { errorInfos } from '../../src/compiler-errors.js';
import { bundle } from '../../src/emitter/js/bundler.js';
import { createFileSystemHost } from '../../src/project/node-host.js';
import { loadFile } from '../../src/project/project-loader.js';
import { compareFloats } from './native-floats.js';
import { compareGenerated, type GeneratedDifference } from './native-generated.js';
import { compareJson } from './native-json.js';
import { compareNumbers } from './native-numbers.js';
import { compareStreams } from './native-streams.js';

/**
 * Baut jedes Programm aus scripts/native/native-programs für Node und für native und vergleicht, was sie ausgeben. Braucht Zig
 * (siehe native-build.ts) und den gebauten Compiler (npm run build), von dort kommt die JS-Runtime.
 * Das native Programm prüft dabei auch, ob es alles freigibt (JUL_CHECK_LEAKS).
 *
 * Danach dasselbe mit zufälligen Floats (native-floats.ts), zufälligen Integern und Brüchen (native-numbers.ts), zufälligem JSON (native-json.ts), zufälligen
 * Streams (native-streams.ts) und erzeugten Programmen (native-generated.ts), mit gleichem Seed dieselben.
 *
 * Aufruf: npm run compare-native [-- --seed 42 --seconds 10], mit -- --only streams nur dieses Programm
 */

const compilerRoot = join(import.meta.dirname, '../..');
const programFolder = join(import.meta.dirname, 'native-programs');
const workFolder = join(compilerRoot, '.compare-native');

/** Liefert eine Beschreibung des Unterschieds, undefined bei gleicher Ausgabe. */
function findDifference(name: string): string | undefined {
	const entryFilePath = join(programFolder, `${name}.jul`);
	const outputFolderPath = join(workFolder, name);
	mkdirSync(outputFolderPath, { recursive: true });
	const host = createFileSystemHost({ platforms: ['node', getOwnPlatform()] });
	const documents: ParsedDocuments = {};
	loadFile(entryFilePath, documents, host);
	const errors = Object.values(documents).flatMap(({ filePath, checked }) => (checked?.errors ?? [])
		.filter(({ code }) => errorInfos[code].severity === 'error')
		.map(({ message, startRowIndex }) => `${filePath}:${startRowIndex + 1} ${message}`));
	if (errors.length) {
		return `Fehler im Code:\n${errors.join('\n')}`;
	}
	const platform = getOwnPlatform();
	const native = buildNative(entryFilePath, documents, outputFolderPath, platform);
	if (native.type === 'errors') {
		return native.errors.map(({ filePath, message, startRowIndex }) => `${filePath}:${startRowIndex + 1} ${message}`).join('\n');
	}
	const bundlePath = join(outputFolderPath, 'bundle.mjs');
	const js = bundle({
		entryFilePaths: [entryFilePath],
		documents: documents,
		host: host,
		platform: 'node',
		cli: false,
		checkAssertions: false,
		runtime: readRuntimeSource(join(compilerRoot, 'out', 'runtime', 'runtime.js')),
		shakeRuntime: true,
		bundleFilePath: bundlePath,
	});
	if (js.type === 'errors') {
		return js.errors.map(({ message }) => message).join('\n');
	}
	writeFileSync(bundlePath, js.js);
	const expected = run(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(join(import.meta.dirname, 'native-log-preload.ts')).href, bundlePath]);
	const actual = run(resolve(native.filePath), []);
	if (expected !== actual) {
		return `Node:\n${expected}\nnative:\n${actual}`;
	}
	const checked = run(resolve(compileC(outputFolderPath, platform, { checkLeaks: true, isOptimized: false })), []);
	return expected === checked
		? undefined
		: `Der Speicher stimmt nicht:\n${checked}`;
}

function run(program: string, args: string[]): string {
	const { stdout, stderr, status, signal, error } = spawnSync(program, args, { encoding: 'utf8', timeout: 20000 });
	if (status === null) {
		// Sonst wären zwei Programme gleich, die beide nicht enden.
		throw new Error(`${program} endet nicht von selbst (${error?.message ?? signal}), bis dahin:\n${stdout}${stderr}`);
	}
	return `${stdout}${stderr.includes('internal error') ? stderr : ''}Exit-Code ${status}`;
}

function getNumber(name: string, defaultValue: number): number {
	const index = process.argv.indexOf(name);
	return index < 0
		? defaultValue
		: Number(process.argv[index + 1]);
}

let differenceCount = 0;

const onlyIndex = process.argv.indexOf('--only');
const onlyName = onlyIndex < 0 ? undefined : process.argv[onlyIndex + 1];
const names = onlyName !== undefined
	? [onlyName]
	: globSync('*.jul', { cwd: programFolder }).map(file => file.slice(0, -'.jul'.length)).sort();
for (const name of names) {
	const difference = findDifference(name);
	console.log(`${name}: ${difference === undefined ? 'gleich' : `verschieden\n${difference}`}`);
	if (difference !== undefined) {
		differenceCount++;
	}
}
console.log(`${names.length} Programme, ${differenceCount} verschieden`);
if (onlyName !== undefined) {
	process.exit(differenceCount ? 1 : 0);
}

const seed = getNumber('--seed', 42);
const seconds = getNumber('--seconds', 10);
const floatCount = 9000;
const floatDifferences = compareFloats(seed, floatCount, join(workFolder, 'floats'));
floatDifferences.slice(0, 10).forEach(({ text, expected, actual }) => {
	console.log(`parseFloat(§${text}§): JS ${expected}, native ${actual}`);
});
console.log(`Seed ${seed}: ${floatCount} Floats, ${floatDifferences.length} verschieden`);
const pairCount = 3000;
const numberDifferences = compareNumbers(seed, pairCount, join(workFolder, 'numbers'));
numberDifferences.slice(0, 10).forEach(({ first, second, expected, actual }) => {
	console.log(`${first} und ${second}:\nJS ${expected}\nnative ${actual}`);
});
console.log(`Seed ${seed}: ${pairCount} Paare exakter Zahlen, ${numberDifferences.length} verschieden`);
const jsonCount = 5000;
const jsonDifferences = compareJson(seed, jsonCount, join(workFolder, 'json'));
jsonDifferences.slice(0, 10).forEach(({ text, expected, actual }) => {
	console.log(`parseJson(${JSON.stringify(text)}):\nJS ${expected}\nnative ${actual}`);
});
console.log(`Seed ${seed}: ${jsonCount} JSON-Texte, ${jsonDifferences.length} verschieden`);
const shownDifferenceCount = 5;
const showDifference = ({ code, expected, actual }: GeneratedDifference): void => {
	console.log(`\n${code}\n\nJS:\n${expected}\nnative:\n${actual}`);
};
const streamProgramCount = 300;
const streamDifferences = compareStreams(seed, streamProgramCount, join(workFolder, 'random-streams'));
streamDifferences.slice(0, shownDifferenceCount).forEach(showDifference);
console.log(`Seed ${seed}: ${streamProgramCount} Programme mit Streams, ${streamDifferences.length} verschieden`);
const { validCount, comparedCount, differences } = compareGenerated(seed, seconds, join(workFolder, 'generated'));
differences.slice(0, shownDifferenceCount).forEach(showDifference);
console.log(`Seed ${seed}: ${validCount} erzeugte Programme ohne Fehler, ${comparedCount} davon verglichen, ${differences.length} verschieden`);
process.exitCode = differenceCount || floatDifferences.length || numberDifferences.length || jsonDifferences.length || streamDifferences.length || differences.length ? 1 : 0;
