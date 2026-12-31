import { extname, join } from 'path';
import { splitNativePlatform, type NativePlatform } from '../util.js';

/**
 * Fertige C-Bibliotheken auf dem Rechner, der baut. Die jul-config.yaml nennt nur den Namen, wo sie liegen, ist auf jedem Rechner
 * anders. JUL_NATIVE_LIBRARIES zeigt auf einen Ordner mit diesem Aufbau:
 *
 *   SDL2/include/…           Header, für jede Maschine dieselben
 *   SDL2/windows-x64/…       was gebunden wird (.a, .lib, .so) und was neben dem Programm liegen muss (.dll)
 *   SDL2/linux-arm64/…
 */
export const nativeLibrariesVariable = 'JUL_NATIVE_LIBRARIES';

export interface NativeLibraryFiles {
	/** Für den C-Compiler */
	compilerArguments: string[];
	/** Kommen neben das Programm. */
	runtimeFilePaths: string[];
}

const linkedExtension = /^\.(a|lib|so)$/;

/**
 * readFolder: die Namen der Dateien, undefined, wenn es den Ordner nicht gibt.
 */
export function findNativeLibraries(
	names: readonly string[],
	platform: NativePlatform,
	librariesFolder: string | undefined,
	readFolder: (folderPath: string) => string[] | undefined,
): NativeLibraryFiles {
	const { system, processor } = splitNativePlatform(platform);
	const compilerArguments: string[] = [];
	const runtimeFilePaths: string[] = [];
	names.forEach(name => {
		if (!librariesFolder) {
			throw new Error(`The native library '${name}' is needed. Set the environment variable ${nativeLibrariesVariable} to the folder that contains it.`);
		}
		const machineFolder = join(librariesFolder, name, `${system}-${processor}`);
		const fileNames = readFolder(machineFolder);
		if (!fileNames) {
			throw new Error(`The native library '${name}' was not found. Expected folder: ${machineFolder}`);
		}
		const linkedFileNames = fileNames.filter(fileName => linkedExtension.test(extname(fileName)));
		if (!linkedFileNames.length) {
			throw new Error(`The native library '${name}' has nothing to link (.a, .lib or .so) in ${machineFolder}`);
		}
		compilerArguments.push(
			'-I', join(librariesFolder, name, 'include'),
			...linkedFileNames.map(fileName => join(machineFolder, fileName)));
		runtimeFilePaths.push(...fileNames
			.filter(fileName => extname(fileName) === '.dll')
			.map(fileName => join(machineFolder, fileName)));
	});
	return { compilerArguments: compilerArguments, runtimeFilePaths: runtimeFilePaths };
}
