import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import type { ParsedDocuments } from '../../src/checker/checker.js';
import { compileC, getOwnPlatform } from '../../src/cli/native-build.js';
import { errorInfos } from '../../src/compiler-errors.js';
import { createNativeProgram } from '../../src/emitter/c/native-program.js';
// Lädt die core-lib für den Checker
import '../../src/project/node-host.js';
import { createInMemoryHost, loadFile } from '../../src/project/project-loader.js';

/**
 * Baut code als natives Programm und liefert die Zeilen seiner Ausgabe. Wirft, wenn es abbricht oder nicht alles freigibt.
 * importedFiles: Pfad → Inhalt der Dateien, die code importiert
 */
export function runNative(code: string, folderPath: string, importedFiles: { readonly [filePath: string]: string; } = {}): string[] {
	const documents: ParsedDocuments = {};
	loadFile('main.jul', documents, createInMemoryHost({ ...importedFiles, 'main.jul': code }));
	const { syntax, checked } = documents['main.jul']!;
	const codeErrors = [...syntax.errors, ...checked?.errors ?? []].filter(({ code: errorCode }) => errorInfos[errorCode].severity === 'error');
	if (codeErrors.length) {
		throw new Error(codeErrors.map(({ message, startRowIndex }) => `${startRowIndex + 1}: ${message}`).join('\n'));
	}
	const native = createNativeProgram('main.jul', documents);
	if (native.type === 'errors') {
		throw new Error(native.errors.map(({ message }) => message).join('\n'));
	}
	mkdirSync(folderPath, { recursive: true });
	writeFileSync(join(folderPath, 'program.c'), native.c);
	const programPath = resolve(compileC(folderPath, getOwnPlatform(), { checkLeaks: true, isOptimized: false }));
	const { stdout, stderr, status, signal, error } = spawnSync(programPath, [], { encoding: 'utf8', timeout: 20000, maxBuffer: Infinity });
	if (status !== 0) {
		throw new Error(`Exit-Code ${status ?? error?.message ?? signal} nach ${stdout.split('\n').length - 1} Zeilen: ${stderr}`);
	}
	return stdout.trimEnd().split('\n');
}
