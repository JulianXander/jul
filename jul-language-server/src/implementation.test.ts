import { expect } from 'chai';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { builtInSymbols, ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { ReferenceIndex } from 'jul-compiler/out/checker/reference-index.js';
import { runtimeSourcePaths } from 'jul-compiler/out/project/node-host.js';
import { createInMemoryHost, loadFile } from 'jul-compiler/out/project/project-loader.js';
import { findRuntimeImplementation, getImplementationLocations, RuntimeSource } from './implementation.js';

const mainPath = join(resolve('/implementation-test'), 'main.jul');
const cursor = '¦';
const testSources: RuntimeSource[] = [
	{ filePath: 'runtime.ts', code: 'const log = 1;\nexport const log$ = 1;\nexport const log = 2;\nexport const _Date: DateType = 3;' },
	{ filePath: 'test-runtime.ts', code: '\nexport const test = 4;' },
];

/** Die Ziele an der Stelle von ¦ in main.jul, als Datei (core-lib ohne Pfad) und Zeile:Spalte, 1-basiert. */
function implementationAt(codeWithCursor: string): string[] {
	const rows = codeWithCursor.split('\n');
	const rowIndex = rows.findIndex(row => row.includes(cursor));
	const columnIndex = rows[rowIndex]!.indexOf(cursor);
	const documents: ParsedDocuments = {};
	const referenceIndex = new ReferenceIndex();
	const host = createInMemoryHost(
		{ [mainPath]: codeWithCursor.replace(cursor, '') },
		{ referenceIndex: referenceIndex });
	const parsed = loadFile(mainPath, documents, host);
	if (typeof parsed === 'string') {
		throw new Error(parsed);
	}
	return getImplementationLocations(parsed, rowIndex, columnIndex, documents, referenceIndex, testSources).map(location =>
		`${location.filePath === mainPath ? 'main.jul' : location.filePath ?? 'core-lib'} ${location.startRowIndex + 1}:${location.startColumnIndex + 1}`);
}

describe('getImplementationLocations', () => {
	it('ein Builtin springt in die Runtime', () => {
		expect(implementationAt('x = ¦log(1)')).to.deep.equal(['runtime.ts 3:14']);
	});

	it('ein maskierter Name springt zum Export mit dem maskierten Namen', () => {
		expect(implementationAt('T = ¦Date')).to.deep.equal(['runtime.ts 4:14']);
	});

	it('test steht in der eigenen Runtime der Tests', () => {
		expect(implementationAt('¦test(§a§ () => assert(true))')).to.deep.equal(['test-runtime.ts 2:14']);
	});

	// Der Compiler übersetzt sie selbst, in der Runtime steht nichts.
	it('ein Builtin ohne Implementierung springt in die core-lib', () => {
		expect(implementationAt('x = ¦true')).to.deep.equal(['core-lib 1:1']);
	});

	it('das Feld eines Builtins springt zu seiner Deklaration', () => {
		const locations = implementationAt('e = error(§kaputt§)\nm = e/mes¦sage');
		expect(locations).to.have.length(1);
		expect(locations[0]).to.match(/^core-lib /);
	});

	it('ein eigener Name springt zu seiner Definition', () => {
		expect(implementationAt('a = 1\nb = ¦a')).to.deep.equal(['main.jul 1:1']);
	});

	it('jedes Builtin, das der Compiler nicht selbst übersetzt, hat eine Implementierung', () => {
		const sources = runtimeSourcePaths.map(filePath => ({ filePath: filePath, code: readFileSync(filePath, 'utf8') }));
		const missing = Object.keys(builtInSymbols)
			.filter(name => !findRuntimeImplementation(name, sources));
		expect(missing).to.have.members(['true', 'false', 'import', 'assert', 'testProperty', 'native']);
	});
});
