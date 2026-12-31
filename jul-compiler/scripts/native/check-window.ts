import { spawnSync } from 'child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import type { ParsedDocuments } from '../../src/checker/checker.js';
import { createConfigHost } from '../../src/cli/config.js';
import { buildNative, compileC, getOwnPlatform, type NativeBuildResult } from '../../src/cli/native-build.js';
import { errorInfos } from '../../src/compiler-errors.js';
import { createFileSystemHost } from '../../src/project/node-host.js';
import { loadFile } from '../../src/project/project-loader.js';

/**
 * Prüft jul-libraries/window ohne Bildschirm: Das Programm in scripts/native/window drückt Tasten und liest Bildpunkte, seine
 * Ausgabe muss window-check.txt gleichen. Danach noch einmal mit Prüfung, ob es allen Speicher freigibt.
 *
 * Braucht Zig, die C-Bibliotheken aus der jul-config.yaml von window (JUL_NATIVE_LIBRARIES) und den gebauten Compiler (npm run build).
 *
 * Aufruf: npm run check-window [-- --update], --update schreibt window-check.txt neu
 */

const sourceFolder = join(import.meta.dirname, 'window');
const entryFilePath = join(sourceFolder, 'window-check.jul');
const expectedFilePath = join(sourceFolder, 'window-check.txt');
const outputFolderPath = resolve(import.meta.dirname, '../../.compare-native/window');

function build(): Extract<NativeBuildResult, { type: 'program'; }> {
	const host = {
		...createFileSystemHost(),
		...createConfigHost(undefined, [getOwnPlatform()]),
	};
	const documents: ParsedDocuments = {};
	loadFile(entryFilePath, documents, host);
	const errors = Object.values(documents).flatMap(({ filePath, checked }) => (checked?.errors ?? [])
		.filter(({ code }) => errorInfos[code].severity === 'error')
		.map(({ message, startRowIndex }) => `${filePath}:${startRowIndex + 1} ${message}`));
	if (errors.length) {
		throw new Error(`Fehler im Code:\n${errors.join('\n')}`);
	}
	mkdirSync(outputFolderPath, { recursive: true });
	const result = buildNative(entryFilePath, documents, outputFolderPath, getOwnPlatform(), undefined, host.nativeLibraries);
	if (result.type === 'errors') {
		throw new Error(result.errors.map(({ filePath, message, startRowIndex }) => `${filePath}:${startRowIndex + 1} ${message}`).join('\n'));
	}
	return result;
}

/** Im Ausgabeordner, dort liegen die C-Bibliotheken und das Bild, das das Programm anlegt. */
function run(programPath: string): string {
	const { stdout, stderr, status, signal, error } = spawnSync(programPath, {
		cwd: outputFolderPath,
		encoding: 'utf8',
		env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' },
		timeout: 20000,
	});
	if (status === null) {
		throw new Error(`${programPath} endet nicht von selbst (${error?.message ?? signal}), bis dahin:\n${stdout}${stderr}`);
	}
	return `${stdout.replaceAll('\r\n', '\n')}Fehlerausgabe: ${stderr.trim().replaceAll('\r\n', '\n')}\nExit-Code ${status}\n`;
}

const { filePath, libraryArguments } = build();
const actual = run(filePath);
if (process.argv.includes('--update')) {
	writeFileSync(expectedFilePath, actual);
}
const expected = readFileSync(expectedFilePath, { encoding: 'utf8' });
const checked = run(compileC(outputFolderPath, getOwnPlatform(), { checkLeaks: true, isOptimized: false, libraryArguments: libraryArguments }));
if (actual !== expected) {
	console.log(`verschieden\nerwartet:\n${expected}\nbekommen:\n${actual}`);
	process.exitCode = 1;
}
else if (checked !== expected) {
	console.log(`Der Speicher stimmt nicht:\n${checked}`);
	process.exitCode = 1;
}
else {
	console.log('window: gleich');
}
