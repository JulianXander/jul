import { expect } from 'chai';

import { block, commaSeparated, getFirstCharacter, indent, type Js, line, printJs } from './js-printer.js';

const position = (startRowIndex: number, startColumnIndex: number): Js =>
	({ kind: 'position', position: { startRowIndex: startRowIndex, startColumnIndex: startColumnIndex } });

describe('printJs', () => {
	it('Einrückung nach Tiefe', () => {
		expect(printJs(['f(', block(['a;', ['g(', block(['b;']), ');']]), ')']).js).to.equal('f({\n\ta;\n\tg({\n\t\tb;\n\t});\n})');
	});
	it('ein Zeilenumbruch in einem Textstück bleibt ohne Einrückung', () => {
		expect(printJs(indent([line, '`a\nb`'])).js).to.equal('\n\t`a\nb`');
	});
	it('ein Element in der Zeile, mehrere untereinander', () => {
		expect(printJs(commaSeparated([])).js).to.equal('');
		expect(printJs(commaSeparated(['a'])).js).to.equal('a');
		expect(printJs(commaSeparated(['a', 'b'])).js).to.equal('\n\ta,\n\tb,\n');
	});
	it('Stellen für die Source Map, auch nach Zeilenumbrüchen im Textstück', () => {
		const { mappings } = printJs([position(0, 0), '`a\nbc`', position(1, 2), indent([line, 'x', position(3, 4)])]);
		expect(mappings).to.deep.equal([
			{ generatedLine: 0, generatedColumn: 0, sourceLine: 0, sourceColumn: 0 },
			{ generatedLine: 1, generatedColumn: 3, sourceLine: 1, sourceColumn: 2 },
			{ generatedLine: 2, generatedColumn: 2, sourceLine: 3, sourceColumn: 4 },
		]);
	});
	it('Stelle nach einem Textstück, das mit einem Zeilenumbruch beginnt', () => {
		expect(printJs(['ab', '\nc', position(1, 2)]).mappings).to.deep.equal([
			{ generatedLine: 1, generatedColumn: 1, sourceLine: 1, sourceColumn: 2 },
		]);
	});
	it('erstes Zeichen hinter leeren Stücken und Stellen', () => {
		expect(getFirstCharacter([position(0, 0), '', [indent('{')]])).to.equal('{');
		expect(getFirstCharacter([[], ''])).to.equal(undefined);
	});
});
