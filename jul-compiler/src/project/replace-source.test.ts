import { expect } from 'chai';
import { join } from 'path';

import { ParsedDocuments } from '../checker/checker.js';
import { reportAtCaller } from '../test-util.js';
import { createInMemoryHost, loadFile } from './project-loader.js';
import { replaceSource } from './replace-source.js';

describe('replaceSource', () => {
	const path = (fileName: string): string => join('/project', fileName);
	const files = {
		[path('types.jul')]: 'State = [a: Integer]\n',
		[path('logic.jul')]: '(State) = import(§./types.jul§)\ngetA = (state: State) => state/a\n',
		[path('main.jul')]: '(State) = import(§./types.jul§)\n(getA) = import(§./logic.jul§)\nstate: State = [a = 1]\nresult: Integer = getA(state)\n',
		[path('second.jul')]: '(State) = import(§./types.jul§)\nsecond: State = [a = 1]\n',
		[path('other.jul')]: 'x = 1\n',
	};
	const load = (sources: { [filePath: string]: string; }) => {
		const host = createInMemoryHost(sources);
		const documents: ParsedDocuments = {};
		[path('main.jul'), path('second.jul'), path('other.jul')].forEach(filePath => loadFile(filePath, documents, host));
		return { host: host, documents: documents };
	};
	const getMessages = (documents: ParsedDocuments): { [filePath: string]: string[]; } =>
		Object.fromEntries(Object.values(documents)
			.map(({ filePath, checked }): [string, string[]] => [filePath, checked!.errors.map(error => error.message)])
			.toSorted(([a], [b]) => a < b ? -1 : 1));
	/** Dieselben Meldungen, wie wenn das Projekt mit dem neuen Text frisch geladen wird, und mindestens eine. */
	const expectLikeFreshLoad = reportAtCaller((fileName: string, code: string) => {
		const { documents, host } = load(files);
		const expected = getMessages(load({ ...files, [path(fileName)]: code }).documents);
		expect(Object.values(expected).flat()).to.not.deep.equal([]);
		expect(getMessages(replaceSource(documents, host, path(fileName), code).documents)).to.deep.equal(expected);
	});

	it('Fehler in der Datei selbst', () => {
		expectLikeFreshLoad('logic.jul', '(State) = import(§./types.jul§)\ngetA = (state: State) => state/b\n');
	});
	it('Fehler in einem Importeur', () => {
		expectLikeFreshLoad('logic.jul', '(State) = import(§./types.jul§)\ngetA = (state: State) => [state]\n');
	});
	it('Fehler in einem Importeur, der die Datei auch über eine andere importiert', () => {
		expectLikeFreshLoad('types.jul', 'State = [a: Text]\n');
	});
	it('Fehler in zwei Importeuren, die einander nicht importieren', () => {
		expectLikeFreshLoad('types.jul', 'State = [b: Integer]\n');
	});
	it('prüft die Datei und ihre Importeure, die übrigen Dateien sind dieselben', () => {
		const { documents, host } = load(files);
		const result = replaceSource(documents, host, path('logic.jul'), files[path('logic.jul')]!);
		expect(result.checkedPaths).to.deep.equal([path('logic.jul'), path('main.jul')]);
		expect(result.documents[path('types.jul')]).to.equal(documents[path('types.jul')]);
		expect(result.documents[path('main.jul')]).to.not.equal(documents[path('main.jul')]);
	});
	it('das geladene Projekt und sein Host bleiben unverändert', () => {
		const { documents, host } = load(files);
		const logicPath = path('logic.jul');
		const before = Object.values(documents).map(document => [document, document.checkResult]);
		const result = replaceSource(documents, host, logicPath, 'getA = 1\n');
		expect(Object.values(documents).map(document => [document, document.checkResult]).every(([document, checkResult], index) =>
			document === before[index]![0] && checkResult === before[index]![1])).to.equal(true);
		expect(host.readSource(logicPath)).to.deep.equal({ type: 'code', code: files[logicPath] });
		expect(result.host.readSource(logicPath)).to.deep.equal({ type: 'code', code: 'getA = 1\n' });
	});
});
