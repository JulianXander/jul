import { expect } from 'chai';

import { builtinAny, builtinInteger, builtinText, CompileTimeType, createCompileTimeAliasType, createParameterReference, createUnsealedFunctionIdentity } from '../syntax-tree.js';
import { parseCode } from '../parser/parser.js';
import { createCheckResult, getAliasSymbolType } from './check-result.js';
import { Allowance, AssumptionStack, PairCache, recordProvisionalRead, TypeCache, TypeListCache, verifyRememberedResults } from './result-cache.js';
import { getResolvedUpperBound } from './type-algebra.js';

const isSame = (first: string, second: string) => first === second;

describe('Ergebnis-Caches', () => {
	/** Wie oft compute für zwei Abfragen desselben Typs läuft: einmal, wenn das Ergebnis gemerkt wurde. */
	function countComputations(compute: () => void): number {
		let count = 0;
		const cache = new TypeCache<CompileTimeType, string>(() => {
			count++;
			compute();
			return '';
		}, isSame);
		cache.get(builtinInteger);
		cache.get(builtinInteger);
		return count;
	}

	it('ein geschlossenes Ergebnis wird gemerkt', () => {
		expect(countComputations(() => { })).to.equal(1);
	});
	it('eine getroffene Annahme macht das Ergebnis vorläufig', () => {
		const stack = new AssumptionStack<number>();
		stack.push(1);
		expect(countComputations(() => stack.assumes(pair => pair === 1))).to.equal(2);
	});
	it('eine nicht getroffene Annahme zählt nicht', () => {
		const stack = new AssumptionStack<number>();
		stack.push(1);
		expect(countComputations(() => stack.assumes(pair => pair === 2))).to.equal(1);
	});
	it('ein erschöpfter Vorrat macht das Ergebnis vorläufig', () => {
		const allowance = new Allowance(1);
		allowance.take();
		expect(countComputations(() => allowance.isExhausted())).to.equal(2);
	});
	it('ein Vorrat mit Rest zählt nicht', () => {
		const allowance = new Allowance(1);
		expect(countComputations(() => allowance.isExhausted())).to.equal(1);
	});
	it('ein zurückgegebener und ein aufgefüllter Vorrat sind nicht erschöpft', () => {
		const allowance = new Allowance(1);
		allowance.take();
		allowance.giveBack();
		expect(allowance.isExhausted()).to.equal(false);
		allowance.take();
		allowance.refill();
		expect(allowance.isExhausted()).to.equal(false);
	});
	it('ein Alias, dessen Symbol noch keinen Typ hat, macht das Ergebnis vorläufig', () => {
		const parsed = parseCode('Pending = Integer', 'pending.jul');
		const alias = createCompileTimeAliasType('Pending', parsed.syntax.symbols['Pending']!, createCheckResult(parsed));
		expect(countComputations(() => getAliasSymbolType(alias))).to.equal(2);
	});
	it('ein Parameter vor dem Siegel macht das Ergebnis vorläufig', () => {
		const reference = createParameterReference('a', 0, createUnsealedFunctionIdentity(builtinAny));
		expect(countComputations(() => getResolvedUpperBound(reference))).to.equal(2);
	});
	it('ein vorläufiges Ergebnis macht auch das umgebende vorläufig', () => {
		const inner = new TypeCache<CompileTimeType, string>(() => {
			recordProvisionalRead();
			return '';
		}, isSame);
		expect(countComputations(() => inner.get(builtinText))).to.equal(2);
	});
	it('ein symmetrisches Paar gilt in beide Richtungen, ein gerichtetes nicht', () => {
		const name = (first: CompileTimeType, second: CompileTimeType) => `${first.julType} ${second.julType}`;
		const symmetric = new PairCache<string>(true, name, () => true);
		const directed = new PairCache<string>(false, name, isSame);
		expect(symmetric.get(builtinInteger, builtinText)).to.equal('integer text');
		expect(symmetric.get(builtinText, builtinInteger)).to.equal('integer text');
		expect(directed.get(builtinInteger, builtinText)).to.equal('integer text');
		expect(directed.get(builtinText, builtinInteger)).to.equal('text integer');
	});
	it('eine Liste wird nach Inhalt und Reihenfolge gemerkt', () => {
		let count = 0;
		const cache = new TypeListCache<string>(types => {
			count++;
			return types.map(type => type.julType).join(' ');
		}, isSame);
		expect(cache.get([builtinInteger, builtinText])).to.equal('integer text');
		expect(cache.get([builtinInteger, builtinText])).to.equal('integer text');
		expect(cache.get([builtinText, builtinInteger])).to.equal('text integer');
		expect(count).to.equal(2);
	});
	it('die Prüfung meldet ein gemerktes Ergebnis, das neu berechnet anders ausfällt', () => {
		let state = 'vorher';
		const cache = new TypeCache<CompileTimeType, string>(() => state, isSame);
		cache.get(builtinInteger);
		state = 'nachher';
		expect(() => verifyRememberedResults(value => typeof value === 'string' ? value : 'Typ'))
			.to.throw('Vorläufiges Ergebnis gemerkt für Typ: vorher, neu berechnet nachher');
	});
});
