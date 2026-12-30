import { expect } from 'chai';

import { stripAnsi } from '../test-util.js';
import { formatMutationSummary, formatSurvivor } from './mutate.js';

describe('formatSurvivor', () => {
	const code = 'f = (x) =>\n\tx ?\n\t\t[1] => 2\n\t\t() => 3\n';
	it('ersetzter Text', () => {
		expect(stripAnsi(formatSurvivor('a.jul', {
			kind: 'number', replacement: '4', functionId: 1, startRowIndex: 3, startColumnIndex: 8, endRowIndex: 3, endColumnIndex: 9,
		}, code))).to.equal('survived a.jul:4:9  3 -> 4\n    () => 3');
	});
	it('entfernter Zweig', () => {
		expect(stripAnsi(formatSurvivor('a.jul', {
			kind: 'branch', replacement: '', functionId: 1, startRowIndex: 2, startColumnIndex: 0, endRowIndex: 3, endColumnIndex: 0,
		}, code))).to.equal('survived a.jul:3:3  branch removed\n    [1] => 2');
	});
});

describe('formatMutationSummary', () => {
	it('alle Mutanten', () => {
		expect(stripAnsi(formatMutationSummary([{ type: 'survived' }, { type: 'crashed' }], 2, 1)))
			.to.equal('mutation test finished - 2 mutants, 1 noticed, 1 survived');
	});
	it('Stichprobe mit Timeout', () => {
		expect(stripAnsi(formatMutationSummary([{ type: 'survived' }, { type: 'timeout' }], 20, 7)))
			.to.equal('mutation test finished - 2 of 20 mutants, 1 noticed (1 by timeout), 1 survived, seed 7');
	});
});
