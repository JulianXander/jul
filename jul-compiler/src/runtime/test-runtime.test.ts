import { expect } from 'chai';
import { resolve } from 'path';
import { pathToFileURL } from 'url';
import * as runtime from './runtime.js';
import { _assert, _isOfType, _lazyType, _optionalField, RuntimeType } from './runtime.js';
import { _catchLoadFailure, _createRandom, _createValueGenerator, _getLoadFailure, _runTests, _shrinkValue, test, testProperty, TestLocation, TestResult, TestRunOptions } from './test-runtime.js';
import { createPropertyCheck, createRandomPrimitives, reportAtCaller } from '../test-util.js';

/**
 * Registriert über register und prüft die gemeldeten Ergebnisse von _runTests samt Zählung.
 * Für jedes Ergebnis steht die Fehlschlagsmeldung, bei einem bestandenen Test undefined.
 */
const expectTestRun = reportAtCaller((
	register: () => void,
	failures: (string | undefined)[],
	failedCount: number,
) => {
	register();
	const results: TestResult[] = [];
	const counts = _runTests(result => results.push(result));
	expect(results.map(result => result.failure)).to.deep.equal(failures);
	expect(counts).to.deep.equal({ testCount: failures.length, failedCount: failedCount, skippedCount: 0 });
});

/**
 * Registriert über register, führt nur die Tests mit einem der filterNames aus und prüft die Namen
 * der gemeldeten Ergebnisse samt Zahl der übersprungenen.
 */
const expectFilteredRun = reportAtCaller((
	register: () => void,
	filterNames: string[],
	names: string[],
	skippedCount: number,
) => {
	register();
	const results: TestResult[] = [];
	const counts = _runTests(result => results.push(result), { isSelected: test => filterNames.includes(test.name) });
	expect(results.map(result => result.name)).to.deep.equal(names);
	expect(counts).to.deep.equal({ testCount: names.length, failedCount: 0, skippedCount: skippedCount });
});

/**
 * Registriert über register und prüft die Stelle der Exception des einzigen Tests.
 */
const expectFailureLocation = reportAtCaller((
	register: () => void,
	failureLocation: TestLocation | undefined,
) => {
	register();
	const results: TestResult[] = [];
	_runTests(result => results.push(result));
	expect(results.map(result => result.failureLocation)).to.deep.equal([failureLocation]);
});

const expectStack = reportAtCaller((callback: () => unknown, stack: string | undefined) => {
	test('a', callback, location);
	const results: TestResult[] = [];
	_runTests(result => results.push(result));
	expect(results.map(result => result.stack)).to.deep.equal([stack]);
});

const location = { file: 'a.test.jul', row: 3, column: 1 };

