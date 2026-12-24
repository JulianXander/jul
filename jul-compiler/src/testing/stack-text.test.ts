import { expect } from 'chai';
import { collapseStack } from './stack-text.js';
import { reportAtCaller } from '../test-util.js';

const expectCollapsed = reportAtCaller((rows: string[], collapsed: string[]) => {
	expect(collapseStack(rows.join('\n')).split('\n')).to.deep.equal(collapsed);
});

const repeat = (count: number, ...rows: string[]): string[] => Array.from({ length: count }, () => rows).flat();

describe('collapseStack', () => {
	it('verschiedene Zeilen bleiben unverändert', () => {
		expectCollapsed(['    at a', '    at b', '    at a'], ['    at a', '    at b', '    at a']);
	});
	it('eine wiederholte Zeile steht einmal da, mit Anzahl', () => {
		expectCollapsed(
			['    at x', ...repeat(5, '    at f'), '    at y'],
			['    at x', '    at f', '    … previous row repeated 4 more times', '    at y']);
	});
	it('eine doppelte Zeile bleibt, der Hinweis wäre genauso lang', () => {
		expectCollapsed(repeat(2, '    at f'), ['    at f', '    at f']);
	});
	it('Rekursion über einen Callback: die ganze Gruppe', () => {
		expectCollapsed(
			['    at x', ...repeat(4, '    at f', '    at map', '    at callback'), '    at y'],
			['    at x', '    at f', '    at map', '    at callback', '    … previous 3 rows repeated 3 more times', '    at y']);
	});
	it('eine Gruppe, in der sich selbst eine Zeile wiederholt', () => {
		expectCollapsed(
			repeat(3, '    at f', '    at f', '    at f', '    at g'),
			['    at f', '    at f', '    at f', '    at g', '    … previous 4 rows repeated 2 more times']);
	});
	it('eine angefangene Wiederholung am Ende bleibt stehen', () => {
		expectCollapsed(
			[...repeat(3, '    at f', '    at g'), '    at f', '    at y'],
			['    at f', '    at g', '    … previous 2 rows repeated 2 more times', '    at f', '    at y']);
	});
	it('zwei Rekursionen hintereinander', () => {
		expectCollapsed(
			[...repeat(3, '    at f'), ...repeat(4, '    at g')],
			['    at f', '    … previous row repeated 2 more times', '    at g', '    … previous row repeated 3 more times']);
	});
	it('leer', () => {
		expectCollapsed([''], ['']);
	});
});
