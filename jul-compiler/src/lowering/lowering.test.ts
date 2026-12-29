import { expect } from 'chai';

import { compareFile } from '../../scripts/compare-lowered.js';
import { getFileCheckResult } from '../checker/check-result.js';
import { builtInSymbols } from '../checker/checker.js';
import { irModuleToJs } from '../emitter/ir-to-js.js';
import { foldedFunctionLiteralToJs } from '../emitter/lowered-emitter.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import { builtinEmpty, builtinInteger, builtinText, type ParsedFile, type ParseFunctionLiteral, type ParseListLiteral, type ParseSingleDefinition } from '../syntax-tree.js';
import { reportAtCaller, standaloneModule } from '../test-util.js';
import type { IrExpression, IrFunction, IrModule, IrStatement, IrVariable } from './ir.js';
import { hasNoEffect } from './ir-util.js';
import { lowerModule, type LoweringOptions } from './lower.js';
import { findIrProblems } from './verify-ir.js';

/** files: weitere Dateien, die code importiert */
function load(code: string, files: { [path: string]: string; } = {}, filePath: string = 'main.jul'): ParsedFile {
	return loadFile(filePath, {}, createInMemoryHost({ ...files, [filePath]: code }), code);
}

/** Im Build und mit Prüfungen und Zählern für Tests, je Anweisung und für die ganze Datei */
const expectNoDifferences = (parsed: ParsedFile, code: string): void => {
	const problems = compareFile(parsed, code)
		// Mit Zähler besteht jeder Zweig aus Anweisungen, auf oberster Ebene wird die Verzweigung dann eine Funktion.
		.filter(({ variant, problem }) => problem && !(variant === 'Test' && problem.kind === 'improved'))
		.map(({ variant, problem }) => `${variant}: ${problem!.text}`);
	expect(problems).to.deep.equal([]);
};

/** Beide Wege ergeben dasselbe JS, und die Zwischendarstellung ist vollständig. */
const expectSame = reportAtCaller((code: string, files?: { [path: string]: string; }, filePath?: string) => {
	const parsed = load(code, files, filePath);
	expect(parsed.checked?.errors.map(error => error.message)).to.deep.equal([]);
	expectNoDifferences(parsed, code);
});

/** Der Weg über die Zwischendarstellung für die ganze Datei, wo er vom direkten abweichen soll */
const expectLoweredJs = reportAtCaller((code: string, js: string, isStart: boolean = false, options: LoweringOptions = {}) => {
	const parsed = load(code);
	const module = lowerModule(getFileCheckResult(parsed), parsed.checked!.expressions!, options);
	const actualJs = irModuleToJs(module, standaloneModule).js;
	expect(isStart ? actualJs.slice(0, js.length) : actualJs).to.equal(js);
});

/** Der Rumpf, mit dem der Compiler die erste Definition ausführt */
const expectFoldedJs = reportAtCaller((code: string, js: string) => {
	const parsed = load(code);
	const literal = (parsed.checked!.expressions![0] as ParseSingleDefinition).value as ParseFunctionLiteral;
	expect(foldedFunctionLiteralToJs(getFileCheckResult(parsed), literal).slice(0, js.length)).to.equal(js);
});

/** Mit Fehlern im Code entsteht trotzdem gültiges JS. */
const expectTolerated = reportAtCaller((code: string) => {
	const parsed = load(code);
	expect(parsed.checked?.errors).to.not.deep.equal([]);
	expectNoDifferences(parsed, code);
});

