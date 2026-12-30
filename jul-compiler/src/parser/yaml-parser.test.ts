import { expect } from 'chai';

import { ErrorCode } from '../compiler-errors.js';
import { _Fraction, type JsonValue } from '../runtime/runtime.js';
import { reportAtCaller } from '../test-util.js';
import { parseCode } from './parser.js';

const expectData = reportAtCaller((code: string, value: JsonValue) => {
	const parsed = parseCode(code, 'dummy.yaml');
	expect(parsed.syntax.errors).to.deep.equal([]);
	expect(parsed.data?.value).to.deep.equal(value);
});

/** Die Stelle ist 0-basiert. */
const expectInvalid = reportAtCaller((code: string, message: string, startRowIndex: number, startColumnIndex: number) => {
	const { errors } = parseCode(code, 'dummy.yaml').syntax;
	expect(errors).to.deep.equal([{
		code: ErrorCode.invalidYaml,
		message: message,
		startRowIndex: startRowIndex,
		startColumnIndex: startColumnIndex,
		endRowIndex: startRowIndex,
		endColumnIndex: startColumnIndex,
	}]);
});

describe('YAML Parser', () => {
	it('Dezimalzahl ist ein Bruch wie in JSON', () => {
		expectData('1.5', new _Fraction(3, 2));
	});
	it('Dezimalzahl mit Exponent, Vorzeichen und ohne Ziffer vor dem Punkt', () => {
		expectData('[-2.5e-2, +.5, 1.5e1, 2.]', [new _Fraction(-1, 40), new _Fraction(1, 2), 15, 2]);
	});
	it('Eine Dezimalzahl bleibt exakt', () => {
		expectData('0.12345678901234567891', new _Fraction(12345678901234567891n, 100000000000000000000n));
	});
	it('Ein großer Integer bleibt exakt', () => {
		expectData('[12345678901234567891, -12345678901234567891]', [12345678901234567891n, -12345678901234567891n]);
	});
	it('Integer hexadezimal, oktal und mit Vorzeichen', () => {
		expectData('[0x1F, 0o17, +7, 007, -0]', [31, 15, 7, 7, 0]);
	});
	it('null und leere Kollektionen sind Empty', () => {
		expectData('a: null\nb:\nc: []\nd: {}\ne: [~]', { a: undefined, b: undefined, c: undefined, d: undefined, e: [undefined] });
	});
	it('Eine leere Datei enthält keinen Wert', () => {
		expectInvalid('', 'Invalid YAML. Expected a document, but the input is empty', 0, 0);
	});
	it('Ein Datum bleibt Text', () => {
		expectData('2020-01-01', '2020-01-01');
	});
	it('Ein Schlüssel ist sein Text', () => {
		expectData('1: a\n1.50: b\ntrue: c', { 1: 'a', '1.50': 'b', true: 'c' });
	});
	it('Ein Verweis ist derselbe Wert', () => {
		expectData('a: &x [1]\nb: *x', { a: [1], b: [1] });
	});
	it('Eine kaputte Datei ist ein Fehler an ihrer Stelle', () => {
		expectInvalid('a: "x', 'Invalid YAML. Unexpected end of the stream within a double quoted scalar', 0, 5);
	});
	it('Unendlich gibt es nicht', () => {
		expectInvalid('a: .inf', 'Invalid YAML. The number .inf has no value in JUL', 0, 0);
	});
	it('Ein zu großer Exponent ist ein Fehler', () => {
		expectInvalid('a: 1e999999999999', 'Invalid YAML. The exponent of the number 1e999999999999 is out of range', 0, 0);
	});
	it('Ein Wert, der sich selbst enthält, ist ein Fehler', () => {
		expectInvalid('&a [*a]', 'Invalid YAML. A value contains itself', 0, 0);
	});
});
