import { expect } from 'chai';

import { formatTodoList } from './todo.js';
import { stripAnsi } from '../test-util.js';

describe('formatTodoList', () => {
	it('lists each todo with its position and ends with a summary', () => {
		const output = stripAnsi(formatTodoList([
			{ filePath: 'src/main.jul', todo: { rowIndex: 2, columnIndex: 0, text: 'Fehlerbehandlung' } },
			{ filePath: 'src/main.jul', todo: { rowIndex: 9, columnIndex: 1, text: '' } },
			{ filePath: 'src/ui.jul', todo: { rowIndex: 0, columnIndex: 0, text: '? zusammenfassen' } },
		]));
		expect(output).to.equal([
			'src/main.jul:3:1  Fehlerbehandlung',
			'src/main.jul:10:2',
			'src/ui.jul:1:1  ? zusammenfassen',
			'3 TODOs in 2 files',
		].join('\n'));
	});
	it('says so when there are no todos', () => {
		expect(formatTodoList([])).to.equal('no #TODO comments found');
	});
});