describe('_runTests', () => {
	it('passes-without-violation', () => {
		expectTestRun(
			() => test('a', () => undefined, location),
			[undefined],
			0);
	});
	it('stopAfterFailure: der erste rote Test ist der letzte', () => {
		test('a', () => undefined, location);
		test('b', () => { throw new Error('kaputt'); }, location);
		test('c', () => undefined, location);
		const names: string[] = [];
		const counts = _runTests(result => names.push(result.name), { stopAfterFailure: true });
		expect(names).to.deep.equal(['a', 'b']);
		expect(counts).to.deep.equal({ testCount: 2, failedCount: 1, skippedCount: 1 });
	});
	// Geprüft wird nur mit assert, der Rückgabewert zählt nicht.
	it('ignores-return-value', () => {
		expectTestRun(
			() => test('a', () => false, location),
			[undefined],
			0);
	});
	it('reports-exception-and-continues', () => {
		expectTestRun(
			() => {
				test('a', () => { throw new Error('kaputt'); }, location);
				test('b', () => undefined, location);
			},
			['threw Error: kaputt', undefined],
			1);
	});
	// Mit Source Maps steht die .jul-Stelle im Stack. Frames davor (Runtime) zählen nicht.
	// Die Stelle steht da wie im Stack, relativ zum Arbeitsverzeichnis macht sie erst die CLI.
	it('reports-jul-location-of-exception', () => {
		const error = new Error('kaputt');
		error.stack = [
			'Error: kaputt',
			`    at _callFunction (${pathToFileURL(resolve('out/runtime.js')).href}:10:5)`,
			`    at fibonacci (${pathToFileURL(resolve('src/fibonacci.jul')).href}:4:3)`,
			`    at test (${pathToFileURL(resolve('fibonacci.test.jul')).href}:2:1)`,
		].join('\n');
		expectFailureLocation(
			() => test('a', () => { throw error; }, location),
			{ file: pathToFileURL(resolve('src/fibonacci.jul')).href, row: 4, column: 3 });
	});
	it('reports-jul-location-of-exception-with-windows-path', () => {
		const error = new Error('kaputt');
		error.stack = `Error: kaputt\n    at fibonacci (${resolve('fibonacci.jul')}:4:3)`;
		expectFailureLocation(
			() => test('a', () => { throw error; }, location),
			{ file: resolve('fibonacci.jul'), row: 4, column: 3 });
	});
	// Die Stelle steht nicht mehr in der Meldung, die setzt erst die Ausgabe zusammen.
	it('keeps-failure-text-without-location', () => {
		const error = new Error('kaputt');
		error.stack = `Error: kaputt
    at fibonacci (${resolve('fibonacci.jul')}:4:3)`;
		expectTestRun(
			() => test('a', () => { throw error; }, location),
			['threw Error: kaputt'],
			1);
	});
	// Eine .jul-Stelle in der Meldung selbst ist kein Frame.
	it('ignores-jul-location-in-message', () => {
		const error = new Error('a.jul:1:1');
		error.stack = 'Error: a.jul:1:1\n    at f (C:\\x\\runtime.js:1:1)';
		expectFailureLocation(
			() => test('a', () => { throw error; }, location),
			undefined);
	});
	it('reports-location-from-given-locator', () => {
		const error = new Error('kaputt');
		test('a', () => { throw error; }, location);
		const results: TestResult[] = [];
		_runTests(
			result => results.push(result),
			{ getErrorLocation: thrown => thrown === error ? { file: 'b.jul', row: 2, column: 5 } : undefined });
		expect(results.map(result => result.failureLocation)).to.deep.equal([{ file: 'b.jul', row: 2, column: 5 }]);
	});
	it('reports-name-and-location', () => {
		test('a', () => { throw new Error('kaputt'); }, location);
		const results: TestResult[] = [];
		_runTests(result => results.push(result));
		expect(results.map(({ durationMs, stack, ...result }) => result)).to.deep.equal([{ name: 'a', location: location, failure: 'threw Error: kaputt', failureKind: 'threw' }]);
	});
	it('liefert den Stacktrace einer Exception ohne ihre Meldung', () => {
		const error = new Error('erste Zeile\nzweite Zeile');
		error.stack = 'Error: erste Zeile\nzweite Zeile\n    at f (b.jul:4:3)\n    at g (a.test.jul:2:1)';
		expectStack(() => { throw error; }, '    at f (b.jul:4:3)\n    at g (a.test.jul:2:1)');
	});
	it('liefert den Stacktrace eines verletzten assert, auch wenn JS-Code die Exception abfängt', () => {
		test('a', () => {
			try {
				_assert(() => false, () => ({ message: 'm' }), 'b.jul', 4, 2);
			}
			catch { /* abgefangen */ }
		}, location);
		const results: TestResult[] = [];
		_runTests(result => results.push(result));
		expect(results[0]!.failureKind).to.equal('assert');
		expect(results[0]!.stack).to.match(/^    at _assert /);
	});
	it('ohne Stacktrace, wenn etwas anderes als ein Error geworfen wurde', () => {
		expectStack(() => { throw 'kaputt'; }, undefined);
	});
	it('ohne Stacktrace bei einem bestandenen Test', () => {
		expectStack(() => undefined, undefined);
	});
	it('reports-duration', () => {
		test('a', () => undefined, location);
		const results: TestResult[] = [];
		_runTests(result => results.push(result));
		expect(results[0]!.durationMs).to.be.a('number').and.at.least(0);
	});
	// Das Register wird geleert, ein zweiter Lauf wiederholt nichts.
	it('runs-each-test-once', () => {
		test('a', () => undefined, location);
		_runTests(() => { });
		expectTestRun(() => { }, [], 0);
	});
	it('runs-only-tests-with-name', () => {
		expectFilteredRun(
			() => {
				test('a', () => undefined, location);
				test('b', () => undefined, location);
			},
			['b'],
			['b'],
			1);
	});
	it('runs-tests-with-any-of-the-names', () => {
		expectFilteredRun(
			() => {
				test('a', () => undefined, location);
				test('b', () => undefined, location);
				test('c', () => undefined, location);
			},
			['a', 'c'],
			['a', 'c'],
			1);
	});
	// In verschiedenen Dateien dürfen Namen gleich sein, ausgeführt werden dann alle gleichnamigen.
	it('runs-all-tests-with-same-name', () => {
		expectFilteredRun(
			() => {
				test('a', () => undefined, location);
				test('b', () => undefined, location);
				test('a', () => undefined, location);
			},
			['a'],
			['a', 'a'],
			1);
	});
	// Kein Teilstring-Treffer: 'a' wählt 'ab' nicht aus.
	it('matches-name-exactly', () => {
		expectFilteredRun(
			() => test('ab', () => undefined, location),
			['a'],
			[],
			1);
	});
	// Das Register wird auch ohne Treffer geleert.
	it('clears-skipped-tests', () => {
		test('a', () => undefined, location);
		_runTests(() => { }, { isSelected: test => test.name === 'b' });
		expectTestRun(() => { }, [], 0);
	});
});

describe('_runTests mit assert', () => {
	const failingCall = () => _assert(record => record(0, 1n) === 2n, () => ({ message: 'Werte gleich', line: ['equal(', 0, ' 2)'] }), 'b.jul', 4, 2);
	/** Ein Bruch, dessen Meldung den Wert zeigt */
	const failWith = (value: unknown) => _assert(record => record(0, value) === record, () => ({ message: 'm', line: ['f(', 0, ')'] }), 'b.jul', 1, 1);
	it('meldet die Meldung und die Zwischenwerte', () => {
		expectTestRun(
			() => test('a', () => { failingCall(); }, location),
			['assert failed: Werte gleich: equal(1 2) returned false'],
			1);
	});
	it('ohne Zwischenwerte nur die Meldung', () => {
		expectTestRun(
			() => test('a', () => _assert(() => false, () => ({ message: 'kaputt' }), 'b.jul', 4, 2), location),
			['assert failed: kaputt'],
			1);
	});
	it('meldet die Stelle des assert', () => {
		expectFailureLocation(
			() => test('a', () => { failingCall(); }, location),
			{ file: 'b.jul', row: 4, column: 2 });
	});
	it('ein abgefangener Bruch lässt den Test trotzdem fehlschlagen', () => {
		expectTestRun(
			() => test('a', () => {
				try {
					failingCall();
				}
				catch {
				}
			}, location),
			['assert failed: Werte gleich: equal(1 2) returned false'],
			1);
	});
	it('der nächste Test startet ohne den Bruch', () => {
		expectTestRun(
			() => {
				test('a', () => { failingCall(); }, location);
				test('b', () => undefined, location);
			},
			['assert failed: Werte gleich: equal(1 2) returned false', undefined],
			1);
	});
	// Ein Bruch beim Laden der Module gehört zu keinem Test.
	it('ein Bruch vor dem Lauf zählt nicht für den ersten Test', () => {
		expect(failingCall).to.throw();
		expectTestRun(
			() => test('a', () => undefined, location),
			[undefined],
			0);
	});
	it('kürzt lange Argumente', () => {
		const value = { text: 'x'.repeat(300) };
		expectTestRun(
			() => test('a', () => { failWith(value); }, location),
			[`assert failed: m: f([text = §${'x'.repeat(191)}…) returned false`],
			1);
	});
	// Kleine Integer sind zur Laufzeit number, wie Floats.
	it('zeigt eine ganzzahlige number als Integer', () => {
		expectTestRun(
			() => test('a', () => { failWith(4); }, location),
			['assert failed: m: f(4) returned false'],
			1);
	});
	it('zeigt eine gebrochene number als Float', () => {
		expectTestRun(
			() => test('a', () => { failWith(1.5); }, location),
			['assert failed: m: f(1.5f) returned false'],
			1);
	});
	it('zeigt Kollektionen in JUL-Schreibweise', () => {
		expectTestRun(
			() => test('a', () => { failWith([1n, 'x', { b: 2n }]); }, location),
			['assert failed: m: f([1 §x§ [b = 2]]) returned false'],
			1);
	});
});

