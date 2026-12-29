import { expect } from 'chai';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { parseCode } from '../parser/parser.js';
import { checkTypes } from '../checker/checker.js';
import { syntaxTreeToJs } from './emitter.js';
import { emitLowered } from './lowered-emitter.js';
import * as runtime from '../runtime/runtime.js';
import { _runTests, test } from '../runtime/test-runtime.js';
import { reportAtCaller, standaloneModule } from '../test-util.js';

/**
 * Die Meldung eines verletzten assert, vom JUL-Code bis zum Text: Die Tests führen den erzeugten Code aus und
 * vergleichen, was jul test meldet. Die Form des erzeugten JS prüft emitter.test.ts („Emitter assert“).
 */

/**
 * Kompiliert den Code mit checkAssertions und liefert f, direkt emittiert und über die Zwischendarstellung.
 */
function compileF(code: string, sourceCode = code): { [way in 'direct' | 'lowered']: (...args: unknown[]) => unknown; } {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	expect(parsed.checked?.errors, 'Typfehler').to.deep.equal([]);
	const expressions = parsed.checked!.expressions!;
	const options = { checkAssertions: true, sourceCode: sourceCode };
	const runtimeNames = Object.keys(runtime);
	const evaluateF = (js: string): (...args: unknown[]) => unknown =>
		new Function(...runtimeNames, js + '\nreturn $$m0.f;')(...runtimeNames.map(name => (runtime as { [name: string]: unknown; })[name]));
	return {
		direct: evaluateF(syntaxTreeToJs(parsed.checkResult!, expressions, standaloneModule, 'dummy.jul', options)),
		lowered: evaluateF(emitLowered(parsed.checkResult!, expressions, standaloneModule, options).js),
	};
}

/** Was jul test für einen Test meldet, der f aufruft. undefined, wenn er besteht. */
function getFailure(code: string, args: unknown[]): string | undefined {
	const { direct, lowered } = compileF(code);
	const failures: (string | undefined)[] = [];
	test('direkt', () => direct(...args));
	test('über die Zwischendarstellung', () => lowered(...args));
	_runTests(result => {
		failures.push(result.failure);
	});
	const [directFailure, loweredFailure] = failures;
	expect(failures).to.have.length(2);
	expect(loweredFailure).to.equal(directFailure);
	return directFailure;
}

const expectFailure = reportAtCaller((code: string, args: unknown[], failure: string) => {
	expect(getFailure(code, args)).to.equal(failure);
});

