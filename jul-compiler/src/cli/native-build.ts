import { execFileSync } from 'child_process';
import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'fs';
import { basename, join, resolve } from 'path';
import type { ParsedDocuments } from '../checker/checker.js';
import { createNativeProgram, type NativeProgramResult } from '../emitter/c/native-program.js';
import { executingDirectory, tryCreateDirectory } from '../node-util.js';
import { splitNativePlatform, type NativePlatform, type NativeProcessor, type NativeSystem } from '../util.js';
import { findNativeLibraries, nativeLibrariesVariable } from './native-libraries.js';

/** Baut ein natives Programm: C erzeugen, dann mit zig cc übersetzen. Zig übersetzt auf jedem Rechner für jedes Ziel. */

const sourceFileName = 'program.c';
const runtimeSourcePath = join(executingDirectory, 'runtime', 'runtime.c');
/** Zeigt auf das zig, das der Build verwendet. Sonst das aus PATH. */
const zigVariable = 'JUL_ZIG';
/** Zig installiert der Anwender. Vor Version 1.0 kann sich zwischen zwei Versionen auch zig cc ändern. */
export const testedZigVersion = '0.17.1';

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
	| {
		type: 'program';
		filePath: string;
		/** Für compileC, um dasselbe Programm mit anderen Optionen zu übersetzen */
		libraryArguments: readonly string[];
	}
	| Extract<NativeProgramResult, { type: 'errors'; }>;

/** Nur für ein Projekt ohne Fehler. */
export function buildNative(
	entryFilePath: string,
	documents: ParsedDocuments,
	outputFolderPath: string,
	platform: NativePlatform,
	getAssertSource?: (filePath: string) => string,
	/** Die C-Bibliotheken, die eine .c-Datei braucht */
	getNativeLibraries: (filePath: string) => readonly string[] = () => [],
	hasConsole = true,
): NativeBuildResult {
	const program = createNativeProgram(entryFilePath, documents, getAssertSource, filePath => resolve(filePath));
	if (program.type === 'errors') {
		return program;
	}
	tryCreateDirectory(outputFolderPath);
	writeFileSync(join(outputFolderPath, sourceFileName), program.c);
	const { compilerArguments, runtimeFilePaths } = findNativeLibraries(
		[...new Set(program.foreignFilePaths.flatMap(getNativeLibraries))],
		platform,
		process.env[nativeLibrariesVariable],
		folderPath => existsSync(folderPath) ? readdirSync(folderPath) : undefined);
	runtimeFilePaths.forEach(filePath => copyFileSync(filePath, join(outputFolderPath, basename(filePath))));
	return {
		type: 'program',
		filePath: compileC(outputFolderPath, platform, { checkLeaks: false, isOptimized: true, libraryArguments: compilerArguments, hasConsole: hasConsole }),
		libraryArguments: compilerArguments,
	};
}

export interface CompileOptions {
	/** Das Programm bricht am Ende ab, wenn es etwas nicht freigegeben hat, und beim Zugriff auf etwas Freigegebenes. */
	readonly checkLeaks: boolean;
	/** false übersetzt schneller. */
	readonly isOptimized: boolean;
	/** Für C-Bibliotheken, siehe native-libraries.ts */
	readonly libraryArguments?: readonly string[];
	/** false: Windows öffnet kein Konsolenfenster dazu. */
	readonly hasConsole?: boolean;
}

/** Übersetzt program.c im Ordner, runtime.c kommt dazu. Liefert den Pfad des Programms. */
export function compileC(
	folderPath: string,
	platform: NativePlatform,
	{ checkLeaks, isOptimized, libraryArguments = [], hasConsole = true }: CompileOptions = { checkLeaks: false, isOptimized: true },
): string {
	const { system, processor } = splitNativePlatform(platform);
	const programPath = join(folderPath, system === 'windows' ? 'program.exe' : 'program');
	copyFileSync(runtimeSourcePath, join(folderPath, 'runtime.c'));
	runZig([
		'cc',
		'-target', `${zigProcessors[processor]}-${zigSystems[system]}`,
		'-std=gnu11',
		isOptimized ? '-O2' : '-O0',
		// Ohne Symbole, sonst liegt unter Windows eine .pdb daneben.
		'-s',
		// Eine Funktion mit native, die in ihrer .c-Datei fehlt
		'-Werror=undefined-internal',
		// Eine Form oder Liste mit mehr Einträgen als angegeben
		'-Werror=excess-initializers',
		...hasConsole ? [] : ['-Wl,--subsystem,windows'],
		...checkLeaks ? ['-DJUL_CHECK_LEAKS'] : [],
		join(folderPath, sourceFileName),
		...libraryArguments,
		'-o', programPath,
	]);
	return programPath;
}

/** Der Rechner, auf dem der Compiler läuft */
export function getOwnPlatform(): NativePlatform {
	const system = process.platform === 'win32' ? 'windows' : 'linux';
	const processor = process.arch === 'arm64' ? 'arm64' : 'x64';
	return `${system}/${processor}`;
}

function runZig(args: string[]): void {
	const zig = process.env[zigVariable] ?? 'zig';
	try {
		execFileSync(zig, args, { stdio: 'pipe', encoding: 'utf8' });
	}
	catch (error) {
		const { code, stderr } = error as NodeJS.ErrnoException & { stderr?: string; };
		throw new Error(code === 'ENOENT'
			? `Building for a native platform needs Zig (https://ziglang.org), but '${zig}' was not found. Install it or set ${zigVariable} to its path.`
			: getCompileErrorMessage(stderr ?? String(error), getZigVersion(zig)));
	}
}

/** Erst nach einem Fehler, sonst kostete es bei jedem Build einen Prozess. */
function getZigVersion(zig: string): string {
	try {
		return execFileSync(zig, ['version'], { encoding: 'utf8' }).trim();
	}
	catch {
		return 'of unknown version';
	}
}

export function getCompileErrorMessage(stderr: string, zigVersion: string): string {
	const versionHint = zigVersion === testedZigVersion
		? ''
		: ` Zig ${zigVersion} is installed, tested is ${testedZigVersion}.`;
	// Das erzeugte C muss immer gültig sein.
	return `The C code does not compile.${versionHint} If no .c file of the project is named below, this is an internal error.\n${stderr}`;
}
