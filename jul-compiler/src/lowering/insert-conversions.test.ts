import { expect } from 'chai';

import { findLoweringProblems } from '../../scripts/emitted-js/lowering-check.js';
import { getFileCheckResult } from '../checker/check-result.js';
import { getErasedType, typeToString } from '../checker/type-algebra.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import type { CompileTimeType } from '../syntax-tree.js';
import { getCheckErrors, reportAtCaller } from '../test-util.js';
import { insertConversions } from './insert-conversions.js';
import type { IrExpression } from './ir.js';
import { lowerModule } from './lower.js';

/** Die Typwechsel der Datei als „vorher -> nachher“, in der Reihenfolge der Darstellung, der äußere vor dem inneren */
const expectConversions = reportAtCaller((code: string, conversions: string[], filePath: string = 'main.jul') => {
	const parsed = loadFile(filePath, {}, createInMemoryHost({ [filePath]: code }), code);
	expect(getCheckErrors(parsed).map(error => error.message)).to.deep.equal([]);
	expect(findLoweringProblems(parsed, code)).to.deep.equal([]);
	const found: string[] = [];
	const visit = (node: unknown): void => {
		if (typeof node !== 'object' || node === null) {
			return;
		}
		if ('kind' in node && node.kind === 'convert') {
			const { type, value } = node as Extract<IrExpression, { kind: 'convert'; }>;
			found.push(`${toText(value.type!)} -> ${toText(type!)}`);
		}
		Object.entries(node)
			// Typen, Variablen und Stellen im JUL-Code sind keine Teile des Baums.
			.filter(([name]) => !['type', 'position', 'variable', 'list', 'element', 'index', 'builder', 'runtimeParameters', 'parameters'].includes(name))
			.forEach(([, child]) => visit(child));
	};
	visit(insertConversions(lowerModule(getFileCheckResult(parsed), parsed.checked!.expressions!, {})).statements);
	expect(found).to.deep.equal(conversions);
});

function toText(type: CompileTimeType): string {
	return typeToString(getErasedType(type), 0, 9);
}