/** Ein Callback von testProperty, wie ihn der Emitter erzeugt */
const createCallback = (types: { [name: string]: RuntimeType | undefined; }, callback: (...args: any[]) => unknown): Function =>
	runtime._createFunction(callback, {
		singleNames: Object.entries(types).map(([name, type]) => type === undefined ? { name } : { name, type }),
	});

const assertAt = (condition: boolean, row: number): void =>
	_assert(() => condition, () => ({ message: `Zeile ${row}` }), 'a.jul', row, 1);

describe('_runTests mit testProperty', () => {
	type Settings = Parameters<typeof testProperty>[2];
	const { Integer, List, And, Any, _Text } = runtime;
	const run = (callback: Function, settings?: Settings, name = 'a', testLocation = location, options?: TestRunOptions): TestResult => {
		testProperty(name, callback, settings, testLocation);
		const results: TestResult[] = [];
		_runTests(result => results.push(result), options);
		expect(results).to.have.length(1);
		return results[0]!;
	};
	const withoutCase = (failure: string | undefined): string | undefined => failure?.replace(/case \d+ of/, 'case N of');
	const getValues = (name?: string, file = location.file, settings?: Settings, options?: TestRunOptions): unknown[] => {
		const values: unknown[] = [];
		run(createCallback({ a: List(Integer) as RuntimeType }, value => values.push(value)), settings, name, { ...location, file: file }, options);
		return values;
	};

	//#region Fälle
	it('ohne Einstellungen 100 Fälle, Listen bis 20 Einträge', () => {
		const lengths = getValues().map(value => (value as unknown[]).length);
		expect(lengths).to.have.length(100);
		expect(Math.max(...lengths)).to.equal(20);
	});
	it('Zahl der Fälle und Länge der Listen aus den Einstellungen', () => {
		const lengths = getValues('a', location.file, { cases: 30, maxListLength: 50 }).map(value => (value as unknown[]).length);
		expect(lengths).to.have.length(30);
		expect(Math.max(...lengths)).to.equal(50);
	});
	it('mehr Fälle setzen dieselbe Folge fort', () => {
		expect(getValues('a', location.file, { cases: 200 }).slice(0, 100)).to.deep.equal(getValues());
	});
	it('jeder Lauf bekommt dieselben Werte, jeder Name und jede Datei andere', () => {
		expect(getValues()).to.deep.equal(getValues());
		expect(getValues('b')).not.to.deep.equal(getValues());
		expect(getValues('a', 'b.test.jul')).not.to.deep.equal(getValues());
	});
	it('ein Seed ergibt eigene Werte, 1 ist der Standard', () => {
		const getSeedValues = (seed: number): unknown[] => getValues('a', location.file, undefined, { seed: seed });
		expect(getSeedValues(1)).to.deep.equal(getValues());
		expect(getSeedValues(2)).to.deep.equal(getSeedValues(2));
		expect(getSeedValues(2)).not.to.deep.equal(getValues());
	});
	it('die Zahl der Fälle für den Lauf geht vor die Einstellung des Tests', () => {
		expect(getValues('a', location.file, undefined, { caseCount: 7 })).to.have.length(7);
		expect(getValues('a', location.file, { cases: 30 }, { caseCount: 200 })).to.deep.equal(getValues('a', location.file, { cases: 200 }));
	});
	it('die Meldung nennt den Seed und die Zahl der Fälle des Laufs', () => {
		const { failure } = run(createCallback({ a: Integer }, () => assertAt(false, 1)), { cases: 30 }, 'a', location, { seed: 77, caseCount: 5000 });
		expect(failure).to.equal('assert failed: Zeile 1\ncase 1 of 5000, seed 77, simplified:\n  a = 0');
	});
	it('das Trennzeichen im Pfad ändert die Werte nicht', () => {
		expect(getValues('a', 'x\\a.test.jul')).to.deep.equal(getValues('a', 'x/a.test.jul'));
	});
	//#endregion Fälle

	//#region Alle Werte
	const { GreaterInteger, LessInteger, Not, Or, TypeOf, _Boolean } = runtime;
	/** Prüft, dass der Test genau einmal mit jedem der Werte läuft, in dieser Reihenfolge. */
	const expectAllValues = reportAtCaller((type: RuntimeType, expected: unknown[], settings?: Settings) => {
		const values: unknown[] = [];
		const { failure, cases } = run(createCallback({ a: type }, value => values.push(value)), settings);
		expect(failure).to.equal(undefined);
		expect(values).to.deep.equal(expected);
		expect(cases).to.deep.equal({ count: expected.length, isComplete: true });
	});
	const expectSample = reportAtCaller((type: RuntimeType, settings?: Settings) => {
		const { cases } = run(createCallback({ a: type }, () => undefined), settings);
		expect(cases).to.deep.equal({ count: settings?.cases ?? 100, isComplete: false });
	});
	it('ein Typ mit wenigen Werten: jeder einmal', () => {
		expectAllValues(_Boolean, [false, true]);
		expectAllValues(And(GreaterInteger(-2), LessInteger(3)) as RuntimeType, [-1, 0, 1, 2]);
		expectAllValues(And(GreaterInteger(4), LessInteger(6)) as RuntimeType, [5]);
		expectAllValues(runtime.KeyOf({ a: 1, b: 2 }) as RuntimeType, ['a', 'b']);
		expectAllValues(TypeOf([1, 2]) as RuntimeType, [[1, 2]]);
		expectAllValues(runtime.Empty as RuntimeType, [undefined]);
	});
	it('auch jenseits des Wechsels zu bigint', () => {
		expectAllValues(And(GreaterInteger(9007199254740990), LessInteger(9007199254740993n)) as RuntimeType, [9007199254740991, 9007199254740992n]);
	});
	it('ein Wert, den zwei Alternativen zulassen, kommt nur einmal vor', () => {
		expectAllValues(Or(2, And(GreaterInteger(0), LessInteger(4)), '2', { a: 1 }, { a: Or(1, 2) }) as RuntimeType, [2, 1, 3, '2', { a: 1 }, { a: 2 }]);
	});
	it('Tupel und Records: jede Kombination, ein optionales Feld auch weggelassen', () => {
		expectAllValues([_Boolean, 5, Or('a', 'b')] as RuntimeType, [[false, 5, 'a'], [false, 5, 'b'], [true, 5, 'a'], [true, 5, 'b']]);
		expectAllValues({ a: _optionalField(_Boolean), b: 1 }, [{ b: 1 }, { a: false, b: 1 }, { a: true, b: 1 }]);
	});
	it('And mit Not und einem Prädikat', () => {
		const isEven = createCallback({ value: Integer }, value => value % 2 === 0);
		expectAllValues(And(GreaterInteger(0), LessInteger(9), Not(4), isEven as RuntimeType) as RuntimeType, [2, 6, 8]);
		// Mehr Kandidaten als Fälle, aber wenige passen.
		expectAllValues(And(GreaterInteger(0), LessInteger(500), createCallback({ value: Integer }, value => value % 200 === 0) as RuntimeType) as RuntimeType, [200, 400]);
	});
	it('ein Typ, der sich über einen Namen auflöst', () => {
		const Answer = _lazyType('Answer', () => Or(true, 'x') as RuntimeType);
		expectAllValues(Answer, [true, 'x']);
		expectAllValues([Answer, Answer], [[true, true], [true, 'x'], ['x', true], ['x', 'x']]);
	});
	it('mehrere Parameter: jede Kombination', () => {
		const values: unknown[] = [];
		const { cases } = run(createCallback({ a: _Boolean, b: Or(1, 2) as RuntimeType }, (a, b) => values.push([a, b])));
		expect(values).to.deep.equal([[false, 1], [false, 2], [true, 1], [true, 2]]);
		expect(cases).to.deep.equal({ count: 4, isComplete: true });
	});
	it('mehr Werte als Fälle: eine Stichprobe', () => {
		const upToFive = And(GreaterInteger(0), LessInteger(6)) as RuntimeType;
		expectAllValues(upToFive, [1, 2, 3, 4, 5], { cases: 5 });
		expectSample(upToFive, { cases: 4 });
		expectSample([upToFive, upToFive], { cases: 24 });
		expectSample(Or(upToFive, 'a') as RuntimeType, { cases: 5 });
	});
	it('unbegrenzt viele Werte: eine Stichprobe', () => {
		expectSample(Integer);
		expectSample(GreaterInteger(0) as RuntimeType);
		expectSample(And(runtime.GreaterFloat(0), runtime.LessFloat(1)) as RuntimeType);
		expectSample(_Text);
		expectSample([_Boolean, _Text]);
		expectSample(Tree);
		const Nested: RuntimeType = Or(1, { inner: _lazyType('Nested', () => Nested) }) as RuntimeType;
		expectSample(Nested);
	});
	// Welche Länge noch vorkommt, sagt nicht der Typ. Alle Listen bis dahin wären nicht alle Werte.
	it('Listen und Dictionarys: eine Stichprobe', () => {
		expectSample(List(1) as RuntimeType, { maxListLength: 2 });
		expectSample(runtime.Dictionary(1) as RuntimeType, { maxListLength: 2 });
	});
	it('die Meldung nennt den Fall unter allen, ohne Seed', () => {
		const { failure } = run(createCallback({ a: _Boolean, b: _Boolean }, (a, b) => assertAt(!a || !b, 1)));
		expect(failure).to.equal('assert failed: Zeile 1\ncase 4 of all 4, simplified:\n  a = true\n  b = true');
	});
	it('ein Prädikat, das wirft, nennt den Parameter', () => {
		const throwing = createCallback({ a: _Boolean }, () => {
			throw new Error('kaputt');
		});
		expect(run(createCallback({ a: _Boolean, b: throwing as RuntimeType }, () => undefined)).failure).to.equal(`Can not generate values for parameter 'b': kaputt`);
	});
	it('ein Typ ohne Werte ist weiter ein Fehlschlag', () => {
		expect(run(createCallback({ a: And(GreaterInteger(5), LessInteger(6)) as RuntimeType }, () => undefined)).failure)
			.to.equal(`Can not generate values for parameter 'a': Found no value of type GreaterInteger(5) and LessInteger(6) in 1000 attempts.`);
	});
	it('ein gewöhnlicher Test hat keine Zahl der Fälle', () => {
		test('a', () => undefined, location);
		const results: TestResult[] = [];
		_runTests(result => results.push(result));
		expect(results[0]).not.to.have.property('cases');
	});
	//#endregion Alle Werte

	//#region Verkleinern
	/** Scheitert zuerst bei einem Wert über 100, danach bei kleineren auf andere Art: Dorthin darf die Suche nicht wandern. */
	const failLargeFirst = (failLarge: () => void, failSmall: () => void): Function => {
		let hasFailed = false;
		return createCallback({ a: Integer }, a => {
			if (a > 100) {
				hasFailed = true;
				failLarge();
			}
			else if (hasFailed) {
				failSmall();
			}
		});
	};
	it('verkleinert nur auf Werte, die am selben assert scheitern', () => {
		const { failure } = run(failLargeFirst(() => assertAt(false, 1), () => assertAt(false, 2)));
		expect(withoutCase(failure)).to.equal('assert failed: Zeile 1\ncase N of 100, seed 1, simplified:\n  a = 101');
	});
	it('verkleinert nur auf Werte, die dieselbe Art Exception werfen', () => {
		const throwError = (error: unknown) => () => {
			throw error;
		};
		const { failure } = run(failLargeFirst(throwError(new TypeError('groß')), throwError(new SyntaxError('klein'))));
		expect(withoutCase(failure)).to.equal('threw TypeError: groß\ncase N of 100, seed 1, simplified:\n  a = 101');
		const { failure: valueFailure } = run(failLargeFirst(throwError('groß'), throwError(new Error('klein'))));
		expect(withoutCase(valueFailure)).to.equal('threw groß\ncase N of 100, seed 1, simplified:\n  a = 101');
	});
	it('ein Bruch zählt auch, wenn JS-Code die Exception fängt', () => {
		const { failure, failureKind } = run(createCallback({ a: Integer }, () => {
			try {
				assertAt(false, 1);
			}
			catch { }
		}));
		expect(failureKind).to.equal('assert');
		expect(failure).to.equal('assert failed: Zeile 1\ncase 1 of 100, seed 1, simplified:\n  a = 0');
	});
	it('scheitert der verkleinerte Fall beim Nachstellen nicht, bleiben die ersten Werte', () => {
		let first: unknown;
		let callCount = 0;
		const { failure } = run(createCallback({ a: Integer }, a => {
			first ??= a;
			callCount++;
			assertAt(callCount > 1, 1);
		}));
		expect(failure).to.equal(`assert failed: Zeile 1\ncase 1 of 100, seed 1:\n  a = ${first}`);
	});
	it('ein Prädikat, das bei kleineren Werten wirft, bricht den Lauf nicht ab', () => {
		const isBig = createCallback({ a: Integer }, a => {
			if (a <= 1) {
				throw new Error('zu klein');
			}
			return true;
		});
		expect(_shrinkValue(50, isBig as RuntimeType, () => true, 100)).to.equal(2);
	});
	it('ab vier gleichen Einträgen hintereinander steht einer mit der Anzahl da, auch im Record', () => {
		const recordType = { [runtime._julTypeSymbol]: 'dictionaryLiteral', Fields: { y: List(_Text), x: List(_Text) } } as unknown as RuntimeType;
		const { failure } = run(createCallback({ a: List(Integer) as RuntimeType, b: recordType },
			(a, b) => assertAt(a.length < 7 || b.x.length < 3 || b.y.length < 4, 1)));
		expect(withoutCase(failure)).to.equal('assert failed: Zeile 1\ncase N of 100, seed 1, simplified:\n  a = [(7× 0)]\n  b = [y = [(4× §§)] x = [§§ §§ §§]]');
	});
	it('Werte ohne Felder stehen da wie sonst auch', () => {
		const { failure } = run(createCallback({ a: runtime._Date, b: runtime._Boolean, c: runtime._Error }, () => assertAt(false, 1)));
		expect(withoutCase(failure)).to.equal('assert failed: Zeile 1\ncase N of 100, seed 1, simplified:\n  a = 1970-01-01T00:00:00.000Z\n  b = false\n  c = Error(§§)');
	});
	it('eine endlose Rekursion ist schnell verkleinert und behält ihren Stacktrace', () => {
		const originalLimit = Error.stackTraceLimit;
		Error.stackTraceLimit = 200;
		try {
			const recurse = (): number => 1 + recurse();
			const limits: number[] = [];
			const { failure, stack } = run(createCallback({ a: List(Integer) as RuntimeType }, () => {
				limits.push(Error.stackTraceLimit);
				recurse();
			}));
			expect(withoutCase(failure)).to.equal('threw RangeError: Maximum call stack size exceeded\ncase N of 100, seed 1, simplified:\n  a = [0]');
			expect(stack!.split('\n')).to.have.length(200);
			expect(Error.stackTraceLimit).to.equal(200);
			// Voll nur beim ersten Fund und beim letzten Nachstellen
			expect(limits.filter(limit => limit === 200)).to.have.length(2);
			expect(new Set(limits)).to.deep.equal(new Set([200, 10]));
		}
		finally {
			Error.stackTraceLimit = originalLimit;
		}
	});
	//#endregion Verkleinern

	//#region Keine Werte
	it('ohne Parameter', () => {
		expect(run(() => undefined).failure).to.equal('testProperty needs a callback with at least one named parameter.');
	});
	it('Parameter ohne Typ und mit einem, der nicht erzeugbar ist', () => {
		expect(run(createCallback({ a: Integer, b: undefined }, () => undefined)).failure).to.equal(`Can not generate values for parameter 'b': It has no type.`);
		expect(run(createCallback({ a: Any }, () => undefined)).failure).to.equal(`Can not generate values for parameter 'a': Can not generate values of type Any.`);
	});
	it('kein passender Wert ist ein Fehlschlag, der nächste Test läuft trotzdem', () => {
		const never = And(Integer, _Text) as RuntimeType;
		testProperty('a', createCallback({ a: never }, () => undefined), undefined, location);
		test('b', () => undefined, location);
		const results: TestResult[] = [];
		const counts = _runTests(result => results.push(result));
		expect(results.map(result => result.failure === undefined)).to.deep.equal([false, true]);
		expect(results[0]!.failure).to.match(/^Can not generate values for parameter 'a': /);
		expect(counts).to.deep.equal({ testCount: 2, failedCount: 1, skippedCount: 0 });
	});
	//#endregion Keine Werte
});