describe('Meldung eines assert: eine Zeile', () => {
	it('Aufruf mit Werten und Literalen', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§gleich§ x.equal(4))`, [3], 'assert failed: gleich: equal(3 4) returned false');
	});
	it('ein Aufruf mit Literalen als Argument zählt als Wert', () => {
		expectFailure(`f = (getSum: (a: Integer b: Integer) :> Integer) =>
	assert(§Summe§ getSum(1 2).equal(4))`, [(a: number, b: number) => a + b], 'assert failed: Summe: equal(3 4) returned false');
	});
	it('ein Pfad ist ein Wert', () => {
		expectFailure(`f = (card: [stats: [atk: Integer]]) =>
	assert(§atk§ equal(card/stats/atk 4))`, [{ stats: { atk: 3 } }], 'assert failed: atk: equal(3 4) returned false');
	});
	it('benannte Argumente', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§gleich§ equal(first = x second = 4))`, [3], 'assert failed: gleich: equal(first = 3 second = 4) returned false');
	});
	it('ein Callback steht als Quelltext da', () => {
		expectFailure(`f = (xs: List(Integer)) =>
	assert(§enthält 9§ xs.exists((value) => value.equal(9)))`, [[1, 2]], 'assert failed: enthält 9: exists([1 2] (value) => value.equal(9)) returned false');
	});
	it('not mit einem Namen', () => {
		expectFailure(`f = (a: Boolean) =>
	assert(§m§ a.not())`, [true], 'assert failed: m: not(true) returned false');
	});
	it('and mit Namen, der zweite nicht ausgewertet', () => {
		expectFailure(`f = (a: Boolean b: Boolean) =>
	assert(§m§ and(a b))`, [false, true], 'assert failed: m: and(false <not evaluated>) returned false');
	});
	it('Namen in einem Listenliteral', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§Liste§ equal([x 2] [3 4]))`, [3], 'assert failed: Liste: equal([3 2] [3 4]) returned false');
	});
	it('Bedingung ohne Aufruf: nur die Meldung', () => {
		expectFailure(`f = (a: Boolean) =>
	assert(§m§ a)`, [false], 'assert failed: m');
	});
	it('kürzt lange Werte', () => {
		expectFailure(`f = (a: Text) =>
	assert(§m§ a.equal(§b§))`, ['x'.repeat(300)], `assert failed: m: equal(§${'x'.repeat(199)}… §b§) returned false`);
	});
	it('kürzt langen Quelltext', () => {
		expectFailure(`f = (a: Text) =>
	assert(§m§ a.equal(§${'b'.repeat(300)}§))`, ['x'], `assert failed: m: equal(§x§ §${'b'.repeat(199)}…) returned false`);
	});
});

describe('Meldung eines assert: Baum', () => {
	it('not zeigt die Werte darunter', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§x ist nicht 3§ x.equal(3).not())`, [3], `assert failed: x ist nicht 3
  x.equal(3).not()  →  false
    x.equal(3)      →  true
      x             →  3`);
	});
	it('and zeigt, welcher Teil falsch ist', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§beides§ and(x.equal(3) x.equal(4)))`, [3], `assert failed: beides
  and(x.equal(3) x.equal(4))  →  false
    x.equal(3)                →  true
      x                       →  3
    x.equal(4)                →  false
      x                       →  3`);
	});
	it('and bricht früh ab, der Rest ist nicht ausgewertet', () => {
		const calls: unknown[] = [];
		const say = (value: unknown) => {
			calls.push(value);
			return value;
		};
		expectFailure(`f = (say: (value: Integer) :> Integer) =>
	assert(§beides§ and(say(1).equal(2) say(3).equal(3)))`, [say], `assert failed: beides
  and(say(1).equal(2) say(3).equal(3))  →  false
    say(1).equal(2)                     →  false
      say(1)                            →  1
    say(3).equal(3)                     →  <not evaluated>`);
		// f läuft auf beiden Wegen je einmal.
		expect(calls).to.deep.equal([1, 1]);
	});
	it('or zeigt alle Teile', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§eins davon§ or(x.equal(1) x.equal(2)))`, [3], `assert failed: eins davon
  or(x.equal(1) x.equal(2))  →  false
    x.equal(1)               →  false
      x                      →  3
    x.equal(2)               →  false
      x                      →  3`);
	});
	it('Verkettung zeigt den Weg zum Wert', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§größer§ x.add(1).add(2).greaterInteger(10))`, [3], `assert failed: größer
  x.add(1).add(2).greaterInteger(10)  →  false
    x.add(1).add(2)                   →  6
      x.add(1)                        →  4
        x                             →  3`);
	});
	it('im Callback wird nichts gezeigt', () => {
		expectFailure(`f = (xs: List(Integer)) =>
	assert(§enthält 9§ xs.map((value) => value.add(1)).exists((value) => value.equal(9)))`, [[1, 2]], `assert failed: enthält 9
  xs.map((value) => value.add(1)).exists((value) => value.equal(9))  →  false
    xs.map((value) => value.add(1))                                  →  [2 3]
      xs                                                             →  [1 2]`);
	});
	it('Teile eines Listenliterals', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§Liste§ equal([x x.add(1)] [3 5]))`, [3], `assert failed: Liste
  equal([x x.add(1)] [3 5])  →  false
    2:  4  ≠  5
    x                        →  3
    x.add(1)                 →  4
      x                      →  3`);
	});
	it('Typen werden nicht gezeigt', () => {
		expectFailure(`same = (value: Boolean T: Type) => value
f = (x: Boolean) =>
	assert(§Typ§ x.same(Boolean).not())`, [true], `assert failed: Typ
  x.same(Boolean).not()  →  false
    x.same(Boolean)      →  true
      x                  →  true`);
	});
	it('das Argument einer Verzweigung', () => {
		expectFailure(`f = (x: Or([] Integer)) =>
	assert(
		§vorhanden§
		x ?
			[Empty] => false
			() => true
	)`, [undefined], `assert failed: vorhanden
  x ? [Empty] => false () => true  →  false
    x                              →  []`);
	});
	it('lange Ausdrücke rücken die Werte der anderen nicht beliebig weit weg', () => {
		const long = 'b'.repeat(100);
		expectFailure(`f = (x: Text) =>
	assert(§m§ x.equal(§${long}§).not())`, [long], `assert failed: m
  x.equal(§${long}§).not()  →  false
    x.equal(§${long}§)  →  true
      x  →  §${long}§`);
	});
});

