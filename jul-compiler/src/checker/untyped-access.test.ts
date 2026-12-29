import { expect } from 'chai';
import { join, resolve } from 'path';

import { ErrorCode } from '../compiler-errors.js';
import { parseCode } from '../parser/parser.js';
// Lädt die core-lib.
import '../project/node-host.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import { reportAtCaller } from '../test-util.js';
import { checkTypes, ParsedDocuments } from './checker.js';

function getErrors(code: string) {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	return parsed.checked!.errors;
}

/** Fehlercode, Zeile und Spalte (0-basiert) jeder Meldung */
const expectErrors = reportAtCaller((code: string, expected: [ErrorCode, number, number][]) => {
	expect(getErrors(code).map(error => [error.code, error.startRowIndex, error.startColumnIndex])).to.deep.equal(expected);
});

const expectMessage = reportAtCaller((code: string, message: string) => {
	expect(getErrors(code).map(error => error.message)).to.deep.equal([message]);
});

/** Die Fehler der Datei fileName, geladen über main.jul */
const expectFileErrors = reportAtCaller((files: { [path: string]: string; }, expected: ErrorCode[], fileName: string = 'main.jul') => {
	const root = resolve('/untyped-access-test');
	const documents: ParsedDocuments = {};
	const host = createInMemoryHost(Object.fromEntries(Object.entries(files).map(([name, code]) => [join(root, name), code])));
	loadFile(join(root, 'main.jul'), documents, host);
	expect(documents[join(root, fileName)]!.checked!.errors.map(error => error.code)).to.deep.equal(expected);
});