describe('_getLoadFailure', () => {
	it('meldet ein verletztes assert beim Laden mit seiner Stelle', () => {
		let error: unknown;
		try {
			_assert(() => false, () => ({ message: 'm' }), 'b.jul', 7, 2);
		}
		catch (thrown) {
			error = thrown;
		}
		expect(_getLoadFailure(_catchLoadFailure(error))).to.deep.include({
			failure: 'assert failed: m',
			failureKind: 'assert',
			failureLocation: { file: 'b.jul', row: 7, column: 2 },
		});
	});
	it('meldet eine andere Exception wie ein Test', () => {
		expect(_getLoadFailure(_catchLoadFailure(new Error('kaputt')))).to.deep.include({ failure: 'threw Error: kaputt', failureKind: 'threw' });
	});
	it('nimmt die Stelle einer Exception vom übergebenen Locator', () => {
		expect(_getLoadFailure(_catchLoadFailure(new Error('kaputt')), () => ({ file: 'b.jul', row: 2, column: 5 }))).to.deep.include({
			failure: 'threw Error: kaputt',
			failureLocation: { file: 'b.jul', row: 2, column: 5 },
		});
	});
});

//#region Werte für testProperty

const { And, Any, Decimal, Dictionary, Empty, Float, Fraction, GreaterFloat, GreaterInteger, Integer, KeyOf, LessFloat, LessInteger, List, Not, Or, TypeOf, _Boolean, _Date, _Error, _Text } = runtime;