describe('insertConversions', () => {
	it('Definition mit Typ', () => {
		expectConversions('a: Integer = 1\nb = a', ['1 -> Integer']);
	});
	it('findFirst, das laut Checker immer trifft: Der Weg ohne Fund liefert trotzdem Empty', () => {
		expectConversions('a = findFirst([§a§ §b§] (value) => true)', ['Empty -> §a§', 'Or(§a§ §b§) -> §a§', 'Empty -> §a§']);
	});
	it('ohne anderen Typ kein Wechsel', () => {
		expectConversions('f = (a: Integer) :> Integer => a\ng = (b: Integer) => f(b)', []);
	});
	it('ein Record aus Parametern hat den Typ ihrer Schranken', () => {
		expectConversions('f = (a: Integer) :> [x: Integer] =>\n	b = [x = a]\n	b', []);
	});
	it('Argument und Rückgabe', () => {
		expectConversions('f = (a: Or(Integer Text)) :> Or(Integer Text) => a\ng = (b: Integer) => f(b)', ['Integer -> Or(Integer Text)']);
		expectConversions('f = (a: Integer) :> Or(Integer Text) => a', ['Integer -> Or(Integer Text)']);
	});
	it('ausgelassenes benanntes Argument ist Empty', () => {
		expectConversions('f = (a: Or([] Integer) b: Integer) => b\ng = (c: Integer) => f(b = c)', ['Empty -> Or(Empty Integer)']);
	});
	it('ein überzähliges Argument behält seinen Typ', () => {
		expectConversions('f = () => 1\ng = (h: (a: Integer) :> Integer) => h(1)', ['1 -> Integer']);
	});
	it('generische Funktion: Das Ergebnis ist im Aufruf genauer als in der Signatur', () => {
		expectConversions('f = (a: Any) => a\ng = (b: Integer) => f(b)', ['Any -> Integer', 'Integer -> Any']);
	});
	it('Builtin behält die Typen des Aufrufs', () => {
		expectConversions('f = (a: Integer b: Integer) => a.add(b)\ng = (a: Integer) => a.equal(1)', []);
	});
	it('eingeengter Zweig', () => {
		expectConversions([
			'f = (a: Or(Integer Text)) :> Integer =>',
			'	a ?',
			'		[Text] => 0',
			'		[Integer] => a',
		].join('\n'), ['0 -> Integer', 'Or(Integer Text) -> Integer']);
	});
	it('ein Literal entsteht im Typ seiner Stelle, nur seine Teile wechseln', () => {
		expectConversions('a: List(Integer) = [1 2]', ['1 -> Integer', '2 -> Integer']);
		expectConversions('f = (a: Integer) :> [x: Or(Integer Text)] => [x = a]', ['Integer -> Or(Integer Text)']);
	});
	it('ein Literal in einer Union entsteht in ihrem passenden Glied', () => {
		expectConversions(
			'T = Or([kind: §a§ x: Integer] [kind: §b§ x: Text])\nf = (x: Integer) :> T => [kind = §a§ x = x]',
			['[\n  kind: §a§\n  x: Integer\n] -> T']);
	});
	it('ein Tupel in einer Union entsteht im Glied mit derselben Länge', () => {
		expectConversions('T = Or([Or(Integer Text)] [Text Integer])\nf = (x: Integer) :> T => [x]', ['[Or(Integer Text)] -> T', 'Integer -> Or(Integer Text)']);
	});
	it('ein Tupel mit Spread wechselt als Ganzes, seine Länge steht erst danach fest', () => {
		expectConversions(
			'f = (pair: [Integer Text] x: Integer) :> [Or(Integer Text) Text Integer] => [...pair x]',
			['[Integer Text Integer] -> [Or(Integer Text) Text Integer]']);
	});
	it('ein Literal entsteht als Dictionary', () => {
		expectConversions('f = (x: Integer) :> Dictionary(Or(Integer Text)) => [a = x]', ['Integer -> Or(Integer Text)']);
	});
	it('ein Record entsteht auch ohne sein optionales Feld im Typ der Stelle', () => {
		expectConversions('f = (x: Integer) :> [a: Or(Integer Text) b?: Text] => [a = x]', ['Integer -> Or(Integer Text)']);
	});
	it('ein Record in einer Union entsteht im Glied, dessen Pflichtfelder er hat', () => {
		expectConversions(
			'T = Or([a: Or(Integer Text)] [a: Or(Integer Text) b: Text])\nf = (x: Integer) :> T => [a = x]',
			['[a: Or(Integer Text)] -> T', 'Integer -> Or(Integer Text)']);
	});
	it('ein Record mit Spread: Ein Feld dahinter hat den Typ der Stelle, eines davor kann überschrieben werden', () => {
		expectConversions(
			'f = (old: [a: Integer b: Integer] x: Integer) :> [a: Integer b: Or(Integer Text)] => [...old b = x]',
			['Integer -> Or(Integer Text)']);
		expectConversions(
			'f = (old: [a: Integer b: Integer] x: Integer) :> [a: Integer b: Or(Integer Text)] => [b = x ...old]',
			[]);
	});
	it('Argumente hinter einem Spread: Im Rest steht ihr Typ fest, davor ist ihre Position offen', () => {
		expectConversions(
			'f = (a: Integer ...rest: List(Or(Integer Text))) => a\ng = (numbers: [Integer] x: Integer) => f(x ...numbers x)',
			['Integer -> Or(Integer Text)']);
		expectConversions(
			'f = (a: Integer ...rest: List(Or(Integer Text))) => a\ng = (numbers: [Integer] x: Integer) => f(...numbers x)',
			[]);
	});
	it('ein Wert vom Typ Never passt an jede Stelle', () => {
		expectConversions('f = () :> Integer => crash(§unmöglich§)', []);
	});
	it('eine fertige Liste wechselt als Ganzes', () => {
		expectConversions('f = (a: List(Integer)) :> List(Or(Integer Text)) => a', ['List(Integer) -> List(Or(Integer Text))']);
	});
	it('ein Callback mit weniger Parametern', () => {
		expectConversions(
			'f = (callback: (a: Integer b: Integer) :> Integer) => callback(1 2)\nx = (g: (a: Integer) :> Integer) => f(g)',
			['1 -> Integer', '2 -> Integer', '[Integer] :> Integer -> [Integer Integer] :> Integer']);
	});
	it('Listenschleife: Die Elemente kommen in den Typ, den der Aufruf hat', () => {
		expectConversions('f = (a: Or([] List(Integer))) => a.map((value) => value)', ['Empty -> Or(Empty List(Integer))']);
		expectConversions('f = (a: Or([] List(Or([] Integer)))) => a.filterMap((value) => value)', ['Empty -> Or(Empty List(Integer))', 'Or(Empty Integer) -> Integer']);
	});
	it('Endrekursion', () => {
		expectConversions([
			'count = (rest: Integer found: Or([] Integer)) :> Integer =>',
			'	rest ?',
			'		[0] => 0',
			'		[Any] => count(rest.subtract(1) rest)',
		].join('\n'), ['0 -> Integer', 'Integer -> And(Integer Not(0))', 'Integer -> Or(Empty Integer)']);
	});
	it('Eine eingeengte Variable geht unverändert an eine Stelle, die ihren eigenen Typ verlangt', () => {
		expectConversions([
			'g = (a: Or([] Integer)) :> Integer => 0',
			'f = (a: Or([] Integer)) :> Integer =>',
			'	a ?',
			'		[Empty] => 0',
			'		[Any] => g(a)',
		].join('\n'), ['0 -> Integer', '0 -> Integer']);
	});
	it('Zwei Namen für denselben Record sind derselbe Typ', () => {
		expectConversions([
			'First = [x: Integer]',
			'Second = [x: Integer]',
			'g = (a: Second) :> Integer => a/x',
			'f = (a: First) :> Integer => g(a)',
		].join('\n'), []);
	});
	it('Zugriff nach einer Einengung: Nur das gelesene Feld wechselt den Typ, nicht der ganze Record', () => {
		expectConversions([
			'f = (a: [x: Or([] Integer)]) :> Integer =>',
			'	a/x ?',
			'		[Empty] => 0',
			'		[Any] => a/x',
		].join('\n'), ['0 -> Integer', 'Or(Empty Integer) -> Integer']);
	});
	it('Ein Literal, das zu keinem Glied derselben Form gehört, behält seine Elemente', () => {
		expectConversions([
			'f = (a: List([Integer Integer]) b: Integer) =>',
			'	b ?',
			'		[0] => a',
			'		() => [4 ...a/2]',
		].join('\n'), ['List([Integer Integer]) -> Or(List([Integer Integer]) [4] [4 Integer Integer])', 'Or([4] [4 Integer Integer]) -> Or(List([Integer Integer]) [4] [4 Integer Integer])']);
	});
	it('Einstellungen von testProperty', () => {
		const f = 'f = (a: Or([] PositiveInteger)) :> PositiveInteger => 1\n';
		expectConversions(f + 'testProperty(§a§ (b: Integer) => [] [cases = f(2)])', ['1 -> PositiveInteger', 'PositiveInteger -> 1', '2 -> Or(Empty PositiveInteger)'], 'main.test.jul');
		expectConversions(f + 'testProperty(§a§ (b: Integer) => [])', ['1 -> PositiveInteger'], 'main.test.jul');
	});
});
