import { expect } from 'chai';

import { ErrorCode } from '../compiler-errors.js';
import { parseCode } from '../parser/parser.js';
// Lädt die core-lib.
import '../project/node-host.js';
import { getCheckErrors, reportAtCaller } from '../test-util.js';
import { checkTypes } from './checker.js';

function getErrors(code: string, fileName: string) {
	const parsed = parseCode(code, fileName);
	checkTypes(parsed, {});
	return getCheckErrors(parsed);
}

/** Fehlercode und Zeile (0-basiert) jeder Meldung */
const expectErrors = reportAtCaller((code: string, expected: [ErrorCode, number][], fileName: string = 'dummy.jul') => {
	expect(getErrors(code, fileName).map(error => [error.code, error.startRowIndex])).to.deep.equal(expected);
});

const expectMessage = reportAtCaller((code: string, message: string) => {
	expect(getErrors(code, 'dummy.jul').map(error => error.message)).to.deep.equal([message]);
});

// Unrein, damit der Checker den Aufruf nicht ausrechnet.
const save = 'save = (x: Integer) ~> Or([] Error) =>\n\tsystemLog/write(x)\n\tx ?\n\t\t[0] => error(§null§)\n\t[]\n';

describe('Verworfene Ergebnisse', () => {
	//#region im Rumpf
	it('Error als Anweisung', () => {
		expectErrors(`${save}f = () =>\n\tsave(1)\n\t1`, [[ErrorCode.discardedResult, 6]]);
	});
	it('Update eines unveränderlichen Werts als Anweisung', () => {
		expectErrors('f = (values: List(Integer)) =>\n\tvalues.map((value) => add(value 1))\n\tvalues', [
			[ErrorCode.discardedResult, 1],
		]);
	});
	it('Name als Anweisung', () => {
		expectErrors('f = (x: Integer) =>\n\tx\n\t1', [[ErrorCode.discardedResult, 1]]);
	});
	it('Any als Anweisung ist nicht beweisbar Empty', () => {
		expectErrors('f = (g: () ~> Any) =>\n\tg()\n\t1', [[ErrorCode.discardedResult, 1]]);
	});
	it('Empty als Anweisung', () => {
		expectErrors('f = () =>\n\tsystemLog/write(1)\n\t1', []);
	});
	it('crash als Anweisung kehrt nie zurück', () => {
		expectErrors('f = () =>\n\tcrash(§kaputt§)\n\t1', []);
	});
	it('ein ausgerechnetes Ergebnis zählt, nicht der deklarierte Typ', () => {
		expectErrors('check = (x: Integer) :> Or([] Error) =>\n\tx ?\n\t\t[0] => error(§null§)\n\t[]\nf = () =>\n\tcheck(1)\n\tcheck(0)\n\t1', [
			[ErrorCode.discardedResult, 6],
		]);
	});
	it('ausdrücklich verworfen', () => {
		expectErrors(`${save}f = () =>\n\t_ = save(1)\n\t1`, []);
	});
	it('der letzte Ausdruck ist das Ergebnis', () => {
		expectErrors(`${save}f = () =>\n\tsave(1)`, []);
	});
	it('Verzweigung als Anweisung ist kein verworfenes Ergebnis', () => {
		expectErrors('f = (x: Integer) =>\n\tx ?\n\t\t[0] => §null§\n\t§andere§', []);
	});
	it('Anweisung hinter einer Verzweigung als Anweisung', () => {
		expectErrors('f = (x: Integer) =>\n\tx ?\n\t\t[0] => 1\n\tx\n\t2', [[ErrorCode.discardedResult, 3]]);
	});
	it('Anweisung in einem Zweig', () => {
		expectErrors('f = (x: Integer) =>\n\tx ?\n\t\t[0] =>\n\t\t\tx\n\t\t\t1\n\t2', [[ErrorCode.discardedResult, 3]]);
	});
	it('ein fehlerhafter Ausdruck bekommt keine zweite Meldung', () => {
		expectErrors('f = () =>\n\tunbekannt(1)\n\t1', [[ErrorCode.notDefined, 1]]);
	});
	it('Funktion als Anweisung, ein Zweig zu weit links', () => {
		expectErrors('f = (x: Integer) =>\n\tx ?\n\t\t[0] => 1\n\t[1] => 2\n\tx', [[ErrorCode.discardedResult, 3]]);
	});
	//#endregion im Rumpf

	//#region oberste Ebene
	it('mitten in der Datei', () => {
		expectErrors(`${save}save(1)\ny = 1`, [[ErrorCode.discardedResult, 5]]);
	});
	it('letzte Zeile einer Datei mit Definitionen', () => {
		expectErrors(`${save}save(1)`, [[ErrorCode.discardedResult, 5]]);
	});
	it('letzte Zeile einer Datei ohne Definition ist ihr Wert', () => {
		expectErrors('systemLog/write(1)\nadd(1 2)', []);
	});
	it('in einer Testdatei', () => {
		expectErrors('test(\n\t§a§\n\t() =>\n\t\tadd(1 2)\n\t\tassert(§b§ true)\n)', [[ErrorCode.discardedResult, 3]], 'dummy.test.jul');
	});
	//#endregion oberste Ebene

	//#region Meldung
	it('Meldung nennt Typ und Ausweg', () => {
		expectMessage(`${save}f = () =>\n\tsave(1)\n\t1`,
			'The result is discarded, but it is Or(Empty Error). Use it, or discard it with \'_ = …\'.');
	});
	it('Meldung bei Any sagt nicht beweisbar', () => {
		expectMessage('f = (g: () ~> Any) =>\n\tg()\n\t1',
			'The result is discarded, and can not be proven to be []: it is Any. Use it, or discard it with \'_ = …\'.');
	});
	it('Meldung bei einer Funktion nennt die Einrückung', () => {
		expectMessage('f = (x: Integer) =>\n\tx ?\n\t\t[0] => 1\n\t[1] => 2\n\tx',
			'This function is never used. If it is a branch, indent it below its branching.');
	});
	//#endregion Meldung

	//#region Callbacks, deren Ergebnis die Funktion verwirft
	it('forEach verlangt einen Callback mit Ergebnis Empty', () => {
		expectErrors(`${save}[1 2].forEach((value) => save(value))`, [[ErrorCode.argumentTypeMismatch, 5]]);
	});
	it('repeat verlangt einen Callback mit Ergebnis Empty', () => {
		expectErrors(`${save}repeat(2 (index) => save(index))`, [[ErrorCode.argumentTypeMismatch, 5]]);
	});
	it('subscribe verlangt einen Callback mit Ergebnis Empty', () => {
		expectErrors(`${save}f = (s$: Stream(Integer)) =>\n\ts$.subscribe((value) => save(value))`, [[ErrorCode.argumentTypeMismatch, 6]]);
	});
	it('Callbacks mit Ergebnis Empty', () => {
		expectErrors('[1 2].forEach((value) => systemLog/write(value))\nrepeat(2 (index) => systemLog/write(index))', []);
	});
	//#endregion Callbacks, deren Ergebnis die Funktion verwirft
});
