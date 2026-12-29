import { expect } from 'chai';
import type { ParsedDocuments } from '../../checker/checker.js';
import { ErrorCode } from '../../compiler-errors.js';
// Lädt die core-lib für den Checker
import '../../project/node-host.js';
import { createInMemoryHost, loadFile } from '../../project/project-loader.js';
import { reportAtCaller } from '../../test-util.js';
import { createNativeProgram, type NativeProgramResult } from './native-program.js';

/**
 * Ob das C richtig rechnet, zeigt npm run compare-native, dafür braucht es einen C-Compiler. Hier steht, was dort nicht auffiele
 * oder was es nicht zu C schafft.
 */

function translate(code: string, otherFiles: { [filePath: string]: string; } = {}, getAssertSource?: (filePath: string) => string): NativeProgramResult {
	const documents: ParsedDocuments = {};
	loadFile('main.jul', documents, createInMemoryHost({ ...otherFiles, 'main.jul': code }));
	expect(Object.values(documents).flatMap(({ checked }) => checked!.errors.map(({ message }) => message))).to.deep.equal([]);
	return createNativeProgram('main.jul', documents, getAssertSource);
}

function getC(code: string, otherFiles?: { [filePath: string]: string; }): string {
	const result = translate(code, otherFiles);
	if (result.type === 'errors') {
		throw new Error(result.errors.map(({ message }) => message).join('\n'));
	}
	return result.c;
}

const expectC = reportAtCaller((code: string, lines: string[], otherFiles?: { [filePath: string]: string; }) => {
	expect(getC(code, otherFiles).trimEnd().split('\n')).to.deep.equal(['#include "runtime.c"', ...lines]);
});

/** what: was laut Meldung fehlt, mit seiner Zeile (1-basiert) */
const expectUnsupported = reportAtCaller((code: string, what: string[], getAssertSource?: (filePath: string) => string) => {
	const result = translate(code, {}, getAssertSource);
	const errors = result.type === 'errors'
		? result.errors
		: [];
	expect(errors.map(({ message, startRowIndex }) => `${startRowIndex + 1}: ${message}`))
		.to.deep.equal(what.map(line => `${line} is not supported for platform native yet.`));
	expect(errors.every(({ code: errorCode }) => errorCode === ErrorCode.unsupportedOnNative)).to.equal(true);
});

describe('createNativeProgram', () => {
	it('Der Typ bestimmt die Darstellung, convert wechselt sie', () => {
		expectC('f = (value: Or([] Integer)) => value\nlog(f(1))', [
			'static JulValue f_1(JulValue value_4);',
			'static JulValue f_1(JulValue value_4) {',
			'\t{',
			'\t\treturn value_4;',
			'\t}',
			'\tjul_unreachable();',
			'}',
			'int main(void) {',
			'\tjul_start();',
			'\tJulValue result_2 = f_1(jul_tag_integer(INT64_C(1)));',
			'\tJulEmpty result_3 = jul_log(1, (JulValue[]){jul_tag_integer(jul_untag_integer(result_2))});',
			'\treturn jul_end();',
			'}',
		]);
	});
	it('Jeder Aufruf steht als eigene Anweisung da, C legt die Reihenfolge von Argumenten nicht fest', () => {
		const c = getC('f = (a: Integer) :> Integer =>\n\tlog(a)\n\ta\nlog(f(1) f(2))');
		expect(c).to.match(/ = f_\d+\(INT64_C\(1\)\);\n\tint64_t result_\d+ = f_\d+\(INT64_C\(2\)\);\n.* = jul_log\(2, /);
	});
	it('Eine Funktion, die niemand aufruft, kommt nicht ins Programm und stört nicht', () => {
		expectC('unused = (values: List(Integer)) => values', [
			'int main(void) {',
			'\tjul_start();',
			'\treturn jul_end();',
			'}',
		]);
	});
	it('Ein Import ist dieselbe Funktion und dieselbe Variable', () => {
		const c = getC('(f a) = import(§./b.jul§)\nlog(f(a) f(2))', { 'b.jul': 'f = (n: Integer) => n\na = f(1)' });
		expect(c.match(/^static int64_t f_\d+\(int64_t n_\d+\) \{$/gm)).to.have.length(1);
		expect(c.match(/^static int64_t a_\d+;$/gm)).to.have.length(1);
	});
	it('Eine Verzweigung als letzter Ausdruck der Datei verlässt nur sich selbst, nicht main', () => {
		const c = getC('f = (a: Integer) :> Integer =>\n\tlog(a)\n\ta\nlog(\n\tf(1) ?\n\t\t[0] => 5\n\t\t(b) =>\n\t\t\tlog(b)\n\t\t\tb\n)');
		expect(c.match(/return [^;]*;/g)).to.have.length(2);
	});
	it('true und false', () => {
		expect(getC('log(true false)')).to.contain('jul_log(2, (JulValue[]){jul_tag_boolean(true), jul_tag_boolean(false)})');
	});
	it('Ein Text ist UTF-8, Sonderzeichen stehen als Oktalzahlen', () => {
		expect(getC('log(§ä"?§)')).to.match(/^JUL_TEXT_LITERAL\(text_\d+, 4, "\\303\\244\\042\\077"\);$/m);
	});
	it('Der kleinste Integer mit 64 Bit', () => {
		expect(getC('log(-9223372036854775808)')).to.contain('jul_tag_integer(INT64_MIN)');
	});

	it('Ein Integer mit mehr als 64 Bit', () => {
		expectUnsupported('log(9223372036854775808)', ['1: The integer 9223372036854775808 outside of 64 bits']);
	});
	it('Jede Stelle wird gemeldet, eine Folge daraus nicht', () => {
		expectUnsupported('a = [1 2]\nlog(a)\nlog(1.5f)', ['1: A list', '3: A Float']);
	});
	it('Die Meldung steht in der Funktion, die etwas nicht kann', () => {
		expectUnsupported('f = (a: Integer) =>\n\tb = [x = a]\n\tb/x\nlog(f(1))', ['2: A dictionary']);
	});
	it('Eine Funktion als Wert', () => {
		expectUnsupported('f = (a: Integer) => a\nlog(f)', ['2: The function \'f\' as a value']);
	});
	it('Ein Wert der core-lib', () => {
		expectUnsupported('log(Integer)', ['1: The core library value \'Integer\'']);
	});
	it('Ein Bruch als Ergebnis', () => {
		expectUnsupported('f = (a: Integer) => a.divide(2)\nlog(f(1))', ['2: A fraction']);
	});
	it('assert mit checkAssertions', () => {
		const code = 'f = (a: Integer) => assert(§a§ equal(a 1))\nf(2)';
		expectUnsupported(code, []);
		expectUnsupported(code, ['1: Checking assert'], () => code);
	});
});
