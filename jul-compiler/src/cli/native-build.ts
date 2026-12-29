import { execFileSync } from 'child_process';
import { copyFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { ParsedDocuments } from '../checker/checker.js';
import { createNativeProgram, type NativeProgramResult } from '../emitter/c/native-program.js';
import { executingDirectory, tryCreateDirectory } from '../node-util.js';
import type { NativeMachine, NativeProcessor, NativeSystem } from './config.js';

/** Baut ein natives Programm: C erzeugen, dann mit zig cc übersetzen. Zig übersetzt auf jedem Rechner für jedes Ziel. */

const runtimeSourcePath = join(executingDirectory, 'runtime', 'runtime.c');
/** Zeigt auf das zig, das der Build verwendet. Sonst das aus PATH. */
const zigVariable = 'JUL_ZIG';

const zigProcessors: { readonly [processor in NativeProcessor]: string; } = {
	x64: 'x86_64',
	arm64: 'aarch64',
};

/** Ein Programm läuft mit jeder neueren glibc, nicht mit einer älteren. Deshalb eine niedrige Version. */
const zigSystems: { readonly [system in NativeSystem]: string; } = {
	linux: 'linux-gnu.2.28',
	windows: 'windows-gnu',
};

export type NativeBuildResult =
	| { type: 'program'; filePath: string; }
	| Extract<NativeProgramResult, { type: 'errors'; }>;

/** Nur für ein Projekt ohne Fehler. */
export function buildNative(
	entryFilePath: string,
	documents: ParsedDocuments,
	outputFolderPath: string,
	{ system, processor }: NativeMachine,
	getAssertSource?: (filePath: string) => string,
): NativeBuildResult {
	const program = createNativeProgram(entryFilePath, documents, getAssertSource);
	if (program.type === 'errors') {
		return program;
	}
	tryCreateDirectory(outputFolderPath);
	const sourcePath = join(outputFolderPath, 'program.c');
	const programPath = join(outputFolderPath, system === 'windows' ? 'program.exe' : 'program');
	copyFileSync(runtimeSourcePath, join(outputFolderPath, 'runtime.c'));
	writeFileSync(sourcePath, program.c);
	runZig([
		'cc',
		'-target', `${zigProcessors[processor]}-${zigSystems[system]}`,
		'-std=gnu11',
		'-O2',
		// Ohne Symbole, sonst liegt unter Windows eine .pdb daneben.
		'-s',
		sourcePath,
		'-o', programPath,
	]);
	return { type: 'program', filePath: programPath };
}

function runZig(args: string[]): void {
	const zig = process.env[zigVariable] ?? 'zig';
	try {
		execFileSync(zig, args, { stdio: 'pipe', encoding: 'utf8' });
	}
	catch (error) {
		const { code, stderr } = error as NodeJS.ErrnoException & { stderr?: string; };
		throw new Error(code === 'ENOENT'
			? `Building for platform native needs Zig (https://ziglang.org), but '${zig}' was not found. Install it or set ${zigVariable} to its path.`
			// Das erzeugte C muss immer gültig sein.
			: `Internal error: the generated C code does not compile.\n${stderr}`);
	}
}
