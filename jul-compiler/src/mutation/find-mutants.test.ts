import { expect } from 'chai';

import { errorInfos } from '../compiler-errors.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import { parseCode } from '../parser/parser.js';
import type { ParsedDocuments } from '../checker/checker.js';
import { forEachChild, PositionedExpression } from '../syntax-tree.js';
import { reportAtCaller } from '../test-util.js';
import { applyMutant, findMutants, Mutant, MutationKind } from './find-mutants.js';

function load(code: string) {
	const documents: ParsedDocuments = {};
	loadFile('main.jul', documents, createInMemoryHost({ 'main.jul': code }));
	return documents['main.jul']!;
}

function mutantsOf(code: string): Mutant[] {
	const parsed = load(code);
	const errors = parsed.checked!.errors.filter(error => errorInfos[error.code].severity === 'error');
	expect(errors.map(error => error.message)).to.deep.equal([]);
	return findMutants(parsed, code);
}

/** Der Quelltext nach jedem Mutanten dieser Art, in der Reihenfolge des Quelltexts */
const expectMutated = reportAtCaller((kind: MutationKind, code: string, expected: string[]) => {
	const mutated = mutantsOf(code)
		.filter(mutant => mutant.kind === kind)
		.map(mutant => applyMutant(code, mutant));
	expect(mutated).to.deep.equal(expected);
});

const expectNoMutants = reportAtCaller((code: string) => {
	expect(mutantsOf(code)).to.deep.equal([]);
});

