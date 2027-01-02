import { getTypeInfo } from '../checker/check-result.js';
import { typeToString } from '../checker/type-algebra.js';
import { expect } from 'chai';
import { dirname, join, relative, resolve } from 'path';
import { ParsedDocuments } from '../checker/checker.js';
import { CompilerError, ErrorCode } from '../compiler-errors.js';
import { createInMemoryHost, hasBuildBlockingError, Library, loadFile, ProjectHost, recheckFile } from './project-loader.js';
import { allPlatforms, Platform } from '../util.js';
import { ParsedFile } from '../syntax-tree.js';
import { reportAtCaller } from '../test-util.js';

// Ein ausgedachter Ordner - die Dateien gibt es nur im Speicher.
const root = resolve('/project-loader-test');
function path(fileName: string): string {
	return join(root, fileName);
}

/**
 * Zählt die Lesezugriffe je Datei mit.
 */
function createCountingHost(files: { [fileName: string]: string; }): { host: ProjectHost; readCounts: Map<string, number>; } {
	const inMemoryHost = createInMemoryHost(Object.fromEntries(
		Object.entries(files).map(([fileName, code]) => [path(fileName), code])));
	const readCounts = new Map<string, number>();
	return {
		host: {
			readSource: filePath => {
				readCounts.set(filePath, (readCounts.get(filePath) ?? 0) + 1);
				return inMemoryHost.readSource(filePath);
			},
			fileExists: inMemoryHost.fileExists,
			platforms: inMemoryHost.platforms,
			folderPlatforms: inMemoryHost.folderPlatforms,
			libraries: inMemoryHost.libraries,
		},
		readCounts: readCounts,
	};
}

function loadMain(files: { [fileName: string]: string; }, host?: ProjectHost): { main: ParsedFile; documents: ParsedDocuments; } {
	const documents: ParsedDocuments = {};
	const main = loadFile(path('main.jul'), documents, host ?? createCountingHost(files).host);
	if (typeof main === 'string') {
		throw new Error(`main.jul nicht geladen: ${main}`);
	}
	return { main, documents };
}