/** Tree = [value: Integer children: Or([] List(Tree))] */
const Tree: RuntimeType = {
	value: Integer,
	children: Or(undefined, List(_lazyType('Tree', () => Tree))),
};

/** Expression = Or(Integer [left: Expression right: Expression]), ohne Begrenzung wüchse der Baum beliebig */
const Expression: RuntimeType = Or(
	Integer,
	{
		left: _lazyType('Expression', () => Expression),
		right: _lazyType('Expression', () => Expression),
	});

const Infinite: RuntimeType = [Integer, _lazyType('Infinite', () => Infinite)];

/**
 * Zwei Typen, die sich gegenseitig nennen. Ob Outer einen endlichen Wert hat, zeigt erst Inner, das danach
 * aufgelöst wird.
 */
const Outer: RuntimeType = { inner: _lazyType('Inner', () => Inner) };
const Inner: RuntimeType = Or(Integer, { outer: _lazyType('Outer', () => Outer) });

function generateValues(type: RuntimeType, count: number, maxListLength = 5, seed = 42): unknown[] {
	const generator = _createValueGenerator(type, maxListLength);
	if (generator instanceof Error) {
		throw generator;
	}
	const random = _createRandom(seed);
	return Array.from({ length: count }, () => generator.generate(random));
}

const expectUngeneratable = reportAtCaller((type: RuntimeType, message: string) => {
	const generator = _createValueGenerator(type, 5);
	expect(generator).to.be.instanceOf(Error);
	expect((generator as Error).message).to.equal(message);
});

