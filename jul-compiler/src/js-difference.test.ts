import { expect } from 'chai';

import { getJsDifference } from '../scripts/emitted-js/js-difference.js';
import { reportAtCaller } from './test-util.js';

const expectSame = reportAtCaller((oldJs: string, newJs: string) => {
	expect(getJsDifference(oldJs, newJs)).to.equal(undefined);
});

const expectDifferent = reportAtCaller((oldJs: string, newJs: string) => {
	expect(getJsDifference(oldJs, newJs)).to.not.equal(undefined);
});

describe('getJsDifference', () => {
	it('Leerraum, Strichpunkte und überflüssige Klammern zählen nicht', () => {
		expectSame('f((a * b) + c);', ';f(a * b + c)\n');
	});
	it('Klammern, die die Rechnung ändern, zählen', () => {
		expectDifferent('f(a * (b + c))', 'f(a * b + c)');
	});
	it('Hilfsvariablen dürfen anders heißen', () => {
		expectSame('const _t0 = f(); g(_t0, () => _t0);', 'const _value = f(); g(_value, () => _value);');
	});
	it('JUL-Namen nicht', () => {
		expectDifferent('const found = f(); g(found);', 'const result = f(); g(result);');
	});
	it('Runtime-Namen nicht, sie sind im JS nicht definiert', () => {
		expectDifferent('_addInteger(1, 2)', '_subtractInteger(1, 2)');
	});
	it('zwei Hilfsvariablen vertauscht', () => {
		expectDifferent('const _a = f(); const _b = f(); g(_a, _b, _a, _b);', 'const _a = f(); const _b = f(); g(_b, _a, _b, _a);');
	});
	it('zwei Hilfsvariablen zu einer zusammengefallen', () => {
		expectDifferent('const _a = 1; { const _b = 2; f(_a); }', 'const _a = 1; { const _a = 2; f(_a); }');
	});
	it('eine Hilfskonstante, die nur einmal vorkommt, zählt wie ihr Wert', () => {
		expectSame('const _a = f(); const _b = g(_a); h(_b);', 'h(g(f()));');
		expectDifferent('const _a = f(); h(_a);', 'h(g());');
	});
	it('eine Hilfskonstante, die mehrmals vorkommt, eine Variable und ein JUL-Name nicht', () => {
		expectDifferent('const _a = f(); h(_a, _a);', 'h(f(), f());');
		expectDifferent('let _a = f(); h(_a);', 'h(f());');
		expectDifferent('const a = f(); h(a);', 'h(f());');
	});
	it('ein verneinter Vergleich', () => {
		expectSame('f(!(a === b))', 'f(a !== b)');
		expectSame('f(!(a !== b))', 'f(a === b)');
		expectDifferent('f(!(a === b))', 'f(a === b)');
		expectDifferent('f(a === b)', 'f(a === c)');
	});
	it('eine verneinte Hilfsvariable ist ein Vergleich mit undefined, sonst nichts', () => {
		expectSame('let _a = f(); g(!_a);', 'let _a = f(); g(_a === undefined);');
		expectSame('let _a = f(); g(_a === undefined);', 'let _a = f(); g(!_a);');
		expectDifferent('let _a = f(); g(!_a);', 'let _a = f(); g(_a === 1);');
		expectDifferent('let _a = f(); g(_a !== undefined);', 'let _a = f(); g(!_a);');
		expectDifferent('g(!a);', 'g(a === undefined);');
	});
	it('Hilfsvariable statt eines freien Namens', () => {
		expectDifferent('const _a = 1; f(_b);', 'const _a = 1; f(_a);');
	});
	it('eine umbenannte Variable als Schlüssel', () => {
		expectDifferent('const _a = 1; f({ _a }, _a);', 'const _b = 1; f({ _b }, _b);');
	});
	it('Feldnamen zählen', () => {
		expectDifferent('f(a._x)', 'f(a._y)');
	});
	it('Sprungmarken dürfen anders heißen', () => {
		expectSame('_list0: { break _list0; }', '_block: { break _block; }');
	});
	it('Sprung zu einer anderen Marke', () => {
		expectDifferent('_a: { _b: { break _b; } }', '_a: { _b: { break _a; } }');
	});
	it('Reihenfolge der Anweisungen', () => {
		expectDifferent('f(); g();', 'g(); f();');
	});
	it('eine Anweisung mehr', () => {
		expectDifferent('f();', 'f(); g();');
	});
	it('let statt const', () => {
		expectDifferent('const a = 1;', 'let a = 1;');
	});
	it('anderer Operator', () => {
		expectDifferent('f(a < b)', 'f(a <= b)');
		expectDifferent('f(!a)', 'f(-a)');
	});
	it('anderer Text', () => {
		expectDifferent('f(`a`)', 'f(`b`)');
		expectDifferent('f(`a${x}b`)', 'f(`a${x}c`)');
	});
	it('andere Teile einer for-Schleife', () => {
		expectDifferent('for (a;;) {}', 'for (;a;) {}');
	});
	it('nennt die Zeile der ersten Abweichung', () => {
		expect(getJsDifference('f();\ng(1);', 'f();\n\ng(2);')).to.deep.equal({ oldLine: 1, newLine: 2, reason: '1, jetzt 2' });
	});
});
