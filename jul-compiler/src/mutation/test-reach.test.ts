import { expect } from 'chai';

import { _coverageCounters, _runTests, _takeCoverageCounters, test, TestResult } from '../runtime/test-runtime.js';
import { getReachingTests, measureTestReach, TestReach } from './test-reach.js';

describe('getReachingTests', () => {
	/** Funktion 1 läuft beim Laden, in Test a und b, 2 nur in a, 3 nur in b, 4 nie. */
	const measure = (report: (result: TestResult) => void = () => { }): TestReach => {
		const counters = _coverageCounters('a.jul', 5);
		_coverageCounters('b.jul', 2);
		const call = (functionId: number) => {
			counters[functionId]!++;
		};
		call(1);
		test('a', () => {
			call(1);
			call(2);
			call(2);
		});
		test('b', () => {
			call(1);
			call(3);
			throw new Error('kaputt');
		});
		return measureTestReach({ _runTests: _runTests, _takeCoverageCounters: _takeCoverageCounters }, report, {});
	};
	const getNames = (filePath: string, functionId: number | undefined): string[] =>
		getReachingTests(measure(), filePath, functionId).map(({ name }) => name);

	it('nur der Test, der die Funktion aufruft', () => {
		expect(getNames('a.jul', 2)).to.deep.equal(['a']);
	});
	it('auch ein fehlschlagender Test, ohne die Funktionen des Tests davor', () => {
		expect(getNames('a.jul', 3)).to.deep.equal(['b']);
	});
	it('nie aufgerufen: kein Test', () => {
		expect(getNames('a.jul', 4)).to.deep.equal([]);
	});
	it('beim Laden aufgerufen: alle Tests', () => {
		expect(getNames('a.jul', 1)).to.deep.equal(['a', 'b']);
	});
	it('oberste Ebene: alle Tests, auch wenn keiner etwas aus der Datei aufruft', () => {
		expect(getNames('b.jul', undefined)).to.deep.equal(['a', 'b']);
	});
	it('nie geladene Datei: kein Test, auch nicht für die oberste Ebene', () => {
		expect(getNames('c.jul', undefined)).to.deep.equal([]);
	});
	it('meldet jedes Ergebnis weiter', () => {
		const failures: (string | undefined)[] = [];
		measure(result => failures.push(result.failure));
		expect(failures).to.deep.equal([undefined, 'threw Error: kaputt']);
	});
});