/** Unter count Werten kommt jeder der erwarteten vor. */
const expectGenerated = reportAtCaller((type: RuntimeType, expectedValues: unknown[], count: number = 500) => {
	const values = generateValues(type, count);
	expect(expectedValues.filter(expected => !values.some(value => runtime.equal(value as RuntimeType, expected as RuntimeType)))).to.deep.equal([]);
});

const expectShrunk = reportAtCaller((
	value: unknown,
	type: RuntimeType,
	isFailing: (candidate: any) => boolean,
	expected: unknown,
	maxAttempts: number = 1000,
) => {
	expect(_shrinkValue(value, type, isFailing, maxAttempts)).to.deep.equal(expected);
});

describe('Werte erzeugen', () => {
	it('trifft bei Integer die Randwerte beiderseits des Wechsels zu bigint', () => {
		expectGenerated(Integer, [0, 1, -1, 9007199254740991, 9007199254740992n, -9007199254740992n]);
	});
	it('trifft die Grenzen eines Bereichs', () => {
		expectGenerated(And(GreaterInteger(100), LessInteger(1000)), [101, 999]);
	});
	it('trifft jeden Wert eines kleinen Bereichs', () => {
		expectGenerated(And(GreaterInteger(0), LessInteger(7)), [1, 2, 3, 4, 5, 6]);
	});
	it('erzeugt Werte zwischen zwei nahen Float-Grenzen', () => {
		const values = generateValues(And(GreaterFloat(0.25), LessFloat(0.2500001)), 100);
		expect(new Set(values).size).to.be.greaterThan(10);
	});
	it('trifft jede Alternative von Or', () => {
		expectGenerated(Or('a', 'b', undefined, TypeOf([1, 2])), ['a', 'b', undefined, [1, 2]]);
	});
	it('trifft jeden Schlüssel von KeyOf', () => {
		expectGenerated(KeyOf({ a: 1, b: 2 }), ['a', 'b']);
	});
	it('erzeugt optionale Felder manchmal', () => {
		expectGenerated({ a: _optionalField(TypeOf(1)) }, [{}, { a: 1 }]);
	});
	it('schöpft die Höchstlänge einer Liste oft aus und unterschreitet eins nie', () => {
		const lengths = generateValues(List(Integer), 200, 400).map(value => (value as unknown[]).length);
		expect(Math.min(...lengths)).to.be.greaterThan(0);
		expect(Math.max(...lengths)).to.equal(400);
		expect(lengths.filter(length => length === 400).length).to.be.greaterThan(20);
	});
	it('überschreitet die Höchstlänge einer Liste nie', () => {
		const lengths = generateValues(List(Integer), 200, 2).map(value => (value as unknown[]).length);
		expect(new Set(lengths)).to.deep.equal(new Set([1, 2]));
	});
	it('erzeugt Werte für Typen, die sich gegenseitig nennen', () => {
		const type = [_lazyType('Outer', () => Outer)];
		expect(generateValues(type, 50).every(value => _isOfType(value, type))).to.equal(true);
	});
	it('zieht für And mit einem Prädikat, bis es passt', () => {
		const isEven = runtime._createFunction((value: number) => Number(value) % 2 === 0, { singleNames: [{ name: 'value' }] });
		const values = generateValues(And(And(GreaterInteger(0), LessInteger(100)), isEven), 50);
		expect(values.every(value => (value as number) % 2 === 0)).to.equal(true);
	});
	it('begrenzt rekursive Typen', () => {
		const size = (value: any): number => typeof value === 'object' ? size(value.left) + size(value.right) : 1;
		expect(Math.max(...generateValues(Expression, 200).map(size))).to.be.within(2, 16);
	});
	it('wirft, wenn für And kein Wert zu finden ist', () => {
		expect(() => generateValues(And(_Text, Integer), 1)).to.throw('Found no value of type And(Text Integer) in 1000 attempts.');
	});
	it('wirft bei einem leeren Zahlenbereich', () => {
		expect(() => generateValues(And(GreaterInteger(5), LessInteger(6)), 1))
			.to.throw('Found no value of type GreaterInteger(5) and LessInteger(6) in 1000 attempts.');
	});
	it('Any ist nicht erzeugbar', () => {
		expectUngeneratable(Any, 'Can not generate values of type Any.');
	});
	it('nennt den Teil, der nicht erzeugbar ist, auch in einer Alternative', () => {
		expectUngeneratable({ a: List(Or(Integer, runtime._Function)) }, 'Can not generate values of type Function.');
	});
	it('zieht für ein Prädikat aus dessen Parametertyp', () => {
		const isEven = runtime._createFunction((value: number) => value % 2 === 0, { singleNames: [{ name: 'value', type: And(GreaterInteger(0), LessInteger(10)) }] });
		expectGenerated(isEven, [2, 4, 6, 8]);
	});
	it('wirft, wenn kein Wert das Prädikat erfüllt', () => {
		const isNothing = runtime._createFunction(() => false, { singleNames: [{ name: 'value', type: Integer }] });
		expect(() => generateValues(isNothing, 1)).to.throw('Found no value of type predicate in 1000 attempts.');
	});
	it('ein Prädikat ohne Parametertyp ist nicht erzeugbar', () => {
		expectUngeneratable(() => true, 'Can not generate values of type predicate.');
	});
	it('Not allein ist nicht erzeugbar', () => {
		expectUngeneratable(And(Not(1), Not(2)), 'Can not generate values of type Not(1).');
	});
	it('ein Typ ohne endlichen Wert ist nicht erzeugbar', () => {
		expectUngeneratable(Infinite, 'Every value of type Infinite is infinite.');
	});
});

