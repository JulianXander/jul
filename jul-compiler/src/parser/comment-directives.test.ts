import { expect } from 'chai';

import { parseTodoComments } from './comment-directives.js';

describe('parseTodoComments', () => {
	// Nur #TODO am Zeilenanfang, auch eingerückt. Andere Schreibweisen meldet der Parser als Warnung.
	it('finds #TODO at the start of a row', () => {
		expect(parseTodoComments([
			'#TODO Fehlerbehandlung',
			'x = 1',
			'\t#TODO',
			'# TODO nicht diese',
			'# hier steht ein #TODO mitten im Kommentar',
		])).to.deep.equal([
			{ rowIndex: 0, columnIndex: 0, text: 'Fehlerbehandlung' },
			{ rowIndex: 2, columnIndex: 1, text: '' },
		]);
	});
});
