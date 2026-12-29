import { expect } from 'chai';

import { getFreeNames } from '../scripts/emitted-js/emitted-js-check.js';
import { reportAtCaller } from './test-util.js';

const expectFreeNames = reportAtCaller((js: string, names: string[]) => {
	expect(getFreeNames(js)).to.deep.equal(names);
});

describe('getFreeNames', () => {
	it('meldet jeden Namen einmal', () => {
		expectFreeNames('f(x, x);', ['f', 'x']);
	});
	it('Feldnamen sind keine Verwendung', () => {
		expectFreeNames('const o = { a: 1, b() {} }; o.c;', []);
	});
	it('Kurzform eines Felds ist eine Verwendung', () => {
		expectFreeNames('({ a });', ['a']);
	});
	it('ein Parameter gilt nur in seiner Funktion', () => {
		expectFreeNames('const f = (a) => a; a;', ['a']);
	});
	it('Parameter mit Muster', () => {
		expectFreeNames('const f = ([a, { b: c }], ...d) => [a, c, d, b];', ['b']);
	});
	it('const gilt nur im Block', () => {
		expectFreeNames('{ const a = 1; } a;', ['a']);
	});
	it('var gilt in der ganzen Funktion', () => {
		expectFreeNames('const f = () => { { var a = 1; } return a; }; a;', ['a']);
	});
	it('eine spätere Definition zählt', () => {
		expectFreeNames('const f = () => a; const a = 1;', []);
	});
	it('Variable einer Schleife', () => {
		expectFreeNames('for (let i = 0; i < 1; i++) { i; } for (const a of [1]) { a; } i; a;', ['i', 'a']);
	});
	it('Variable von catch', () => {
		expectFreeNames('try {} catch (error) { error; } error;', ['error']);
	});
	it('Sprungmarken sind keine Verwendung', () => {
		expectFreeNames('a: { break a; }', []);
	});
	it('Name eines Funktionsausdrucks gilt nur in ihm', () => {
		expectFreeNames('(function f() { f; arguments; }); f;', ['f']);
	});
	it('Klasse', () => {
		expectFreeNames('class A extends B { c = A; } A;', ['B']);
	});
});