describe('Werte verkleinern', () => {
	it('findet die Grenze, ab der es scheitert', () => {
		expectShrunk(123456789, Integer, value => value >= 1000, 1000);
	});
	it('bleibt im Typ', () => {
		expectShrunk(123456789, GreaterInteger(41), () => true, 42);
	});
	it('bevorzugt positive Zahlen', () => {
		expectShrunk(-17, Integer, value => value * value > 100, 11);
	});
	it('verkleinert über den Wechsel von bigint zu number', () => {
		expectShrunk(2n ** 70n, Integer, value => value > 5, 6);
	});
	it('bleibt bei bigint, wenn der Fehler nur dort auftritt', () => {
		expectShrunk(2n ** 70n, Integer, value => value > Number.MAX_SAFE_INTEGER, 9007199254740992n);
	});
	it('nimmt bei Float die Zahl mit weniger Ziffern', () => {
		expectShrunk(0.123456789, Float, value => value > 0 && value < 1, 0.1);
	});
	it('verkleinert true zu false', () => {
		expectShrunk(true, _Boolean, () => true, false);
	});
	it('verkleinert den Zähler, wenn der Nenner für den Fehler nötig ist', () => {
		expectShrunk(runtime.divide(100, 3), Fraction, value => value.denominator === 3, runtime.divide(1, 3));
	});
	it('rechnet nach einem verkleinerten Feld mit dem neuen Record weiter', () => {
		const candidates: unknown[] = [];
		_shrinkValue({ a: 5, b: 5 }, { a: Integer, b: Integer }, candidate => {
			candidates.push(candidate);
			return true;
		}, 100);
		expect(candidates).to.deep.equal([{ a: 0, b: 5 }, { a: 0, b: 0 }]);
	});
	it('verkleinert einen Bruch', () => {
		expectShrunk(runtime.divide(355, 113), Fraction, () => true, runtime.divide(1, 2));
	});
	it('dreht sich bei einem Bruch, der sich beim Verkleinern kürzt, nicht im Kreis', () => {
		let count = 0;
		_shrinkValue(runtime.divide(-120789592, 100), Decimal, () => {
			count++;
			return true;
		}, 1000);
		expect(count).to.be.lessThan(1000);
	});
	it('entfernt, was zum Fehler nichts beiträgt', () => {
		expectShrunk([5, 700, 3, 9, 800, 1, 2], List(Integer), value => value.filter((element: number) => element > 100).length >= 2, [101, 101]);
	});
	it('leert eine Liste nicht', () => {
		expectShrunk([5, 7], List(Integer), () => true, [0]);
	});
	it('nimmt Empty, wo der Typ es zulässt', () => {
		expectShrunk({ a: [1, 2], b: 'x' }, { a: Or(undefined, List(Integer)), b: _Text }, () => true, { a: undefined, b: '' });
	});
	it('lässt optionale Felder weg, Pflichtfelder nicht', () => {
		expectShrunk({ a: 5, b: 5 }, { a: _optionalField(Integer), b: Integer }, () => true, { b: 0 });
	});
	it('teilt ein Zeichen aus zwei UTF-16-Einheiten nicht', () => {
		expectShrunk('ab😀cd', _Text, value => value.includes('😀'), '😀');
	});
	it('verkleinert Datum und Error', () => {
		expectShrunk([new Date(1e12), new Error('abc')], [_Date, _Error], () => true, [new Date(0), new Error('')]);
	});
	it('hält die Höchstzahl der Versuche ein', () => {
		let count = 0;
		_shrinkValue(Array.from({ length: 400 }, (_, index) => index), List(Integer), () => {
			count++;
			return false;
		}, 100);
		expect(count).to.equal(100);
	});
});