describe('Zwischendarstellung', () => {
	//#region Werte
	it('Zahlen', () => {
		expectSame('a = [1 -1 9007199254740993 1.5 -2.5f 0f]');
	});
	it('Empty und Boolean', () => {
		expectSame('a = [[] true false]');
	});
	it('Text mit Sonderzeichen und eingesetzten Werten', () => {
		expectSame('f = (a: Text b: Integer) => §x ${1} ` \\ (a) - (b.add(1))§');
	});
	it('Text über mehrere Zeilen', () => {
		expectSame('a = §\n\tx\n\ty\n§');
	});
	it('Regex', () => {
		expectSame('a = regex§a/b§');
	});
	it('Regex mit eingesetztem Pattern', () => {
		expectSame('digits = regex§[0-9]+§\na = regex§x§(digits)y§(digits)§');
	});
	it('Regex mit unbekanntem Pattern', () => {
		expectSame('f = (a: Regex) => regex§x§(a)§');
	});
	it('Liste mit Spread', () => {
		expectSame('f = (a: Or([] List(Integer))) => [1 ...a]');
	});
	it('Dictionary mit Spread und reserviertem Namen', () => {
		expectSame('f = (a: [b: Integer]) => [...a class = 1]');
	});
	it('nur Spreads', () => {
		expectSame('f = (a: [b: Integer] c: [d: Integer]) => [...a ...c]');
	});
	it('Zugriff auf Feld und Element', () => {
		expectSame('f = (a: [b: [Integer Text]]) => a/b/2');
	});
	it('Datei mit Wert', () => {
		expectSame('[a = 1]');
	});
	//#endregion Werte

	//#region Funktionen und Aufrufe
	it('Rest-Parameter, der Empty sein kann', () => {
		expectSame('f = (a: Integer ...rest: Or([] List(Integer))) => [a rest]');
	});
	it('Rest-Parameter mit mindestens einem Element', () => {
		expectSame('f = (...rest: List(Integer)) => rest');
	});
	it('Parametertyp, der einen früheren Parameter nennt', () => {
		expectSame('f = (m: Integer n: GreaterInteger(m)) => [m n]');
	});
	it('Parametertyp, der den vorletzten Parameter nennt', () => {
		expectSame('f = (T: Type _ value: T) => value');
	});
	it('umbenannter Parameter', () => {
		expectSame('f = (a: List(Integer)) => a.findLast((x = value) => x.equal(1))');
	});
	it('Funktion mit einem Typ als Kopf', () => {
		expectSame('f = [Integer] => 1');
	});
	it('Typ der ganzen Argumentkollektion als Kopf', () => {
		expectSame('f = Any => 1');
	});
	it('Funktionstyp mit dem Namen eines früheren Parameters', () => {
		expectSame('f = (m: Integer g: (x: GreaterInteger(m)) :> Integer) => [m g]');
	});
	it('_ als Parameter und als Definition', () => {
		expectSame('f = (_ _ c: Integer) =>\n\t_ = log(c)\n\tc');
	});
	it('Definitionen und Destructuring im Rumpf', () => {
		expectSame('f = (a: [b: Integer class: Integer]) =>\n\tx = a/b\n\t(b y = class) = a\n\tg = () => [x y]\n\t[g() b]');
	});
	it('Definition als Ergebnis', () => {
		expectSame('f = (a: Integer) =>\n\tb = a');
	});
	it('Namen verschachtelter anonymer Funktionen', () => {
		expectSame('f = (g: Any) =>\n\ta = [() => 1 () => [() => 2]]\n\ta');
	});
	it('anonyme Funktion in einem Literal als Argument', () => {
		expectSame('x = log([a = [() => 1]])');
	});
	it('benannte Argumente mit Empfänger', () => {
		expectSame('g = (a: Integer b: Or([] Integer) c: Integer) => [a b c]\nx = 1.g(c = 3)');
	});
	it('benannte Argumente, ein ausgelassener in der Mitte', () => {
		expectSame('g = (a: Integer b: Or([] Integer) c: Integer) => [a b c]\nx = g(a = 1 c = 3)');
	});
	it('benannter Rest', () => {
		expectSame('g = (a: Integer ...rest: Or([] List(Any))) => [a rest]\nx = g(a = 1 rest = [2 3])');
	});
	it('Empfänger und Spread als Argument', () => {
		expectSame('g = (...values: Or([] List(Integer))) => values\nf = (a: List(Integer)) => 1.g(...a)');
	});
	it('assert fällt ohne Prüfung weg', () => {
		expectSame('f = (a: Integer) =>\n\tassert(§positive§ a.greaterInteger(0))\n\ta');
	});
	//#endregion Funktionen und Aufrufe

	//#region Operatoren
	it('and und or verschachtelt', () => {
		expectSame('f = (a: Boolean b: Boolean c: Boolean) => a.and(b.or(c)).or(a.and(b.and(c)))');
	});
	it('Ergebnis von or als Spread', () => {
		expectSame('f = (a: Boolean b: Boolean) => [[a.or(b)] a.or(b).equal(b)]');
	});
	it('equal ohne und mit Vergleich nach Inhalt', () => {
		expectSame('f = (a: Any b: Any) => [a.equal(1) a.equal(b) a.equal([1]) not(a.equal(b)) not(a.equal(1))]');
	});
	it('Operator nur mit bekannter Zahl von Operanden', () => {
		expectSame('f = (a: [Boolean] b: [Integer Integer]) => [not(...a) add(...b) equal(...b)]');
	});
	it('fehlende und überzählige Operanden', () => {
		expectTolerated('a = [equal() not() not(true false) subtract(1 2 3) subtractFloat(1f 2f 3f) addFloat(1f §a§)]');
		expectLoweredJs('a = [not() not(true false)]', 'const a = [\n\t!undefined,\n\tnot(\n\t\ttrue,\n\t\tfalse,\n\t),\n];\nvar $$m0 = { a };');
	});
	it('assert als Ergebnis ist ohne Prüfung Empty', () => {
		expectSame('f = (a: Integer) => assert(§positive§ a.greaterInteger(0))');
	});
	it('not eines Operators', () => {
		expectSame('f = (a: Boolean b: Boolean) => not(a.and(b))');
	});
	it('Rechnung mit Integern im und außerhalb des sicheren Bereichs', () => {
		expectSame([
			'Small = And(GreaterInteger(-9) LessInteger(9))',
			'f = (a: Small b: Small c: Integer) => [a.add(b).multiply(a) a.multiply(b).subtract(b.subtract(a)) a.add(b c)]',
		].join('\n'));
	});
	it('Rechnung mit Integer und Bruch', () => {
		expectSame('f = (a: Integer b: Rational) => [a.add(b) b.subtract(a) a.multiply(1.5)]');
	});
	it('Float-Rechnungen verschachtelt', () => {
		expectSame('x = [1f.addFloat(2f).multiplyFloat(3f) 1f.subtractFloat(2f.addFloat(3f)) 2f.multiplyFloat(3f.divideFloat(4f))]');
	});
	it('Rechnung mit Floats', () => {
		expectSame('f = (a: Float b: Float) => [a.addFloat(b) a.divideFloat(4f) 1f.addFloat(2f) 1f.subtractFloat(2f.multiplyFloat(3f))]');
	});
	it('benannte Argumente werden auch zum Operator', () => {
		expectLoweredJs('x = equal(first = 1 second = 2)', 'const x = 1 === 2;\nvar $$m0 = { x };');
	});
	//#endregion Operatoren

	//#region Typen als Werte
	it('Dictionary-Typ mit optionalem Feld und Spread', () => {
		expectSame('A = [a: Integer b?: Text]\nB = [...A c: Integer]');
	});
	it('Funktionstyp', () => {
		expectSame('A = List((a: Integer) :> Integer)');
	});
	it('rekursiver Typ', () => {
		expectSame('Tree = [children: Or([] List(Tree))]');
	});
	it('rekursive Typfunktion', () => {
		expectSame('Tree = (T: Type) => [value: T children: Or([] List(Tree(T)))]');
	});
	//#endregion Typen als Werte

	//#region Verzweigung
	it('als Ergebnis, das Argument unter neuem Namen', () => {
		expectSame('f = (a: Or([] Integer Text)) =>\n\ta ?\n\t\t[Integer] => 1\n\t\t(t: Text) => t\n\t\t() => 2');
	});
	it('nicht erschöpfend', () => {
		expectSame('f = (a: Integer) =>\n\ta ?\n\t\t[1] => 2\n\t\t[2] => 3');
	});
	it('jede Art von Test', () => {
		expectSame('f = (a: Or([] Integer Float Rational Text Boolean List(Integer) Date Error)) =>\n\ta ?\n\t\t[Text] => 1\n\t\t[Or([] Boolean)] => 2\n\t\t[Date] => 3\n\t\t[Or(5 6)] => 4\n\t\t() => 5');
		expectSame('f = (a: Or([kind: §a§] [kind: §b§])) =>\n\ta ?\n\t\t[[kind: §a§]] => 1\n\t\t() => 2');
		expectSame('f = (a: Or(Integer Text)) =>\n\ta ?\n\t\t[GreaterInteger(3)] => 1\n\t\t[Not(Text)] => 2\n\t\t() => 3');
		expectSame('f = (a: Or(Integer Rational Text) b: Or([x: Integer] Stream(Integer))) =>\n\tc = a ?\n\t\t[Integer] => 1\n\t\t[Rational] => 2\n\t\t() => 3\n\tb ?\n\t\t[Stream(Integer)] => c\n\t\t() => 4');
	});
	it('als Definition, verschachtelt und mit einem Argument, das kein Name ist', () => {
		expectSame('f = (a: Or([] Text) b: Boolean) =>\n\tx = a ?\n\t\t[Text] =>\n\t\t\tb ?\n\t\t\t\t[true] => 1\n\t\t\t\t() => 2\n\t\t() => 3\n\ty = b.not() ?\n\t\t[true] => x\n\t\t() => 4\n\t[x y]');
	});
	it('mitten im Ausdruck: Werte als conditional, sonst Anweisungen davor', () => {
		expectSame('f = (a: Or([] Text)) => [\n\ta ?\n\t\t[Text] => 1\n\t\t() => log(2)\n]');
		expectSame('f = (a: Or([] Text)) => [\n\tlog(1)\n\ta ?\n\t\t[Text] =>\n\t\t\tb = log(3)\n\t\t\t[b b]\n\t\t() => 2\n\tlog(4)\n]');
		expectSame('f = (a: Or([] Text)) =>\n\t_ = a ?\n\t\t[Text] =>\n\t\t\tb = 1\n\t\t\tb\n\t\t() => 2\n\t3');
	});
	it('Zweige, die denselben Namen definieren, nebeneinander in einem Ausdruck', () => {
		expectSame('f = (a: Or([] Text)) => [\n\tlog(a) ?\n\t\t(t) => [t t]\n\tlog(a) ?\n\t\t(t) => [t t]\n]');
	});
	it('ein Zweig, der nichts mehr fängt, fällt weg', () => {
		expectTolerated('f = (a: Integer) =>\n\ta ?\n\t\t[Date] => 1\n\t\t[2] => 3\n\t\t() => 2');
	});
	it('ohne billigen Test entscheidet die Laufzeit', () => {
		expectSame('f = (a: Any) =>\n\ta ?\n\t\t(b: List(Integer)) => b\n\t\t() => 2');
	});
	it('auf oberster Ebene: Werte als conditional, sonst eine Funktion', () => {
		expectSame('a = log(1)\nb = a ?\n\t[Any] => 1');
		expectLoweredJs('a: Or(Integer Text) = 1\nb = a ?\n\t[Integer] =>\n\t\tc = 1\n\t\tc\n\t() => 2', [
			'let b$branching1;',
			'const a = 1;',
			'const b = (b$branching1 = () => {',
			'	if (typeof a !== \'string\') {',
			'		const c = 1;',
			'		return c;',
			'	}',
			'	return 2;',
			'})();',
			'var $$m0 = { a, b };',
		].join('\n'));
	});
	it('ein späterer Operand von and und or mit Anweisungen', () => {
		expectSame('f = (a: Or([] Text) b: Boolean) => [\n\tb.and(\n\t\tb\n\t\ta ?\n\t\t\t[Text] =>\n\t\t\t\tc = b\n\t\t\t\tc\n\t\t\t() => true\n\t)\n\tb.or(\n\t\ta ?\n\t\t\t(t: Text) => t.equal(§a§)\n\t\t\t() => true\n\t)\n]');
	});
	//#endregion Verzweigung

	//#region Listenschleifen
	it('jede Listenfunktion', () => {
		expectSame('f = (xs: List(Integer)) => xs.exists((value) => value.equal(1))');
		expectSame('f = (xs: List(Integer)) => xs.all((value) => value.equal(1))');
		expectSame('f = (xs: List(Integer)) => xs.findFirst((value index) => index.equal(value))');
		expectSame('f = (xs: List(Integer)) => xs.filter((value) => value.equal(1))');
		expectSame('f = (xs: List(Integer)) => xs.map((value index) => [value index])');
		expectSame('f = (xs: List(Or([] Integer))) => xs.filterMap((value) => value)');
		expectSame('f = (xs: List(Integer)) => xs.aggregate(Integer 0 (accumulator value index) => add(accumulator value index))');
	});
	it('Ergebnis über jeden Ausgang', () => {
		expectSame('f = (xs: List(Integer)) =>\n\ta = xs.exists((value) => value.equal(1))\n\tb = [xs.map((value) => value) xs.all(() => true)]\n\t[a b]');
		expectSame('f = (xs: List(List(Integer))) => xs.map((value) => value.map((x = value) => x))');
	});
	it('Callback mit Verzweigung und Definition', () => {
		expectSame('f = (xs: List(Or([] Integer))) =>\n\txs.map(\n\t\t(value) =>\n\t\t\tx = value\n\t\t\tx ?\n\t\t\t\t[Empty] => 1\n\t\t\t\t() => 2\n\t)');
	});
	it('kein Callback mit Rest, zu vielen Parametern oder als eines von mehreren Argumenten', () => {
		expectSame('f = (xs: List(Integer)) => xs.map((...values) => values)');
		expectSame('f = (xs: List(Integer)) => xs.map((value index more) => value)');
		expectTolerated('f = (xs: List(Integer)) => xs.map(1 (value) => value)');
		expectTolerated('f = (xs: List(Integer)) => xs.map(...[1] (value) => value)');
	});
	it('auf oberster Ebene eine Funktion', () => {
		expectSame('x = [1 2].map((value) => value)');
	});
	it('Listenschleife nur mit Funktionsliteral ohne Typ', () => {
		expectSame('x = [1 2].map(log)');
		expectSame('f = (xs: List(Integer)) => xs.map((value: Integer) => value)');
		expectSame('f = (xs: List(Integer)) => map(xs (value) => value)');
	});
	//#endregion Listenschleifen

	//#region Endrekursion
	it('ein und mehrere Parameter', () => {
		expectSame('f = (n: Integer) :> Integer =>\n\tn ?\n\t\t[0] => 1\n\t\t() => f(n.subtract(1))');
		expectSame('f = (n: Integer _ m: Integer) :> Integer =>\n\tn ?\n\t\t[0] => m\n\t\t() => f(n.subtract(1) 2 m.add(n))');
	});
	it('nicht mit einer Closure, einem Rest oder weniger Argumenten', () => {
		expectSame('f = (n: Integer) :> Any =>\n\tn ?\n\t\t[0] => () => n\n\t\t() => f(n.subtract(1))');
		expectSame('f = (n: Integer ...rest: Or([] List(Integer))) :> Any =>\n\tn ?\n\t\t[0] => rest\n\t\t() => f(n.subtract(1))');
		expectSame('f = (n: Integer m: Or([] Integer)) :> Any =>\n\tn ?\n\t\t[0] => m\n\t\t() => f(n.subtract(1))');
	});
	it('nicht mit einer Closure in einem Literal', () => {
		expectSame('f = (n: Integer) :> Any =>\n\tn ?\n\t\t[0] => [() => n]\n\t\t() => f(n.subtract(1))');
	});
	it('nicht, wenn mit dem Ergebnis noch etwas geschieht', () => {
		expectSame('f = (n: Integer) :> Integer =>\n\tn ?\n\t\t[0] => 1\n\t\t() => f(n.subtract(1)).add(1)');
	});
	it('auch mit Listenschleife im Rumpf und mit Empfänger', () => {
		expectLoweredJs('f = (n: Integer xs: List(Integer)) :> Boolean =>\n\tfound = xs.exists((value) => value.equal(n))\n\tfound ?\n\t\t[true] => true\n\t\t() => n.f(xs)', [
			'const f = (n, xs) => {',
			'	while (true) {',
			'		let found;',
			'		found: {',
			'			const _values$0 = xs;',
			'			if (_values$0 === undefined) {',
			'				found = false;',
			'				break found;',
			'			}',
			'			for (let _index$1 = 0; _index$1 < _values$0.length; _index$1++) {',
			'				const value = _values$0[_index$1];',
			'				if (value === n) {',
			'					found = true;',
			'					break found;',
			'				}',
			'			}',
			'			found = false;',
			'		}',
			'		if (found === true) {',
			'			return true;',
			'		}',
			'		[n, xs] = [n, xs];',
			'		continue;',
			'	}',
			'};',
		].join('\n'), true);
	});
	//#endregion Endrekursion

	//#region Import
	it('Import einer Datei und einzelner Definitionen, vor dem übrigen Code', () => {
		const files = { 'b.jul': 'a = 1\nc = §x§' };
		expectSame('x = 1\nb = import(§./b.jul§)\ny = [x b/a]', files);
		expectSame('x = 1\n(a d = c) = import(§./b.jul§)\ny = [x a d]', files);
	});
	it('Import von Daten', () => {
		expectSame('x = import(§./b.json§)\ny = x', { 'b.json': '{ "a": [1, 2.5, null, true, "x"] }' });
	});
	it('Import aus TypeScript, umgewandelt wird nur, was Integer enthält', () => {
		const files = {
			'b.ts': 'export function count(value: bigint): bigint { return value; }\nexport const name = "x";',
			'c.ts': 'export default function count(value: bigint): bigint { return value; }',
		};
		expectSame('(count name) = import(§./b.ts§)\ny = [count(1) name]', files);
		expectSame('b = import(§./b.ts§)\ny = b/name', files);
		expectSame('count = import(§./c.ts§)\ny = [count]', files);
	});
	it('Import einer Datei, die nicht geladen ist', () => {
		expectLoweredJs('(a) = import(§./b.jul§)', 'const a = undefined;\nvar $$m0 = {};');
	});
	it('typisiertes JSON', () => {
		expectSame('{ "a": [1, -2.5, null, true, "x§"], "class": {} }', {}, 'main.json');
	});
	//#endregion Import

	//#region Tests
	it('test mit seiner Stelle, auch benannt', () => {
		expectSame('test(§a§ () => assert(§b§ equal(1 1)))\ntest(name = §c§ callback = () => assert(§d§ true))', {}, 'main.test.jul');
	});
	it('assert: jede Art, Zwischenwerte zu zeigen', () => {
		expectSame('f = (a: Integer) => assert(§Zeile§ a.greaterInteger(0))');
		expectSame('f = (a: Integer) => assert(§Baum§ a.add(1).greaterInteger(0).and(a.equal(2).not()))');
		expectSame('f = (a: List(Integer) b: List(Integer)) => assert(§Unterschiede§ a.equal(b))');
		expectSame('f = (a: List(Integer)) => assert(§Einträge§ a.exists((value) => value.equal(1)).and(a.all((value) => value.equal(2))))');
		expectSame('f = (a: () :> Boolean) => assert(§ohne Werte§ a())');
		expectSame('f = (a: Boolean) => assert(§selbst der Wert§ a)');
	});
	it('assert: die Meldung entsteht nur bei Bedarf, ihre Listenschleife steht in ihr', () => {
		expectSame('f = (a: List(Text)) => assert(§x (a.map((value) => value).length())§ a.equal(a))');
	});
	it('assert mitten im Rumpf und mit Verzweigung in der Bedingung', () => {
		expectSame('f = (a: Or(Integer Text)) =>\n\tassert(\n\t\t§x§\n\t\ta ?\n\t\t\t[Integer] => true\n\t\t\t[Text] => false\n\t)\n\ta');
	});
	it('Zähler: Arme und Schleifenrumpf zählen selbst, Endrekursion nur den Aufruf', () => {
		expectSame('f = (a: List(Integer)) => a.map((value) => value.add(1))');
		expectLoweredJs('f = (n: Integer) =>\n\tn ?\n\t\t[0] => n\n\t\t() => f(n.subtract(1))', [
			'const _coverageCounts = _coverageCounters(\'main.jul\', 15);',
			'const f = (n) => {',
			'	_coverageCounts[2]++;',
			'	while (true) {',
			'		if (n === 0) {',
			'			_coverageCounts[10]++;',
			'			return n;',
			'		}',
			'		_coverageCounts[14]++;',
			'		n = _subtractInteger(n, 1);',
			'		continue;',
			'	}',
			'};',
		].join('\n'), true, { coverage: true });
	});
	//#endregion Tests

	//#region Messinstrumente
	it('Kopien: Spreads und Builtins, die ihr erstes Argument kopieren', () => {
		expectLoweredJs('f = (a: [b: Integer] c: Or([] List(Integer))) => [[...a b = 1] [...c 1] a.setField(§b§ 2)]', [
			'const f = (a, c) => {',
			'	return [',
			'		{',
			'			...globalThis._julCountCopy(\'main.jul:1:dictSpread:param\', a),',
			'			\'b\': 1,',
			'		},',
			'		[',
			'			...globalThis._julCountCopy(\'main.jul:1:listSpread:param\', c) ?? [],',
			'			1,',
			'		],',
			'		setField(',
			'			globalThis._julCountCopy(\'main.jul:1:setField:param\', a),',
			'			`b`,',
			'			2,',
			'		),',
			'	];',
			'};',
		].join('\n'), true, { measurements: ['copy'] });
	});
	it('Vergleiche: nur die, für die === nicht genügt', () => {
		expectLoweredJs('f = (a: List(Integer) b: List(Integer)) => [a.equal(b) a.equal(1)]', [
			'const f = (a, b) => {',
			'	return [',
			'		equal(...globalThis._julCountComparison(\'main.jul:1\', a, b)),',
			'		a === 1,',
			'	];',
			'};',
		].join('\n'), true, { measurements: ['comparison'] });
	});
	//#endregion Messinstrumente

	//#region Falten
	it('Falten: ohne Typen kein Operator und keine Endrekursion, Selbstaufrufe laufen über _createFunction', () => {
		expectFoldedJs('f = (n) =>\n\tn ?\n\t\t[0] => n\n\t\t() => f(n.subtract(1))', [
			'let f = (n) => {',
			'	let $branch1, $branch2;',
			'	return _branch(',
		].join('\n'));
	});
	it('Falten: equal entscheidet selbst, ob das Ergebnis feststeht', () => {
		expectFoldedJs('f = (a b) => a.equal(b)', [
			'let f = (a, b) => {',
			'	return equal(',
			'		a,',
			'		b,',
			'	);',
			'};',
			'f = _createFunction(',
			'	f,',
			'	{singleNames: [',
			'		{name: \'a\'},',
			'		{name: \'b\'},',
			'	]},',
			');',
			'return f;',
		].join('\n'));
	});
	it('Falten: eine Funktion ohne Definition', () => {
		const parsed = load('[() => 1]');
		const list = parsed.checked!.expressions![0] as ParseListLiteral;
		const js = foldedFunctionLiteralToJs(getFileCheckResult(parsed), list.values[0] as ParseFunctionLiteral);
		expect(js).to.equal('let _folded$0 = () => {\n\treturn 1;\n};\n_folded$0 = _createFunction(\n\t_folded$0,\n\t{},\n);\nreturn _folded$0;');
	});
	//#endregion Falten

	//#region Fehler im Code
	it('Argument ohne Parameter, das man nicht merkt', () => {
		expectLoweredJs('g = (a) => a\nx = g(a = 1 b = §c§)', 'const g = (a) => {\n\treturn a;\n};\nconst x = g(1);\nvar $$m0 = { g, x };');
	});
	it('Argument ohne Parameter, das man merkt, läuft nach denen davor', () => {
		expectLoweredJs('g = (a) => a\nf = () => g(a = log(1) b = log(2))', [
			'const g = (a) => {',
			'	return a;',
			'};',
			'const f = () => {',
			'	const _value$0 = log(1);',
			'	const _value$1 = log(2);',
			'	return g(_value$0);',
			'};',
		].join('\n'), true);
		expectLoweredJs('g = (a) => a\nx = g(a = 1 b = log(2))', [
			'let x$fn1;',
			'const g = (a) => {',
			'	return a;',
			'};',
			'const x = (x$fn1 = () => {',
			'	const _value$0 = log(2);',
			'	return g(1);',
			'})();',
		].join('\n'), true);
	});
	it('ein Name verdeckt einen äußeren', () => {
		expectLoweredJs('f = (a: Integer) =>\n\ta ?\n\t\t[1] => 1\n\t\t() =>\n\t\t\ta = 2\n\t\t\ta', [
			'const f = (a) => {',
			'	if (a === 1) {',
			'		return 1;',
			'	}',
			'	const _a$0 = 2;',
			'	return _a$0;',
			'};',
		].join('\n'), true);
	});
	it('Name doppelt definiert', () => {
		expectLoweredJs('a = 1\na = 2', 'const a = 1;\nvar $$m0 = { a };');
	});
	it('Import an falscher Stelle', () => {
		expectTolerated('a = [import(§./b.jul§) import]');
	});
	it('Name schon vor dem Import definiert', () => {
		expectLoweredJs('(a) = import(§./b.jul§)\na = import(§./c.jul§)', 'const a = undefined;\nvar $$m0 = {};');
	});
	it('test und assert ohne eines ihrer Argumente', () => {
		expectLoweredJs('test(§a§)', 'var $$m0 = undefined;');
		expectLoweredJs('test(callback = () => [])', 'var $$m0 = undefined;');
		expectLoweredJs('assert(§a§)', 'var $$m0 = undefined;', false, { assertSource: '' });
		expectLoweredJs('assert(condition = true)', 'var $$m0 = undefined;', false, { assertSource: '' });
	});
	it('Kopien zählen nur mit bekannter Quelle', () => {
		expectLoweredJs('f = (a: Any) => setField(...a)', 'const f = (a) => {\n\treturn setField(...a ?? []);\n};', true, { measurements: ['copy'] });
		expectLoweredJs('f = () => setField()', 'const f = () => {\n\treturn setField();\n};', true, { measurements: ['copy'] });
	});
	it('Zugriff ohne Schlüssel, Definition ohne Wert, Aufruf mit ungültigen Argumenten', () => {
		expectTolerated('a = [1]\nb = a/');
		expectTolerated('a =');
		expectTolerated('(a b) =');
		expectTolerated('a = log(b: Integer)');
		expectTolerated('g = (a: Integer) => a\nx = g(...[1] a = 1)');
	});
	it('Funktion ohne Rumpf und mit Destructuring am Ende', () => {
		expectTolerated('f = (a: Integer) =>');
		expectTolerated('f = (a: [b: Integer]) =>\n\t(b) = a');
		expectTolerated('f = (a: Integer) =>\n\t_ = a');
	});
	//#endregion Fehler im Code

	it('ganze Datei: Definitionen als Exporte, anonyme Funktionen der Reihe nach', () => {
		expectLoweredJs('class = [() => 1 () => 2]\n_ = log(1)', [
			'let _class$fn1, _class$fn2;',
			'const _class = [',
			'	_class$fn1 = () => {',
			'		return 1;',
			'	},',
			'	_class$fn2 = () => {',
			'		return 2;',
			'	},',
			'];',
			'log(1);',
			'var $$m0 = { class: _class };',
		].join('\n'));
	});
});

