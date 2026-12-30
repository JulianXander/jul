import { expect } from 'chai';
import { join } from 'path';
import type { NativeMachine } from './config.js';
import { findNativeLibraries } from './native-libraries.js';

const windows: NativeMachine = { system: 'windows', processor: 'x64' };
const folders = new Map([
	[join('libs/SDL2/windows-x64'), ['SDL2.dll', 'libSDL2.dll.a', 'LICENSE.txt']],
	[join('libs/SDL2/linux-arm64'), ['libSDL2.so']],
	[join('libs/empty/windows-x64'), ['empty.dll']],
]);

function find(names: string[], machine: NativeMachine, librariesFolder: string | undefined = 'libs') {
	return findNativeLibraries(names, machine, librariesFolder, folder => folders.get(folder));
}

describe('findNativeLibraries', () => {
	it('Windows: bindet die Import-Bibliothek und legt die DLL daneben', () => {
		expect(find(['SDL2'], windows)).to.deep.equal({
			compilerArguments: ['-I', join('libs/SDL2/include'), join('libs/SDL2/windows-x64/libSDL2.dll.a')],
			runtimeFilePaths: [join('libs/SDL2/windows-x64/SDL2.dll')],
		});
	});
	it('Linux: bindet die .so, neben dem Programm liegt nichts', () => {
		expect(find(['SDL2'], { system: 'linux', processor: 'arm64' })).to.deep.equal({
			compilerArguments: ['-I', join('libs/SDL2/include'), join('libs/SDL2/linux-arm64/libSDL2.so')],
			runtimeFilePaths: [],
		});
	});
	it('ohne Bibliotheken braucht es keinen Ordner', () => {
		expect(findNativeLibraries([], windows, undefined, () => undefined)).to.deep.equal({ compilerArguments: [], runtimeFilePaths: [] });
	});
	it('ohne Umgebungsvariable', () => {
		expect(() => findNativeLibraries(['SDL2'], windows, undefined, () => undefined)).to.throw('Set the environment variable JUL_NATIVE_LIBRARIES');
	});
	it('nicht für diese Maschine vorhanden', () => {
		expect(() => find(['SDL2'], { system: 'linux', processor: 'x64' })).to.throw(`Expected folder: ${join('libs/SDL2/linux-x64')}`);
	});
	it('nichts zu binden', () => {
		expect(() => find(['empty'], windows)).to.throw('has nothing to link');
	});
});