/** Zufällige erzeugbare Typen, je mit einem Wert */
function createRandomTypes(seed: number) {
	const { int, pick } = createRandomPrimitives(seed);
	const random = _createRandom(seed);
	const type = (depth: number): RuntimeType => {
		if (!depth || !int(2)) {
			return pick<RuntimeType>([
				undefined, _Boolean, Integer, Float, runtime.NonZeroFloat, runtime.PositiveInteger, runtime.Rational, runtime.NonZeroRational, Decimal,
				_Text, _Date, _Error, Empty, Tree, Expression, runtime.JsonValue, 'a', 5, TypeOf({ a: 1 }),
				And(GreaterInteger(-3), Not(0), LessInteger(4)), And(GreaterFloat(-1), LessFloat(2)), LessInteger(-(2n ** 60n)),
			]);
		}
		switch (int(4)) {
			case 0:
				return List(type(depth - 1));
			case 1:
				return Dictionary(type(depth - 1));
			case 2:
				return Or(type(depth - 1), type(depth - 1));
			case 3:
				return [type(depth - 1), type(depth - 1)];
			default:
				return { a: type(depth - 1), b: _optionalField(type(depth - 1)) };
		}
	};
	const typedValue = () => {
		const valueType = type(3);
		const generator = _createValueGenerator(valueType, 4);
		if (generator instanceof Error) {
			throw generator;
		}
		return { type: valueType, value: generator.generate(random), enumerate: generator.enumerate };
	};
	return { int, typedValue };
}

const expectForRandomTypes = createPropertyCheck(createRandomTypes);

describe('Eigenschaften der Werte für testProperty', () => {
	it('jeder erzeugte Wert erfüllt seinen Typ', () => {
		expectForRandomTypes(values => {
			const { type, value } = values.typedValue();
			return _isOfType(value, type);
		});
	});
	it('aufgezählte Werte erfüllen den Typ, sind verschieden und enthalten jeden erzeugten', () => {
		expectForRandomTypes(values => {
			const { type, value, enumerate } = values.typedValue();
			const allValues = enumerate(200);
			const contains = (candidates: unknown[], searched: unknown): boolean => candidates.some(candidate => runtime.equal(candidate, searched));
			return !allValues
				|| (allValues.every((enumerated, index) => _isOfType(enumerated, type) && !contains(allValues.slice(0, index), enumerated))
					&& contains(allValues, value));
		});
	});
	it('aufgezählt wird bis genau zur Höchstzahl', () => {
		expectForRandomTypes(values => {
			const { enumerate } = values.typedValue();
			const count = enumerate(200)?.length;
			return count === undefined
				|| (enumerate(count)?.length === count
					&& enumerate(count - 1) === undefined);
		});
	});
	it('derselbe Seed ergibt dieselben Werte', () => {
		expectForRandomTypes((values, copies) =>
			runtime.equal(values.typedValue().value as RuntimeType, copies.typedValue().value as RuntimeType));
	});
	it('ein verkleinerter Wert erfüllt den Typ und zeigt den Fehler noch', () => {
		expectForRandomTypes(values => {
			const { type, value } = values.typedValue();
			const getLength = (candidate: unknown): number => JSON.stringify(candidate, (_, part) => typeof part === 'bigint' ? `${part}` : part)?.length ?? 0;
			const minLength = values.int(getLength(value));
			const shrunk = _shrinkValue(value, type, candidate => getLength(candidate) >= minLength, 200);
			return _isOfType(shrunk, type)
				&& getLength(shrunk) >= minLength;
		});
	});
	it('ein Wert, der immer scheitert, wird in begrenzt vielen Versuchen kleinstmöglich', () => {
		expectForRandomTypes(values => {
			const { type, value } = values.typedValue();
			const shrunk = _shrinkValue(value, type, () => true, 2000);
			let acceptedCount = 0;
			_shrinkValue(shrunk, type, () => {
				acceptedCount++;
				return true;
			}, 2000);
			return acceptedCount === 0;
		});
	});
});

//#endregion Werte für testProperty