/** Records, deren Werte zusammen nicht in eine Zeile passen */
function createEvent(id: number, to = 'graveyard'): object {
	return { type: 'move', gameCardId: id, from: 'monsterZone', to: to };
}

const equalAnyCode = `f = (a: Any b: Any) =>
	assert(§m§ equal(a b))`;

describe('Meldung eines assert: Unterschiede bei equal', () => {
	it('kurze Werte bleiben in einer Zeile', () => {
		expectFailure(equalAnyCode, [[1, 2], [1, 3]], 'assert failed: m: equal([1 2] [1 3]) returned false');
	});
	it('nur die abweichenden Felder, mit Pfad', () => {
		expectFailure(equalAnyCode, [[createEvent(1), createEvent(2)], [createEvent(1), createEvent(3, 'banished')]], `assert failed: m: equal(a b) returned false
  2/gameCardId:  2  ≠  3
  2/to:          §graveyard§  ≠  §banished§`);
	});
	it('ein fehlendes Feld ist etwas anderes als Empty', () => {
		expectFailure(equalAnyCode, [{ ...createEvent(1), costs: undefined }, createEvent(1)], `assert failed: m: equal(a b) returned false
  costs:  []  ≠  <missing>`);
	});
	it('ein vorn fehlender Eintrag verschiebt die übrigen nicht', () => {
		const event = createEvent(1);
		const others = [createEvent(2), createEvent(3)];
		expectFailure(equalAnyCode, [others, [event, ...others]], `assert failed: m: equal(a b) returned false
  <length>:  2  ≠  3
  1:         <missing>  ≠  [from = §monsterZone§ gameCardId = 1 to = §graveyard§ type = §move§]`);
	});
	it('verschieden lange Listen mit abweichendem Eintrag', () => {
		expectFailure(equalAnyCode, [{ events: [createEvent(1), createEvent(2)] }, { events: [createEvent(3)] }], `assert failed: m: equal(a b) returned false
  events/<length>:      2  ≠  1
  events/1/gameCardId:  1  ≠  3
  events/2:             [from = §monsterZone§ gameCardId = 2 to = §graveyard§ type = §move§]  ≠  <missing>`);
	});
	it('höchstens zehn Unterschiede', () => {
		const createNumbers = (offset: number): number[] => Array.from({ length: 30 }, (_, index) => 100 + index + offset);
		const rows = Array.from({ length: 10 }, (_, index) => `  ${`${index + 1}:`.padEnd(3)}  ${100 + index}  ≠  ${150 + index}`);
		expectFailure(equalAnyCode, [createNumbers(0), createNumbers(50)], `assert failed: m: equal(a b) returned false
${rows.join('\n')}
  … and 20 more`);
	});
	it('lange Texte ab der ersten Abweichung', () => {
		const start = 'x'.repeat(300);
		expectFailure(equalAnyCode, [[start + 'a'], [start + 'b']], `assert failed: m: equal(a b) returned false
  1:  §…${'x'.repeat(20)}a§  ≠  §…${'x'.repeat(20)}b§`);
	});
	it('verschiedene Arten von Werten stehen als Ganzes da', () => {
		expectFailure(equalAnyCode, [{ long: 'x'.repeat(80), a: [1] }, { long: 'x'.repeat(80), a: { b: 1 } }], `assert failed: m: equal(a b) returned false
  a:  [1]  ≠  [b = 1]`);
	});
	it('zwei Objekte einer fremden Klasse, deren Felder den Unterschied nicht zeigen', () => {
		expectFailure(equalAnyCode, [{ long: 'x'.repeat(80), a: new Map([[1, 1]]) }, { long: 'x'.repeat(80), a: new Map([[1, 2]]) }], `assert failed: m: equal(a b) returned false
  a:  Map  ≠  Map`);
	});
	it('ein Feldname, der kein Name ist, steht als Text da', () => {
		expectFailure(equalAnyCode, [{ long: 'x'.repeat(80), 'a b': 1 }, { long: 'x'.repeat(80), 'a b': 2 }], `assert failed: m: equal(a b) returned false
  §a b§:  1  ≠  2`);
	});
	it('im Baum unter dem Aufruf, auch bei Literalen als Argument', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§m§ and(x.equal(1) equal([x.add(1) 5] [2 6])))`, [1], `assert failed: m
  and(x.equal(1) equal([x.add(1) 5] [2 6]))  →  false
    x.equal(1)                               →  true
      x                                      →  1
    equal([x.add(1) 5] [2 6])                →  false
      2:  5  ≠  6
      x.add(1)                               →  2
        x                                    →  1`);
	});
	it('kein Unterschied bei einem Aufruf, der true ergab', () => {
		expectFailure(`f = (a: Any b: Any) =>
	assert(§m§ equal(a b).not())`, [[1], [1]], `assert failed: m
  equal(a b).not()  →  false
    equal(a b)      →  true
      a             →  [1]
      b             →  [1]`);
	});
	it('benannte Argumente', () => {
		expectFailure(`f = (a: Any b: Any) =>
	assert(§m§ equal(first = a second = b))`, [createEvent(1), createEvent(2)], `assert failed: m: equal(first = a second = b) returned false
  gameCardId:  1  ≠  2`);
	});
});

const equalTextCode = `f = (a: Text b: Text) =>
	assert(§m§ a.equal(b))`;

describe('Meldung eines assert: Unterschiede bei Texten und equal', () => {
	const start = 'x'.repeat(60);
	const shownStart = '…' + 'x'.repeat(20);

	it('lange Texte ab der ersten Abweichung', () => {
		expectFailure(equalTextCode, [start + 'a', start + 'b'], `assert failed: m: a.equal(b) returned false
  §${shownStart}a§  ≠  §${shownStart}b§`);
	});
	it('auch bei zwei Texten ohne Typ', () => {
		expectFailure(equalAnyCode, [start + 'a', start + 'b'], `assert failed: m: equal(a b) returned false
  §${shownStart}a§  ≠  §${shownStart}b§`);
	});
	it('ein Text ist der Anfang des anderen', () => {
		expectFailure(equalTextCode, [start, start + 'b'], `assert failed: m: a.equal(b) returned false
  §${shownStart}§  ≠  §${shownStart}b§`);
	});
	it('ein langes Literal', () => {
		expectFailure(`f = (a: Text) =>
	assert(§m§ a.equal(§${start}b§))`, [start + 'a'], `assert failed: m: a.equal(§${start}b§) returned false
  §${shownStart}a§  ≠  §${shownStart}b§`);
	});
	it('kurze Texte bleiben in einer Zeile', () => {
		expectFailure(equalTextCode, ['a', 'b'], 'assert failed: m: equal(§a§ §b§) returned false');
	});
	it('ohne langen gemeinsamen Anfang bleibt es bei der Zeile', () => {
		expectFailure(equalTextCode, ['a' + start, 'b' + start], `assert failed: m: equal(§a${start}§ §b${start}§) returned false`);
	});
	it('ein leerer Text', () => {
		expectFailure(`f = (a: Text) =>
	assert(§m§ a.equal(§§))`, [start + start], `assert failed: m: equal(§${start}${start}§ §§) returned false`);
	});
	it('im Baum unter dem Aufruf', () => {
		expectFailure(`f = (a: Text b: Text) =>
	assert(§m§ and(a.equal(b) true))`, [start + 'a', start + 'b'], `assert failed: m
  and(a.equal(b) true)  →  false
    a.equal(b)          →  false
      §${shownStart}a§  ≠  §${shownStart}b§
      a                 →  §${start}a§
      b                 →  §${start}b§`);
	});
	it('ein Feld mit langem Text', () => {
		expectFailure(equalAnyCode, [{ a: start + 'a' }, { a: start + 'b' }], `assert failed: m: equal(a b) returned false
  a:  §${shownStart}a§  ≠  §${shownStart}b§`);
	});
	it('equal mit Kollektionen nennt die abweichenden Stellen', () => {
		expectFailure(`f = (a: Any b: Any) =>
	assert(§m§ a.equal(b))`, [createEvent(1), createEvent(2)], `assert failed: m: a.equal(b) returned false
  gameCardId:  1  ≠  2`);
	});
});

describe('Meldung eines assert: der entscheidende Eintrag bei exists und all', () => {
	it('exists mit Treffer nennt ihn', () => {
		expectFailure(`f = (xs: List(Integer)) =>
	assert(§m§ xs.exists((value) => value.equal(8)).not())`, [[7, 8, 9]], `assert failed: m
  xs.exists((value) => value.equal(8)).not()  →  false
    xs.exists((value) => value.equal(8))      →  true, entry 2: 8
      xs                                      →  [7 8 9]`);
	});
	it('exists ohne Treffer nennt keinen', () => {
		expectFailure(`f = (xs: List(Integer)) =>
	assert(§m§ xs.exists((value) => value.equal(1)))`, [[7, 8]], 'assert failed: m: exists([7 8] (value) => value.equal(1)) returned false');
	});
	it('all nennt den ersten Eintrag, der nicht passt', () => {
		expectFailure(`f = (xs: List(Integer)) =>
	assert(§m§ xs.all((value) => value.greaterInteger(5)))`, [[7, 3, 2]], 'assert failed: m: all([7 3 2] (value) => value.greaterInteger(5)) returned false, entry 2: 3');
	});
	it('all, bei dem alle passen, nennt keinen', () => {
		expectFailure(`f = (xs: List(Integer)) =>
	assert(§m§ xs.all((value) => value.greaterInteger(5)).not())`, [[7, 8]], `assert failed: m
  xs.all((value) => value.greaterInteger(5)).not()  →  false
    xs.all((value) => value.greaterInteger(5))      →  true
      xs                                            →  [7 8]`);
	});
	it('eine leere Liste hat keinen Eintrag', () => {
		expectFailure(`f = (xs: Or([] List(Integer))) =>
	assert(§m§ xs.all((value) => value.greaterInteger(5)).not())`, [undefined], `assert failed: m
  xs.all((value) => value.greaterInteger(5)).not()  →  false
    xs.all((value) => value.greaterInteger(5))      →  true
      xs                                            →  []`);
	});
	it('nicht ausgewertet: kein Eintrag', () => {
		expectFailure(`f = (a: Boolean xs: List(Integer)) =>
	assert(§m§ and(a xs.exists((value) => value.equal(8))))`, [false, [8]], `assert failed: m
  and(a xs.exists((value) => value.equal(8)))  →  false
    a                                          →  false
    xs.exists((value) => value.equal(8))       →  <not evaluated>`);
	});
	it('ein Listenliteral, benannte Argumente und der Index im Callback', () => {
		expectFailure(`f = (x: Integer) =>
	assert(§m§ exists(values = [5 x] predicate = (value index) => and(value.equal(x) index.equal(2))).not())`, [4], `assert failed: m
  exists(values = [5 x] predicate = (value index) => and(value.equal(x) index.equal(2))).not()  →  false
    exists(values = [5 x] predicate = (value index) => and(value.equal(x) index.equal(2)))  →  true, entry 2: 4
      x  →  4`);
	});
	it('eine Funktion als Wert statt eines Literals', () => {
		expectFailure(`isEight = (value: Integer) => value.equal(8)
f = (xs: List(Integer)) =>
	assert(§m§ xs.exists(isEight).not())`, [[7, 8]], `assert failed: m
  xs.exists(isEight).not()  →  false
    xs.exists(isEight)      →  true, entry 2: 8
      xs                    →  [7 8]`);
	});
	it('ein exists im Callback eines exists stört den äußeren Treffer nicht', () => {
		expectFailure(`f = (xs: List(List(Integer))) =>
	assert(§m§ xs.exists((value) => value.exists((x = value) => x.equal(8))).not())`, [[[1], [2, 3, 8], [8]]], `assert failed: m
  xs.exists((value) => value.exists((x = value) => x.equal(8))).not()  →  false
    xs.exists((value) => value.exists((x = value) => x.equal(8)))      →  true, entry 2: [2 3 8]
      xs                                                               →  [[1] [2 3 8] [8]]`);
	});
});

describe('Meldung eines assert: Ablauf', () => {
	it('ein bestandenes assert meldet nichts', () => {
		expect(getFailure(`f = (x: Integer) =>
	assert(§m§ and(x.equal(3) x.equal(4).not()))`, [3])).to.equal(undefined);
	});
	it('jeder Teil wird einmal ausgewertet', () => {
		const calls: unknown[] = [];
		const say = (value: unknown) => {
			calls.push(value);
			return value;
		};
		getFailure(`f = (say: (value: Integer) :> Integer) =>
	assert(§m§ or(say(1).equal(2) say(3).add(say(4)).equal(8)))`, [say]);
		// f läuft auf beiden Wegen je einmal.
		expect(calls).to.deep.equal([1, 3, 4, 1, 3, 4]);
	});
	it('ein assert in einer aufgerufenen Funktion stört die Werte nicht', () => {
		expectFailure(`g = (y: Integer) =>
	assert(§innen§ y.equal(4).not())
	y.add(1)
f = (x: Integer) =>
	assert(§außen§ g(x).equal(4).not())`, [3], `assert failed: außen
  g(x).equal(4).not()  →  false
    g(x).equal(4)      →  true
      g(x)             →  4
        x              →  3`);
	});
	it('ein assert in einem Callback der Bedingung hat eigene Werte', () => {
		expectFailure(`check = (y: Integer) =>
	y.equal(1)
f = (xs: List(Integer)) =>
	assert(
		§außen§
		xs.exists(
			(value) =>
				assert(§innen§ check(value).not())
				value.equal(9)
		)
	)`, [[1, 2]], `assert failed: innen
  check(value).not()  →  false
    check(value)      →  true
      value           →  1`);
	});
	it('ein geänderter Quelltext stört den Emit nicht', () => {
		const { direct, lowered } = compileF(`f = (x: Integer) =>
	assert(§m§ x.equal(4))`, '');
		expect(() => direct(3)).to.throw('assert failed: m');
		expect(() => lowered(3)).to.throw('assert failed: m');
	});
	it('ohne jul test stehen die Werte in der Exception', () => {
		const { direct, lowered } = compileF(`f = (x: Integer) =>
	assert(§x ist nicht 3§ x.equal(3).not())`);
		const failure = `assert failed: x ist nicht 3 (dummy.jul:2:2)
  x.equal(3).not()  →  false
    x.equal(3)      →  true
      x             →  3`;
		expect(() => direct(3)).to.throw(failure);
		expect(() => lowered(3)).to.throw(failure);
	});
});