describe('project-loader', () => {
	const expectLoadErrors = reportAtCaller((
		files: { [fileName: string]: string; },
		errors: { code: ErrorCode; startRowIndex: number; startColumnIndex: number; }[],
	) => {
		const { main } = loadMain(files);
		expect(main.checked?.errors.map(error => ({
			code: error.code,
			startRowIndex: error.startRowIndex,
			startColumnIndex: error.startColumnIndex,
		}))).to.deep.equal(errors);
	});
	// Die CLI checkte früher nur .jul-Dateien - der Import aus der ungecheckten
	// TS-Datei lieferte Any, und der falsche Typ fiel nicht auf.
	it('importierte TS-Datei wird gecheckt, ihr Typ kommt beim Importeur an', () => {
		expectLoadErrors({
			'main.jul': '(count) = import(§./util.ts§)\nwrong: Text = count()',
			'util.ts': 'export function count(): bigint { return 1n; }',
		}, [{ code: ErrorCode.definitionTypeMismatch, startRowIndex: 1, startColumnIndex: 0 }]);
	});
	// Zur Laufzeit kommt der default-Export an, nicht das Modul mit count. Dessen Wert übersetzt
	// der TS-Parser nicht, der Typ ist also Any statt eines Dictionarys mit count.
	it('Value-Import einer TS-Datei mit default-Export liefert nicht die benannten Exporte', () => {
		const { main } = loadMain({
			'main.jul': 'u = import(§./util.ts§)',
			'util.ts': 'export function count(): bigint { return 1n; }\nexport default 5;',
		});
		expect(typeToString(getTypeInfo(main.checkResult!, main.checked!.expressions![0])!.type, 0, 3)).to.equal('Any');
	});
	// Genau einmal: früher meldeten Parser und Checker den Fehler je für sich.
	it('fehlende Abhängigkeit wird einmal am Pfad-Literal gemeldet', () => {
		expectLoadErrors({
			'main.jul': '(a) = import(§./gibtsnicht.jul§)\nb = a',
		}, [{ code: ErrorCode.fileNotFound, startRowIndex: 0, startColumnIndex: 13 }]);
	});
	// Exportiert werden nur Top-Level-Definitionen, der Emitter gibt Destructuring kein
	// export. Hielte der Checker das Feld für importierbar, käme zur Laufzeit undefined an.
	it('per Destructuring gebundener Name ist kein Export', () => {
		expectLoadErrors({
			'main.jul': '(a) = import(§./b.jul§)\nb = a',
			'b.jul': '(a) = [a = 1]\nc = 2',
		}, [{ code: ErrorCode.dereferenceFailed, startRowIndex: 0, startColumnIndex: 1 }]);
	});
	// Sonst würde jeder Import stillschweigend zum Re-Export.
	it('importierter Name wird nicht weiterexportiert', () => {
		expectLoadErrors({
			'main.jul': '(d) = import(§./b.jul§)\nb = d',
			'b.jul': '(d) = import(§./d.jul§)\nb = d',
			'd.jul': 'd = 1',
		}, [{ code: ErrorCode.dereferenceFailed, startRowIndex: 0, startColumnIndex: 1 }]);
	});
	// Signatur statt Rumpf (docs/design-principles.md): Der Typguard gilt auch beim Importeur.
	it('importierter Name hat den Typguard seiner Definition', () => {
		// Ein Any statt des Typguards zeigt sich nur als typeNotProven.
		const host = createInMemoryHost({
			[path('main.jul')]: '(d) = import(§./b.jul§)\nf = (key: Text) :> Or([] Integer) => d.getField(key)',
			[path('b.jul')]: 'd: Dictionary(Integer) = [x = 1 y = 2]',
		});
		const { main } = loadMain({}, host);
		expect(main.checked?.errors.map(error => error.code)).to.deep.equal([]);
	});
	it('ungenutzter Import wird gemeldet', () => {
		expectLoadErrors({
			'main.jul': '(a b) = import(§./b.jul§)\nc = a',
			'b.jul': 'a = 1\nb = 2',
		}, [{ code: ErrorCode.unusedDefinition, startRowIndex: 0, startColumnIndex: 3 }]);
	});

	// Der Import erzeugt keinen Stream. Ob er endet, prüft die Datei, in der er entsteht.
	it('importierter Stream wird beim Importeur nicht als nie beendet gemeldet', () => {
		expectLoadErrors({
			'main.jul': '(state) = import(§./state.jul§)\nstate/push(2)',
			'state.jul': '#ignore JUL2800\nstate = createStream(Integer 1)\n#ignore JUL2800\nseconds$ = interval$(1f)\nother = 1',
		}, [
			{
				code: ErrorCode.impureFileImported,
				startColumnIndex: 10,
				startRowIndex: 0,
			},
		]);
	});
	it('übersprungene Abhängigkeit liefert Any', () => {
		const files = { 'main.jul': '(count) = import(§./util.ts§)\nwrong: Text = count()' };
		const inMemoryHost = createInMemoryHost({ [path('main.jul')]: files['main.jul'] });
		const { main, documents } = loadMain(files, {
			...inMemoryHost,
			readSource: filePath => filePath === path('util.ts')
				? { type: 'skipped' }
				: inMemoryHost.readSource(filePath),
		});
		expect(main.checked?.errors.map(error => error.code)).to.deep.equal([ErrorCode.callOfAny, ErrorCode.typeNotProven]);
		expect(documents[path('util.ts')]).to.equal(undefined);
	});

	// Wie im Language Server, der solche Dateien gar nicht lädt: Sonst wäre dieselbe Datei in der
	// CLI fehlerhaft, in der IDE aber nicht.
	it('zu große Datei liefert beim Importeur Any', () => {
		const files = {
			'main.jul': 'data = import(§./data.json§)\nlist: [1 2 4] = data',
			'data.json': '[1, 2, 3]',
		};
		const { main, documents } = loadMain(files, {
			...createCountingHost(files).host,
			maxTypedFileSize: 5,
		});
		expect(main.checked?.errors.map(error => error.code)).to.deep.equal([ErrorCode.typeNotProven]);
		expect(documents[path('data.json')]?.untyped).to.equal(true);
	});
	it('zu große Datendatei bekommt keinen Syntaxbaum und wird nicht inferiert', () => {
		const files = {
			'main.jul': 'data = import(§./data.json§)',
			'data.json': '[1, 2, 3]',
		};
		const { documents } = loadMain(files, {
			...createCountingHost(files).host,
			maxTypedFileSize: 5,
		});
		const data = documents[path('data.json')]!;
		expect(data.checked).to.not.equal(undefined);
		expect(getTypeInfo(data.checkResult!, data.checked?.expressions?.[0])).to.equal(undefined);
	});
	it('Datei unter der Grenze behält ihren Typ', () => {
		const { main } = loadMain({
			'main.jul': 'data = import(§./data.json§)\nlist: [1 2 4] = data',
			'data.json': '[1, 2, 3]',
		});
		expect(main.checked?.errors.map(error => error.code)).to.deep.equal([ErrorCode.definitionTypeMismatch]);
	});

	describe('Import mit Typ', () => {
		function loadUntyped(files: { [fileName: string]: string; }): ReturnType<typeof loadMain> {
			return loadMain(files, {
				...createCountingHost(files).host,
				maxTypedFileSize: 5,
			});
		}
		function getErrorCodes(main: ParsedFile): ErrorCode[] {
			return main.checked!.errors.map(error => error.code);
		}
		function getImportType(main: ParsedFile): string {
			return typeToString(getTypeInfo(main.checkResult!, main.checked!.expressions![0])!.type, 0, 3);
		}
		/**
		 * Unter und über maxTypedFileSize dasselbe Urteil: Eine Datei soll ihr Prüfergebnis nicht
		 * ändern, nur weil sie über die Grenze wächst.
		 */
		const expectSameVerdict = reportAtCaller((
			files: { [fileName: string]: string; },
			errorCodes: ErrorCode[],
		) => {
			expect(getErrorCodes(loadMain(files).main), 'unter der Grenze').to.deep.equal(errorCodes);
			expect(getErrorCodes(loadUntyped(files).main), 'über der Grenze').to.deep.equal(errorCodes);
		});

		it('YAML wird über der Grenze genauso geprüft', () => {
			expectSameVerdict({ 'main.jul': 'data = import(§./data.yaml§ List(Integer))', 'data.yaml': '- 1\n- 2' }, []);
			expectSameVerdict({ 'main.jul': 'data = import(§./data.yaml§ List(Text))', 'data.yaml': '- 1\n- 2' }, [ErrorCode.importTypeMismatch]);
		});
		it('Der Wert einer zu großen .jul-Datei ist unbekannt', () => {
			const { main } = loadUntyped({ 'main.jul': 'data = import(§./data.jul§ List(Integer))', 'data.jul': '[1 2 3]' });
			expect(getErrorCodes(main)).to.deep.equal([ErrorCode.importTypeMismatch]);
		});
		it('hat den angegebenen Typ', () => {
			const files = {
				'main.jul': 'data = import(§./data.json§ List(Integer))',
				'data.json': '[1, 2, 3]',
			};
			expect(getImportType(loadMain(files).main)).to.equal('List(Integer)');
			expect(getImportType(loadUntyped(files).main)).to.equal('List(Integer)');
		});
		it('passender Wert ist kein Fehler', () => {
			expectSameVerdict({
				'main.jul': 'data = import(§./data.json§ List(Integer))',
				'data.json': '[1, 2, 3]',
			}, []);
		});
		it('unpassender Wert ist ein Fehler', () => {
			expectSameVerdict({
				'main.jul': 'data = import(§./data.json§ List(Text))',
				'data.json': '[1, 2, 3]',
			}, [ErrorCode.importTypeMismatch]);
		});
		it('null erfüllt ein Feld, das Empty zulässt', () => {
			expectSameVerdict({
				'main.jul': 'data = import(§./data.json§ Dictionary([a: Integer b: Or([] Text)]))',
				'data.json': '{"x": {"a": 1, "b": null}, "y": {"a": 2, "b": "z"}}',
			}, []);
		});
		it('fehlendes Pflichtfeld ist ein Fehler', () => {
			expectSameVerdict({
				'main.jul': 'data = import(§./data.json§ Dictionary([a: Integer b: Text]))',
				'data.json': '{"x": {"a": 1}}',
			}, [ErrorCode.importTypeMismatch]);
		});
		it('Meldung nennt nur die ersten falschen Einträge', () => {
			const { main } = loadUntyped({
				'main.jul': 'data = import(§./data.json§ Dictionary(Text))',
				'data.json': '{"a": 1, "b": 2, "c": 3, "d": 4, "e": 5}',
			});
			const lines = main.checked!.errors[0]!.message.split('\n');
			expect(lines.filter(line => line.startsWith('Invalid value'))).to.have.length(3);
			expect(lines.at(-1)).to.equal('… 2 more');
		});
		it('Typ als benanntes Argument', () => {
			expectSameVerdict({
				'main.jul': 'data = import(path = §./data.json§ ValueType = List(Text))',
				'data.json': '[1, 2, 3]',
			}, [ErrorCode.importTypeMismatch]);
		});
		// Die Grenze der Konstantenfaltung (maxFoldedTupleLength) gilt nicht: Wie ein Literal im
		// Quelltext ist der Wert durch die Dateigröße begrenzt.
		it('lange Liste in großer Datei wird geprüft', () => {
			const { main } = loadUntyped({
				'main.jul': 'data = import(§./data.json§ List(Integer))',
				'data.json': `[${Array(1001).fill('1').join(', ')}]`,
			});
			expect(getErrorCodes(main)).to.deep.equal([]);
		});
		// Wie im Language Server, der große Dateien nicht lädt: Der Typ gilt ungeprüft, der Build prüft.
		it('übersprungene Datei hat den angegebenen Typ ohne Fehler', () => {
			const inMemoryHost = createInMemoryHost({ [path('main.jul')]: 'data = import(§./data.json§ List(Text))' });
			const { main } = loadMain({}, {
				...inMemoryHost,
				readSource: filePath => filePath === path('data.json')
					? { type: 'skipped' }
					: inMemoryHost.readSource(filePath),
			});
			expect(getErrorCodes(main)).to.deep.equal([]);
			expect(getImportType(main)).to.equal('List(Text)');
		});
		it('Wert ohne Typ (TS-default-Export) ist nicht beweisbar', () => {
			const { main } = loadMain({
				'main.jul': 'u = import(§./util.ts§ Integer)',
				'util.ts': 'export default 5;',
			});
			expect(getErrorCodes(main)).to.deep.equal([ErrorCode.importTypeMismatch]);
		});
	});

	it('jede Datei einer Raute wird genau einmal gelesen und gecheckt', () => {
		const { host, readCounts } = createCountingHost({
			'main.jul': '(b) = import(§./b.jul§)\n(c) = import(§./c.jul§)',
			'b.jul': '(d) = import(§./d.jul§)\nb = d',
			'c.jul': '(d) = import(§./d.jul§)\nc = d',
			'd.jul': 'd = 1',
		});
		const { documents } = loadMain({}, host);
		expect([...readCounts.values()]).to.deep.equal([1, 1, 1, 1]);
		Object.values(documents).forEach(document => {
			expect(document.checked, document.filePath).to.not.equal(undefined);
		});
	});

	// Importe in .ts/.js löst der Loader für jede Plattform der Ziele auf, damit der Editor einen
	// Import, der sich nicht bündeln lässt, sofort zeigt.
	describe('Importe in fremdem Code', () => {
		/**
		 * Lädt main.jul, das dom.ts importiert. Dateien mit Objekt als Inhalt werden JSON.
		 */
		function loadWithDom(files: { [fileName: string]: string | object; }, platforms: Platform[]): ParsedDocuments {
			const host = createInMemoryHost(Object.fromEntries(
				Object.entries({ 'main.jul': '(a) = import(§./dom.ts§)\nb = a', ...files }).map(([fileName, content]) => [
					path(fileName),
					typeof content === 'string' ? content : JSON.stringify(content),
				])), { platforms: platforms });
			const documents: ParsedDocuments = {};
			loadFile(path('main.jul'), documents, host);
			return documents;
		}

		const expectDomErrors = reportAtCaller((
			files: { [fileName: string]: string | object; },
			platforms: Platform[],
			errors: { code: ErrorCode; message: string; startColumnIndex: number; }[],
		) => {
			const documents = loadWithDom(files, platforms);
			expect(documents[path('dom.ts')]?.checked?.errors.map(error => ({
				code: error.code,
				message: error.message,
				startColumnIndex: error.startColumnIndex,
			}))).to.deep.equal(errors);
		});

		//#region native
		const expectMainErrors = reportAtCaller((
			files: { [fileName: string]: string; },
			platforms: Platform[],
			errors: { code: ErrorCode; message: string; startRowIndex: number; }[],
		) => {
			const documents: ParsedDocuments = {};
			loadFile(path('main.jul'), documents, createInMemoryHost(
				Object.fromEntries(Object.entries(files).map(([fileName, code]) => [path(fileName), code])),
				{ platforms: platforms }));
			expect(documents[path('main.jul')]?.checked?.errors.map(error => ({
				code: error.code,
				message: error.message,
				startRowIndex: error.startRowIndex,
			}))).to.deep.equal(errors);
			expect(hasBuildBlockingError(documents)).to.equal(false);
		});

		it('native: .ts und .js sind ein Fehler am Import', () => {
			const files = {
				'main.jul': '(a) = import(§./a.ts§)\n(b) = import(§./b.js§)\nc = [a b]',
				'a.ts': 'export const a = 1;',
				'b.js': 'export const b = 1;',
			};
			const errors = [
				{ code: ErrorCode.foreignCodeOnNative, message: 'A .ts file is not available for platform native', startRowIndex: 0 },
				{ code: ErrorCode.foreignCodeOnNative, message: 'A .js file is not available for platform native', startRowIndex: 1 },
			];
			expectMainErrors(files, ['linux/arm64'], errors);
			expectMainErrors(files, ['browser', 'linux/arm64'], errors);
			expectMainErrors(files, ['node', 'browser'], []);
			expectMainErrors(files, [], []);
		});
		it('native: .jul und Daten gibt es überall', () => {
			expectMainErrors({
				'main.jul': '(a) = import(§./a.jul§)\nb = import(§./b.json§)\nc = import(§./c.yaml§)\nd = a',
				'a.jul': 'a = 1',
				'b.json': '1',
				'c.yaml': '1',
			}, ['linux/arm64'], []);
		});
		it('native: Was eine .ts-Datei importiert, wird nur für die übrigen Ziele aufgelöst', () => {
			expectDomErrors({ 'dom.ts': 'import \'./missing.js\';\nexport const a = 1;' }, ['linux/arm64'], []);
			expectDomErrors({ 'dom.ts': 'import \'./missing.js\';\nexport const a = 1;' }, ['node', 'linux/arm64'], [
				{ code: ErrorCode.moduleNotFound, message: 'Module not found: ./missing.js', startColumnIndex: 7 },
			]);
		});
		it('native: Die Implementierung steht in der Datei daneben, je Ziel', () => {
			const documents: ParsedDocuments = {};
			const files = {
				'main.jul': '(next) = import(§./number.jul§)\na = next(1)',
				'number.jul': 'next = native((value: Integer) -> Integer)',
				'number.ts': '/** @pure */\nexport function next(value: bigint): bigint { return value + 1n; }',
				'number.browser.ts': '/** @pure */\nexport function next(value: bigint): bigint { return value + 2n; }',
			};
			const host = createInMemoryHost(
				Object.fromEntries(Object.entries(files).map(([fileName, code]) => [path(fileName), code])),
				{ platforms: ['node', 'browser'] });
			loadFile(path('main.jul'), documents, host);
			expect(Object.values(documents).flatMap(document => document.checked!.errors)).to.deep.equal([]);
			expect(documents[path('number.jul')]!.dependencies!.map(({ fullPath, platforms }) => ({ fullPath, platforms }))).to.deep.equal([
				{ fullPath: path('number.ts'), platforms: ['node'] },
				{ fullPath: path('number.browser.ts'), platforms: ['browser'] },
			]);
		});
		//#region Implementierung passt nicht
		const expectImplementationErrors = reportAtCaller((
			signature: string,
			files: { [fileName: string]: string; },
			platforms: Platform[],
			messages: string[],
		) => {
			const documents: ParsedDocuments = {};
			loadFile(path('number.jul'), documents, createInMemoryHost(
				Object.fromEntries(Object.entries({ 'number.jul': `next = native(${signature})`, ...files }).map(([fileName, code]) => [path(fileName), code])),
				{ platforms: platforms }));
			expect(documents[path('number.jul')]!.checked!.errors.map(error => error.message)).to.deep.equal(messages);
		});
		it('native: ohne Implementierung für ein Ziel', () => {
			expectImplementationErrors('() ~> Integer', {}, ['node', 'browser'], [`File not found: ${path('number.ts')}`]);
			expectImplementationErrors('() ~> Integer', { 'number.node.ts': 'export function next(): bigint { return 1n; }' }, ['node', 'browser'], [`File not found: ${path('number.ts')}`]);
			expectImplementationErrors('() ~> Integer', { 'number.ts': 'export function next(): bigint { return 1n; }' }, ['linux/arm64'], [`File not found: ${path('number.c')}`]);
			expectImplementationErrors('() ~> Integer', { 'number.c': '' }, ['linux/arm64'], []);
			expectImplementationErrors('() ~> Integer', {}, [], []);
		});
		it('native: ohne passenden Export', () => {
			expectImplementationErrors('() ~> Integer', { 'number.ts': 'export function other(): bigint { return 1n; }' }, ['node'], ['number.ts does not export \'next\'.']);
		});
		it('native: Der Typ der Implementierung passt nicht zur Signatur', () => {
			expectImplementationErrors('() ~> Integer', { 'number.ts': 'export function next(): string { return §§; }'.replace('§§', '""') }, ['node'], [
				'number.ts does not match the type of \'next\'.\nInvalid return value\n  Can not assign Text to Integer.',
			]);
			expectImplementationErrors('() ~> Integer', { 'number.js': 'export function next() { return 1n; }' }, ['node'], [
				'number.js can not be proven to match the type of \'next\'. It has type () ~> Any.',
			]);
		});
		it('native: Eine als rein deklarierte Funktion braucht @pure', () => {
			expectImplementationErrors('() -> Integer', { 'number.ts': 'export function next(): bigint { return 1n; }' }, ['node'], [
				'number.ts does not match the purity of \'next\'. Mark the function with @pure or declare it with ~>.',
			]);
			expectImplementationErrors(
				'(callback: () :> Integer) :> Integer',
				{ 'number.ts': 'export function next(callback: () => bigint): bigint { return 1n; }' },
				['node'],
				['number.ts does not match the purity of \'next\'. Mark the function with @pure or declare it with ~>.']);
			expectImplementationErrors(
				'(callback: () :> Integer) :> Integer',
				{ 'number.ts': '/** @pure */\nexport function next(callback: () => bigint): bigint { return callback(); }' },
				['node'],
				[]);
		});
		it('native: Eine reine Implementierung passt zu einer unreinen Signatur', () => {
			expectImplementationErrors('() ~> Integer', { 'number.ts': '/** @pure */\nexport function next(): bigint { return 1n; }' }, ['node'], []);
			expectImplementationErrors('(callback: () :> Integer) ~> Integer', { 'number.ts': '/** @pure */\nexport function next(callback: () => bigint): bigint { return callback(); }' }, ['node'], []);
		});
		it('native: Ein Wert, der keine Funktion ist', () => {
			expectImplementationErrors('Float', { 'number.ts': 'export const next: number = 1.5;' }, ['node'], []);
			expectImplementationErrors('Any', { 'number.ts': 'export function next(): bigint { return 1n; }' }, ['node'], []);
		});
		it('native: Ein Name von Object.prototype gilt nicht als Export', () => {
			const documents: ParsedDocuments = {};
			loadFile(path('text.jul'), documents, createInMemoryHost({
				[path('text.jul')]: 'toString = native(() ~> Text)',
				[path('text.ts')]: 'export const other = 1;',
			}, { platforms: ['node'] }));
			expect(documents[path('text.jul')]!.checked!.errors.map(error => error.message)).to.deep.equal(['text.ts does not export \'toString\'.']);
		});
		it('native: Jede Fassung wird geprüft', () => {
			expectImplementationErrors(
				'() ~> Integer',
				{ 'number.ts': 'export function next(): bigint { return 1n; }', 'number.browser.ts': '' },
				['node', 'browser'],
				['number.browser.ts does not export \'next\'.']);
		});
		it('native: Der Elementtyp darf vom Argument abhängen', () => {
			const signature = '(values: List(Any)) ~> List(TypeOf(values)/ElementType)';
			expectImplementationErrors(signature, { 'number.ts': 'export function next<T>(values: T[]): T[] { return values; }' }, ['node'], []);
			expectImplementationErrors(signature, { 'number.ts': 'export function next(values: string[]): string[] { return values; }' }, ['node'], [
				'number.ts does not match the type of \'next\'.\nInvalid return value\n  Can not assign List(Text) to List(TypeOf(values)/ElementType).\n    Can not assign Text to TypeOf(values)/ElementType.',
			]);
		});
		it('native: Die core-lib braucht keine Datei daneben, sie hat die Runtime', () => {
			const documents: ParsedDocuments = {};
			loadFile(path('core-lib.jul'), documents, createInMemoryHost({ [path('core-lib.jul')]: 'next = native(() ~> Integer)' }, { platforms: ['node', 'linux/arm64'] }));
			expect(documents[path('core-lib.jul')]!.checked!.errors).to.deep.equal([]);
		});
		it('native: Die Fassung für node darf Module von Node importieren, auch wenn es ein Ziel browser gibt', () => {
			const documents: ParsedDocuments = {};
			loadFile(path('number.jul'), documents, createInMemoryHost({
				[path('number.jul')]: 'next = native(() ~> Text)',
				[path('number.node.ts')]: 'import { tmpdir } from \'os\';\nimport { join } from \'./paths.node.js\';\nexport function next(): string { return join(tmpdir()); }',
				[path('paths.node.ts')]: 'import { resolve } from \'path\';\nexport function join(folder: string): string { return resolve(folder); }',
				[path('number.browser.ts')]: 'export function next(): string { return location.href; }',
			}, { platforms: ['node', 'browser'] }));
			expect(Object.values(documents).flatMap(document => document.checked!.errors.map(error => error.message))).to.deep.equal([]);
		});
		//#endregion Implementierung passt nicht
		//#endregion native
		it('ohne Ziele wird nichts aufgelöst', () => {
			expectDomErrors({ 'dom.ts': 'import \'./missing.js\';\nexport const a = 1;' }, [], []);
		});
		it('nicht auflösbar', () => {
			expectDomErrors({ 'dom.ts': 'import \'./missing.js\';\nexport const a = 1;' }, ['node'], [
				{ code: ErrorCode.moduleNotFound, message: 'Module not found: ./missing.js', startColumnIndex: 7 },
			]);
		});
		it('für keine Plattform auflösbar wird einmal gemeldet', () => {
			expectDomErrors({ 'dom.ts': 'import \'./missing.js\';\nexport const a = 1;' }, ['node', 'browser'], [
				{ code: ErrorCode.moduleNotFound, message: 'Module not found: ./missing.js', startColumnIndex: 7 },
			]);
		});
		it('nur für eine Plattform nicht auflösbar', () => {
			expectDomErrors({
				'dom.ts': 'import \'a\';\nexport const a = 1;',
				'node_modules/a/package.json': { exports: { node: './node.js' } },
				'node_modules/a/node.js': '',
			}, ['node', 'browser'], [
				{ code: ErrorCode.moduleNotFound, message: 'Module not found for platform browser: a', startColumnIndex: 7 },
			]);
		});
		it('lokale Datei wird geladen', () => {
			const documents = loadWithDom({
				'dom.ts': 'import { count } from \'./util.js\';\nexport const a = count();',
				'util.ts': 'export function count(): number { return 1; }',
			}, ['node']);
			expect(documents[path('dom.ts')]?.dependencies?.map(dependency => dependency.fullPath)).to.deep.equal([path('util.ts')]);
			expect(documents[path('util.ts')]?.checked?.errors).to.deep.equal([]);
			expect(documents[path('dom.ts')]?.checked?.errors).to.deep.equal([]);
		});
		it('dieselbe Datei für zwei Plattformen ist eine Abhängigkeit', () => {
			const documents = loadWithDom({
				'dom.ts': 'import \'./util.js\';\nexport const a = 1;',
				'util.ts': '',
			}, ['node', 'browser']);
			expect(documents[path('dom.ts')]?.dependencies?.map(dependency => dependency.fullPath)).to.deep.equal([path('util.ts')]);
		});
		it('je Plattform eine andere Datei', () => {
			const documents = loadWithDom({
				'dom.ts': 'import \'./storage.js\';\nexport const a = 1;',
				'storage.ts': '',
				'storage-browser.ts': '',
				'package.json': { browser: { './storage.ts': './storage-browser.ts' } },
			}, ['node', 'browser']);
			expect(documents[path('dom.ts')]?.dependencies?.map(dependency => dependency.fullPath)).to.deep.equal([path('storage.ts'), path('storage-browser.ts')]);
		});
		it('npm-Paket wird aufgelöst, aber nicht geladen', () => {
			const documents = loadWithDom({
				'dom.ts': 'import \'a\';\nexport const a = 1;',
				'node_modules/a/package.json': {},
				'node_modules/a/index.js': 'export const x = 1;',
			}, ['node', 'browser']);
			expect(documents[path('dom.ts')]?.checked?.errors).to.deep.equal([]);
			expect(documents[path('dom.ts')]?.dependencies).to.deep.equal([]);
			expect(documents[path('node_modules/a/index.js')]).to.equal(undefined);
		});
		it('Modul von Node bei node', () => {
			expectDomErrors({ 'dom.ts': 'import \'node:fs\';\nexport const a = 1;' }, ['node'], []);
		});
		it('Modul von Node bei browser', () => {
			expectDomErrors({ 'dom.ts': 'import \'fs\';\nexport const a = 1;' }, ['node', 'browser'], [
				{ code: ErrorCode.nodeModuleInBrowser, message: 'Node module fs is not available for platform browser', startColumnIndex: 7 },
			]);
		});
		it('Modul von Node auf false im Feld browser', () => {
			expectDomErrors({
				'dom.ts': 'import \'fs\';\nexport const a = 1;',
				'package.json': { browser: { fs: false } },
			}, ['browser'], []);
		});
		it('.jul aus fremdem Code', () => {
			expectDomErrors({
				'dom.ts': 'import \'./other.jul\';\nexport const a = 1;',
				'other.jul': 'x = 1',
			}, ['node'], [
				{ code: ErrorCode.julImportFromForeignCode, message: 'A .ts or .js file cannot import a .jul file: ./other.jul', startColumnIndex: 7 },
			]);
		});
		it('lokale Datei mit unbekannter Endung', () => {
			expectDomErrors({
				'dom.ts': 'import \'./helper.mjs\';\nexport const a = 1;',
				'helper.mjs': '',
			}, ['node'], [
				{ code: ErrorCode.invalidImportExtension, message: 'Unexpected extension for import: .mjs', startColumnIndex: 7 },
			]);
		});
		it('kaputte package.json', () => {
			expectDomErrors({
				'dom.ts': 'import \'a\';\nexport const a = 1;',
				'node_modules/a/package.json': '{',
			}, ['node'], [
				{ code: ErrorCode.invalidPackageJson, message: `Invalid package.json: ${path('node_modules/a/package.json')}`, startColumnIndex: 7 },
			]);
		});
		it('Zyklus nur unter fremden Modulen ist kein Fehler', () => {
			const documents = loadWithDom({
				'dom.ts': 'import \'./util.js\';\nexport const a = 1;',
				'util.ts': 'import \'./dom.js\';',
			}, ['node']);
			expect(documents[path('dom.ts')]?.checked?.errors).to.deep.equal([]);
			expect(documents[path('util.ts')]?.checked?.errors).to.deep.equal([]);
		});
		it('ein nicht auflösbarer Import hält den Build auf', () => {
			const documents = loadWithDom({ 'dom.ts': 'import \'./missing.js\';\nexport const a = 1;' }, ['node']);
			expect(hasBuildBlockingError(documents)).to.equal(true);
		});
	});

	// Gemeldet wird an jedem Import, der in den Zyklus führt, mit dem Pfad aus Sicht der meldenden
	// Datei. So hängt das Ergebnis nicht davon ab, welche Datei zuerst geladen wird.
	describe('zyklischer Import', () => {
		const expectFileErrors = reportAtCaller((
			documents: ParsedDocuments,
			fileName: string,
			errors: CompilerError[],
		) => {
			expect(documents[path(fileName)]?.checked?.errors, fileName).to.deep.equal(errors);
		});

		it('Selbstimport ist ein Fehler', () => {
			const { documents } = loadMain({
				'main.jul': 'self = import(§./main.jul§)\nb = self',
			});
			expectFileErrors(documents, 'main.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: main.jul -> main.jul',
				startRowIndex: 0,
				startColumnIndex: 14,
				endRowIndex: 0,
				endColumnIndex: 26,
			}]);
		});

		it('Zyklus aus zwei Dateien wird in beiden gemeldet, jede Datei wird einmal gelesen', () => {
			const { host, readCounts } = createCountingHost({
				'main.jul': '(a) = import(§./b.jul§)\nc = 1\nd = a',
				'b.jul': '(c) = import(§./main.jul§)\na = c',
			});
			const { documents } = loadMain({}, host);
			expect([...readCounts.values()]).to.deep.equal([1, 1]);
			expectFileErrors(documents, 'main.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: main.jul -> b.jul -> main.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 22,
			}]);
			expectFileErrors(documents, 'b.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: b.jul -> main.jul -> b.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 25,
			}]);
		});

		it('Zyklus aus drei Dateien wird in allen gemeldet', () => {
			const { documents } = loadMain({
				'main.jul': '(a) = import(§./b.jul§)\nm = a',
				'b.jul': '(c) = import(§./c.jul§)\na = c',
				'c.jul': '(m) = import(§./main.jul§)\nc = m',
			});
			expectFileErrors(documents, 'main.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: main.jul -> b.jul -> c.jul -> main.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 22,
			}]);
			expectFileErrors(documents, 'b.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: b.jul -> c.jul -> main.jul -> b.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 22,
			}]);
			expectFileErrors(documents, 'c.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: c.jul -> main.jul -> b.jul -> c.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 25,
			}]);
		});

		it('Datei, die nur in einen Zyklus hinein importiert, meldet nichts', () => {
			const { documents } = loadMain({
				'main.jul': '(a) = import(§./a.jul§)\nm = a',
				'a.jul': '(b) = import(§./b.jul§)\na = b',
				'b.jul': '(a) = import(§./a.jul§)\nb = a',
			});
			expectFileErrors(documents, 'main.jul', []);
			expectFileErrors(documents, 'a.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: a.jul -> b.jul -> a.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 22,
			}]);
			expectFileErrors(documents, 'b.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: b.jul -> a.jul -> b.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 22,
			}]);
		});

		it('Raute ist kein Zyklus', () => {
			const { documents } = loadMain({
				'main.jul': '(b) = import(§./b.jul§)\n(c) = import(§./c.jul§)\nm = [b c]',
				'b.jul': '(d) = import(§./d.jul§)\nb = d',
				'c.jul': '(d) = import(§./d.jul§)\nc = d',
				'd.jul': 'd = 1',
			});
			['main.jul', 'b.jul', 'c.jul', 'd.jul'].forEach(fileName => {
				expectFileErrors(documents, fileName, []);
			});
		});

		// Wie im Language Server: main.jul und b.jul liegen schon geladen im Cache, b.jul bekommt
		// einen Import auf main.jul. Der Loader steigt nicht erneut in main.jul ab, der Zyklus muss
		// trotzdem auffallen. main.jul ist Importeur von b.jul und wird neu geprüft.
		it('Zyklus, der beim Ändern einer geladenen Datei entsteht, wird gemeldet und wieder entfernt', () => {
			const files: { [filePath: string]: string; } = {
				[path('main.jul')]: '(a) = import(§./b.jul§)\nc = 1\nd = a',
				[path('b.jul')]: 'a = 1',
			};
			const host = createInMemoryHost(files);
			const { main, documents } = loadMain({}, host);
			expectFileErrors(documents, 'main.jul', []);

			loadFile(path('b.jul'), documents, host, '(c) = import(§./main.jul§)\na = c');
			recheckFile(main, documents, host);
			expectFileErrors(documents, 'b.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: b.jul -> main.jul -> b.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 25,
			}]);
			expectFileErrors(documents, 'main.jul', [{
				code: ErrorCode.importCycle,
				message: 'Import cycle: main.jul -> b.jul -> main.jul',
				startRowIndex: 0,
				startColumnIndex: 13,
				endRowIndex: 0,
				endColumnIndex: 22,
			}]);

			loadFile(path('b.jul'), documents, host, 'a = 1');
			recheckFile(main, documents, host);
			expectFileErrors(documents, 'b.jul', []);
			expectFileErrors(documents, 'main.jul', []);
		});
	});

	it('mit code wird eine schon geladene Datei neu geparst, ohne sie zu lesen', () => {
		const { host, readCounts } = createCountingHost({ 'main.jul': 'a = 1' });
		const { main: first, documents } = loadMain({}, host);
		const second = loadFile(path('main.jul'), documents, host, 'a = 2');
		expect(second).to.not.equal(first);
		expect(documents[path('main.jul')]).to.equal(second);
		expect(readCounts.get(path('main.jul'))).to.equal(1);
	});

	it('onParsed bekommt den ersetzten Stand', () => {
		const { host: countingHost } = createCountingHost({ 'main.jul': 'a = 1' });
		const calls: [ParsedFile, ParsedFile | undefined][] = [];
		const host: ProjectHost = {
			...countingHost,
			onParsed: (parsed, previous) => calls.push([parsed, previous]),
		};
		const { main: first, documents } = loadMain({}, host);
		loadFile(path('main.jul'), documents, host, 'a = 2');
		expect(calls.length).to.equal(2);
		expect(calls[0]![1]).to.equal(undefined);
		expect(calls[1]![1]).to.equal(first);
	});

	// Der Recheck parst nicht neu, löst die Abhängigkeiten aber neu auf: fileNotFound ist ein
	// Ladefehler und ändert sich, ohne dass die Datei sich ändert.
	it('recheck meldet eine gelöschte Abhängigkeit und vergisst sie, wenn sie wieder da ist', () => {
		const files: { [filePath: string]: string; } = {
			[path('main.jul')]: '(a) = import(§./b.jul§)\nc = a',
			[path('b.jul')]: 'a = 1',
		};
		const host = createInMemoryHost(files);
		const { main, documents } = loadMain({}, host);
		const errorCodes = () => main.checked!.errors.map(error => error.code);
		expect(errorCodes()).to.deep.equal([]);

		delete files[path('b.jul')];
		delete documents[path('b.jul')];
		recheckFile(main, documents, host);
		expect(errorCodes()).to.deep.equal([ErrorCode.fileNotFound]);

		files[path('b.jul')] = 'a = 1';
		recheckFile(main, documents, host);
		expect(errorCodes()).to.deep.equal([]);
		expect(documents[path('main.jul')]).to.equal(main);
		expect(main.syntax.errors).to.deep.equal([]);
	});

	describe('Bibliotheken', () => {
		const windowLibrary: Library = { type: 'library', folder: path('window'), platforms: ['node', 'linux/arm64'] };
		function loadWithLibraries(
			files: { [fileName: string]: string; },
			libraries: { [name: string]: Library; },
			platforms: Platform[],
		): ParsedDocuments {
			const documents: ParsedDocuments = {};
			loadFile(path('main.jul'), documents, createInMemoryHost(
				Object.fromEntries(Object.entries(files).map(([fileName, code]) => [path(fileName), code])),
				{ platforms: platforms, libraries: () => new Map(Object.entries(libraries)) }));
			return documents;
		}
		const expectLibraryErrors = reportAtCaller((
			code: string,
			libraries: { [name: string]: Library; },
			platforms: Platform[],
			errors: { code: ErrorCode; message: string; }[],
		) => {
			const documents = loadWithLibraries({ 'main.jul': code, 'window/size.jul': 'width = 640' }, libraries, platforms);
			expect(Object.values(documents).flatMap(document => document.checked!.errors).map(error => ({ code: error.code, message: error.message })))
				.to.deep.equal(errors);
		});
		it('Ein Import mit dem Namen einer Bibliothek kennt deren Typen', () => {
			expectLibraryErrors('(width) = import(§window:size.jul§)\na: 640 = width', { window: windowLibrary }, ['node'], []);
			expectLibraryErrors('(width) = import(§window:size.jul§)\na: 641 = width', { window: windowLibrary }, ['node'], [
				{ code: ErrorCode.definitionTypeMismatch, message: 'Definition type mismatch.\nCan not assign 640 to 641.' },
			]);
		});
		it('Beide Wege zur selben Datei liefern dieselbe Datei', () => {
			const documents = loadWithLibraries({
				'main.jul': '(width) = import(§window:size.jul§)\nsize = import(§./window/size.jul§)\na = [width size]',
				'window/size.jul': 'width = 640',
			}, { window: windowLibrary }, []);
			expect(Object.keys(documents).sort()).to.deep.equal([path('main.jul'), path('window/size.jul')].sort());
		});
		it('Ohne Doppelpunkt ist es ein relativer Pfad', () => {
			expectLibraryErrors('(width) = import(§window/size.jul§)\na: 640 = width', {}, ['node'], []);
		});
		it('Eine unbekannte Bibliothek', () => {
			expectLibraryErrors('(width) = import(§sound:size.jul§)\na: Integer = width', { window: windowLibrary }, ['node'], [
				{ code: ErrorCode.libraryNotFound, message: 'Unknown library \'sound\'. Add it to dependencies in the jul-config.yaml.' },
			]);
		});
		it('Eine Bibliothek, die sich nicht verwenden lässt', () => {
			expectLibraryErrors('(width) = import(§window:size.jul§)\na: Integer = width', { window: { type: 'invalid', message: 'File not found: x' } }, ['node'], [
				{ code: ErrorCode.libraryNotFound, message: 'Library \'window\' can not be used. File not found: x' },
			]);
		});
		it('Eine Datei, die es in der Bibliothek nicht gibt', () => {
			expectLibraryErrors('(width) = import(§window:missing.jul§)\na: Integer = width', { window: windowLibrary }, ['node'], [
				{ code: ErrorCode.fileNotFound, message: `File not found: ${path('window/missing.jul')}` },
			]);
		});
		it('Fehlt eine Bibliothek für eine ganze Oberkategorie, nennt der Fehler sie', () => {
			const expectMissing = (available: Platform[], platforms: Platform[], message: string) => {
				expectLibraryErrors(
					'(width) = import(§window:size.jul§)\na: 640 = width',
					{ window: { type: 'library', folder: path('window'), platforms: available } },
					platforms,
					[{ code: ErrorCode.libraryNotAvailable, message: `Library 'window' is not available for platform ${message}` }]);
			};
			expectMissing(['linux/x64'], ['node', 'browser'], 'js');
			expectMissing(['node'], ['node', 'linux/arm64', 'windows/x64', 'windows/arm64'], 'windows, linux/arm64');
			expectMissing(['node'], ['linux/x64', 'linux/arm64', 'windows/x64', 'windows/arm64'], 'native');
		});
		it('Eine Bibliothek, die es nicht für jedes Ziel gibt: Fehler am Import, die Typen bleiben', () => {
			expectLibraryErrors('(width) = import(§window:size.jul§)\na: 640 = width', { window: windowLibrary }, ['browser', 'node'], [
				{ code: ErrorCode.libraryNotAvailable, message: 'Library \'window\' is not available for platform browser' },
			]);
		});
	});

	describe('Zielordner', () => {
		const nativePlatforms: Platform[] = ['linux/arm64', 'windows/x64'];
		const folders: { [folder: string]: Platform[]; } = { browser: ['browser'], native: nativePlatforms, 'window/native': nativePlatforms };
		const targets: Platform[] = ['browser', 'linux/arm64'];
		const expectFolderErrors = reportAtCaller((
			files: { [fileName: string]: string; },
			errors: { file: string; code: ErrorCode; message: string; }[],
			entry: string = 'main.jul',
		) => {
			const getFolderPlatforms = (filePath: string) =>
				Object.entries(folders).find(([folder]) => dirname(filePath) === path(folder))?.[1];
			const documents: ParsedDocuments = {};
			loadFile(path(entry), documents, {
				...createInMemoryHost(
					Object.fromEntries(Object.entries(files).map(([fileName, code]) => [path(fileName), code])),
					{ libraries: () => new Map([['window', { type: 'library', folder: path('window'), platforms: allPlatforms }]]) }),
				platforms: filePath => targets.filter(platform => getFolderPlatforms(filePath)?.includes(platform) ?? true),
				folderPlatforms: getFolderPlatforms,
			});
			expect(Object.values(documents).flatMap(document => document.checked!.errors.map(error => ({
				file: relative(path(''), document.filePath).replaceAll('\\', '/'),
				code: error.code,
				message: error.message,
			})))).to.deep.equal(errors);
		});
		const notAvailable = (file: string, importPath: string, platforms: string) =>
			({ file: file, code: ErrorCode.fileNotAvailable, message: `File '${importPath}' is not available for platform ${platforms}` });

		it('Gemeinsamer Code kann nicht aus einem Zielordner importieren, die Typen bleiben', () => {
			expectFolderErrors({ 'main.jul': '(a) = import(§./native/view.jul§)\nb: 1 = a', 'native/view.jul': 'a = 1' }, [
				notAvailable('main.jul', './native/view.jul', 'browser'),
			]);
		});
		it('Ein Zielordner kann Gemeinsames und Eigenes importieren', () => {
			expectFolderErrors({
				'native/main.jul': '(a) = import(§../logic.jul§)\n(b) = import(§./view.jul§)\nc = [a b]',
				'native/view.jul': 'b = 1',
				'logic.jul': 'a = 1',
			}, [], 'native/main.jul');
		});
		it('Ein Zielordner kann nicht aus einem anderen importieren', () => {
			expectFolderErrors({ 'browser/main.jul': '(a) = import(§../native/view.jul§)\nb = a', 'native/view.jul': 'a = 1' }, [
				notAvailable('browser/main.jul', '../native/view.jul', 'browser'),
			], 'browser/main.jul');
		});
		it('Eine .ts-Datei im Ordner browser ist für native kein Fehler', () => {
			expectFolderErrors({ 'browser/main.jul': '(a) = import(§./dom.ts§)\nb = a', 'browser/dom.ts': 'export const a = 1;' }, [], 'browser/main.jul');
		});
		it('Auch eine .ts-Datei importiert nur, was es für alle ihre Ziele gibt', () => {
			expectFolderErrors({
				'browser/main.jul': '(a) = import(§./dom.ts§)\nb = a',
				'browser/dom.ts': 'import { c } from \'../native/c.js\';\nexport const a: number = 1;',
				'native/c.ts': 'export const c = 1;',
			}, [
				notAvailable('browser/dom.ts', '../native/c.js', 'browser'),
			], 'browser/main.jul');
		});
		it('Auch Bibliotheken haben Zielordner', () => {
			expectFolderErrors({ 'main.jul': '(a) = import(§window:native/view.jul§)\nb = a', 'window/native/view.jul': 'a = 1' }, [
				notAvailable('main.jul', 'window:native/view.jul', 'browser'),
			]);
		});
	});

	// KeyOf: Ein importierter Name steht für die Definition in seiner Datei, sonst
	// wäre KeyOf(data) in jeder importierenden Datei ein anderer Typ.
	describe('KeyOf über Dateigrenzen', () => {
		const pool = 'data: Dictionary(Integer) = [a = 1 b = 2]\nId = KeyOf(data)';
		function getErrorCodes(files: { [fileName: string]: string; }): ErrorCode[] {
			return loadMain(files).main.checked!.errors.map(error => error.code);
		}
		it('KeyOf aus der Quelldatei gilt für den importierten Wert', () => {
			expect(getErrorCodes({
				'main.jul': '(data Id) = import(§./pool.jul§)\nget = (id: Id) :> Integer => data.getField(id)',
				'pool.jul': pool,
			})).to.deep.equal([]);
		});
		it('KeyOf des importierten Werts ist derselbe Typ wie in der Quelldatei', () => {
			expect(getErrorCodes({
				'main.jul': '(data Id) = import(§./pool.jul§)\nf = (id: KeyOf(data)) :> Id => id',
				'pool.jul': pool,
			})).to.deep.equal([]);
		});
		// jul test lädt mehrere Wurzeln in dieselben documents, loadFile leert dazwischen die Typ-Caches.
		// pool.jul ist dann schon geprüft, sein Id trägt den Term aus dem ersten Lauf. Der Term einer
		// Top-Level-Bindung muss das Leeren überstehen, sonst passte KeyOf(data) nicht mehr zu sich selbst.
		it('KeyOf übersteht das Leeren der Caches zwischen zwei Wurzeln', () => {
			const host = createCountingHost({
				'first.jul': '(Id) = import(§./pool.jul§)\nx = 1',
				'second.jul': '(data Id) = import(§./pool.jul§)\nget = (id: Id) :> Integer => data.getField(id)',
				'pool.jul': pool,
			}).host;
			const documents: ParsedDocuments = {};
			loadFile(path('first.jul'), documents, host);
			const second = loadFile(path('second.jul'), documents, host);
			if (typeof second === 'string') {
				throw new Error(second);
			}
			expect(second.checked!.errors.map(error => error.code)).to.deep.equal([]);
		});
		// Gegenprobe: ein anderes Dictionary aus derselben Datei.
		it('KeyOf eines anderen importierten Dictionary passt nicht', () => {
			expect(getErrorCodes({
				'main.jul': '(other Id) = import(§./pool.jul§)\nget = (id: Id) :> Integer => other.getField(id)',
				'pool.jul': pool + '\nother: Dictionary(Integer) = [a = 1]',
			})).to.deep.equal([ErrorCode.returnTypeMismatch]);
		});
	});
});