describe('Mutanten finden', () => {
	//#region Zahl
	it('eine ganze Zahl wird um 1 größer', () => {
		expectMutated('number', 'f = (x: Integer) => x.multiply(4)', ['f = (x: Integer) => x.multiply(5)']);
	});
	it('eine negative Zahl wird um 1 größer', () => {
		expectMutated('number', 'a = -3', ['a = -2']);
	});
	it('eine Zahl jenseits der sicheren Integer bleibt genau', () => {
		expectMutated('number', 'a = 9007199254740993', ['a = 9007199254740994']);
	});
	it('die Zahl in einem Kopf wird mutiert', () => {
		expectMutated('number', 'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() => §b§', [
			'f = (x: Integer) =>\n\tx ?\n\t\t[2] => §a§\n\t\t() => §b§',
		]);
	});
	it('Zahlen in Datenliteralen und Textinterpolationen werden mutiert', () => {
		expectMutated('number', 'a = [[x = 1]]\nb = §n§(2)§', [
			'a = [[x = 2]]\nb = §n§(2)§',
			'a = [[x = 1]]\nb = §n§(3)§',
		]);
	});
	//#endregion Zahl

	//#region true und false
	it('true und false werden getauscht', () => {
		expectMutated('boolean', 'a = [true false]', ['a = [false false]', 'a = [true true]']);
	});
	it('true in einem Rumpf und als benanntes Argument', () => {
		expectMutated('boolean', 'f = (a: Boolean) => true\ng = f(a = false)', [
			'f = (a: Boolean) => false\ng = f(a = false)',
			'f = (a: Boolean) => true\ng = f(a = true)',
		]);
	});
	it('true und false im Kopf bleiben, sonst gäbe es denselben Kopf zweimal', () => {
		expectMutated('boolean', 'f = (x: Boolean) =>\n\tx ?\n\t\t[true] => 1\n\t\t[false] => 2', []);
	});
	//#endregion true und false

	//#region Builtin
	it('ein Builtin wird durch sein Gegenstück ersetzt', () => {
		expectMutated('builtin', 'f = (x: Integer) => x.add(x)', ['f = (x: Integer) => x.subtract(x)']);
	});
	it('auch als Wert übergeben', () => {
		expectMutated('builtin', 'combine = and', ['combine = or']);
	});
	it('and und or in einem Aufruf, jeder für sich', () => {
		expectMutated('builtin', 'f = (a: Boolean b: Boolean) => and(a or(a b))', [
			'f = (a: Boolean b: Boolean) => or(a or(a b))',
			'f = (a: Boolean b: Boolean) => and(a and(a b))',
		]);
	});
	it('ein Feld mit dem Namen eines Builtins bleibt', () => {
		expectMutated('builtin', 'f = (x: [add: Integer]) => x/add', []);
	});
	//#endregion Builtin

	//#region Zweig
	it('jeder Zweig, solange danach noch einer bleibt', () => {
		expectMutated('branch', 'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t[2] =>\n\t\t\t§b§\n\t\t() => §c§\n', [
			'f = (x: Integer) =>\n\tx ?\n\t\t[2] =>\n\t\t\t§b§\n\t\t() => §c§\n',
			'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() => §c§\n',
			'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t[2] =>\n\t\t\t§b§\n',
		]);
	});
	it('der letzte Zweig am Dateiende ohne Zeilenumbruch', () => {
		expectMutated('branch', 'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() => §b§', [
			'f = (x: Integer) =>\n\tx ?\n\t\t() => §b§',
			'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n',
		]);
	});
	it('der einzige Zweig vor dem Rest des Blocks: der ganze Wächter fällt weg', () => {
		expectMutated('branch', 'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t§b§\n', [
			'f = (x: Integer) =>\n\t§b§\n',
		]);
	});
	it('zwei Wächter hintereinander, jeder für sich', () => {
		expectMutated('branch', 'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\ty ?\n\t\t[1] => §b§\n\t§c§\n', [
			'f = (x: Integer y: Integer) =>\n\ty ?\n\t\t[1] => §b§\n\t§c§\n',
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t§c§\n',
		]);
	});
	it('ein Zweig, dessen Ende am Anfang der Folgezeile liegt', () => {
		// So endet ein Rumpf mit dem Rest hinter einem Wächter, wenn eine Leerzeile folgt. Sie bleibt.
		expectMutated('branch', 'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() =>\n\t\t\ty ?\n\t\t\t\t[2] => §b§\n\t\t\t§c§\n\nb = §d§\n', [
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t() =>\n\t\t\ty ?\n\t\t\t\t[2] => §b§\n\t\t\t§c§\n\nb = §d§\n',
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\nb = §d§\n',
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() =>\n\t\t\t§c§\n\nb = §d§\n',
		]);
	});
	it('ein Zweig, dessen Ende hinter der Datei liegt', () => {
		expectMutated('branch', 'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() =>\n\t\t\ty ?\n\t\t\t\t[2] => §b§\n\t\t\t§c§', [
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t() =>\n\t\t\ty ?\n\t\t\t\t[2] => §b§\n\t\t\t§c§',
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n',
			'f = (x: Integer y: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() =>\n\t\t\t§c§',
		]);
	});
	it('ein einziger Zweig ohne Rest bleibt', () => {
		expectMutated('branch', 'f = (x: Integer) =>\n\tx ?\n\t\t() => §a§\n', []);
	});
	it('der Rest des Blocks ist kein eigener Zweig', () => {
		expectMutated('branch', 'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t[2] => §b§\n\t§c§\n', [
			'f = (x: Integer) =>\n\tx ?\n\t\t[2] => §b§\n\t§c§\n',
			'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t§c§\n',
		]);
	});
	//#endregion Zweig

	//#region was nicht mutiert wird
	it('Typen einer Definition', () => {
		expectNoMutants('Level = Or(1 2 3)\nLimited = And(GreaterInteger(0) LessInteger(25))\nCard = [level: Or(1 2)]');
	});
	it('Typen an Parametern, Rückgabe und Definition', () => {
		expectNoMutants('f = (x: GreaterInteger(3)) :> GreaterInteger(3) => x\ng: (x: GreaterInteger(3)) :> GreaterInteger(2) = f');
	});
	it('eine Zahl als Typ', () => {
		expectNoMutants('f = (x: 3) :> 3 => x');
	});
	it('ein Typ als Argument', () => {
		expectNoMutants('f = (values: List(Integer) start: Or(1 2)) => values.aggregate(Or(1 2) start (accumulator) => accumulator)');
	});
	it('der Aufruf von assert', () => {
		expectNoMutants('f = (x: Integer) =>\n\tassert(§positiv§ x.greaterInteger(0))\n\tx');
	});
	it('Texte und der Pfad eines Imports', () => {
		expectNoMutants('a = §1 true add§');
	});
	it('ein Index', () => {
		expectNoMutants('f = (x: [Integer Integer]) => x/1');
	});
	//#endregion was nicht mutiert wird

	it('eine ungeprüfte Datei ist ein Fehler im Aufruf', () => {
		expect(() => findMutants(parseCode('a = 1', 'main.jul'), 'a = 1')).to.throw('needs a checked file');
	});

	//#region functionId
	it('functionId ist das innerste Funktionsliteral, auf oberster Ebene undefined', () => {
		const code = 'a = 1\nf = (values: List(Integer)) => values.map((value) => value.multiply(2))';
		const parsed = load(code);
		const callbackIds: (number | undefined)[] = [];
		const collect = (expression: PositionedExpression): undefined => {
			if (expression.type === 'functionLiteral' && expression.startRowIndex === 1 && expression.startColumnIndex > 4) {
				callbackIds.push(expression.id);
			}
			forEachChild(expression, collect);
		};
		parsed.checked!.expressions!.forEach(collect);
		expect(callbackIds).to.have.length(1);
		expect(findMutants(parsed, code).map(mutant => mutant.functionId)).to.deep.equal([undefined, callbackIds[0]]);
	});
	it('beim entfernten Zweig ist es der Zweig selbst, beim Kopf die Funktion darum', () => {
		const code = 'f = (x: Integer) =>\n\tx ?\n\t\t[1] => §a§\n\t\t() => §b§';
		const [arm, head] = mutantsOf(code).filter(mutant => mutant.startRowIndex === 2)
			.sort((a, b) => a.kind.localeCompare(b.kind));
		expect(arm!.kind).to.equal('branch');
		expect(head!.kind).to.equal('number');
		expect(arm!.functionId).to.be.greaterThan(head!.functionId!);
	});
	//#endregion functionId
});
