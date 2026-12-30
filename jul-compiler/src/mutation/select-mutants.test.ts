import { expect } from 'chai';

import { MutationKind } from './find-mutants.js';
import { parseChangedRows, parseMutationPlace, sampleMutants } from './select-mutants.js';

describe('parseMutationPlace', () => {
	it('Datei oder Ordner', () => {
		expect(parseMutationPlace('src/a.jul')).to.deep.equal({ path: 'src/a.jul' });
	});
	it('Zeile einer Datei', () => {
		expect(parseMutationPlace('src/a.jul:12')).to.deep.equal({ path: 'src/a.jul', rowIndex: 11 });
	});
	it('Laufwerk unter Windows', () => {
		expect(parseMutationPlace('C:\\a.jul')).to.deep.equal({ path: 'C:\\a.jul' });
	});
	it('Zeile 0 gibt es nicht', () => {
		expect(() => parseMutationPlace('a.jul:0')).to.throw('Rows start at 1');
	});
	it('ein Ordner hat keine Zeilen', () => {
		expect(() => parseMutationPlace('src:3')).to.throw('Only a *.jul file has rows');
	});
});

describe('parseChangedRows', () => {
	it('geänderte und neue Zeilen je Datei', () => {
		expect(parseChangedRows([
			'diff --git a/src/a.jul b/src/a.jul',
			'--- a/src/a.jul',
			'+++ b/src/a.jul',
			'@@ -2 +2 @@ f = () =>',
			'-alt',
			'+neu',
			'@@ -5,0 +6,2 @@',
			'+x',
			'+y',
			'diff --git a/mit leer.jul b/mit leer.jul',
			'--- a/mit leer.jul\t',
			'+++ b/mit leer.jul\t',
			'@@ -1 +1 @@',
			'-alt',
			'\\ No newline at end of file',
			'+neu',
			'',
		].join('\n'))).to.deep.equal(new Map([['src/a.jul', new Set([1, 5, 6])], ['mit leer.jul', new Set([0])]]));
	});
	it('nur gelöschte Zeilen', () => {
		expect(parseChangedRows('--- a/a.jul\n+++ b/a.jul\n@@ -3,2 +2,0 @@\n-x\n-y\n')).to.deep.equal(new Map([['a.jul', new Set()]]));
	});
	it('eine neue Zeile, die wie ein Dateikopf aussieht', () => {
		expect(parseChangedRows('--- a/a.jul\n+++ b/a.jul\n@@ -0,0 +1,2 @@\n+++ b/x\n+y\n')).to.deep.equal(new Map([['a.jul', new Set([0, 1])]]));
	});
});

describe('sampleMutants', () => {
	const create = (kind: MutationKind, count: number) => Array.from({ length: count }, (_, index) => ({
		id: `${kind}${index}`,
		mutant: {
			kind: kind,
			replacement: '',
			functionId: undefined,
			startRowIndex: index,
			startColumnIndex: 0,
			endRowIndex: index,
			endColumnIndex: 1,
		},
	}));
	const candidates = [...create('number', 50), ...create('boolean', 2), ...create('builtin', 50)];

	it('eine seltene Art ganz, den Rest teilen sich die übrigen', () => {
		const counts = Map.groupBy(sampleMutants(candidates, 20, 1), ({ mutant }) => mutant.kind);
		expect([...counts].map(([kind, { length }]) => [kind, length])).to.deep.equal([['number', 9], ['boolean', 2], ['builtin', 9]]);
	});
	it('genau count, auch wenn es nicht aufgeht', () => {
		expect(sampleMutants(candidates, 10, 1)).to.have.length(10);
		expect(sampleMutants(candidates, 1, 1)).to.have.length(1);
	});
	it('nicht mehr als vorhanden', () => {
		expect(sampleMutants(candidates, 1000, 1)).to.deep.equal(candidates);
	});
	it('gleicher Seed, gleiche Auswahl, anderer Seed, andere Auswahl', () => {
		expect(sampleMutants(candidates, 20, 7)).to.deep.equal(sampleMutants(candidates, 20, 7));
		expect(sampleMutants(candidates, 20, 7)).to.not.deep.equal(sampleMutants(candidates, 20, 8));
	});
	it('in der Reihenfolge der Kandidaten', () => {
		const indexes = sampleMutants(candidates, 20, 1).map(candidate => candidates.indexOf(candidate));
		expect(indexes).to.deep.equal(indexes.toSorted((a, b) => a - b));
	});
});