describe('Import einer Datei, die beim Laden etwas tut', () => {
	/** Lädt main.jul und vergleicht die Codes aller Fehler dieser Datei. */
	const expectImportCodes = reportAtCaller((files: { [fileName: string]: string; }, codes: ErrorCode[]) => {
		const { main } = loadMain(files);
		const importCodes = main.checked!.errors
			.map(error => error.code)
			.filter(code => code === ErrorCode.impureFileImported || code === ErrorCode.entryOnlyBuiltin);
		expect(importCodes).to.deep.equal(codes);
	});

	it('ein unreiner Aufruf auf oberster Ebene verbietet den Import', () => {
		expectImportCodes({
			'main.jul': '(x) = import(§./other.jul§)\ny = x',
			'other.jul': 'x = 1\n(value$) = createStream(Integer 1)',
		}, [ErrorCode.impureFileImported]);
	});
	it('auch in einem Argument', () => {
		expectImportCodes({
			'main.jul': '(x) = import(§./other.jul§)\ny = x',
			'other.jul': '(s$) = createStream(Text §a§)',
		}, [ErrorCode.impureFileImported]);
	});
	it('Funktionen, die etwas tun, dürfen definiert werden', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': 'f = (a: Text log: Log) => log/write(a)',
		}, []);
	});
	it('reine Aufrufe, Importe und native sind erlaubt', () => {
		expectImportCodes({
			'main.jul': '(x) = import(§./other.jul§)\ny = x',
			'other.jul': '(z) = import(§./third.jul§)\nshout = native((a: Text) ~> Text)\nx = add(z 1)',
			'other.ts': 'export function shout(a: string): string { return a; }',
			'third.jul': 'z = 1',
		}, []);
	});
	it('eine Liste oder ein Dictionary ohne Funktionen macht einen reinen Aufruf nicht unrein', () => {
		expectImportCodes({
			'main.jul': '(x) = import(§./other.jul§)\ny = x',
			'other.jul': 'x = range(1 1024).map((_ index) => §a§)\nf = (d: Dictionary(Integer)) => d\ny = x.map((v) => v)\ng = (d: Dictionary(Integer)) -> Any => f(d)',
		}, []);
	});
	it('der Einstieg selbst darf etwas tun', () => {
		expectImportCodes({ 'main.jul': 'systemLog/write(§a§)' }, []);
	});
	it('die echte Uhr verbietet den Import, auch in einer Funktion', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': 'f = () => delay$(1f 1 systemClock)',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
	it('eine Uhr als Parameter ist erlaubt', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f(systemClock)',
			'other.jul': 'f = (clock: Clock) => delay$(1f 1 clock)',
		}, []);
	});
	it('ein unreines native darf eine importierte Datei nicht verwenden', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': '(read) = import(§./files.jul§)\nf = () => read(§a§)',
			'files.jul': 'read = native((path: Text) ~> Text)',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
	it('die Datei mit der Definition darf importiert werden', () => {
		expectImportCodes({
			'main.jul': '(read) = import(§./files.jul§)\ny = read(§a§)',
			'files.jul': 'read = native((path: Text) ~> Text)',
		}, []);
	});
	it('ein reines native bleibt überall erlaubt', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': '(size) = import(§./files.jul§)\nf = () => size(§a§)',
			'files.jul': 'size = native((path: Text) -> Integer)',
		}, []);
	});
	it('ein Record aus unreinen native Funktionen zählt auch', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': '(files) = import(§./files.jul§)\nf = () => files',
			'files.jul': 'files = native([read: (path: Text) ~> Text])',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
	it('eine TypeScript Funktion ohne @pure ebenso', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': '(write) = import(§./dom.ts§)\nf = () => write(§a§)',
			'dom.ts': 'export function write(html: string): void { }',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
	it('eine TypeScript Funktion mit @pure nicht', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': '(escape) = import(§./dom.ts§)\nf = () => escape(§a§)',
			'dom.ts': '/** @pure */\nexport function escape(html: string): string { return html; }',
		}, []);
	});
	it('über ein ganzes Modul zählt nur das verwendete Feld', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': 'dom = import(§./dom.ts§)\nf = () => dom/escape(§a§)',
			'dom.ts': '/** @pure */\nexport function escape(html: string): string { return html; }\nexport function write(html: string): void { }',
		}, []);
	});
	it('der Zugriff auf ein unreines Feld eines Moduls zählt', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': 'dom = import(§./dom.ts§)\nf = () => dom/write(§a§)',
			'dom.ts': 'export function write(html: string): void { }',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
	it('ein weitergereichtes Modul zählt', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': 'dom = import(§./dom.ts§)\nf = () => dom',
			'dom.ts': 'export function write(html: string): void { }',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
	it('runJs nur im Einstieg', () => {
		expectImportCodes({
			'main.jul': '(f) = import(§./other.jul§)\ny = f',
			'other.jul': 'f = () => runJs(§1§)',
		}, [ErrorCode.entryOnlyBuiltin]);
	});
});