describe('findIrProblems', () => {
	const position = { startRowIndex: 0, startColumnIndex: 0 };
	const variable: IrVariable = { name: 'a', isGenerated: false };
	const one: IrExpression = { kind: 'constant', type: builtinInteger, value: 1n };
	const variableValue: IrExpression = { kind: 'variable', type: builtinInteger, variable: variable };
	const define = (value: IrExpression): IrStatement => ({ kind: 'define', position: position, variable: variable, value: value });
	const evaluate = (value: IrExpression): IrStatement => ({ kind: 'evaluate', position: position, value: value });
	const returnStatement = (value: IrExpression): IrStatement => ({ kind: 'return', position: position, value: value });
	const createFunction = (irFunction: Partial<IrFunction>): IrExpression => ({
		kind: 'function',
		type: builtinInteger,
		function: { parameters: [], body: [returnStatement(one)], isRepeated: false, ...irFunction },
	});
	const createIf = (body: IrStatement[]): IrStatement => ({ kind: 'if', position: position, condition: one, body: body });
	const nope: IrExpression = { kind: 'builtin', type: builtinInteger, name: 'nope' };
	const expectProblems = reportAtCaller((
		statements: IrStatement[],
		problems: string[],
		exports: IrModule['exports'] = [],
		value?: IrModule['value'],
		counterIds?: IrModule['counterIds'],
	) => {
		const module: IrModule = { filePath: 'main.jul', statements: statements, exports: exports, value: value, counterIds: counterIds };
		expect(findIrProblems(module, { isBuiltin: name => Object.hasOwn(builtInSymbols, name) })).to.deep.equal(problems);
	});

	it('Verwendung vor der Definition', () => {
		expectProblems([evaluate(variableValue), define(one)], ['variable a is used before its definition']);
	});
	it('Verwendung im eigenen Wert', () => {
		expectProblems([define(variableValue)], ['variable a is used before its definition']);
	});
	it('in einer Funktion oder einem lazyType darf die Definition folgen', () => {
		expectProblems([
			evaluate(createFunction({ body: [returnStatement(variableValue)] })),
			define({ kind: 'lazyType', type: builtinInteger, name: 'a', value: variableValue }),
		], []);
	});
	it('Variable ohne Definition', () => {
		expectProblems([evaluate(variableValue)], ['variable a is not defined']);
	});
	it('gleichnamige andere Variable zählt nicht', () => {
		expectProblems([define(one), evaluate({ kind: 'variable', type: builtinInteger, variable: { name: 'a', isGenerated: false } })], ['variable a is not defined']);
	});
	it('zweimal definiert', () => {
		expectProblems([define(one), define(one)], ['variable a is defined twice']);
	});
	it('Parameter gelten nur im Rumpf', () => {
		expectProblems(
			[evaluate(createFunction({ parameters: [variable], body: [returnStatement(variableValue)] })), evaluate(variableValue)],
			['variable a is not defined']);
	});
	it('Parameter in den Laufzeittypen nur, wenn der Typ von ihm abhängt', () => {
		const createWithType = (dependencies: IrVariable[]) => createFunction({
			parameters: [variable, { name: 'b', isGenerated: false }],
			runtimeParameters: { kind: 'parameters', single: [{ name: 'b', type: variableValue, typeDependencies: dependencies }] },
		});
		expectProblems([evaluate(createWithType([variable]))], []);
		expectProblems([evaluate(createWithType([]))], ['variable a is not defined']);
	});
	it('return nur in einer Funktion, und dort auf jedem Weg', () => {
		expectProblems([returnStatement(one)], ['return outside of a function']);
		expectProblems([evaluate(createFunction({ body: [returnStatement(one), returnStatement(one)] }))], ['return is unreachable']);
		expectProblems([evaluate(createFunction({ body: [] }))], ['function does not end with return']);
		expectProblems([evaluate(createFunction({ body: [createIf([returnStatement(one)])] }))], ['function does not end with return']);
	});
	it('compute weist seine Variable auf jedem Weg zu', () => {
		const assign: IrStatement = { kind: 'assign', position: position, variable: variable, value: one };
		const leave: IrStatement = { kind: 'leave', position: position, variable: variable };
		const compute = (body: IrStatement[]): IrStatement => ({ kind: 'compute', position: position, variable: variable, body: body });
		expectProblems([compute([createIf([assign, leave]), assign]), evaluate(variableValue)], []);
		expectProblems([compute([createIf([leave]), assign])], ['compute does not always assign a']);
		expectProblems([compute([createIf([assign])])], ['compute does not always assign a']);
		expectProblems([leave], ['leave without compute of a']);
		expectProblems([compute([assign]), leave], ['leave without compute of a']);
		expectProblems([assign], ['variable a cannot be assigned']);
		expectProblems([compute([assign]), assign], ['variable a cannot be assigned']);
		expectProblems([compute([assign]), compute([assign])], ['variable a is defined twice']);
	});
	it('eine Variable gilt nur in ihrem Block', () => {
		expectProblems([createIf([define(one), evaluate(variableValue)]), evaluate(variableValue)], ['variable a is not defined']);
	});
	it('Schleife: Element, Index und next', () => {
		const list: IrVariable = { name: 'list', isGenerated: true };
		const index: IrVariable = { name: 'index', isGenerated: true };
		const createLoop = (body: IrStatement[]): IrStatement =>
			({ kind: 'forEach', position: position, list: list, element: variable, index: index, body: body });
		const defineList: IrStatement = { kind: 'define', position: position, variable: list, value: one };
		const next: IrStatement = { kind: 'next', position: position };
		const indexValue: IrExpression = { kind: 'variable', type: builtinInteger, variable: index };
		expectProblems([defineList, createLoop([evaluate(variableValue), evaluate(indexValue), createIf([next])])], []);
		expectProblems([createLoop([])], ['variable list is not defined']);
		expectProblems([defineList, createLoop([]), evaluate(variableValue)], ['variable a is not defined']);
		expectProblems([next], ['next without forEach']);
		expectProblems([defineList, createLoop([]), next], ['next without forEach']);
		expectProblems([defineList, createLoop([next, next])], ['next is unreachable']);
		const restart: IrStatement = { kind: 'restart', position: position, arguments: [] };
		expectProblems([defineList, evaluate(createFunction({ isRepeated: true, body: [createLoop([restart]), returnStatement(one)] }))], ['restart in forEach']);
	});
	it('restart passt zu den Parametern und zu isRepeated', () => {
		const restart = (args: IrExpression[]): IrStatement => ({ kind: 'restart', position: position, arguments: args });
		expectProblems([evaluate(createFunction({ parameters: [variable], isRepeated: true, body: [restart([variableValue])] }))], []);
		expectProblems([evaluate(createFunction({ parameters: [variable], isRepeated: true, body: [restart([])] }))], ['restart does not match the parameters']);
		expectProblems([evaluate(createFunction({ parameters: [variable], body: [restart([one])] }))], ['isRepeated does not match the body']);
		expectProblems([evaluate(createFunction({ isRepeated: true }))], ['isRepeated does not match the body']);
	});
	it('append und builtList nur mit listBuilder', () => {
		const append: IrStatement = { kind: 'append', position: position, builder: variable, value: one };
		const built = evaluate({ kind: 'builtList', type: builtinInteger, builder: variable });
		expectProblems([define({ kind: 'listBuilder', type: builtinInteger }), append, built], []);
		expectProblems([define(one), append, built], ['variable a is not a listBuilder', 'variable a is not a listBuilder']);
	});
	it('test nur mit einem Wert, den man wiederholen darf', () => {
		const test = (value: IrExpression): IrStatement => evaluate({ kind: 'test', type: builtinInteger, test: { kind: 'always' }, value: value });
		expectProblems([test(one)], []);
		expectProblems([test({ kind: 'list', type: builtinInteger, elements: [] })], ['test of list']);
	});
	it('unbekanntes Builtin', () => {
		expectProblems([evaluate(nope)], ['nope is not a builtin']);
	});
	it('geprüft wird jeder Teilausdruck', () => {
		const type = builtinInteger;
		const expectNested = reportAtCaller((expression: IrExpression, count: number = 1) => {
			expectProblems([evaluate(expression)], Array(count).fill('nope is not a builtin'));
		});
		expectNested({ kind: 'text', type: type, parts: ['a', nope] });
		expectNested({ kind: 'regex', type: type, sources: ['', ''], patterns: [nope] });
		expectNested({ kind: 'call', type: type, callee: nope, arguments: [nope, { kind: 'spread', value: nope }] }, 3);
		expectNested({ kind: 'or', type: type, operands: [one, nope] });
		expectNested({ kind: 'conditional', type: type, condition: nope, then: nope, else: nope }, 3);
		expectNested({ kind: 'match', type: type, arguments: nope, branches: [nope] }, 2);
		expectNested({ kind: 'unmatched', type: type, value: nope });
		expectNested({ kind: 'test', type: type, test: { kind: 'always' }, value: nope });
		expectNested({ kind: 'list', type: type, elements: [nope] });
		expectNested({ kind: 'dictionary', type: type, fields: [{ kind: 'singleField', key: 'a', value: nope }] });
		expectNested({ kind: 'dictionaryType', type: type, fields: [{ kind: 'spread', value: nope }] });
		expectNested({ kind: 'combine', type: type, values: [nope] });
		expectNested({ kind: 'field', type: type, source: nope, key: 'a' });
		expectNested({ kind: 'element', type: type, source: nope, index: 1 });
		expectNested({ kind: 'lazyType', type: type, name: 'a', value: nope });
		expectNested(createFunction({ runtimeParameters: { kind: 'collection', type: nope } }));
		expectNested(createFunction({ runtimeParameters: { kind: 'parameters', single: [], rest: { name: 'a', type: nope, typeDependencies: [] } } }));
	});
	it('geprüft wird der Wert jeder Anweisung', () => {
		const expectInBody = reportAtCaller((body: IrStatement[]) => {
			const isRepeated = body.some(({ kind }) => kind === 'restart');
			expectProblems([evaluate(createFunction({ parameters: [variable], isRepeated: isRepeated, body: body }))], ['nope is not a builtin']);
		});
		const other: IrVariable = { name: 'b', isGenerated: true };
		const assign: IrStatement = { kind: 'assign', position: position, variable: other, value: nope };
		expectInBody([{ kind: 'define', position: position, variable: other, value: nope }, returnStatement(one)]);
		expectInBody([{ kind: 'declare', position: position, variable: other, value: nope }, returnStatement(one)]);
		expectInBody([{ kind: 'destructure', position: position, value: nope, fields: [] }, returnStatement(one)]);
		expectInBody([{ kind: 'compute', position: position, variable: other, body: [assign] }, returnStatement(one)]);
		expectInBody([{ kind: 'if', position: position, condition: nope, body: [] }, returnStatement(one)]);
		expectInBody([
			{ kind: 'define', position: position, variable: other, value: { kind: 'listBuilder', type: builtinInteger } },
			{ kind: 'append', position: position, builder: other, value: nope },
			returnStatement(one),
		]);
		expectInBody([returnStatement(nope)]);
		expectInBody([{ kind: 'restart', position: position, arguments: [nope] }]);
	});
	it('Wert der Datei', () => {
		expectProblems([], ['nope is not a builtin'], [], { position: position, expression: nope });
	});
	it('Parameter doppelt', () => {
		expectProblems([evaluate(createFunction({ parameters: [variable], rest: { variable: variable, mayBeEmpty: true } }))], ['parameter is defined twice']);
	});
	it('Wert ohne Typ und Lücke', () => {
		expectProblems([evaluate({ kind: 'constant', type: undefined, value: 1n })], ['constant has no type']);
		expectProblems([evaluate({ kind: 'missing', type: undefined })], ['missing value']);
	});
	it('jeder Zähler genau einmal', () => {
		const count: IrStatement = { kind: 'count', position: position, counterId: 1 };
		const counted = evaluate(createFunction({ counterId: 2 }));
		expectProblems([count, counted], [], [], undefined, [1, 2]);
		expectProblems([count, count, counted], ['counter 1 is unknown or used twice', 'counter 2 is unknown or used twice'], [], undefined, [1]);
		expectProblems([count], ['counter 2 is not used'], [], undefined, [1, 2]);
	});
	it('Import nur auf oberster Ebene', () => {
		const importValue: IrExpression = { kind: 'import', type: builtinInteger, path: './b.jul', exportName: undefined };
		expectProblems([define(importValue)], []);
		expectProblems([evaluate(createFunction({ body: [returnStatement(importValue)] }))], ['import in a function']);
	});
	it('assert merkt sich jeden Wert genau einmal, in der Bedingung', () => {
		const record = (id: number): IrExpression => ({ kind: 'record', type: builtinInteger, id: id, value: one });
		const createAssert = (condition: IrExpression, recordedCount: number, message: IrExpression = one): IrStatement =>
			evaluate({ kind: 'assert', type: builtinEmpty, position: position, condition: condition, recordedCount: recordedCount, message: message, description: {} });
		const both: IrExpression = { kind: 'list', type: builtinInteger, elements: [record(0), { kind: 'recordIndex', type: builtinInteger, id: 1, value: one }] };
		expectProblems([createAssert(both, 2)], []);
		expectProblems([createAssert(both, 1)], ['value 1 is unknown or recorded twice']);
		expectProblems([createAssert(record(0), 2)], ['value 1 is not recorded']);
		expectProblems([createAssert(record(0), 1, record(0))], ['value 0 is unknown or recorded twice']);
		expectProblems([evaluate(record(0))], ['value 0 is unknown or recorded twice']);
		expectProblems([createAssert(nope, 0, nope)], ['nope is not a builtin', 'nope is not a builtin']);
	});
	it('test und Messinstrument', () => {
		expectProblems([
			evaluate({ kind: 'registerTest', type: builtinEmpty, position: position, name: nope, callback: nope }),
			evaluate({ kind: 'measured', type: builtinInteger, measurement: 'copy', site: 'main.jul:1', value: nope }),
		], ['nope is not a builtin', 'nope is not a builtin', 'nope is not a builtin']);
	});
	it('Export ohne Definition', () => {
		expectProblems([], ['export a is not defined'], [variable]);
	});
	it('leere Verknüpfung, unpassendes Pattern, Element 0', () => {
		expectProblems([evaluate({ kind: 'and', type: builtinInteger, operands: [] })], ['and without operands']);
		expectProblems([evaluate({ kind: 'regex', type: builtinText, sources: [], patterns: [] })], ['regex needs one source more than patterns']);
		expectProblems([evaluate({ kind: 'element', type: builtinText, source: one, index: 0 })], ['element 0 is out of range']);
	});
});

describe('hasNoEffect', () => {
	const one: IrExpression = { kind: 'constant', type: builtinInteger, value: 1n };
	const call: IrExpression = { kind: 'call', type: builtinInteger, callee: one, arguments: [] };

	it('ein Aufruf hat eine Wirkung, auch in einem Literal', () => {
		expect(hasNoEffect(one)).to.equal(true);
		expect(hasNoEffect(call)).to.equal(false);
		expect(hasNoEffect({ kind: 'match', type: builtinInteger, arguments: one, branches: [] })).to.equal(false);
		expect(hasNoEffect({ kind: 'list', type: builtinInteger, elements: [one, call] })).to.equal(false);
	});
	it('was erst später läuft, zählt nicht', () => {
		expect(hasNoEffect({ kind: 'lazyType', type: builtinInteger, name: 'a', value: call })).to.equal(true);
	});
});