describe('Zugriff auf Any', () => {
	//#region gemeldet
	it('Feld', () => {
		expectErrors('f = (a: Any) => a/name', [[ErrorCode.accessOfAny, 0, 18]]);
	});
	it('Feld mit Text als Schlüssel', () => {
		expectErrors('f = (a: Any) => a/§first name§', [[ErrorCode.accessOfAny, 0, 18]]);
	});
	it('Index', () => {
		expectErrors('f = (a: Any) => a/1', [[ErrorCode.accessOfAny, 0, 18]]);
	});
	it('eine Kette meldet nur den ersten Zugriff', () => {
		expectErrors('f = (a: Any) => a/x/y', [[ErrorCode.accessOfAny, 0, 18]]);
	});
	it('das Ergebnis meldet an einer Stelle mit Typ nichts zusätzlich', () => {
		expectErrors('f = (a: Any) :> Text => a/name', [[ErrorCode.accessOfAny, 0, 26]]);
	});
	it('Parameter ohne Typ', () => {
		expectErrors('f = (a) => a/name', [[ErrorCode.accessOfAny, 0, 13]]);
	});
	it('Alias auf Any', () => {
		expectErrors('Unknown = Any\nf = (a: Unknown) => a/name', [[ErrorCode.accessOfAny, 1, 22]]);
	});
	it('Definition mit Typ Any', () => {
		expectErrors('a: Any = [name = §x§]\nb = a/name', [[ErrorCode.accessOfAny, 1, 6]]);
	});
	it('Element einer List(Any)', () => {
		expectErrors('f = (values: List(Any)) => values.map((value) => value/name)', [[ErrorCode.accessOfAny, 0, 55]]);
	});
	it('Feld im Feld eines Dictionary(Any)', () => {
		expectErrors('f = (a: Dictionary(Any)) => a/name/first', [[ErrorCode.accessOfAny, 0, 35]]);
	});
	it('Ergebnis eines Selbstaufrufs ohne Rückgabetyp', () => {
		expectErrors('f = (n: Integer) =>\n\tn ?\n\t\t[0] => [name = §x§]\n\t\t() => f(subtract(n 1))/name', [
			[ErrorCode.accessOfAny, 3, 25],
		]);
	});
	it('Destructuring meldet einmal, nicht je Feld', () => {
		expectErrors('f = (a: Any) =>\n\t(x y) = a\n\t[x y]', [[ErrorCode.accessOfAny, 1, 9]]);
	});
	it('Destructuring eines Felds, das _ verwirft', () => {
		expectErrors('f = (a: Any) =>\n\t(_ = x) = a\n\t1', [[ErrorCode.accessOfAny, 1, 11]]);
	});
	it('ein Name aus dem Destructuring meldet nichts zusätzlich', () => {
		expectErrors('f = (a: Any) =>\n\t(x: Text) = a\n\ty: Integer = x\n\ty', [[ErrorCode.accessOfAny, 1, 13]]);
	});
	it('ein verengter Pfad meldet nur im Kopf der Verzweigung', () => {
		expectErrors('f = (a: Any) => a/name ?\n\t[Text] => a/name\n\t() => []', [[ErrorCode.accessOfAny, 0, 18]]);
	});
	//#endregion gemeldet

	//#region erlaubt
	it('nach einer Verzweigung auf Dictionary(Any)', () => {
		expectErrors('f = (a: Any) => a ?\n\t[Dictionary(Any)] => a/name\n\t() => []', []);
	});
	it('nach einer Verzweigung auf List(Any)', () => {
		expectErrors('f = (a: Any) => a ?\n\t[List(Any)] => a/1\n\t() => []', []);
	});
	it('nach einer Verzweigung auf Not(Dictionary(Any))', () => {
		expectErrors('f = (a: Any) =>\n\ta ?\n\t\t[Not(Dictionary(Any))] => []\n\ta/name', []);
	});
	it('nach einer Verzweigung auf einen Record', () => {
		expectErrors('f = (a: Any) => a ?\n\t[[name: Text]] => a/name\n\t() => []', []);
	});
	it('Destructuring nach einer Verzweigung', () => {
		expectErrors('f = (a: Any) =>\n\ta ?\n\t\t[Not([x: Text])] => []\n\t(x) = a\n\tx', []);
	});
	it('Callback-Parameter mit Typ vom Aufruf', () => {
		expectErrors('f = (values: List([name: Text])) => values.map((value) => value/name)', []);
	});
	it('_ liest nichts', () => {
		expectErrors('f = (a: Any) =>\n\t(_) = a\n\t1', []);
	});
	//#endregion erlaubt

	//#region Quelle mit Fehler
	it('unbekannter Name', () => {
		expectErrors('f = () => missing/name', [[ErrorCode.notDefined, 0, 10]]);
	});
	it('Destructuring eines unbekannten Namens', () => {
		expectErrors('f = () =>\n\t(x) = missing\n\tx', [[ErrorCode.notDefined, 1, 7]]);
	});
	it('gescheiterter Import', () => {
		expectFileErrors({ 'main.jul': 'a = import(§./missing.jul§)\nb = a/name' }, [ErrorCode.fileNotFound]);
	});
	it('Destructuring eines gescheiterten Imports', () => {
		expectFileErrors({ 'main.jul': '(a) = import(§./missing.jul§)\nb = a/name' }, [ErrorCode.fileNotFound]);
	});
	it('Name, den die importierte Datei nicht hat', () => {
		expectFileErrors({ 'main.jul': '(a) = import(§./other.jul§)\nb = a/name', 'other.jul': 'c = 1' }, [ErrorCode.dereferenceFailed]);
	});
	it('zyklischer Import', () => {
		expectFileErrors({
			'main.jul': '(a) = import(§./other.jul§)\nb = a/name',
			'other.jul': '(b) = import(§./main.jul§)\na = [name = b]',
		}, [ErrorCode.importCycle]);
	});
	it('zyklischer Import einer noch nicht geprüften Datei', () => {
		expectFileErrors({
			'main.jul': '(a) = import(§./other.jul§)\nb = [x = 1]',
			'other.jul': 'main = import(§./main.jul§)\na = main/b',
		}, [ErrorCode.importCycle], 'other.jul');
	});
	it('Import einer Datei', () => {
		expectFileErrors({ 'main.jul': '(a) = import(§./other.jul§)\nother = import(§./other.jul§)\nb = [a/name other/a]', 'other.jul': 'a = [name = 1]' }, []);
	});
	//#endregion Quelle mit Fehler

	it('Meldung am Feld', () => {
		expectMessage(
			'f = (a: Any) => a/name',
			"Reading field 'name' of a value of type Any is unsafe: it is not known to be a Dictionary. Branch on its type first, for example with [Dictionary(Any)].",
		);
	});
	it('Meldung am Index', () => {
		expectMessage(
			'f = (a: Any) => a/2',
			'Reading index 2 of a value of type Any is unsafe: it is not known to be a List. Branch on its type first, for example with [List(Any)].',
		);
	});
	it('Meldung am Destructuring', () => {
		expectMessage(
			'f = (a: Any) =>\n\t(x) = a\n\tx',
			'Destructuring a value of type Any is unsafe: its fields are not known. Branch on its type first.',
		);
	});
});
