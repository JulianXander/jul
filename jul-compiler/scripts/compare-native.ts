import { spawnSync } from 'child_process';
import { globSync, mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import type { ParsedDocuments } from '../src/checker/checker.js';
import { readRuntimeSource } from '../src/cli/build.js';
import { buildNative } from '../src/cli/native-build.js';
import { errorInfos } from '../src/compiler-errors.js';
import { bundle } from '../src/emitter/js/bundler.js';
import { createFileSystemHost } from '../src/project/node-host.js';
import { loadFile } from '../src/project/project-loader.js';

/**
 * Baut jedes Programm aus scripts/native-programs für Node und für native und vergleicht, was sie ausgeben. Braucht Zig
 * (siehe native-build.ts) und den gebauten Compiler (npm run build), von dort kommt die JS-Runtime.
 *
 * Aufruf: npm run compare-native [name...]
 */

const compilerRoot = join(import.meta.dirname, '..');
const programFolder = join(compilerRoot, 'scripts', 'native-programs');
const workFolder = join(compilerRoot, '.compare-native');

/** Liefert eine Beschreibung des Unterschieds, undefined bei gleicher Ausgabe. */
function findDifference(name: string): string | undefined {
	const entryFilePath = join(programFolder, `${name}.jul`);
	const outputFolderPath = join(workFolder, name);
	mkdirSync(outputFolderPath, { recursive: true });
	const host = createFileSystemHost({ platforms: ['node', 'native'] });
	const documents: ParsedDocuments = {};
	loadFile(entryFilePath, documents, host);
	const errors = Object.values(documents).flatMap(({ filePath, checked }) => (checked?.errors ?? [])
		.filter(({ code }) => errorInfos[code].severity === 'error')
		.map(({ message, startRowIndex }) => `${filePath}:${startRowIndex + 1} ${message}`));
	if (errors.length) {
		return `Fehler im Code:\n${errors.join('\n')}`;
	}
	const native = buildNative(entryFilePath, documents, outputFolderPath, {
		system: process.platform === 'win32' ? 'windows' : 'linux',
		processor: process.arch === 'arm64' ? 'arm64' : 'x64',
	});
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
	const expected = run(process.execPath, [bundlePath]);
	const actual = run(resolve(native.filePath), []);
	return expected === actual
		? undefined
		: `Node:\n${expected}\nnative:\n${actual}`;
}

function run(program: string, args: string[]): string {
	const { stdout, status, signal, error } = spawnSync(program, args, { encoding: 'utf8', timeout: 20000 });
	return `${stdout}Exit-Code ${status ?? signal ?? error?.message}`;
}

const names = process.argv.length > 2
	? process.argv.slice(2)
	: globSync('*.jul', { cwd: programFolder }).map(file => file.slice(0, -'.jul'.length)).sort();
let differenceCount = 0;
for (const name of names) {
	const difference = findDifference(name);
	console.log(`${name}: ${difference === undefined ? 'gleich' : `verschieden\n${difference}`}`);
	if (difference !== undefined) {
		differenceCount++;
	}
}
console.log(`${names.length} Programme, ${differenceCount} verschieden`);
process.exitCode = differenceCount ? 1 : 0;
