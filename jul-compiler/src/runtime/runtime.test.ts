import { expect } from 'chai';
import { readFileSync } from 'fs';
import { join } from 'path';
import typescript from 'typescript';
import { inspect } from 'util';
import { runInNewContext } from 'vm';
import { checkTypes } from '../checker/checker.js';
import { errorInfos } from '../compiler-errors.js';
import { parseCode } from '../parser/parser.js';
import { parseYaml } from '../parser/yaml-parser.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { createPropertyCheck, createRandomPrimitives, reportAtCaller } from '../test-util.js';
import { escapeReservedJsVariableName } from '../util.js';
import * as runtime from './runtime.js';
import {
	_assert, _branch, _combineObject, _createFunction, _takeAssertionViolation, add, and, combine$, joinTexts, compareOrdinal, complete, crash, slice, splitText, toLowerCase,
	completed$, createStream, aggregate, aggregate$, getCurrentValue, delay$, divide, equal, findFirstIndex, findLastIndex, flatten, getElement, GreaterInteger, systemHttp, Integer, LessInteger, multiply, or, parseJson, toFloat, removeField, roundUp, toInteger, parseInteger, parseFloat,
	matchRegex, parseRegex, escapeRegex, _createRegex, _tryCreateRegex, setElement, sort, subscribe, subtract, take$, takeUntil$, interval$, systemClock, toJson, _julTypeSymbol, _optionalField, _Text, Or,
	_addInteger, _subtractInteger, _multiplyInteger, _toCanonicalInteger, _isInteger, _fromTs, _isOfType, Float, GreaterFloat, LessFloat, divideFloat, addFloat, subtractFloat, multiplyFloat, _checkFloat, length, range, modulo, KeyOf, hasField, Never,
} from './runtime.js';

/** Der Bruch, wie ihn die Runtime darstellt, unabhängig von der geprüften Rechnung. */
function fraction(numerator: number, denominator: number): runtime._Fraction {
	return new runtime._Fraction(numerator, denominator);
}

describe('Darstellung eines Bruchs', () => {
	it('im Text mit Schrägstrich', () => {
		expect(`${fraction(1, 3)}`).to.equal('1/3');
	});
	it('im Text als Dezimalzahl, wenn er eine ist', () => {
		expect(`${fraction(-3, 8)}`).to.equal('-0.375');
	});
	it('in der Konsole von Node, auch verschachtelt', () => {
		expect(inspect([fraction(1, 3), { half: fraction(1, 2) }])).to.equal('[ 1/3, { half: 0.5 } ]');
	});
});

//#region kanonische Integer

// docs/integer-darstellung.md: number im sicheren Bereich, sonst bigint
describe('kanonische Integer', () => {
	const maxSafe = Number.MAX_SAFE_INTEGER;
	const maxSafeBig = BigInt(maxSafe);
	const isCanonical = (value: unknown) => typeof value === 'number'
		? Number.isSafeInteger(value) && !Object.is(value, -0)
		: typeof value === 'bigint' && (value > maxSafeBig || value < -maxSafeBig);
	it('normalisiert bigint im sicheren Bereich zu number', () => {
		expect(_toCanonicalInteger(5n)).to.equal(5);
		expect(_toCanonicalInteger(maxSafeBig)).to.equal(maxSafe);
		expect(_toCanonicalInteger(maxSafeBig + 1n)).to.equal(maxSafeBig + 1n);
		expect(_toCanonicalInteger(-maxSafeBig - 1n)).to.equal(-maxSafeBig - 1n);
	});
	it('rechnet über die Grenze exakt und kehrt zurück', () => {
		expect(_addInteger(maxSafe, 1)).to.equal(maxSafeBig + 1n);
		expect(_subtractInteger(maxSafeBig + 1n, 1)).to.equal(maxSafe);
		expect(_multiplyInteger(maxSafe, 2)).to.equal(maxSafeBig * 2n);
		expect(_subtractInteger(-maxSafe, 1)).to.equal(-maxSafeBig - 1n);
	});
	it('liefert keine negative Null', () => {
		expect(Object.is(_multiplyInteger(-1, 0), 0)).to.equal(true);
		expect(Object.is(modulo(-4, 2), 0)).to.equal(true);
	});
	it('stimmt um die Grenze mit einer bigint-Referenz überein', () => {
		const samples = [0n, 1n, -1n, 2n, 1000n, maxSafeBig - 2n, maxSafeBig - 1n, maxSafeBig, maxSafeBig + 1n, maxSafeBig * 3n, 2n ** 60n];
		const values = [...samples, ...samples.map(sample => -sample)];
		for (const first of values) {
			for (const second of values) {
				const canonicalFirst = _toCanonicalInteger(first);
				const canonicalSecond = _toCanonicalInteger(second);
				for (const [result, expected] of [
					[_addInteger(canonicalFirst, canonicalSecond), first + second],
					[_subtractInteger(canonicalFirst, canonicalSecond), first - second],
					[_multiplyInteger(canonicalFirst, canonicalSecond), first * second],
				] as const) {
					expect(isCanonical(result), `${first} ${second}: ${String(result)}`).to.equal(true);
					expect(BigInt(result), `${first} ${second}`).to.equal(expected);
				}
			}
		}
	});
	it('2.5 ist kein Integer, eine ganzzahlige number erfüllt Integer und Float', () => {
		expect(_isInteger(2)).to.equal(true);
		expect(_isInteger(2.5)).to.equal(false);
		expect(_isInteger(2n ** 60n)).to.equal(true);
		expect(_isInteger(2 ** 53 - 1)).to.equal(true);
		// Eine so große number ist nur ein Float, der Integer wäre ein bigint.
		expect(_isInteger(2 ** 53)).to.equal(false);
		expect(_isOfType(2, Integer)).to.equal(true);
		expect(_isOfType(2, Float)).to.equal(true);
		expect(_isOfType(2.5, Integer)).to.equal(false);
	});
	// Solche Werte kommen nur aus TypeScript ohne bigint in der Signatur (any). === und equal fänden sie nie.
	it('ein bigint im sicheren Bereich ist kein Integer', () => {
		expect(_isOfType(1n, Integer)).to.equal(false);
		expect(_isOfType(maxSafeBig, Integer)).to.equal(false);
		expect(_isOfType(-maxSafeBig, Integer)).to.equal(false);
		expect(_isOfType(maxSafeBig + 1n, Integer)).to.equal(true);
		expect(_isOfType(-maxSafeBig - 1n, Integer)).to.equal(true);
	});
	it('ein bigint im sicheren Bereich liegt in keinem Integer-Bereich', () => {
		expect(_isOfType(1n, GreaterInteger(0))).to.equal(false);
		expect(_isOfType(1, GreaterInteger(0))).to.equal(true);
		expect(_isOfType(2n ** 60n, GreaterInteger(0))).to.equal(true);
	});
	it('ein bigint im sicheren Bereich passt auch in Record und Liste nicht', () => {
		expect(_isOfType({ a: 1n }, { a: Integer })).to.equal(false);
		expect(_isOfType([1n], runtime.List(Integer))).to.equal(false);
	});
	it('Listen liefern Längen und Indizes als number', () => {
		expect(length([1, 2, 3])).to.equal(3);
		expect(getElement([7, 8], 2)).to.equal(8);
		expect(getElement([7, 8], 2n ** 60n)).to.equal(undefined);
		expect(range(1, 3)).to.deep.equal([1, 2, 3]);
		expect(range(maxSafeBig, maxSafeBig + 1n)).to.deep.equal([maxSafe, maxSafeBig + 1n]);
	});
});

describe('_fromTs', () => {
	it('wandelt Argumente nach bigint und das Ergebnis kanonisch', () => {
		const tsFunction = (value: bigint) => ({ next: value + 1n, text: typeof value });
		const wrapped = _fromTs(tsFunction, ['f', ['i'], null, ['d', { next: 'i' }]]);
		expect(wrapped(41)).to.deep.equal({ next: 42, text: 'bigint' });
	});
	it('wandelt Callbacks in Gegenrichtung', () => {
		const tsFunction = (callback: (value: bigint) => bigint) => callback(2n);
		const wrapped = _fromTs(tsFunction, ['f', [['f', ['i'], null, 'i']], null, 'i']);
		expect(wrapped((value: unknown) => {
			expect(value).to.equal(2);
			return 3;
		})).to.equal(3);
	});
	it('lässt Werte ohne Integer und leere Werte unverändert', () => {
		const wrapped = _fromTs((value: bigint | undefined) => value, ['f', ['i'], null, 'i']);
		expect(wrapped(undefined)).to.equal(undefined);
		expect(wrapped('text')).to.equal('text');
	});
	it('wandelt ein kleines bigint auch in einer Union', () => {
		const wrapped = _fromTs((value: unknown) => value, ['f', [], null, ['u', ['i', ['l', 'i']]]]);
		expect(wrapped(1n)).to.equal(1);
		expect(wrapped([1n])).to.deep.equal([1]);
		expect(wrapped(2n ** 60n)).to.equal(2n ** 60n);
	});
	it('wandelt einen kleinen Integer für TypeScript auch in einer Union', () => {
		const wrapped = _fromTs((value: unknown) => typeof value, ['f', [['u', ['i', ['l', 'i']]]], null, null]);
		expect(wrapped(1)).to.equal('bigint');
	});
	it('lässt Tupelpositionen ohne Integer unverändert', () => {
		const wrapped = _fromTs((pair: unknown) => pair, ['f', [], null, ['t', ['i', null]]]);
		expect(wrapped([1n, 1n])).to.deep.equal([1, 1n]);
	});
	it('wandelt ein Modul-Objekt wie einen Record (x = import(§….ts§))', async () => {
		// Über eine Variable: Für ein Literal sucht tsc eine Typdeklaration des Moduls.
		const moduleUrl = 'data:text/javascript,export const next = (value) => value + 1n; export const name = "m";';
		const module = await import(moduleUrl);
		const wrapped = _fromTs(module, ['d', { next: ['f', ['i'], null, 'i'] }]);
		expect(wrapped.next(41)).to.equal(42);
		expect(wrapped.name).to.equal('m');
	});
});

//#endregion kanonische Integer

//#region _branch

describe('_branch', () => {
	// Ein rest ohne Typ darf nicht wie ein Typfehler behandelt werden.
	it('matches a branch with an untyped rest parameter', () => {
		const branch = _createFunction(
			(...args: unknown[]) => args,
			{ rest: { name: 'args' } },
		);
		const result = _branch([1, 2], branch);
		expect(result).to.deep.equal([1, 2]);
	});
	const restBranch = _createFunction(
		(a: unknown, ...args: unknown[]) => [a, args],
		{ singleNames: [{ name: 'a' }], rest: { name: 'args' } },
	);
	it('der Rest bekommt, was hinter den einzelnen Parametern steht', () => {
		expect(_branch([1], restBranch)).to.deep.equal([1, []]);
		expect(_branch([1, 2, 3], restBranch)).to.deep.equal([1, [2, 3]]);
	});
	it('Bleibt für den Rest kein Argument übrig, prüft sein Typ Empty', () => {
		const fallback = _createFunction(() => 'fallback', {});
		const createRestBranch = (restType: runtime.RuntimeType) =>
			_createFunction(() => 'matched', { singleNames: [{ name: 'a' }], rest: { name: 'args', getType: () => restType } });
		expect(_branch([1], createRestBranch(Or(undefined, runtime.List(Integer))), fallback)).to.equal('matched');
		expect(_branch([1], createRestBranch(undefined), fallback)).to.equal('matched');
		expect(_branch([1], createRestBranch(runtime.List(Integer)), fallback)).to.equal('fallback');
	});});

describe('Prädikat als Typ', () => {
	const fallback = _createFunction(() => 'fallback', {});
	const branchWithType = (type: unknown) => _createFunction(
		() => 'matched',
		{ singleNames: [{ name: 'x', type: type as any }] },
	);
	// Ein truthy Ergebnis wie 5 oder ein Error ist kein true.

	it('matches only on true', () => {
		const predicate = _createFunction(() => 5, { singleNames: [{ name: 'x' }] });
		expect(_branch([1], branchWithType(predicate), fallback)).to.equal('fallback');
	});
	// Der Parametertyp des Prädikats gehört zu dem, was es beschreibt.
	it('checks the parameter type of the predicate', () => {
		const predicate = _createFunction(() => true, { singleNames: [{ name: 'x', type: Integer }] });
		expect(_branch(['a'], branchWithType(predicate), fallback)).to.equal('fallback');
	});
	// Eine Funktion mit Typ-Kopf wie [Integer] => true bekommt ihr Argument nicht positional,
	// sondern über ihre Parameterbindung.
	it('binds the value to a predicate with a type head', () => {
		const predicate = _createFunction(() => true, { type: [Integer] });
		expect(_branch(['a'], branchWithType(predicate), fallback)).to.equal('fallback');
		expect(_branch([1], branchWithType(predicate), fallback)).to.equal('matched');
	});
	// Ein Kopf aus Positionen ([Integer] => …) nennt nur die Argumente, die er braucht: Er prüft sie
	// der Reihe nach und lässt weitere zu. Das unterscheidet ihn von einem Typ-Kopf (`type`), der die
	// ganze Argumentkollektion beschreibt.
	describe('Kopf aus Positionen', () => {
		const headBranch = (...head: unknown[]) => _createFunction(() => 'matched', { head: head as any });
		it('matches the named position', () => {
			expect(_branch([1], headBranch(Integer), fallback)).to.equal('matched');
		});
		it('does not match another type at the named position', () => {
			expect(_branch(['a'], headBranch(Integer), fallback)).to.equal('fallback');
		});
		it('allows more arguments than positions', () => {
			expect(_branch([1, 'a'], headBranch(Integer), fallback)).to.equal('matched');
		});
		it('checks only the named positions', () => {
			expect(_branch(['a', 1], headBranch(Integer), fallback)).to.equal('fallback');
		});
		it('does not match fewer arguments than positions', () => {
			expect(_branch([1], headBranch(Integer, Integer), fallback)).to.equal('fallback');
		});
		it('does not match a dictionary', () => {
			expect(_branch([{ a: 1 }], headBranch(Integer), fallback)).to.equal('fallback');
		});
		it('binds nothing', () => {
			const branch = _createFunction((...bound: unknown[]) => bound.length, { head: [Integer] });
			expect(_branch([1, 2], branch, fallback)).to.equal(0);
		});
		it('gives a predicate its value', () => {
			const predicate = _createFunction(() => true, { head: [Integer] });
			expect(_branch(['a'], branchWithType(predicate), fallback)).to.equal('fallback');
			expect(_branch([1], branchWithType(predicate), fallback)).to.equal('matched');
		});
	});
	// Eine JS-Funktion ohne Parameterbindung wird weiter direkt aufgerufen.
	it('calls a plain JS function directly', () => {
		const predicate = (value: unknown) => value === 1;
		expect(_branch([1], branchWithType(predicate), fallback)).to.equal('matched');
		expect(_branch([2], branchWithType(predicate), fallback)).to.equal('fallback');
	});
});

describe('Grenze als Typ', () => {
	const fallback = _createFunction(() => 'fallback', {});
	const branchWithType = (type: unknown) => _createFunction(
		() => 'matched',
		{ singleNames: [{ name: 'x', type: type as any }] },
	);
	it('matches an integer below the bound', () => {
		expect(_branch([-1], branchWithType(LessInteger(0)), fallback)).to.equal('matched');
	});
	it('does not match the bound itself', () => {
		expect(_branch([0], branchWithType(LessInteger(0)), fallback)).to.equal('fallback');
	});
	// -1f ist kleiner als 0, gehört aber nicht zur Familie Integer.
	it('does not match a float', () => {
		expect(_branch([-1.5], branchWithType(LessInteger(0)), fallback)).to.equal('fallback');
	});
	it('matches an integer above the bound', () => {
		expect(_branch([1], branchWithType(GreaterInteger(0)), fallback)).to.equal('matched');
	});
});

describe('Record als Typ', () => {
	const fallback = _createFunction(() => 'fallback', {});
	const recordType = { [_julTypeSymbol]: 'dictionaryLiteral', Fields: { a: Integer } };
	const branchWithType = _createFunction(
		() => 'matched',
		{ singleNames: [{ name: 'x', type: recordType as any }] },
	);
	it('matches exactly the named fields', () => {
		expect(_branch([{ a: 1 }], branchWithType, fallback)).to.equal('matched');
	});
	// Ein Record-Typ ist geschlossen: ein weiterer Schlüssel mit Wert passt nicht.
	it('does not match a surplus field with a value', () => {
		expect(_branch([{ a: 1, b: 2 }], branchWithType, fallback)).to.equal('fallback');
	});
	// Auch ein weiterer Schlüssel mit undefined passt nicht, wie im Checker
	// (surplus-field-with-empty-is-rejected): equal unterscheidet ihn von einem fehlenden.
	it('does not match a surplus field with undefined', () => {
		expect(_branch([{ a: 1, b: undefined }], branchWithType, fallback)).to.equal('fallback');
	});
	// b?: Text: der Schlüssel darf fehlen, ist er da, muss der Wert zum Typ passen.
	it('matches an optional field that is missing', () => {
		const optionalType = { [_julTypeSymbol]: 'dictionaryLiteral', Fields: { a: Integer, b: _optionalField(_Text) } };
		const branch = _createFunction(() => 'matched', { singleNames: [{ name: 'x', type: optionalType as any }] });
		expect(_branch([{ a: 1 }], branch, fallback)).to.equal('matched');
		expect(_branch([{ a: 1, b: 's' }], branch, fallback)).to.equal('matched');
	});
	// Ein Pflichtfeld muss als Schlüssel da sein, auch wenn sein Typ Empty zulässt.
	it('does not match a missing key of a required field that allows empty', () => {
		const emptyType = { [_julTypeSymbol]: 'dictionaryLiteral', Fields: { a: Integer, b: Or(undefined, _Text) } };
		const branch = _createFunction(() => 'matched', { singleNames: [{ name: 'x', type: emptyType as any }] });
		expect(_branch([{ a: 1 }], branch, fallback)).to.equal('fallback');
		expect(_branch([{ a: 1, b: undefined }], branch, fallback)).to.equal('matched');
		expect(_branch([{ a: 1, b: 's' }], branch, fallback)).to.equal('matched');
	});
	it('does not match an optional field with the wrong value or with undefined', () => {
		const optionalType = { [_julTypeSymbol]: 'dictionaryLiteral', Fields: { a: Integer, b: _optionalField(_Text) } };
		const branch = _createFunction(() => 'matched', { singleNames: [{ name: 'x', type: optionalType as any }] });
		expect(_branch([{ a: 1, b: 2 }], branch, fallback)).to.equal('fallback');
		expect(_branch([{ a: 1, b: undefined }], branch, fallback)).to.equal('fallback');
	});
});

//#endregion _branch

// KeyOf: vorhanden heißt eigener Schlüssel, auch mit leerem Wert.
describe('KeyOf als Typ', () => {
	const dictionary = { a: 1, b: undefined };
	it('passt auf einen vorhandenen Schlüssel', () => {
		expect(_isOfType('a', KeyOf(dictionary))).to.equal(true);
	});
	it('passt auf einen Schlüssel mit leerem Wert', () => {
		expect(_isOfType('b', KeyOf(dictionary))).to.equal(true);
	});
	it('passt nicht auf einen fehlenden Schlüssel', () => {
		expect(_isOfType('c', KeyOf(dictionary))).to.equal(false);
	});
	// Nicht über den Prototyp: toString ist kein Schlüssel des Werts.
	it('passt nicht auf eine Eigenschaft des Prototyps', () => {
		expect(_isOfType('toString', KeyOf(dictionary))).to.equal(false);
	});
	it('passt nicht auf einen Nicht-Text', () => {
		expect(_isOfType(1, KeyOf({ 1: 1 }))).to.equal(false);
	});
	it('passt bei Empty auf nichts', () => {
		expect(_isOfType('a', KeyOf(undefined))).to.equal(false);
	});
	it('hasField sagt dasselbe', () => {
		expect([hasField(dictionary, 'a'), hasField(dictionary, 'b'), hasField(dictionary, 'c'), hasField(dictionary, 'toString'), hasField(undefined, 'a')])
			.to.deep.equal([true, true, false, false, false]);
	});
});

//#region Any und Type als Typ

describe('Any als Typ', () => {
	it('jeder Wert liegt in Any', () => {
		for (const value of [undefined, false, 0, 2n ** 60n, 'a', [], {}, new Date(), new Error('a'), Integer, () => 1]) {
			expect(_isOfType(value, runtime.Any), String(value)).to.equal(true);
		}
	});
});

describe('Type als Typ', () => {
	it('ein Wert, der auch als Typ geschrieben werden kann, ist ein Type', () => {
		for (const value of [undefined, false, 0, 2n ** 60n, 'a', fraction(1, 3), Integer, () => 1]) {
			expect(_isOfType(value, runtime.Type), String(value)).to.equal(true);
		}
	});
	it('ein Datum ist kein Type', () => {
		expect(_isOfType(new Date(), runtime.Type)).to.equal(false);
	});
});

//#endregion Any und Type als Typ

//#region assert

describe('_assert', () => {
	beforeEach(() => {
		_takeAssertionViolation();
	});
	it('wertet die Beschreibung nur bei einem Bruch aus', () => {
		_assert(record => record(0, true), () => {
			throw new Error('beschrieben');
		}, 'a.jul', 2, 3);
		expect(_takeAssertionViolation()).to.equal(undefined);
	});
	it('wirft mit Meldung und Stelle und merkt sich den Bruch', () => {
		expect(() => _assert(record => record(0, 1) === 2, () => ({ message: 'Werte gleich', line: ['equal(', 0, ' 2)'] }), 'a.jul', 2, 3))
			.to.throw('assert failed: Werte gleich: equal(1 2) returned false (a.jul:2:3)');
		expect(_takeAssertionViolation()).to.deep.include({ text: 'assert failed: Werte gleich: equal(1 2) returned false', file: 'a.jul', row: 2, column: 3 });
	});
	// Nur der erste Bruch zählt, und nach dem Abholen ist keiner mehr da.
	it('behält den ersten Bruch bis zum Abholen', () => {
		expect(() => _assert(() => false, () => ({ message: 'erster' }), 'a.jul', 2, 3)).to.throw();
		expect(() => _assert(() => false, () => ({ message: 'zweiter' }), 'a.jul', 5, 1)).to.throw();
		expect(_takeAssertionViolation()).to.include({ text: 'assert failed: erster' });
		expect(_takeAssertionViolation()).to.equal(undefined);
	});
	it('merkt sich beim Bruch die geworfene Exception', () => {
		let thrown: unknown;
		try {
			_assert(() => false, () => ({ message: 'm' }), 'a.jul', 2, 3);
		}
		catch (error) {
			thrown = error;
		}
		expect(thrown).to.be.instanceOf(Error);
		expect(_takeAssertionViolation()!.error).to.equal(thrown);
	});
	// Empty ist undefined, aber ein Wert.
	it('unterscheidet Empty von nicht ausgewertet', () => {
		expect(() => _assert(record => record(0, undefined), () => ({ message: 'm', line: ['and(', 0, ' ', 1, ')'] }), 'a.jul', 2, 3))
			.to.throw('assert failed: m: and([] <not evaluated>) returned false');
	});
	it('zeigt einen Error mit seiner Meldung', () => {
		expect(() => _assert(record => record(0, new Error('kaputt')) === 1, () => ({ message: 'm', line: ['f(', 0, ')'] }), 'a.jul', 2, 3))
			.to.throw('assert failed: m: f(Error(§kaputt§)) returned');
	});
	it('unter einem nicht ausgewerteten Ausdruck steht nichts, der nächste daneben schon', () => {
		expect(() => _assert(record => record(2, false), () => ({ message: 'm', tree: [['c', 0], ['f(a)', 1], ['a', 2], ['b', 1]] }), 'a.jul', 2, 3))
			.to.throw(`assert failed: m (a.jul:2:3)
  c       →  false
    f(a)  →  <not evaluated>
    b     →  false`);
	});
});

//#endregion assert

//#region Laufzeitwerte je Art

describe('Art eines Werts', () => {
	/** Je Art ein Wert und der Typ, der genau diese Art beschreibt. */
	const kinds: { [kind: string]: { value: unknown; type: unknown; } } = {
		Empty: { value: undefined, type: runtime.Empty },
		Boolean: { value: false, type: runtime._Boolean },
		Integer: { value: 2n ** 60n, type: Integer },
		Float: { value: 1.5, type: Float },
		Text: { value: 'a', type: _Text },
		Date: { value: new Date(0), type: runtime._Date },
		Blob: { value: new Blob(['a']), type: runtime._Blob },
		Error: { value: new Error('a'), type: runtime._Error },
		Regex: { value: /a/, type: runtime._Regex },
		Fraction: { value: fraction(1, 3), type: runtime.Fraction },
		List: { value: [1], type: runtime.List(runtime.Any) },
		Dictionary: { value: { a: 1 }, type: runtime.Dictionary(runtime.Any) },
		Stream: { value: completed$(1), type: runtime.Stream(runtime.Any) },
		Function: { value: () => 1, type: runtime._Function },
	};
	// Eine Verzweigung über Or(Date Dictionary(Any)) nähme sonst den falschen Zweig.
	it('ein Wert passt nur auf den Typ seiner Art', () => {
		for (const [valueKind, { value }] of Object.entries(kinds)) {
			const matching = Object.keys(kinds).filter(kind => _isOfType(value, kinds[kind]!.type as any));
			expect(matching, valueKind).to.deep.equal([valueKind]);
		}
	});
	it('ein Objekt einer Klasse aus TypeScript ist ein Dictionary', () => {
		class Point {
			x = 1;
		}
		expect(_isOfType(new Point(), runtime.Dictionary(Integer))).to.equal(true);
	});
	it('jedes Feld eines Dictionary muss passen', () => {
		expect(_isOfType({ a: 1, b: 2 }, runtime.Dictionary(Integer))).to.equal(true);
		expect(_isOfType({ a: 1, b: 'x' }, runtime.Dictionary(Integer))).to.equal(false);
	});
	it('jedes Element einer List muss passen', () => {
		expect(_isOfType([1, 'x'], runtime.List(Integer))).to.equal(false);
	});
	// Eine leere Liste ist Empty. Ein leeres Array kann nur aus fremdem Code kommen.
	it('ein leeres Array ist keine List', () => {
		expect(_isOfType([], runtime.List(runtime.Any))).to.equal(false);
	});
	// null kommt nur aus fremdem Code.
	it('null ist kein Type', () => {
		expect(_isOfType(null, runtime.Type)).to.equal(false);
	});
	it('null als Typ passt nur auf null', () => {
		expect(_isOfType(null, null as any)).to.equal(true);
		expect(_isOfType(undefined, null as any)).to.equal(false);
	});
	it('ein Symbol aus JavaScript ist kein Type', () => {
		expect(_isOfType(Symbol('a'), runtime.Type)).to.equal(false);
	});
	it('FiniteStream passt wie Stream auf jeden Stream', () => {
		expect(_isOfType(completed$(1), runtime.FiniteStream(Integer))).to.equal(true);
		expect(_isOfType(1, runtime.FiniteStream(Integer))).to.equal(false);
	});
	it('TypeOf passt nur auf einen gleichen Wert', () => {
		expect(_isOfType({ a: [1] }, runtime.TypeOf({ a: [1] }))).to.equal(true);
		expect(_isOfType({ a: [2] }, runtime.TypeOf({ a: [1] }))).to.equal(false);
	});
	it('Not passt auf alles andere', () => {
		expect(_isOfType('a', runtime.Not(Integer))).to.equal(true);
		expect(_isOfType(1, runtime.Not(Integer))).to.equal(false);
	});
	it('And verlangt jeden Teil', () => {
		const range = runtime.And(GreaterInteger(0), LessInteger(3));
		expect(_isOfType(2, range)).to.equal(true);
		expect(_isOfType(3, range)).to.equal(false);
	});
	it('ein Bruch als Typ passt nur auf denselben Bruch', () => {
		expect(_isOfType(fraction(1, 3), fraction(1, 3) as any)).to.equal(true);
		expect(_isOfType(fraction(2, 3), fraction(1, 3) as any)).to.equal(false);
	});
	it('ein rekursiver Typ prüft jede Ebene', () => {
		const Tree: runtime.RuntimeType = runtime.List(Or(Integer, runtime._lazyType('Tree', () => Tree)));
		expect(_isOfType([1, [2, [3]]], Tree)).to.equal(true);
		expect(_isOfType([1, [2, ['a']]], Tree)).to.equal(false);
	});
	it('ein rekursiver Typ wird nur einmal gebaut', () => {
		let buildCount = 0;
		const type = runtime._lazyType('A', () => {
			buildCount++;
			return Integer;
		});
		expect(_isOfType(1, type)).to.equal(true);
		expect(_isOfType('a', type)).to.equal(false);
		expect(buildCount).to.equal(1);
	});
	// toString erbt jedes JS-Objekt, der Record-Typ nennt es trotzdem nicht.
	it('ein überzähliges Feld fällt auch auf, wenn es wie eine JS-Eigenschaft heißt', () => {
		expect(_isOfType({ a: 1, toString: 2 }, { a: Integer })).to.equal(false);
	});
});

//#endregion Laufzeitwerte je Art

//#region Typfunktionen

describe('Typfunktionen über Folgen', () => {
	const tuple = [Integer, _Text];
	const list = runtime.List(Integer);
	const lazyTuple = runtime._lazyType('Pair', () => tuple);
	const isNever = (type: runtime.RuntimeType) => equal(type, Or());
	it('ElementAt liest die Position eines Tupels', () => {
		expect(runtime.ElementAt(tuple, 1)).to.equal(Integer);
		expect(runtime.ElementAt(tuple, 2)).to.equal(_Text);
		expect(runtime.ElementAt(lazyTuple, 2)).to.equal(_Text);
	});
	it('ElementAt hinter dem Ende ist Empty', () => {
		expect(runtime.ElementAt(tuple, 3)).to.equal(runtime.Empty);
		expect(runtime.ElementAt(undefined, 1)).to.equal(runtime.Empty);
		expect(runtime.ElementAt(runtime.Empty, 1)).to.equal(runtime.Empty);
	});
	it('ElementAt einer List kann Empty sein', () => {
		expect(runtime.ElementAt(list, 1)).to.deep.equal(Or(runtime.Empty, Integer));
	});
	// Eine Teilfolge oder eine Position, die nicht feststeht: Any ist ungenau, Empty wäre falsch.
	it('ElementAt mit einem Bereich als Index ist Any', () => {
		expect(runtime.ElementAt(tuple, runtime.IndexRange(1, 2) as any)).to.equal(runtime.Any);
		expect(runtime.ElementAt(list, runtime.IndexRange(1, undefined) as any)).to.equal(runtime.Any);
	});
	it('ElementAt einer Quelle ohne Positionen ist Any', () => {
		for (const source of [null, 'a', 1, {}, Integer]) {
			expect(runtime.ElementAt(source, 1), String(source)).to.equal(runtime.Any);
		}
	});
	it('LengthOf zählt die Positionen', () => {
		expect(runtime.LengthOf(tuple)).to.equal(2);
		expect(runtime.LengthOf(lazyTuple)).to.equal(2);
		expect(runtime.LengthOf(undefined)).to.equal(0);
		expect(runtime.LengthOf(runtime.Empty)).to.equal(0);
	});
	it('LengthOf einer List ist positiv', () => {
		expect(runtime.LengthOf(list)).to.equal(runtime.PositiveInteger);
	});
	it('LengthOf einer Quelle ohne Positionen ist Integer', () => {
		for (const source of [null, 'a', 1, {}, _Text]) {
			expect(runtime.LengthOf(source), String(source)).to.equal(Integer);
		}
	});
	it('WithElementAt ersetzt die Position eines Tupels', () => {
		const result = runtime.WithElementAt(tuple, 1, _Text);
		expect(_isOfType(['a', 'b'], result)).to.equal(true);
		expect(_isOfType([1, 'b'], result)).to.equal(false);
		expect(tuple).to.deep.equal([Integer, _Text]);
	});
	it('WithElementAt an einer Position, die es nicht gibt, ist Never', () => {
		expect(isNever(runtime.WithElementAt(tuple, 0, _Text))).to.equal(true);
		expect(isNever(runtime.WithElementAt(tuple, 3, _Text))).to.equal(true);
		expect(isNever(runtime.WithElementAt(undefined, 1, _Text))).to.equal(true);
	});
	it('WithElementAt einer List lässt an jeder Position beides zu', () => {
		const result = runtime.WithElementAt(list, 1, _Text);
		expect(_isOfType([1, 'a'], result)).to.equal(true);
		expect(_isOfType([true], result)).to.equal(false);
	});
	it('WithElementAt einer Quelle ohne Positionen ist Any', () => {
		expect(runtime.WithElementAt(Integer, 1, _Text)).to.equal(runtime.Any);
	});
});

//#endregion Typfunktionen

//#region Laufzeitwerte als Text

const expectValueText = reportAtCaller((value: unknown, text: string) => {
	expect(runtime._shortValueToString(value)).to.equal(text);
});

describe('_shortValueToString', () => {
	it('Skalare', () => {
		expectValueText(undefined, '[]');
		expectValueText(null, '[]');
		expectValueText(true, 'true');
		expectValueText(2n ** 60n, '1152921504606846976');
		expectValueText(2, '2');
		expectValueText(1.5, '1.5f');
		expectValueText('a§b', '§a§§b§');
		expectValueText(fraction(1, 3), '1/3');
	});
	it('Kollektionen, auch verschachtelt', () => {
		expectValueText([1, ['a']], '[1 [§a§]]');
		expectValueText({ a: 1, b: { c: undefined } }, '[a = 1 b = [c = []]]');
	});
	it('Objekte ohne Literal', () => {
		expectValueText(() => 1, 'Function');
		expectValueText(new Error('kaputt'), 'Error(§kaputt§)');
		expectValueText(new Date(0), '1970-01-01T00:00:00.000Z');
		expectValueText(/a§b/, 'regex§a§§b§');
		expectValueText(completed$(1), 'Stream');
		expectValueText(new Blob(['a']), 'Blob');
	});
	it('Typen ohne Argument', () => {
		expectValueText(runtime.Any, 'Any');
		expectValueText(runtime.Empty, 'Empty');
		expectValueText(runtime._Boolean, 'Boolean');
		expectValueText(Integer, 'Integer');
		expectValueText(Float, 'Float');
		expectValueText(runtime.Fraction, 'Fraction');
		expectValueText(runtime.Decimal, 'Decimal');
		expectValueText(_Text, 'Text');
		expectValueText(runtime._Date, 'Date');
		expectValueText(runtime._Blob, 'Blob');
		expectValueText(runtime._Error, 'Error');
		expectValueText(runtime._Regex, 'Regex');
		expectValueText(runtime._Function, 'Function');
		expectValueText(runtime.Type, 'Type');
		expectValueText(runtime.Stream(Integer), 'Stream');
	});
	it('Typen mit Argument', () => {
		expectValueText(runtime.List(Integer), 'List(Integer)');
		expectValueText(runtime.Dictionary(_Text), 'Dictionary(Text)');
		expectValueText(Or(undefined, 'a', [Integer, _Text], { a: Integer }), 'Or([] §a§ [Integer Text] [a = Integer])');
		expectValueText(runtime.And(Integer, runtime.Not(0)), 'And(Integer Not(0))');
		expectValueText(GreaterInteger(2), 'GreaterInteger(2)');
		expectValueText(LessInteger(2), 'LessInteger(2)');
		expectValueText(GreaterFloat(1.5), 'GreaterFloat(1.5f)');
		expectValueText(LessFloat(1.5), 'LessFloat(1.5f)');
		expectValueText(KeyOf({ a: 1 }), 'KeyOf(…)');
		expectValueText(Or(fraction(1, 3) as any), 'Or(1/3)');
	});
	// Der Name statt des Typs: ausgeschrieben endete ein rekursiver Typ nicht.
	it('ein rekursiver Typ steht mit seinem Namen da', () => {
		const Tree: runtime.RuntimeType = runtime.List(runtime._lazyType('Tree', () => Tree));
		expectValueText(Tree, 'List(Tree)');
	});
	// Das Argument von TypeOf ist ein Wert, kein Typ.
	it('TypeOf zeigt seinen Wert', () => {
		expectValueText(runtime.TypeOf([1]), 'TypeOf([1])');
		expectValueText(runtime.TypeOf(new Date(0)), 'TypeOf(1970-01-01T00:00:00.000Z)');
		expectValueText(runtime.TypeOf(() => 1), 'TypeOf(Function)');
	});
	it('auch ein Typ mit vielen Teilen steht in einer Zeile', () => {
		expectValueText({ [_julTypeSymbol]: 'dictionaryLiteral', Fields: { a: Integer, b: _optionalField(_Text) } }, '[a: Integer b?: Text]');
		expectValueText(Or(1, 2, 3, 4, 5, 6), 'Or(1 2 3 4 5 6)');
	});
	it('ein langer Text wird gekürzt', () => {
		expect(runtime._shortenViolationText('a'.repeat(200))).to.equal('a'.repeat(200));
		expect(runtime._shortenViolationText('a'.repeat(201))).to.equal('a'.repeat(200) + '…');
		expect(runtime._shortValueToString('a'.repeat(300))).to.equal('§' + 'a'.repeat(199) + '…');
	});
	// Geprüft werden oft ganze Spielzustände, und beim Verkleinern eines Gegenbeispiels entsteht je Versuch eine Meldung.
	it('was hinter der Kürzung liegt, wird nicht gelesen', () => {
		let readCount = 0;
		const entry = { get a() { return ++readCount; } };
		const entries = Array.from({ length: 10_000 }, () => entry);
		runtime._shortValueToString(entries);
		runtime._shortValueToString({ list: entries, other: entries });
		expect(readCount).to.be.lessThan(100);
	});
	it('_fractionToString', () => {
		expect(runtime._fractionToString(fraction(-3, 8))).to.equal('-0.375');
		expect(runtime._fractionToString(fraction(-1, 3))).to.equal('-1/3');
	});
});

//#endregion Laufzeitwerte als Text

//#region Grenze zu TypeScript

describe('_fromTs nach Form des Werts', () => {
	/** Was Jul bekommt, wenn TypeScript value liefert */
	const toJul = (value: unknown, spec: runtime.TsConversionSpec) => _fromTs(value, spec);
	/** Was TypeScript bekommt, wenn Jul value übergibt */
	const toTs = (value: unknown, spec: runtime.TsConversionSpec) => _fromTs((arg: unknown) => arg, ['f', [spec], null, null])(value);
	it('Liste', () => {
		expect(toJul([1n, 2n], ['l', 'i'])).to.deep.equal([1, 2]);
		expect(toTs([1, 2], ['l', 'i'])).to.deep.equal([1n, 2n]);
	});
	it('Dictionary', () => {
		expect(toJul({ a: 1n, b: 2n }, ['m', 'i'])).to.deep.equal({ a: 1, b: 2 });
		expect(toTs({ a: 1 }, ['m', 'i'])).to.deep.equal({ a: 1n });
	});
	it('Record, ein fehlendes Feld bleibt weg', () => {
		expect(toJul({ a: 1n, c: 1n }, ['d', { a: 'i', b: 'i' }])).to.deep.equal({ a: 1, c: 1n });
	});
	it('übrige Argumente folgen dem Rest', () => {
		const wrapped = _fromTs((...args: unknown[]) => args.map(arg => typeof arg), ['f', [null], 'i', null]);
		expect(wrapped(1, 2, 3)).to.deep.equal(['number', 'bigint', 'bigint']);
	});
	it('ein Wert anderer Form bleibt unverändert', () => {
		expect(toJul(undefined, ['l', 'i'])).to.equal(undefined);
		expect(toJul(undefined, ['t', ['i']])).to.equal(undefined);
		expect(toJul(undefined, ['m', 'i'])).to.equal(undefined);
		expect(toJul(undefined, ['d', { a: 'i' }])).to.equal(undefined);
		expect(toJul(undefined, ['f', ['i'], null, 'i'])).to.equal(undefined);
	});
	it('Union wählt nach der Form', () => {
		const spec: runtime.TsConversionSpec = ['u', [['t', ['i']], ['d', { a: 'i' }], ['f', [], null, 'i']]];
		expect(toJul([1n], spec)).to.deep.equal([1]);
		expect(toJul({ a: 1n }, spec)).to.deep.equal({ a: 1 });
		expect(toJul(() => 1n, spec)()).to.equal(1);
		expect(toJul('a', spec)).to.equal('a');
		expect(toJul(1n, ['u', [['u', ['i']]]])).to.equal(1);
	});
	// Als Record kopiert verlöre das Objekt seine Klasse.
	it('ein Objekt mit eigenem Typ ist kein Record', () => {
		for (const value of [new Date(0), /a/, new Error('a'), new Blob(['a']), completed$(1), fraction(1, 3), Integer]) {
			expect(toJul(value, ['u', [['d', { a: 'i' }]]])).to.equal(value);
			expect(toJul(value, ['m', 'i'])).to.equal(value);
		}
	});
});

//#endregion Grenze zu TypeScript

//#region kleine Builtins

describe('Vergleich und Maximum', () => {
	it('greaterInteger ist strikt, auch über die Grenze zu bigint', () => {
		expect(runtime.greaterInteger(2, 1)).to.equal(true);
		expect(runtime.greaterInteger(1, 1)).to.equal(false);
		expect(runtime.greaterInteger(2n ** 60n, 1)).to.equal(true);
		expect(runtime.greaterInteger(1, 2n ** 60n)).to.equal(false);
	});
	it('greaterFloat ist strikt', () => {
		expect(runtime.greaterFloat(1.5, 1.25)).to.equal(true);
		expect(runtime.greaterFloat(1.5, 1.5)).to.equal(false);
	});
	it('maxInteger findet das Maximum an jeder Stelle', () => {
		expect(runtime.maxInteger(3, 1, 2)).to.equal(3);
		expect(runtime.maxInteger(1, 3, 2)).to.equal(3);
		expect(runtime.maxInteger(1, 2n ** 60n)).to.equal(2n ** 60n);
		expect(runtime.maxInteger(-2, -1)).to.equal(-1);
	});
	it('maxFloat', () => {
		expect(runtime.maxFloat(-1.5, 2.5, 0.5)).to.equal(2.5);
	});
	it('not', () => {
		expect(runtime.not(true)).to.equal(false);
		expect(runtime.not(false)).to.equal(true);
	});
	it('modulo mit bigint', () => {
		expect(modulo(2n ** 60n, 7)).to.equal(Number(2n ** 60n % 7n));
		expect(modulo(-7, 4)).to.equal(-3);
	});
	it('add und multiply ohne Argumente liefern das neutrale Element', () => {
		expect(add()).to.equal(0);
		expect(multiply()).to.equal(1);
	});
	it('normalizeRational kürzt und hält das Vorzeichen im Zähler', () => {
		expect(runtime.normalizeRational(2n, -6n)).to.deep.equal(fraction(-1, 3));
		expect(runtime.normalizeRational(6n, 3n)).to.equal(2);
	});
	it('_typeToString nennt den Typ in JUL-Schreibweise', () => {
		expect(runtime._typeToString(runtime.List(runtime.Or(Integer, 'a')))).to.equal('List(Or(Integer §a§))');
	});
	it('_isOptionalFieldType erkennt nur ein optionales Feld', () => {
		expect(runtime._isOptionalFieldType(runtime._optionalField(Integer))).to.equal(true);
		expect(runtime._isOptionalFieldType(Integer)).to.equal(false);
		expect(runtime._isOptionalFieldType(undefined)).to.equal(false);
	});
	it('_getDecimalPlaces zählt die Nachkommastellen', () => {
		expect(runtime._getDecimalPlaces(8n)).to.equal(3);
		expect(runtime._getDecimalPlaces(3n)).to.equal(undefined);
	});
	it('_toBigInt', () => {
		expect(runtime._toBigInt(5)).to.equal(5n);
		expect(runtime._toBigInt(2n ** 60n)).to.equal(2n ** 60n);
	});
});

describe('Dictionary-Funktionen', () => {
	const dictionary = { a: 1, b: 2, c: 3 };
	it('getField', () => {
		expect(runtime.getField(dictionary, 'b')).to.equal(2);
		expect(runtime.getField(dictionary, 'x')).to.equal(undefined);
		expect(runtime.getField(undefined, 'a')).to.equal(undefined);
	});
	// Wie hasField: Was jedes JS-Objekt erbt, ist kein Feld.
	it('getField liefert keine geerbte JS-Eigenschaft', () => {
		expect(runtime.getField(dictionary, 'toString')).to.equal(undefined);
		expect(runtime.getField(dictionary, '__proto__')).to.equal(undefined);
	});
	it('setField setzt oder ergänzt, ohne die Eingabe zu ändern', () => {
		expect(runtime.setField(dictionary, 'a', 9)).to.deep.equal({ a: 9, b: 2, c: 3 });
		expect(runtime.setField(undefined, 'a', 9)).to.deep.equal({ a: 9 });
		expect(dictionary).to.deep.equal({ a: 1, b: 2, c: 3 });
	});
	it('toList liefert die Werte', () => {
		expect(runtime.toList(dictionary)).to.deep.equal([1, 2, 3]);
		expect(runtime.toList(undefined)).to.equal(undefined);
	});
	// Gleiche Dictionarys liefern Gleiches, auch bei Schlüsseln, die JavaScript als Zahl vorzieht.
	const unordered = { b: 1, '2': 2, a: 3, '10': 4 };
	it('toList folgt den sortierten Schlüsseln', () => {
		expect(runtime.toList(unordered)).to.deep.equal([4, 2, 3, 1]);
		expect(runtime.toList({ a: 2, b: 1 })).to.deep.equal(runtime.toList({ b: 1, a: 2 }));
	});
	it('findField und findKey suchen in der Reihenfolge der sortierten Schlüssel', () => {
		expect(runtime.findField(unordered, () => true)).to.equal(4);
		expect(runtime.findKey(unordered, () => true)).to.equal('10');
	});
	it('mapFields ruft transform in der Reihenfolge der sortierten Schlüssel auf', () => {
		const keys: string[] = [];
		runtime.mapFields(unordered, (_value, key) => keys.push(key));
		expect(keys).to.deep.equal(['10', '2', 'a', 'b']);
	});
	it('toJson schreibt die Felder nach Schlüssel sortiert', () => {
		expect(toJson(unordered as any)).to.equal('{"10":4,"2":2,"a":3,"b":1}');
	});
	it('ein Schlüssel jenseits von U+FFFF steht hinter jedem anderen', () => {
		expect(runtime.toList({ '😀': 2, '\uffff': 1 })).to.deep.equal([1, 2]);
	});
	it('mapFields übergibt Wert und Key', () => {
		expect(runtime.mapFields({ a: 1, b: 2 }, (value, key) => `${key}${value}`)).to.deep.equal({ a: 'a1', b: 'b2' });
		expect(runtime.mapFields(undefined, () => 1)).to.equal(undefined);
	});
	it('toDictionary übergibt den 1-basierten Index, der letzte Wert je Key gewinnt', () => {
		expect(runtime.toDictionary(['a', 'b'], value => value, (value, index) => `${value}${index}`)).to.deep.equal({ a: 'a1', b: 'b2' });
		expect(runtime.toDictionary([1, 2], () => 'k', value => value)).to.deep.equal({ k: 2 });
		expect(runtime.toDictionary(undefined, () => 'k', () => 1)).to.equal(undefined);
	});
	// Eine Zuweisung an diesen Namen setzt in JS den Prototyp statt eines Felds.
	it('__proto__ ist ein gewöhnlicher Key', () => {
		const expected = parseJson('{"__proto__":[1]}');
		expect(equal(runtime.toDictionary(['__proto__'], key => key, () => [1]), expected)).to.equal(true);
		expect(equal(runtime.mapFields(expected as any, value => value), expected)).to.equal(true);
		expect(equal(runtime.setField(undefined, '__proto__', [1]), expected)).to.equal(true);
		expect(equal(_combineObject({ a: 1 }, expected as any), runtime.setField({ a: 1 }, '__proto__', [1] as any))).to.equal(true);
		expect(Object.keys(_fromTs(parseJson('{"__proto__":1}'), ['m', 'i']))).to.deep.equal(['__proto__']);
	});
	it('findField und findKey liefern den ersten Treffer', () => {
		expect(runtime.findField(dictionary, value => value > 1)).to.equal(2);
		expect(runtime.findField(dictionary, (_value, key) => key === 'c')).to.equal(3);
		expect(runtime.findKey(dictionary, value => value > 1)).to.equal('b');
		expect(runtime.findKey(dictionary, (_value, key) => key === 'c')).to.equal('c');
	});
	it('findField und findKey ohne Treffer liefern Empty', () => {
		expect(runtime.findField(dictionary, () => false)).to.equal(undefined);
		expect(runtime.findField(undefined, () => true)).to.equal(undefined);
		expect(runtime.findKey(dictionary, () => false)).to.equal(undefined);
		expect(runtime.findKey(undefined, () => true)).to.equal(undefined);
	});
});

describe('Listenfunktionen auf Empty', () => {
	it('liefern Empty', () => {
		expect(runtime.map(undefined, () => 1)).to.equal(undefined);
		expect(runtime.filterMap(undefined, () => 1)).to.equal(undefined);
		expect(slice(undefined, 1, undefined)).to.equal(undefined);
		expect(runtime.getLastElement(undefined)).to.equal(undefined);
	});
	it('forEach ruft den Callback nicht auf', () => {
		runtime.forEach(undefined, () => {
			throw new Error('aufgerufen');
		});
	});
	// Ein leeres Array kann nur aus fremdem Code kommen, das Ergebnis ist trotzdem Empty.
	it('map macht aus einem leeren Array Empty', () => {
		expect(runtime.map([], () => 1)).to.equal(undefined);
	});
	it('getLastElement', () => {
		expect(runtime.getLastElement([1, 2, 3])).to.equal(3);
	});
});

describe('Text, Datum und Konsole', () => {
	it('joinTexts mit und ohne Separator', () => {
		expect(joinTexts(['a', 'b'], ', ')).to.equal('a, b');
		expect(joinTexts(['a', 'b'], undefined)).to.equal('ab');
		expect(joinTexts(undefined, ',')).to.equal('');
	});
	it('error', () => {
		const result = runtime.error('kaputt');
		expect(result).to.be.instanceOf(Error);
		expect(result.message).to.equal('kaputt');
	});
	it('toIsoDateText', () => {
		expect(runtime.toIsoDateText(new Date(0))).to.equal('1970-01-01T00:00:00.000Z');
	});
	it('systemLog/write gibt alle Argumente aus', () => {
		const originalLog = console.log;
		const calls: unknown[][] = [];
		console.log = (...args: unknown[]) => {
			calls.push(args);
		};
		try {
			runtime.systemLog.write(1, 'a');
		}
		finally {
			console.log = originalLog;
		}
		expect(calls).to.deep.equal([[1, 'a']]);
	});
	it('repeat zählt ab 1', () => {
		const indices: number[] = [];
		runtime.repeat(3, index => indices.push(index));
		runtime.repeat(0, index => indices.push(index));
		expect(indices).to.deep.equal([1, 2, 3]);
	});
	it('runJs liefert den Wert des Ausdrucks und sieht keine lokalen Namen', () => {
		expect(runtime.runJs('1 + 2')).to.equal(3);
		expect(runtime.runJs('typeof _createFunction')).to.equal('undefined');
	});
	it('passt kein Zweig, bricht das Programm ab', () => {
		expect(() => runtime._noBranchMatched([1, 2])).to.throw('1,2 did not match any branch');
		expect(() => runtime._branch([1])).to.throw('1 did not match any branch');
	});
	it('_recordIndex merkt sich nur das zuletzt übergebene Element', () => {
		const recorded: [number, unknown][] = [];
		const wrapped = runtime._recordIndex((id, value) => {
			recorded.push([id, value]);
			return value;
		}, 4, (value, index) => (value as number) * index);
		expect(wrapped(5, 2)).to.equal(10);
		expect(recorded).to.deep.equal([[4, 2]]);
	});
});

const expectJsonError = reportAtCaller((json: string) => {
	expect(runtime._parseJson(json)).to.be.instanceOf(Error);
});
const expectJsonErrorMessage = reportAtCaller((json: string, message: string) => {
	const result = runtime._parseJson(json);
	expect(result).to.be.instanceOf(Error);
	expect((result as Error).message).to.equal(message);
});

describe('Rechnen mit Datum', () => {
	const local = (year: number, month: number, day: number, hour = 0, minute = 0) =>
		({ year, month, day, hour, minute, second: 0, millisecond: 0 });
	const addFixed = (date: Date, hours?: number, minutes?: number, seconds?: number, milliseconds?: number) =>
		runtime.addDate(date, hours, minutes, seconds, milliseconds);

	it('addDate rechnet feste Dauern unabhängig von der Zeitzone', () => {
		expect(addFixed(new Date('2026-03-28T11:00:00Z'), 24, 1, 2, 3)).to.deep.equal(new Date('2026-03-29T11:01:02.003Z'));
	});
	it('addDate außerhalb des Bereichs von Date liefert einen Error', () => {
		expect(addFixed(new Date(0), 1e15)).to.be.instanceOf(Error);
	});
	it('addLocalDateTime begrenzt auf den Monatsletzten', () => {
		expect(runtime.addLocalDateTime(local(2026, 1, 31, 12), undefined, 1, undefined)).to.deep.equal(local(2026, 2, 28, 12));
		expect(runtime.addLocalDateTime(local(2028, 2, 29), 1, undefined, undefined)).to.deep.equal(local(2029, 2, 28));
	});
	it('addLocalDateTime zählt Tage über Monats- und Jahresgrenzen', () => {
		expect(runtime.addLocalDateTime(local(2026, 12, 31), undefined, undefined, 1)).to.deep.equal(local(2027, 1, 1));
		expect(runtime.addLocalDateTime(local(2026, 1, 1), undefined, -1, -1)).to.deep.equal(local(2025, 11, 30));
	});
	it('addLocalDateTime bei einem Datum, das es nicht gibt, liefert einen Error', () => {
		expect(runtime.addLocalDateTime(local(2026, 2, 30), undefined, undefined, 1)).to.be.instanceOf(Error);
	});
	it('toLocalDateTime rechnet in der genannten Zeitzone', () => {
		expect(runtime.toLocalDateTime(new Date('2026-01-31T23:30:00Z'), 'Europe/Berlin')).to.deep.equal(local(2026, 2, 1, 0, 30));
		expect(runtime.toLocalDateTime(new Date('2026-01-31T23:30:00Z'), 'UTC')).to.deep.equal(local(2026, 1, 31, 23, 30));
	});
	it('toLocalDateTime bei unbekannter Zeitzone liefert einen Error', () => {
		expect(runtime.toLocalDateTime(new Date(0), 'Nirgendwo/Hier')).to.be.instanceOf(Error);
	});
	it('toDate ist die Umkehrung', () => {
		expect(runtime.toDate(local(2026, 2, 1, 0, 30), 'Europe/Berlin')).to.deep.equal(new Date('2026-01-31T23:30:00Z'));
	});
	it('toDate schiebt eine Uhrzeit in der Lücke der Zeitumstellung nach vorne', () => {
		expect(runtime.toDate(local(2026, 3, 29, 2, 30), 'Europe/Berlin')).to.deep.equal(new Date('2026-03-29T01:30:00Z'));
	});
	it('toDate nimmt bei einer doppelten Uhrzeit die erste', () => {
		expect(runtime.toDate(local(2026, 10, 25, 2, 30), 'Europe/Berlin')).to.deep.equal(new Date('2026-10-25T00:30:00Z'));
	});
});

describe('parseJson mit \\u-Escapes', () => {
	it('ein Paar ergibt ein Zeichen', () => {
		expect(parseJson('"\\ud83d\\ude00"')).to.equal('😀');
	});
	it('ein halbes Zeichen ist ein Fehler', () => {
		for (const json of ['"\\ud83d"', '"\\ude00"', '"\\ud83dx"', '"\\ud83d\\u0041"', '"\\ud83d\\n"', '"\\ud83d\\ud83d\\ude00"']) {
			expect(parseJson(json), json).to.be.an('error');
		}
	});
});

describe('parseJson bei ungültigem JSON', () => {
	it('ohne Wert oder mit unbekanntem Zeichen', () => {
		expectJsonError('');
		expectJsonError('x');
		expectJsonError('-');
		expectJsonError('nul');
		expectJsonError('1 2');
	});
	it('in einer Liste', () => {
		expectJsonError('[1 2]');
		expectJsonError('[x]');
		expectJsonError('[1');
	});
	it('in einem Objekt', () => {
		expectJsonError('{a:1}');
		expectJsonError('{"a" 1}');
		expectJsonError('{"a":x}');
		expectJsonError('{"a":1 "b":2}');
		expectJsonError('{"a');
	});
	it('ein fehlender Doppelpunkt meldet das Zeichen an seiner Stelle', () => {
		expectJsonErrorMessage('{"a" 1}', 'Invalid JSON. Unexpected character 1 at position 5 while parsing colon.');
	});
	it('eine nicht geschlossene Liste meldet das Ende des Texts', () => {
		expectJsonErrorMessage('[', 'Invalid JSON. Array not terminated.');
		expectJsonErrorMessage('[1', 'Invalid JSON. Array not terminated.');
		expectJsonErrorMessage('[1,', 'Invalid JSON. Array not terminated.');
		expectJsonErrorMessage('[1 ', 'Invalid JSON. Array not terminated.');
		expectJsonErrorMessage('{"a":[1', 'Invalid JSON. Array not terminated.');
	});
	it('ein nicht geschlossenes Objekt meldet das Ende des Texts', () => {
		expectJsonErrorMessage('{', 'Invalid JSON. Object not terminated.');
		expectJsonErrorMessage('{"a"', 'Invalid JSON. Object not terminated.');
		expectJsonErrorMessage('{"a":1', 'Invalid JSON. Object not terminated.');
		expectJsonErrorMessage('{"a":1,', 'Invalid JSON. Object not terminated.');
		expectJsonErrorMessage('{"a":1 ', 'Invalid JSON. Object not terminated.');
		expectJsonErrorMessage('[{"a":1', 'Invalid JSON. Object not terminated.');
	});
	it('in einem Text', () => {
		expectJsonError('"a');
		expectJsonError('"\\');
		expectJsonError('"\\u12');
		expectJsonError('"\\u12x4"');
		expectJsonError('"\\q"');
		expectJsonError('"\n"');
	});
	it('ein unbekanntes Escape meldet seinen Backslash', () => {
		expectJsonErrorMessage('"a\\q"', 'Invalid JSON. Invalid escape sequence \\q at position 2.');
	});
	it('das Ende des Texts anstelle eines Werts', () => {
		expectJsonErrorMessage('', 'Invalid JSON. Unexpected end.');
		expectJsonErrorMessage('[1, ', 'Invalid JSON. Unexpected end.');
		expectJsonErrorMessage('{"a":', 'Invalid JSON. Unexpected end.');
	});
	it('eine Position zählt Zeichen, auch jenseits von U+FFFF', () => {
		expectJsonErrorMessage('"😀" 😀', 'Invalid JSON. Unexpected extra character 😀 at position 4 after parsed value.');
		expectJsonErrorMessage('["😀" 1]', 'Invalid JSON. Unexpected character 1 at position 5 while parsing array.');
	});
	it('ein zu großer Exponent', () => {
		expectJsonErrorMessage('1e999999999999', 'Invalid JSON. Exponent out of range at position 0.');
		expectJsonErrorMessage('[0e-10001]', 'Invalid JSON. Exponent out of range at position 1.');
	});
	it('_createDecimal rechnet exakt', () => {
		expect(runtime._createDecimal(true, '1', '50', '1')).to.equal(-15);
		expect(runtime._createDecimal(false, '1', '5', '0')).to.deep.equal(fraction(3, 2));
		expect(runtime._createDecimal(false, '1', '', '10001')).to.equal(undefined);
	});
	it('der größte Exponent wird gelesen', () => {
		expect(parseJson('1e10000')).to.equal(10n ** 10000n);
		expect(toJson(parseJson('10e-00010000') as any)).to.equal(`0.${'0'.repeat(9998)}1`);
	});
	it('jedes Escape wird gelesen', () => {
		expect(parseJson('"\\"\\\\\\/\\b\\f\\n\\r\\t\\u00e4"')).to.equal('"\\/\b\f\n\r\tä');
	});
});

describe('toJson bei Werten außerhalb von JSON', () => {
	it('ein Bruch ohne Dezimaldarstellung wirft', () => {
		expect(() => toJson(fraction(1, 3) as any)).to.throw('Can not convert 1/3 to JSON');
	});
	it('null wie Empty', () => {
		expect(toJson(null as any)).to.equal('null');
		expect(toJson(undefined)).to.equal('null');
	});
});

//#endregion kleine Builtins

//#region parseJson

const expectParseJson = reportAtCaller((json: string, result?: any) => {
	const parserResult = parseJson(json);
	expect(parserResult).to.deep.equal(result);
});
// Die Meldung hängt von der JS-Engine ab und wird deshalb nicht geprüft
const expectParseJsonError = reportAtCaller((json: string) => {
	expect(parseJson(json)).to.be.instanceOf(Error);
});

describe('parseJson', () => {
	// null und leere Kollektionen werden zu Empty, vgl. Prinzip 6
	it('null', () => {
		expectParseJson('null', undefined);
	});
	it('true', () => {
		expectParseJson('true', true);
	});
	it('false', () => {
		expectParseJson('false', false);
	});
	it('12', () => {
		expectParseJson('12', 12);
	});
	it('12.3', () => {
		expectParseJson('12.3', fraction(123, 10));
	});
	it('-12.3', () => {
		expectParseJson('-12.3', fraction(-123, 10));
	});
	it('-12.3e-4', () => {
		expectParseJson('-12.3e-4', fraction(-123, 100000));
	});
	it('-12.3e+4', () => {
		expectParseJson('-12.3e+4', -123000);
	});
	it('"12"', () => {
		expectParseJson('"12"', '12');
	});
	it('   "12"  	\n\r', () => {
		expectParseJson('   "12"  	\n\r', '12');
	});
	it('"\\\\"', () => {
		expectParseJson('"\\\\"', '\\');
	});
	it('"\\u1234"', () => {
		expectParseJson('"\\u1234"', 'ሴ');
	});
	it('[  ]', () => {
		expectParseJson('[  ]', undefined);
	});
	it('[1]', () => {
		expectParseJson('[1]', [1]);
	});
	it('{"a":"b"}', () => {
		expectParseJson('{"a":"b"}', { a: 'b' });
	});
	it('[{"a":"b"}]', () => {
		expectParseJson('[{"a":"b"}]', [{ a: 'b' }]);
	});
	it('{}', () => {
		expectParseJson('{}', undefined);
	});
	// Das Feld bleibt mit Empty erhalten: der Import einer .json-Datei macht daraus ein
	// Dictionary-Feld, fehlte es, wäre der Zugriff darauf ein Typfehler.
	// deep.equal unterscheidet bei Objekten fehlenden Schlüssel und undefined.
	it('{"a":null}', () => {
		expectParseJson('{"a":null}', { a: undefined });
	});
	it('{"a":[]}', () => {
		expectParseJson('{"a":[]}', { a: undefined });
	});
	it('{"a":{}}', () => {
		expectParseJson('{"a":{}}', { a: undefined });
	});
	it('{"a":{"b":null}}', () => {
		expectParseJson('{"a":{"b":null}}', { a: { b: undefined } });
	});
	it('[1,null,2]', () => {
		const result = parseJson('[1,null,2]');
		expect(result).to.deep.equal([1, undefined, 2]);
		// deep.equal hält eine Lücke im Array für gleich
		expect(1 in (result as unknown[])).to.be.true;
	});
	// Fractions werden gekürzt wie Zahlenliterale in JUL
	it('0.5', () => {
		expectParseJson('0.5', fraction(1, 2));
	});
	it('1.50', () => {
		expectParseJson('1.50', fraction(3, 2));
	});
	it('2.0', () => {
		expectParseJson('2.0', 2);
	});
	it('-2.5e-1', () => {
		expectParseJson('-2.5e-1', fraction(-1, 4));
	});
	it('1e3', () => {
		expectParseJson('1e3', 1000);
	});
	it('-0', () => {
		expectParseJson('-0', 0);
	});
	it('12345678901234567890', () => {
		expectParseJson('12345678901234567890', 12345678901234567890n);
	});
	it('"a\\r\\nb"', () => {
		expectParseJson('"a\\r\\nb"', 'a\r\nb');
	});
	it('{"a":}', () => {
		expectParseJsonError('{"a":}');
	});
	it('[1,', () => {
		expectParseJsonError('[1,');
	});
	it("'x'", () => {
		expectParseJsonError("'x'");
	});
	// Steuerzeichen müssen in JSON-Strings escaped sein
	it('"a<U+0001>b"', () => {
		expectParseJsonError('"a\u0001b"');
	});
	it('"a<Zeilenumbruch>b"', () => {
		expectParseJsonError('"a\nb"');
	});
	it('"\\x"', () => {
		const result = parseJson('"\\x"');
		expect(result).to.be.instanceOf(Error);
		expect((result as Error).message).to.not.be.empty;
	});
	// Der Schlüssel darf nicht den Prototyp setzen, sonst verändert fremdes JSON (z.B. eine
	// HTTP-Antwort) das Verhalten des Objekts
	it('{"__proto__":{"a":1}}', () => {
		const result = parseJson('{"__proto__":{"a":1}}');
		expect(Object.getPrototypeOf(result)).to.equal(Object.prototype);
		expect(Object.keys(result as object)).to.deep.equal(['__proto__']);
		expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).to.deep.equal({ a: 1 });
	});
});

//#endregion parseJson

//#region toJson

const expectToJson = reportAtCaller((value: any, result: string) => {
	expect(toJson(value)).to.equal(result);
});

describe('toJson', () => {
	it('null', () => expectToJson(undefined, 'null'));
	it('true', () => expectToJson(true, 'true'));
	it('12', () => expectToJson(12, '12'));
	it('"ab"', () => expectToJson('ab', '"ab"'));
	it('[1,2]', () => expectToJson([1, 2], '[1,2]'));
	it('{"a":"b"}', () => expectToJson({ a: 'b' }, '{"a":"b"}'));
});

const expectJsonNumber = reportAtCaller((json: string) => {
	expect(toJson(parseJson(json) as runtime.RuntimeType)).to.equal(json);
});

describe('toJson mit Brüchen', () => {
	it('0.5', () => {
		expectJsonNumber('0.5');
	});
	it('negativ', () => {
		expectJsonNumber('-12.3');
	});
	it('Nullen hinter dem Punkt', () => {
		expectJsonNumber('0.0007');
	});
	it('jenseits des sicheren Bereichs', () => {
		expectJsonNumber('123456789012345678901234567890.125');
	});
	it('verschachtelt', () => {
		expectJsonNumber('{"a":[0.25,1]}');
	});
	it('Nenner nur mit Primfaktor 5', () => {
		expect(toJson(divide(1, 5) as runtime.RuntimeType)).to.equal('0.2');
	});
	// Der Checker lässt 1/3 nicht zu, über Any kommt es trotzdem an.
	it('nicht darstellbarer Bruch wirft', () => {
		expect(() => toJson(divide(1, 3) as runtime.RuntimeType)).to.throw('1/3');
	});
});

//#endregion toJson

//#region Boolean

describe('and', () => {
	it('returns true when all args are true', () => {
		expect(and(true, true)).to.equal(true);
	});
	it('returns false when one arg is false', () => {
		expect(and(true, false)).to.equal(false);
	});
});

describe('or', () => {
	it('returns true when one arg is true', () => {
		expect(or(false, true)).to.equal(false || true);
	});
	it('returns false when all args are false', () => {
		expect(or(false, false)).to.equal(false);
	});
});

//#endregion Boolean

//#region Rational

describe('add', () => {
	it('adds two integers', () => {
		expect(add(2, 3)).to.equal(5);
	});
	it('adds an integer and a fraction', () => {
		expect(add(1, fraction(1, 2))).to.deep.equal(fraction(3, 2));
	});
});

describe('subtract', () => {
	it('subtracts two integers', () => {
		expect(subtract(5, 3)).to.equal(2);
	});
	it('subtracts a fraction from an integer', () => {
		expect(subtract(1, fraction(1, 2))).to.deep.equal(fraction(1, 2));
	});
});

// Gleiche Zahlen sind gleiche Werte, unabhängig vom Rechenweg. Ein Bruch mit Nenner 1 ist ein Integer.
describe('Bruch kürzen', () => {
	const half = fraction(1, 2);
	const quarter = fraction(1, 4);
	it('add kürzt das Ergebnis', () => {
		expect(add(quarter, quarter)).to.deep.equal(half);
	});
	it('add normalisiert einen ganzzahligen Bruch zum Integer', () => {
		expect(add(half, half)).to.equal(1);
	});
	it('subtract kürzt das Ergebnis', () => {
		expect(subtract(fraction(3, 4), quarter)).to.deep.equal(half);
	});
	it('multiply kürzt das Ergebnis', () => {
		expect(multiply(half, fraction(2, 3))).to.deep.equal(fraction(1, 3));
	});
	it('equal gleicher Werte ist true', () => {
		expect(equal(add(quarter, quarter), half)).to.equal(true);
	});
});

describe('divide', () => {
	const half = fraction(1, 2);
	it('divides two integers exactly', () => {
		expect(divide(1, 2)).to.deep.equal(half);
	});
	it('returns an integer for a whole result', () => {
		expect(divide(6, 3)).to.equal(2);
	});
	it('divides an integer by a fraction', () => {
		expect(divide(1, half)).to.equal(2);
	});
	it('divides a fraction by an integer', () => {
		expect(divide(half, 2)).to.deep.equal(fraction(1, 4));
	});
	it('divides two fractions and reduces the result', () => {
		expect(divide(half, fraction(3, 4))).to.deep.equal(fraction(2, 3));
	});
	it('keeps the sign in the numerator for a negative divisor', () => {
		expect(divide(1, -2)).to.deep.equal(fraction(-1, 2));
	});
	it('divides zero to zero', () => {
		expect(divide(0, 5)).to.equal(0);
	});
});

describe('roundUp', () => {
	it('returns an integer unchanged', () => {
		expect(roundUp(3)).to.equal(3);
	});
	it('rounds a positive fraction up', () => {
		expect(roundUp(fraction(1, 2))).to.equal(1);
	});
	it('rounds a negative fraction up towards zero', () => {
		expect(roundUp(fraction(-3, 2))).to.equal(-1);
	});
	it('rounds a negative fraction between -1 and 0 to zero', () => {
		expect(roundUp(fraction(-1, 2))).to.equal(0);
	});
});

describe('toFloat', () => {
	it('converts an integer', () => {
		expect(toFloat(4)).to.equal(4);
	});
	it('converts a fraction', () => {
		expect(toFloat(fraction(1, 4))).to.equal(0.25);
	});
	it('returns Error for an integer beyond the float range', () => {
		expect(toFloat(10n ** 400n)).to.be.instanceOf(Error);
	});
	it('converts a fraction with huge numerator and denominator', () => {
		expect(toFloat(divide(10n ** 400n + 1n, 10n ** 400n))).to.equal(1);
		expect(toFloat(divide(-(3n * 10n ** 400n) - 1n, 2n * 10n ** 400n))).to.equal(-1.5);
	});
	it('converts a tiny fraction', () => {
		expect(toFloat(divide(1, 10n ** 310n))).to.equal(1e-310);
		expect(toFloat(divide(1, 10n ** 400n))).to.equal(0);
	});
	it('rundet nur einmal, auch wenn Zähler und Nenner keine Floats sind', () => {
		expect(toFloat(divide(453318440770452277669n, 510909528594874618685n))).to.equal(0.887277326804196);
	});
	it('returns Error for a fraction beyond the float range', () => {
		expect(toFloat(divide(10n ** 400n, 3))).to.be.instanceOf(Error);
	});
});

describe('endliche Floats', () => {
	it('divideFloat liefert bei Überlauf Error', () => {
		expect(divideFloat(1e308, 1e-10)).to.be.instanceOf(Error);
		expect(divideFloat(1, 2)).to.equal(0.5);
	});
	it('addFloat liefert bei Überlauf Error', () => {
		expect(addFloat(Number.MAX_VALUE, Number.MAX_VALUE)).to.be.instanceOf(Error);
	});
	it('_checkFloat macht aus einem nicht endlichen Ergebnis Error', () => {
		expect(_checkFloat(1.5)).to.equal(1.5);
		expect(_checkFloat(Infinity)).to.be.instanceOf(Error);
		expect(_checkFloat(NaN)).to.be.instanceOf(Error);
	});
	it('NaN und Infinity sind kein Float', () => {
		expect(_isOfType(NaN, Float)).to.equal(false);
		expect(_isOfType(Infinity, Float)).to.equal(false);
		expect(_isOfType(-Infinity, Float)).to.equal(false);
		expect(_isOfType(1.5, Float)).to.equal(true);
	});
	it('Infinity erfüllt keine Float-Grenze', () => {
		expect(_isOfType(Infinity, GreaterFloat(0))).to.equal(false);
		expect(_isOfType(-Infinity, LessFloat(0))).to.equal(false);
		expect(_isOfType(0.5, LessFloat(1))).to.equal(true);
	});
});

describe('toInteger', () => {
	it('rounds down', () => {
		expect(toInteger(1.7, 'down')).to.equal(1);
		expect(toInteger(-1.2, 'down')).to.equal(-2);
	});
	it('rounds up', () => {
		expect(toInteger(1.2, 'up')).to.equal(2);
		expect(toInteger(-1.7, 'up')).to.equal(-1);
	});
	it('truncates toward zero', () => {
		expect(toInteger(1.7, 'towardZero')).to.equal(1);
		expect(toInteger(-1.7, 'towardZero')).to.equal(-1);
	});
	it('rounds half away from zero', () => {
		expect(toInteger(2.5, 'nearest')).to.equal(3);
		expect(toInteger(-2.5, 'nearest')).to.equal(-3);
		expect(toInteger(-2.4, 'nearest')).to.equal(-2);
		expect(toInteger(-0.2, 'nearest')).to.equal(0);
	});
	it('keeps integral values and large values exact', () => {
		expect(toInteger(4, 'nearest')).to.equal(4);
		expect(toInteger(2 ** 60, 'down')).to.equal(2n ** 60n);
	});
});

describe('parseInteger', () => {
	it('parses a small integer as number', () => {
		expect(parseInteger('42')).to.equal(42);
	});
	it('parses a negative integer', () => {
		expect(parseInteger('-7')).to.equal(-7);
	});
	it('parses -0 as 0', () => {
		expect(Object.is(parseInteger('-0'), 0)).to.equal(true);
	});
	it('parses 15 digits as number', () => {
		expect(parseInteger('-999999999999999')).to.equal(-999999999999999);
	});
	it('parses the largest safe integer with 16 digits as number', () => {
		expect(parseInteger('9007199254740991')).to.equal(9007199254740991);
	});
	it('parses the smallest safe integer as number', () => {
		expect(parseInteger('-9007199254740991')).to.equal(-9007199254740991);
	});
	it('parses a long text with leading zeros as number', () => {
		expect(parseInteger('00000000000000000042')).to.equal(42);
	});
	it('parses 2^53 as bigint', () => {
		expect(parseInteger('9007199254740992')).to.equal(9007199254740992n);
	});
	it('keeps large values exact as bigint', () => {
		expect(parseInteger('9007199254740993')).to.equal(9007199254740993n);
	});
	it('keeps large negative values exact as bigint', () => {
		expect(parseInteger('-9007199254740993')).to.equal(-9007199254740993n);
	});
	it('returns Error for empty text', () => {
		expect(parseInteger('')).to.be.instanceOf(Error);
	});
	it('returns Error for whitespace', () => {
		expect(parseInteger(' 1')).to.be.instanceOf(Error);
	});
	it('returns Error for decimals', () => {
		expect(parseInteger('1.5')).to.be.instanceOf(Error);
	});
	it('returns Error for exponent', () => {
		expect(parseInteger('1e3')).to.be.instanceOf(Error);
	});
	it('returns Error for hex', () => {
		expect(parseInteger('0x10')).to.be.instanceOf(Error);
	});
});

describe('parseFloat', () => {
	it('returns Error for empty text', () => {
		expect(parseFloat('')).to.be.instanceOf(Error);
	});
	it('returns Error for whitespace only', () => {
		expect(parseFloat('  ')).to.be.instanceOf(Error);
	});
	it('returns Error for a number beyond the float range', () => {
		expect(parseFloat('1e999')).to.be.instanceOf(Error);
		expect(parseFloat('Infinity')).to.be.instanceOf(Error);
		expect(parseFloat('-Infinity')).to.be.instanceOf(Error);
	});
});

//#region Eigenschaften über zufällige Werte

function createRandomValues(seed: number) {
	const { int, pick, float } = createRandomPrimitives(seed);
	const texts = ['', 'a', 'ä€😀', '"', '\\', '\n\r\t', '\u0000', '\u2028', '\uffff', '§', '1', 'numerator'];
	const keys = ['a', 'b', '1', '', 'numerator', 'denominator', 'length', '__proto__', '"', 'ä'];
	const integer = (): runtime.RuntimeInteger => {
		const digitCount = pick([1, 2, 16, 17, 40]);
		const digits = Array.from({ length: digitCount }, () => int(9)).join('');
		return _toCanonicalInteger(BigInt(digits) * pick([1n, -1n]));
	};
	const nonZeroInteger = (): runtime.RuntimeInteger => {
		const value = integer();
		return value === 0 ? 1 : value;
	};
	/** Integer oder Decimal */
	const decimal = () => divide(integer(), _toCanonicalInteger(2n ** BigInt(int(20)) * 5n ** BigInt(int(20))));
	const rational = () => divide(integer(), nonZeroInteger());
	const json = (depth: number): unknown => {
		switch (int(depth ? 6 : 4)) {
			case 0:
				return undefined;
			case 1:
				return pick([true, false]);
			case 2:
				return integer();
			case 3:
				return decimal();
			case 4:
				return pick(texts);
			case 5:
				return Array.from({ length: 1 + int(3) }, () => json(depth - 1));
			default:
				return Object.fromEntries(Array.from({ length: 1 + int(3) }, () => [pick(keys), json(depth - 1)]));
		}
	};
	return { int, pick, float, integer, decimal, rational, json };
}

const expectForRandomValues = createPropertyCheck(createRandomValues);

/** Der exakte Wert eines Floats */
function floatToRational(value: number) {
	// 2^1074 macht jeden Float ganzzahlig, der Faktor wird dafür in endlichen Schritten angewandt.
	let scaled = value;
	let exponent = 0;
	while (!Number.isInteger(scaled)) {
		scaled *= 2;
		exponent++;
	}
	return divide(BigInt(scaled), 2n ** BigInt(exponent));
}

describe('Eigenschaften', () => {
	it('parseJson(toJson(x)) ist x, mit demselben Typ', () => {
		expectForRandomValues(values => {
			const value = values.json(3);
			return _isOfType(value, runtime.JsonValue)
				&& equal(parseJson(toJson(value as runtime.RuntimeType) as string), value);
		});
	});
	it('YAML liest jedes JSON wie parseJson', () => {
		expectForRandomValues(values => {
			const json = toJson(values.json(3) as runtime.RuntimeType) as string;
			const yaml = parseYaml(json);
			return yaml.type === 'value'
				&& equal(yaml.value as runtime.RuntimeType, runtime._parseJson(json) as runtime.RuntimeType);
		});
	});
	it('_shortValueToString ist der gekürzte ganze Text', () => {
		expectForRandomValues(values => {
			const value = values.json(5);
			return runtime._shortValueToString(value) === runtime._shortenViolationText(runtime.valueToString(value));
		});
	});
	it('gleiche Werte ergeben dasselbe JSON, unabhängig von der Reihenfolge der Felder', () => {
		const reverseFields = (value: unknown): unknown => {
			if (Array.isArray(value)) {
				return value.map(reverseFields);
			}
			return value && Object.getPrototypeOf(value) === Object.prototype
				? Object.fromEntries(Object.entries(value).reverse().map(([key, field]) => [key, reverseFields(field)]))
				: value;
		};
		expectForRandomValues(values => {
			const value = values.json(3);
			return toJson(value as runtime.RuntimeType) === toJson(reverseFields(value) as runtime.RuntimeType);
		});
	});
	it('compareOrdinal vergleicht wie die Folge der Codepoints', () => {
		const characters = ['a', 'b', 'ä', '\ud7ff', '\ue000', '\uffff', '😀', '😁', '\u{10ffff}'];
		expectForRandomValues(values => {
			const createText = () => Array.from({ length: values.int(4) }, () => values.pick(characters));
			const first = createText();
			const second = createText();
			const toKey = (text: string[]) => text.map(character => character.codePointAt(0)!.toString(16).padStart(6, '0')).join('');
			const [firstKey, secondKey] = [toKey(first), toKey(second)];
			const expected = firstKey < secondKey ? 'less' : firstKey > secondKey ? 'greater' : 'equal';
			return compareOrdinal(first.join(''), second.join('')) === expected;
		});
	});
	it('toJson liefert gültiges JSON', () => {
		expectForRandomValues(values => {
			JSON.parse(toJson(values.json(3) as runtime.RuntimeType) as string);
			return true;
		});
	});
	// Darauf verlassen sich === und equal: Gleiche Integer haben dieselbe Darstellung.
	it('als Integer gilt ein bigint nur in kanonischer Darstellung', () => {
		expectForRandomValues(values => {
			const value = BigInt(values.integer());
			return _isOfType(value, Integer) === (_toCanonicalInteger(value) === value);
		});
	});
	it('ein Bruch als Text ist ein Literal mit demselben Wert', () => {
		expectForRandomValues(values => {
			const value = values.rational();
			const { errors, expressions } = parseCode(`${value}`, 'dummy.jul').syntax;
			const literal = expressions?.[0];
			return !errors.length
				&& (literal?.type === 'fraction'
					? equal(divide(_toCanonicalInteger(literal.numerator), _toCanonicalInteger(literal.denominator)), value)
					: literal?.type === 'integer' && equal(_toCanonicalInteger(literal.value), value));
		});
	});
	it('jeder gerechnete Bruch ist gekürzt', () => {
		const isReduced = (value: unknown) => {
			if (!(value instanceof runtime._Fraction)) {
				return _isInteger(value);
			}
			const { numerator, denominator } = value;
			return BigInt(denominator) > 1n
				&& equal(divide(numerator, denominator), value);
		};
		expectForRandomValues(values => {
			const first = values.rational();
			const second = values.rational();
			return [add(first, second), subtract(first, second), multiply(first, second)].every(isReduced);
		});
	});
	// Darauf beruhen die Rückgabetypen von add, subtract und multiply in der core-lib.
	it('add, subtract und multiply bleiben im Dezimalen', () => {
		const IntegerOrDecimal = Or(Integer, runtime.Decimal);
		expectForRandomValues(values => {
			const first = values.decimal();
			const second = values.decimal();
			return [add(first, second), subtract(first, second), multiply(first, second)]
				.every(result => _isOfType(result, IntegerOrDecimal));
		});
	});
	it('equal hängt nicht davon ab, ob zwei gleiche Werte dasselbe Objekt sind', () => {
		expectForRandomValues((values, copies) => {
			const value = values.json(3);
			const other = values.json(3);
			const copy = copies.json(3);
			copies.json(3);
			return equal(value, copy)
				&& equal(value, value)
				&& equal(value, other) === equal(other, copy);
		});
	});
	// Darauf verlässt sich der Emitter, wenn er equal als === schreibt.
	it('=== ist dasselbe wie equal, sobald eine Seite kein Objekt ist', () => {
		expectForRandomValues(values => {
			const first = values.pick([values.float(), values.json(0)]);
			const second = values.pick([values.float(), values.json(2)]);
			return typeof first === 'object'
				|| (equal(first, second) === (first === second)
					&& equal(second, first) === (first === second));
		});
	});
	it('add und subtract heben sich auf', () => {
		expectForRandomValues(values => {
			const first = values.rational();
			const second = values.rational();
			return equal(subtract(add(first, second), second), first);
		});
	});
	it('eine Float-Rechnung ist das Ergebnis von JavaScript, nicht endlich wird es zu Error', () => {
		const isSameOrError = (result: number | Error, expected: number) => Number.isFinite(expected)
			? result === expected
			: result instanceof Error;
		expectForRandomValues(values => {
			const first = values.float();
			const second = values.float();
			return isSameOrError(addFloat(first, second) as number | Error, first + second)
				&& isSameOrError(subtractFloat(first, second) as number | Error, first - second)
				&& isSameOrError(multiplyFloat(first, second) as number | Error, first * second)
				&& (second === 0 || isSameOrError(divideFloat(first, second) as number | Error, first / second));
		});
	});
	it('toFloat liefert einen endlichen Float oder Error, auch bei riesigem Zähler und Nenner', () => {
		expectForRandomValues(values => {
			const huge = () => 10n ** BigInt(380 + values.int(40)) + BigInt(values.int(1000));
			const numerator = values.pick([huge(), -huge(), values.integer()]);
			const result = toFloat(divide(numerator, values.pick([huge(), 3n])));
			return result instanceof Error || Number.isFinite(result);
		});
	});
	it('toFloat liefert den nächstgelegenen Float', () => {
		const view = new DataView(new ArrayBuffer(8));
		const getNeighbor = (value: number, bitOffset: bigint): number => {
			view.setFloat64(0, value);
			view.setBigInt64(0, view.getBigInt64(0) + bitOffset);
			return view.getFloat64(0);
		};
		expectForRandomValues(values => {
			const create = () => _toCanonicalInteger(BigInt(1 + values.int(2 ** 31)) ** BigInt(1 + values.int(12)));
			// Bis zu den kleinsten Floats, die weniger Bits haben
			const rational = divide(create(), multiply(create(), 2n ** BigInt(values.pick([0, 0, values.int(1100)]))));
			const value = toFloat(rational) as number;
			/** Auf welcher Seite der Mitte zwischen value und seinem Nachbarn liegt der Bruch? 1: darüber */
			const compareWithMiddle = (bitOffset: bigint): number => {
				const difference = subtract(multiply(rational, 2), add(floatToRational(value), floatToRational(getNeighbor(value, bitOffset))));
				return Math.sign(Number(typeof difference === 'object' ? difference.numerator : difference));
			};
			return compareWithMiddle(1n) <= 0
				// Unter 0 liegt kein Nachbar, der Bruch ist positiv.
				&& (value === 0 || compareWithMiddle(-1n) >= 0);
		});
	});
	it('ein Float, exakt als Bruch geschrieben, ergibt über toFloat denselben Float', () => {
		expectForRandomValues(values => {
			const value = values.float();
			return toFloat(floatToRational(value)) === value;
		});
	});
	it('parseFloat(String(x)) ist x', () => {
		expectForRandomValues(values => {
			const value = values.float();
			return parseFloat(String(value)) === value;
		});
	});
});

//#endregion Eigenschaften über zufällige Werte

describe('Fraction', () => {
	const half = divide(1, 2);
	const record = { numerator: 1, denominator: 2 };
	const isOfType = (value: unknown, typeName: string) =>
		_isOfType(value, (runtime as unknown as { [name: string]: runtime.RuntimeType; })[typeName]);
	it('Bruch erfüllt Fraction und Decimal', () => {
		expect(isOfType(half, 'Fraction')).to.equal(true);
		expect(isOfType(half, 'Decimal')).to.equal(true);
	});
	it('1/3 erfüllt Fraction, nicht Decimal', () => {
		expect(isOfType(divide(1, 3), 'Fraction')).to.equal(true);
		expect(isOfType(divide(1, 3), 'Decimal')).to.equal(false);
	});
	it('Nenner mit weiterem Primfaktor ist nicht dezimal', () => {
		expect(isOfType(divide(1, 20), 'Decimal')).to.equal(true);
		expect(isOfType(divide(1, 60), 'Decimal')).to.equal(false);
	});
	it('gekürzter Record ist keine Fraction', () => {
		expect(isOfType(record, 'Fraction')).to.equal(false);
	});
	it('Bruch ist kein Dictionary', () => {
		expect(_isOfType(half, runtime.Dictionary(Integer))).to.equal(false);
		expect(_isOfType(half, { numerator: Integer, denominator: Integer })).to.equal(false);
	});
	it('Bruch und Record sind verschieden', () => {
		expect(equal(half, record)).to.equal(false);
		expect(equal(record, half)).to.equal(false);
	});
	it('gleiche Brüche sind gleich', () => {
		expect(equal(half, divide(2, 4))).to.equal(true);
		expect(equal(half, divide(1, 3))).to.equal(false);
	});
	it('Bruch als Literaltyp', () => {
		expect(_isOfType(divide(2, 4), half as unknown as runtime.RuntimeType)).to.equal(true);
		expect(_isOfType(divide(1, 3), half as unknown as runtime.RuntimeType)).to.equal(false);
		expect(_isOfType(record, half as unknown as runtime.RuntimeType)).to.equal(false);
	});
});

//#endregion Rational

//#region Any

describe('equal', () => {
	it('compares primitives by value', () => {
		expect(equal(1, 1)).to.equal(true);
	});
	it('compares lists element-wise', () => {
		expect(equal([1, 2], [1, 2])).to.equal(true);
		expect(equal([1, 2], [1, 3])).to.equal(false);
	});
	it('compares dictionaries field-wise', () => {
		expect(equal({ a: 1 }, { a: 1 })).to.equal(true);
		expect(equal({ a: 1 }, { a: 2 })).to.equal(false);
		expect(equal({ a: 1 }, { a: 1, b: 2 })).to.equal(false);
	});
	it('dictionaries with different keys are not equal, even if the values are undefined', () => {
		expect(equal({ a: undefined }, { b: undefined })).to.equal(false);
	});
	it('zwei Dates sind gleich, wenn sie denselben Zeitpunkt nennen', () => {
		expect(equal(new Date(0), new Date(0))).to.equal(true);
		expect(equal(new Date(0), new Date(5))).to.equal(false);
		expect(equal([new Date(0)], [new Date(5)])).to.equal(false);
	});
	it('zwei Errors sind gleich, wenn sie dieselbe Meldung haben', () => {
		expect(equal(new Error('a'), new Error('a'))).to.equal(true);
		expect(equal(new Error('a'), new Error('b'))).to.equal(false);
		expect(equal(Object.assign(new Error('a'), { code: 1 }), Object.assign(new Error('b'), { code: 1 }))).to.equal(false);
	});
	// Der Inhalt lässt sich nur asynchron lesen.
	it('ein Blob ist nur sich selbst gleich', () => {
		const blob = new Blob(['a']);
		expect(equal(blob, blob)).to.equal(true);
		expect(equal(blob, new Blob(['b']))).to.equal(false);
	});
	it('ein Wert mit eigener Klasse ist kein Dictionary', () => {
		expect(equal(new Date(0), {})).to.equal(false);
		expect(equal({}, new Error('a'))).to.equal(false);
		expect(equal(new Date(0), new Error('a'))).to.equal(false);
	});
	// Ihr Inhalt steht nicht in eigenen Feldern, zwei verschiedene sähen gleich aus.
	it('ein Objekt einer fremden Klasse ist nur sich selbst gleich', () => {
		const map = new Map([[1, 2]]);
		expect(equal(map, map)).to.equal(true);
		expect(equal(map, new Map([[1, 3]]))).to.equal(false);
		expect(equal({ a: map }, { a: map })).to.equal(true);
		expect(equal({ a: map }, { a: new Map([[1, 3]]) })).to.equal(false);
	});
	it('gleiche sichtbare Felder machen zwei Objekte einer Klasse nicht gleich', () => {
		class Counter {
			readonly #count: number;
			constructor(readonly name: string, count: number) {
				this.#count = count;
			}
			getCount(): number {
				return this.#count;
			}
		}
		expect(equal(new Counter('a', 1), new Counter('a', 2))).to.equal(false);
		expect(equal(new Counter('a', 1), { name: 'a' })).to.equal(false);
		expect(equal({ name: 'a' }, new Counter('a', 1))).to.equal(false);
	});
	it('ein einfaches Objekt ohne Prototyp oder aus einem anderen Fenster ist ein Dictionary', () => {
		expect(equal(Object.assign(Object.create(null), { a: 1 }), { a: 1 })).to.equal(true);
		expect(equal(runInNewContext('({ a: 1 })'), { a: 1 })).to.equal(true);
	});
	it('eine Funktion ist nur sich selbst gleich', () => {
		const createFunction = () => () => 1;
		const first = createFunction();
		expect(equal([first], [first])).to.equal(true);
		expect(equal(first, createFunction())).to.equal(false);
	});
});

//#endregion Any

//#region List

describe('_combineObject', () => {
	it('concatenates lists and skips empty parts', () => {
		const result = _combineObject(undefined, [1, 2], undefined, [3]);
		expect(result).to.deep.equal([1, 2, 3]);
	});
	// Auch ein einzelner Teil wird kopiert, nicht durchgereicht.
	it('copies a single list part', () => {
		const part = [1, 2];
		const result = _combineObject(part, undefined);
		expect(result).to.deep.equal([1, 2]);
		expect(result).not.to.equal(part);
	});
	it('merges dictionaries, later fields win', () => {
		const result = _combineObject(undefined, { a: 1, b: 2 }, { b: 20, c: 3 });
		expect(result).to.deep.equal({ a: 1, b: 20, c: 3 });
	});
	it('copies a single dictionary part', () => {
		const part = { a: 1 };
		const result = _combineObject(part);
		expect(result).to.deep.equal({ a: 1 });
		expect(result).not.to.equal(part);
	});
	it('returns undefined when all parts are empty', () => {
		expect(_combineObject(undefined, undefined)).to.equal(undefined);
	});
});

describe('flatten', () => {
	it('flattens one level and skips empty inner lists', () => {
		const result = flatten([[1, 2], undefined, [3, [4]]]);
		expect(result).to.deep.equal([1, 2, 3, [4]]);
	});
	it('returns undefined when every inner list is empty', () => {
		expect(flatten([undefined, undefined])).to.equal(undefined);
	});
	it('returns undefined for an empty value', () => {
		expect(flatten(undefined)).to.equal(undefined);
	});
});

describe('findFirstIndex', () => {
	it('finds the index of the first matching element (1-based)', () => {
		const result = findFirstIndex([1, 2, 3, 2], (value: number) => value === 2);
		expect(result).to.equal(2);
	});
	it('returns undefined when nothing matches', () => {
		const result = findFirstIndex([1, 2], (value: number) => value === 9);
		expect(result).to.equal(undefined);
	});
	it('returns undefined for an empty value', () => {
		const result = findFirstIndex(undefined, () => true);
		expect(result).to.equal(undefined);
	});
});

describe('findLastIndex', () => {
	it('finds the index of the last matching element (1-based)', () => {
		const result = findLastIndex([1, 2, 3, 2], (value: number) => value === 2);
		expect(result).to.equal(4);
	});
	it('returns undefined when nothing matches', () => {
		const result = findLastIndex([1, 2], (value: number) => value === 9);
		expect(result).to.equal(undefined);
	});
	it('returns undefined for an empty value', () => {
		expect(findLastIndex(undefined, () => true)).to.equal(undefined);
	});
});

// Die Listenfunktionen der Runtime laufen nur, wo der Emitter die Schleife nicht selbst schreibt
// (Callback als Wert). Geprüft wird je Funktion der 1-basierte Index und die leere Liste als undefined.
describe('Listenfunktionen mit Callback', () => {
	it('map übergibt Wert und 1-basierten Index', () => {
		expect(runtime.map([5, 6], (value: number, index: number) => value * 10 + index)).to.deep.equal([51, 62]);
	});
	it('map auf Empty liefert Empty', () => {
		expect(runtime.map(undefined, () => 1)).to.equal(undefined);
	});
	it('filter behält die Elemente mit wahrem Prädikat, Index 1-basiert', () => {
		expect(runtime.filter([5, 6, 7], (_value: number, index: number) => index !== 2)).to.deep.equal([5, 7]);
	});
	it('filter ohne Treffer liefert Empty', () => {
		expect(runtime.filter([5, 6], () => false)).to.equal(undefined);
	});
	it('filterMap lässt undefined weg, Index 1-basiert', () => {
		const result = runtime.filterMap([5, 6, 7], (value: number, index: number) => index === 2 ? undefined : value + index);
		expect(result).to.deep.equal([6, 10]);
	});
	it('filterMap ohne Ergebnis liefert Empty', () => {
		expect(runtime.filterMap([5], () => undefined)).to.equal(undefined);
	});
	it('findFirst liefert das erste passende Element', () => {
		expect(runtime.findFirst([1, 2, 3, 4], (value: number) => value > 2)).to.equal(3);
	});
	it('findFirst übergibt den 1-basierten Index', () => {
		expect(runtime.findFirst([7, 8, 9], (_value: number, index: number) => index === 2)).to.equal(8);
	});
	it('findFirst ohne Treffer liefert Empty', () => {
		expect(runtime.findFirst([1], () => false)).to.equal(undefined);
	});
	it('findFirst auf Empty liefert Empty', () => {
		expect(runtime.findFirst(undefined, () => true)).to.equal(undefined);
	});
	it('findLast liefert das letzte passende Element', () => {
		expect(runtime.findLast([1, 2, 3, 4], (value: number) => value < 3)).to.equal(2);
	});
	it('findLast übergibt den 1-basierten Index', () => {
		expect(runtime.findLast([7, 8, 9], (_value: number, index: number) => index <= 2)).to.equal(8);
	});
	it('findLast ohne Treffer liefert Empty', () => {
		expect(runtime.findLast([1], () => false)).to.equal(undefined);
	});
	it('findLast auf Empty liefert Empty', () => {
		expect(runtime.findLast(undefined, () => true)).to.equal(undefined);
	});
	it('forEach ruft den Callback je Element mit 1-basiertem Index in Reihenfolge', () => {
		const calls: [number, number][] = [];
		runtime.forEach([5, 6], (value: number, index: number) => {
			calls.push([value, index]);
		});
		expect(calls).to.deep.equal([[5, 1], [6, 2]]);
	});
	it('exists bricht nach dem ersten Treffer ab', () => {
		const seen: number[] = [];
		const result = runtime.exists([1, 2, 3], (value: number, index: number) => {
			seen.push(index);
			return value === 2;
		});
		expect(result).to.equal(true);
		expect(seen).to.deep.equal([1, 2]);
	});
	it('exists ohne Treffer ist false', () => {
		expect(runtime.exists([1], () => false)).to.equal(false);
	});
	it('exists auf Empty ist false', () => {
		expect(runtime.exists(undefined, () => true)).to.equal(false);
	});
	it('all bricht nach dem ersten falschen Element ab', () => {
		const seen: number[] = [];
		const result = runtime.all([1, 2, 3], (value: number, index: number) => {
			seen.push(index);
			return value !== 2;
		});
		expect(result).to.equal(false);
		expect(seen).to.deep.equal([1, 2]);
	});
	it('all auf Empty ist true', () => {
		expect(runtime.all(undefined, () => false)).to.equal(true);
	});
	it('aggregate faltet von links mit 1-basiertem Index', () => {
		const result = runtime.aggregate([5, 6], undefined, '', (accumulator: string, value: number, index: number) => `${accumulator}${value}:${index};`);
		expect(result).to.equal('5:1;6:2;');
	});
	it('aggregate auf Empty liefert den Startwert', () => {
		expect(runtime.aggregate(undefined, undefined, 7, () => 0)).to.equal(7);
	});
});

describe('slice', () => {
	it('beginnt frühestens beim ersten Element', () => {
		expect(slice([1, 2, 3], 0, undefined)).to.deep.equal([1, 2, 3]);
	});
	it('zählt einen negativen Start nicht vom Ende', () => {
		expect(slice([1, 2, 3], -1, 2)).to.deep.equal([1, 2]);
	});
	it('ergibt Empty bei einem Ende vor dem ersten Element', () => {
		expect(slice([1, 2, 3], 1, -1)).to.equal(undefined);
	});
	it('endet spätestens beim letzten Element', () => {
		expect(slice([1, 2, 3], 2, 9)).to.deep.equal([2, 3]);
	});
});

describe('splitText', () => {
	it('liefert bei leerem Text und leerem Separator den leeren Text', () => {
		expect(splitText('', '')).to.deep.equal(['']);
	});
	it('zerlegt am Separator', () => {
		expect(splitText('a-b-c', '-')).to.deep.equal(['a', 'b', 'c']);
	});
	it('liefert den ganzen Text, wenn der Separator fehlt', () => {
		expect(splitText('abc', '-')).to.deep.equal(['abc']);
	});
	it('liefert bei leerem Text eine Liste mit einem leeren Text', () => {
		expect(splitText('', '-')).to.deep.equal(['']);
	});
	it('behält leere Teile bei aufeinanderfolgenden Separatoren', () => {
		expect(splitText('a--b', '-')).to.deep.equal(['a', '', 'b']);
	});
	it('zerlegt bei leerem Separator in einzelne Zeichen', () => {
		expect(splitText('abc', '')).to.deep.equal(['a', 'b', 'c']);
	});
	it('leerer Separator zerlegt kein Zeichen in Hälften', () => {
		expect(splitText('a😀b', '')).to.deep.equal(['a', '😀', 'b']);
	});
});

describe('compareOrdinal', () => {
	it('liefert less, equal und greater', () => {
		expect(compareOrdinal('a', 'b')).to.equal('less');
		expect(compareOrdinal('b', 'b')).to.equal('equal');
		expect(compareOrdinal('c', 'b')).to.equal('greater');
	});
	it('ordnet Großbuchstaben vor Kleinbuchstaben', () => {
		expect(compareOrdinal('B', 'a')).to.equal('less');
	});
	it('vergleicht Ziffern als Text, nicht als Zahl', () => {
		expect(compareOrdinal('a10', 'a2')).to.equal('less');
	});
	it('ein Text steht vor seiner Verlängerung', () => {
		expect(compareOrdinal('ab', 'abc')).to.equal('less');
		expect(compareOrdinal('abc', 'ab')).to.equal('greater');
	});
	it('zählt Codepoints, nicht UTF-16-Hälften', () => {
		expect(compareOrdinal('😀', '\ufb00')).to.equal('greater');
		expect(compareOrdinal('\ufb00', '😀')).to.equal('less');
		expect(compareOrdinal('😀', '😁')).to.equal('less');
		expect(compareOrdinal('ä', '😀')).to.equal('less');
	});
});

describe('toLowerCase', () => {
	it('wandelt Großbuchstaben in Kleinbuchstaben', () => {
		expect(toLowerCase('Fortune Lady')).to.equal('fortune lady');
	});
	it('wandelt Umlaute und lässt ß unverändert', () => {
		expect(toLowerCase('ÄÖÜß')).to.equal('äöüß');
	});
	it('lässt Ziffern und Satzzeichen unverändert', () => {
		expect(toLowerCase('ATK:1-2')).to.equal('atk:1-2');
	});
});

describe('sort', () => {
	const compareNumbers = (first: number, second: number) => first < second
		? 'less'
		: first > second
			? 'greater'
			: 'equal';
	it('sortiert aufsteigend', () => {
		expect(sort([3, 1, 2], compareNumbers)).to.deep.equal([1, 2, 3]);
	});
	it('mutiert die Eingabe nicht', () => {
		const values = [3, 1, 2];
		sort(values, compareNumbers);
		expect(values).to.deep.equal([3, 1, 2]);
	});
	it('ist stabil bei gleichen Schlüsseln', () => {
		const values = [
			{ key: 2, name: 'a' },
			{ key: 1, name: 'b' },
			{ key: 2, name: 'c' },
			{ key: 1, name: 'd' },
		];
		const sorted = sort(values, (first, second) => compareNumbers(first.key, second.key));
		expect(sorted!.map(value => value.name)).to.deep.equal(['b', 'd', 'a', 'c']);
	});
	it('liefert empty für empty', () => {
		expect(sort(undefined, compareNumbers)).to.equal(undefined);
	});
	it('auch die Stelle von Empty bestimmt compare', () => {
		const emptyFirst = (first: number | undefined, second: number | undefined) => compareNumbers(first ?? 0, second ?? 0);
		expect(sort([3, undefined, 1, undefined, 2], emptyFirst)).to.deep.equal([undefined, undefined, 1, 2, 3]);
	});
});

/**
 * Die Namen der Einzelparameter, die _createFunction an die Funktion gehängt hat, undefined ohne params.
 */
function getParamNames(fn: Function): string[] | undefined {
	return (fn as { params?: { singleNames?: { name: string; }[]; }; }).params?.singleNames?.map(param => param.name);
}

describe('getElement/setElement', () => {
	it('getElement hat die Parameter values und index', () => {
		expect(getParamNames(getElement)).to.deep.equal(['values', 'index']);
	});
	it('setElement hat die Parameter values, index und value', () => {
		expect(getParamNames(setElement)).to.deep.equal(['values', 'index', 'value']);
	});
	it('WithElementAt lässt an einer Position, die es nicht gibt, keinen Wert zu', () => {
		const pair = { [_julTypeSymbol]: 'tuple', ElementTypes: [Integer, Integer] };
		expect(runtime.WithElementAt(pair, 2, _Text)).to.deep.equal([Integer, _Text]);
		expect(runtime.WithElementAt(pair, 3, _Text)).to.deep.equal(Or());
		expect(runtime.WithElementAt(pair, 0, _Text)).to.deep.equal(Or());
		expect(runtime.WithElementAt(runtime.Empty, 1, _Text)).to.deep.equal(Or());
	});
	it('setElement ersetzt ein Element in einer Kopie', () => {
		const values = [1, 2, 3];
		expect(setElement(values, 2, 5)).to.deep.equal([1, 5, 3]);
		expect(values).to.deep.equal([1, 2, 3]);
	});
});

//#endregion List

//#region Dictionary

describe('removeField', () => {
	it('removes the field and keeps the others', () => {
		const dictionary = { a: 1, b: 2 };
		const result = removeField(dictionary, 'a');
		expect(result).to.deep.equal({ b: 2 });
		expect(dictionary).to.deep.equal({ a: 1, b: 2 });
	});
	it('keeps the content when the key is missing', () => {
		const result = removeField({ a: 1 }, 'x');
		expect(result).to.deep.equal({ a: 1 });
	});
	it('returns undefined when no field is left', () => {
		const result = removeField({ a: 1 }, 'a');
		expect(result).to.equal(undefined);
	});
	it('returns undefined for an empty value', () => {
		const result = removeField(undefined, 'a');
		expect(result).to.equal(undefined);
	});
});

//#endregion Dictionary

//#region Text

describe('Regex über Codepoints', () => {
	it('ein Zeichen jenseits von U+FFFF ist ein Zeichen', () => {
		expect(matchRegex('😀', parseRegex('^(.)$') as RegExp)?.unnamedCaptures).to.deep.equal(['😀', '😀']);
		expect(matchRegex('😀', _createRegex(['^', '$'], [/./u]))?.unnamedCaptures).to.deep.equal(['😀']);
	});
	it('escapeRegex ergibt für jedes Satzzeichen ein gültiges Pattern', () => {
		const punctuation = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
		expect(matchRegex(punctuation, escapeRegex(punctuation))?.unnamedCaptures).to.deep.equal([punctuation]);
	});
});

describe('matchRegex', () => {
	it('liefert die Captures eines Matches', () => {
		expect(matchRegex('2024-01', /(?<year>\d+)-(\d+)/)).to.deep.equal({
			namedCaptures: { year: '2024' },
			unnamedCaptures: ['2024-01', '2024', '01'],
		});
	});
	it('ohne benannte Gruppen sind die benannten Captures Empty', () => {
		expect(matchRegex('a', /(a)/)).to.deep.equal({
			namedCaptures: undefined,
			unnamedCaptures: ['a', 'a'],
		});
	});
	it('eine Gruppe ohne Beteiligung ist Empty', () => {
		expect(matchRegex('b', /(a)?b/)?.unnamedCaptures).to.deep.equal(['b', undefined]);
	});
	it('ohne Match Empty', () => {
		expect(matchRegex('abc', /\d+/)).to.equal(undefined);
	});
});

describe('parseRegex', () => {
	it('erzeugt ein RegExp', () => {
		expect(parseRegex('a+')).to.deep.equal(/a+/u);
	});
	it('liefert Error bei einem ungültigen Pattern', () => {
		expect(parseRegex('(')).to.be.instanceOf(Error);
	});
});

describe('escapeRegex', () => {
	it('matcht genau den Text', () => {
		const pattern = escapeRegex('a.b\\c)');
		expect(pattern.test('a.b\\c)')).to.equal(true);
		expect(pattern.test('axb\\c)')).to.equal(false);
	});
	it('hat keine Gruppen', () => {
		expect(matchRegex('(x)', escapeRegex('(x)'))?.unnamedCaptures).to.deep.equal(['(x)']);
	});
});

describe('_createRegex', () => {
	it('ein Quantor gilt für das ganze Teilmuster', () => {
		const pattern = _createRegex(['^', '+$'], [/ab/]);
		expect(pattern.source).to.equal('^(?:ab)+$');
		expect(pattern.test('abab')).to.equal(true);
	});
	it('ein Rückverweis verschmilzt nicht mit einer folgenden Ziffer', () => {
		expect(_createRegex(['(a)\\1', ''], [/0/]).test('aa0')).to.equal(true);
	});
	it('ein escaptes Teilmuster wird literal eingesetzt', () => {
		expect(_createRegex(['^', '$'], [escapeRegex('a.b')]).test('axb')).to.equal(false);
	});
});

describe('_tryCreateRegex', () => {
	it('liefert Error bei doppelten Gruppennamen', () => {
		expect(_tryCreateRegex(['', ''], [/(?<a>x)/, /(?<a>y)/])).to.be.instanceOf(Error);
	});
	it('liefert das RegExp ohne Fehler', () => {
		expect(_tryCreateRegex(['^', ''], [/x/])).to.deep.equal(/^(?:x)/u);
	});
});

describe('Regex als Wert', () => {
	it('equal vergleicht das Pattern', () => {
		expect(equal(/a/, /a/)).to.equal(true);
		expect(equal(/a/, /b/)).to.equal(false);
	});
	it('toJson liefert das Pattern als Text', () => {
		expect(toJson(/a+/ as unknown as runtime.RuntimeType)).to.equal('"a+"');
	});
	it('_isOfType erkennt ein RegExp', () => {
		expect(_isOfType(/a/, runtime._Regex)).to.equal(true);
		expect(_isOfType('a', runtime._Regex)).to.equal(false);
	});
});

//#endregion Text

//#region Date

//#endregion Date

//#region Stream

/** createStream mit any statt der gewachsenen Typen der Runtime, der Werttyp spielt in den Tests keine Rolle. */
function createSource(initialValue: unknown): { value$: any; push: (value: unknown) => void; } {
	return createStream(runtime.Any, initialValue);
}

describe('_isStream', () => {
	it('erkennt nur den Stream selbst, nicht das Dictionary aus createStream', () => {
		const source = createSource(1);
		expect([source.value$, source, { a: 1 }, [1], undefined].map(value => runtime._isStream(value)))
			.to.deep.equal([true, false, false, false, false]);
	});
});

describe('createStream/subscribe', () => {
	it('notifies subscribers of pushed values, starting with the initial value', () => {
		const { value$: stream$, push: pushStream } = createSource(1);
		const values: number[] = [];
		subscribe(stream$, (value: number) => values.push(value));
		pushStream(2);
		pushStream(3);
		expect(values).to.deep.equal([1, 2, 3]);
	});
	it('notifies all listeners even if one unsubscribes during the notification', () => {
		const { value$: stream$, push: pushStream } = createSource(1);
		const values: number[] = [];
		const unsubscribe = subscribe(stream$, (value: number) => {
			if (value === 2) {
				unsubscribe();
			}
		});
		subscribe(stream$, (value: number) => values.push(value));
		pushStream(2);
		expect(values).to.deep.equal([1, 2]);
	});
});

describe('createStream', () => {
	// Als Zweig einer Verzweigung wählt der Parametertyp aus, der Checker verlässt sich darauf.
	it('push passt in einer Verzweigung nur auf den Werttyp', () => {
		const { value$, push } = createStream(Integer, 1);
		runtime._branch([2], push as any, runtime._createFunction(() => undefined, {}));
		runtime._branch(['a'], push as any, runtime._createFunction(() => undefined, {}));
		expect(getCurrentValue(value$ as any)).to.equal(2);
	});
	it('push meldet ein anderes Objekt derselben fremden Klasse', () => {
		const first = new Map([[1, 1]]);
		const second = new Map([[2, 2]]);
		const { value$, push } = createSource(first);
		const values: unknown[] = [];
		subscribe(value$, (value: unknown) => values.push(value));
		push(first);
		push(second);
		expect(values.length).to.equal(2);
		expect(values[1]).to.equal(second);
	});
	it('push auf einen beendeten Stream wirft', () => {
		const { value$, push } = createSource(1);
		complete(value$);
		expect(() => push(2)).to.throw('Can not push to completed stream.');
	});
});

describe('getCurrentValue', () => {
	it('liefert den zuletzt eingetragenen Wert', () => {
		const { value$: stream$, push: pushStream } = createSource(1);
		pushStream(2);
		expect(getCurrentValue(stream$)).to.equal(2);
	});
});

describe('completed$', () => {
	it('creates an already completed stream with the initial value', () => {
		const stream$: any = completed$(5);
		expect(stream$.completed).to.equal(true);
		expect(stream$.lastValue).to.equal(5);
	});
});

describe('take$', () => {
	it('completes after the given amount of values', () => {
		const { value$: source$, push: pushSource } = createSource(1);
		const taken$ = take$(source$, 2);
		const values: number[] = [];
		subscribe(taken$, (value: any) => values.push(value));
		pushSource(2);
		pushSource(3);
		expect(values).to.deep.equal([1, 2, 3]);
		expect((taken$ as any).completed).to.equal(true);
	});
});

describe('takeUntil$', () => {
	it('follows the source until the signal pushes a value', () => {
		const { value$: source$, push: pushSource } = createSource(1);
		const { value$: signal$, push: pushSignal } = createSource('start');
		const taken$ = takeUntil$(source$, signal$);
		const values: number[] = [];
		subscribe(taken$, (value: any) => values.push(value));
		pushSource(2);
		pushSignal('stop');
		pushSource(3);
		expect(values).to.deep.equal([1, 2]);
		expect((taken$ as any).completed).to.equal(true);
	});
	// Nur ein neuer Wert beendet, nicht der, den das Signal beim Anlegen schon hat.
	it('is not ended by the current value of the signal', () => {
		const { value$: source$ } = createSource(1);
		const { value$: signal$ } = createSource('start');
		const taken$ = takeUntil$(source$, signal$);
		expect((taken$ as any).completed).to.equal(false);
	});
	it('completes when the signal completes', () => {
		const { value$: source$ } = createSource(1);
		const { value$: signal$ } = createSource('start');
		const taken$ = takeUntil$(source$, signal$);
		complete(signal$);
		expect((taken$ as any).completed).to.equal(true);
	});
	it('completes immediately with an already completed signal', () => {
		const { value$: source$ } = createSource(1);
		const taken$ = takeUntil$(source$, completed$('stop'));
		expect((taken$ as any).completed).to.equal(true);
	});
	it('completes when the source completes', () => {
		const { value$: source$ } = createSource(1);
		const { value$: signal$ } = createSource('start');
		const taken$ = takeUntil$(source$, signal$);
		complete(source$);
		expect((taken$ as any).completed).to.equal(true);
	});
	// Beendet wird nur der neue Stream: die Quelle läuft weiter, hält aber keinen Listener mehr.
	it('unsubscribes from source and signal when ended, without completing the source', () => {
		const { value$: source$ } = createSource(1);
		const { value$: signal$, push: pushSignal } = createSource('start');
		const taken$ = takeUntil$(source$, signal$);
		subscribe(taken$, () => { });
		pushSignal('stop');
		expect((source$ as any).completed).to.equal(false);
		expect((source$ as any).listeners).to.have.length(0);
		expect((signal$ as any).listeners).to.have.length(0);
	});
	// Das Signal kann weitere Abonnenten haben, die denselben Wert erwarten.
	it('lets other subscribers of the signal receive the value that ends it', () => {
		const { value$: source$ } = createSource(1);
		const { value$: signal$, push: pushSignal } = createSource('start');
		takeUntil$(source$, signal$);
		const values: string[] = [];
		subscribe(signal$, (value: string) => values.push(value));
		pushSignal('stop');
		expect(values).to.deep.equal(['start', 'stop']);
	});
});

/**
 * Ersetzt setTimeout und setInterval in den Tests des umgebenden describe. Die Zeit vergeht nur über
 * tick, das den ältesten laufenden Timer auslöst. So wartet kein Test wirklich.
 */
function useManualTimers(): { tick: () => void; getActiveCount: () => number; } {
	const original = {
		setTimeout: globalThis.setTimeout,
		clearTimeout: globalThis.clearTimeout,
		setInterval: globalThis.setInterval,
		clearInterval: globalThis.clearInterval,
	};
	const activeTimers = new Map<number, () => void>();
	beforeEach(() => {
		activeTimers.clear();
		let nextTimerId = 1;
		const clearTimer = ((timerId: number) => {
			activeTimers.delete(timerId);
		}) as any;
		globalThis.setTimeout = ((callback: () => void) => {
			const timerId = nextTimerId++;
			activeTimers.set(timerId, () => {
				activeTimers.delete(timerId);
				callback();
			});
			return timerId;
		}) as any;
		globalThis.setInterval = ((callback: () => void) => {
			const timerId = nextTimerId++;
			activeTimers.set(timerId, callback);
			return timerId;
		}) as any;
		globalThis.clearTimeout = clearTimer;
		globalThis.clearInterval = clearTimer;
	});
	afterEach(() => {
		Object.assign(globalThis, original);
	});
	return {
		tick: () => {
			[...activeTimers.values()][0]!();
		},
		getActiveCount: () => activeTimers.size,
	};
}

describe('interval$', () => {
	const { tick, getActiveCount } = useManualTimers();
	it('starts at 0 and counts the elapsed intervals', () => {
		const ticks$ = interval$(1000, undefined, systemClock);
		const values: number[] = [];
		subscribe(ticks$, (value: number) => values.push(value));
		tick();
		tick();
		expect(values).to.deep.equal([0, 1, 2]);
		complete(ticks$);
	});
	it('completes after count intervals', () => {
		const ticks$ = interval$(1000, 2, systemClock);
		const values: number[] = [];
		subscribe(ticks$, (value: number) => values.push(value));
		tick();
		tick();
		expect(values).to.deep.equal([0, 1, 2]);
		expect((ticks$ as any).completed).to.equal(true);
		expect(getActiveCount()).to.equal(0);
	});
	// Mit count 0 ist nichts abzuwarten: Startwert 0, sofort beendet, kein Intervall.
	it('completes immediately with count 0', () => {
		const ticks$ = interval$(1000, 0, systemClock);
		expect((ticks$ as any).lastValue).to.equal(0);
		expect((ticks$ as any).completed).to.equal(true);
		expect(getActiveCount()).to.equal(0);
	});
	it('clears its interval when completed', () => {
		const ticks$ = interval$(1000, undefined, systemClock);
		complete(ticks$);
		expect(getActiveCount()).to.equal(0);
	});
	// Beendet ein Listener den Stream beim Tick, läuft das Intervall nicht weiter.
	it('clears its interval when a listener completes it on a tick', () => {
		const ticks$ = interval$(1000, undefined, systemClock);
		subscribe(ticks$, (value: number) => {
			if (value === 1) {
				complete(ticks$);
			}
		});
		tick();
		expect(getActiveCount()).to.equal(0);
	});
});

describe('delay$', () => {
	const { tick, getActiveCount } = useManualTimers();
	it('starts empty, delivers the value after the delay and completes', () => {
		const delayed$ = delay$(1000, 'value', systemClock);
		const values: unknown[] = [];
		subscribe(delayed$, (value: unknown) => values.push(value));
		expect(values).to.deep.equal([undefined]);
		tick();
		expect(values).to.deep.equal([undefined, 'value']);
		expect((delayed$ as any).completed).to.equal(true);
	});
	// Früh beendet: kein push auf den beendeten Stream, der Timeout ist gelöscht.
	it('clears the timeout and delivers nothing when completed early', () => {
		const delayed$ = delay$(1000, 'value', systemClock);
		const values: unknown[] = [];
		subscribe(delayed$, (value: unknown) => values.push(value));
		complete(delayed$);
		expect(getActiveCount()).to.equal(0);
		expect(values).to.deep.equal([undefined]);
	});
});

/** Was run an unbehandelten Rejections auslöst, als Text. */
async function collectRejections(run: () => void): Promise<string[]> {
	const rejections: string[] = [];
	const mochaListeners = process.listeners('unhandledRejection');
	process.removeAllListeners('unhandledRejection');
	process.on('unhandledRejection', reason => rejections.push(String(reason)));
	try {
		run();
		await new Promise(resolve => setImmediate(resolve));
		await new Promise(resolve => setImmediate(resolve));
		return rejections;
	}
	finally {
		process.removeAllListeners('unhandledRejection');
		mochaListeners.forEach(listener => process.on('unhandledRejection', listener));
	}
}

describe('systemHttp textRequest$', () => {
	const { tick, getActiveCount } = useManualTimers();
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});
	// Ein Server, der nie antwortet: fetch endet erst, wenn die Anfrage abgebrochen wird.
	function fetchNeverAnswering(): typeof fetch {
		return (_input, init) => new Promise((_resolve, reject) => {
			init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
		});
	}
	const requestText = async () => {
		const response$: any = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
		await new Promise<void>(resolve => response$.onCompleted(resolve));
		return response$.lastValue;
	};
	it('ends with a timeout when no answer arrives in time', async () => {
		globalThis.fetch = fetchNeverAnswering();
		const response$ = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
		tick();
		await new Promise(resolve => (response$ as any).onCompleted(resolve));
		expect((response$ as any).lastValue).to.deep.equal({ type: 'timeout' });
	});
	it('läuft die Zeit erst beim Lesen der Antwort ab, ist das auch ein Timeout', async () => {
		globalThis.fetch = async (_input, init) => new Response(new ReadableStream({
			start: controller => {
				init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason));
			},
		}));
		const response$: any = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
		await new Promise(resolve => setImmediate(resolve));
		tick();
		await new Promise<void>(resolve => response$.onCompleted(resolve));
		expect(response$.lastValue).to.deep.equal({ type: 'timeout' });
	});
	it('ohne Antwort ein Netzfehler, mit der Ursache in der Meldung', async () => {
		globalThis.fetch = async () => {
			throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND example.org') });
		};
		expect(await requestText()).to.deep.equal({ type: 'network', message: 'fetch failed: getaddrinfo ENOTFOUND example.org' });
		expect(getActiveCount()).to.equal(0);
	});
	it('ein Netzfehler ohne Ursache nennt nur die Meldung', async () => {
		globalThis.fetch = async () => {
			throw new TypeError('Failed to fetch');
		};
		expect(await requestText()).to.deep.equal({ type: 'network', message: 'Failed to fetch' });
	});
	it('bricht die Verbindung beim Lesen ab, ist das ein Netzfehler', async () => {
		globalThis.fetch = async () => new Response(new ReadableStream({
			start: controller => controller.error(new TypeError('terminated')),
		}));
		expect(await requestText()).to.deep.equal({ type: 'network', message: 'terminated' });
	});
	it('ein Status außerhalb von 2xx liefert Status und Inhalt', async () => {
		globalThis.fetch = async () => new Response('{"field":"name"}', { status: 422 });
		expect(await requestText()).to.deep.equal({ type: 'status', status: 422, body: '{"field":"name"}' });
	});
	it('wirft ein Listener, kommt das nicht als Ergebnis der Anfrage an', async () => {
		globalThis.fetch = async () => new Response('answer');
		const values: unknown[] = [];
		const rejections = await collectRejections(() => {
			const response$ = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
			subscribe(response$, (value: unknown) => {
				values.push(value);
				if (value === 'answer') {
					throw new Error('Fehler im Listener');
				}
			});
		});
		expect(values).to.deep.equal([undefined, 'answer']);
		expect(rejections).to.deep.equal(['Error: Fehler im Listener']);
		expect(getActiveCount()).to.equal(0);
	});
	it('complete bricht eine laufende Anfrage ab, ohne in den beendeten Stream zu schreiben', async () => {
		globalThis.fetch = fetchNeverAnswering();
		const response$: any = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
		// Ein Schreiben in den beendeten Stream würde werfen und damit zur unbehandelten Rejection.
		const rejections = await collectRejections(() => runtime.complete(response$));
		expect(rejections).to.deep.equal([]);
		expect(response$.lastValue).to.equal(undefined);
	});
	it('verliert die Anfrage ihren letzten Abonnenten, wird sie abgebrochen', async () => {
		let signal: AbortSignal | undefined;
		const neverAnswering = fetchNeverAnswering();
		globalThis.fetch = (input, init) => {
			signal = init!.signal!;
			return neverAnswering(input, init);
		};
		const response$: any = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
		const view$: any = runtime.map$(response$, (value: unknown) => value);
		runtime.complete(view$);
		await new Promise(resolve => setImmediate(resolve));
		expect(signal!.aborted).to.equal(true);
		expect(response$.completed).to.equal(true);
	});
	it('delivers the answer that arrives before the timeout', async () => {
		globalThis.fetch = async () => new Response('answer');
		const response$ = systemHttp.textRequest$('https://example.org', 'get', 1000, undefined, undefined);
		await new Promise(resolve => (response$ as any).onCompleted(resolve));
		expect((response$ as any).lastValue).to.equal('answer');
		expect(getActiveCount()).to.equal(0);
	});
});

describe('Zufall', () => {
	const createState = (values: ReturnType<typeof createRandomValues>) => values.int(1_000_000);
	it('drawRandomInteger liefert eine Zahl von 1 bis bound, für jede Größe exakt', () => {
		expectForRandomValues(values => {
			const bound = values.pick([1, 2, 6, 100, 2 ** 21, 2 ** 21 + 1, 2 ** 53 - 1, 10n ** 30n]);
			const { value } = runtime.drawRandomInteger(createState(values), bound);
			// Dieselbe Rechnung mit bigint, auch dort, wo number reicht
			const exact = runtime.drawRandomInteger(createState(values), BigInt(bound)).value;
			const same = runtime.drawRandomInteger(1, bound).value === runtime.drawRandomInteger(1, BigInt(bound)).value;
			return value >= 1 && value <= bound && exact >= 1 && same;
		});
	});
	it('shuffle liefert dieselben Elemente, bei gleichem Zustand in gleicher Reihenfolge', () => {
		expectForRandomValues(values => {
			const list = Array.from({ length: 1 + values.int(8) }, (_value, index) => index);
			const state = createState(values);
			const first = runtime.shuffle(list, state);
			const second = runtime.shuffle(list, state);
			return equal([...first.shuffled!].sort((left, right) => left - right), list)
				&& equal(first.shuffled, second.shuffled)
				&& first.nextRandomState === second.nextRandomState;
		});
	});
	it('ein bekannter Zustand ergibt immer dasselbe', () => {
		expect(runtime.shuffle([1, 2, 3, 4, 5], 42)).to.deep.equal({ shuffled: [1, 5, 3, 2, 4], nextRandomState: 3031295998 });
		expect(runtime.drawRandomInteger(42, 100)).to.deep.equal({ value: 61, nextRandomState: 1831565855 });
	});
});

describe('createTestHttp', () => {
	const createHttp = () => runtime.createTestHttp([
		{ method: 'get', url: '/name', response: 'Ada' },
		{ method: 'post', url: '/name', response: { type: 'status', status: 423, body: 'locked' } },
	]);
	const getValue = (response$: any) => {
		expect(response$.completed).to.equal(true);
		return response$.lastValue;
	};
	it('antwortet sofort mit der Antwort zu Methode und Adresse, Groß- und Kleinschreibung der Methode egal', () => {
		const { http } = createHttp();
		expect(getValue(http.textRequest$('/name', 'GET', 1, undefined, undefined))).to.equal('Ada');
		expect(getValue(http.textRequest$('/name', 'post', 1, undefined, undefined))).to.deep.equal({ type: 'status', status: 423, body: 'locked' });
		// Ein Fehler passt auf beide Operationen.
		expect(getValue(http.blobRequest$('/name', 'post', 1, undefined, undefined))).to.deep.equal({ type: 'status', status: 423, body: 'locked' });
	});
	it('bricht ohne passende Antwort ab', () => {
		const { http } = createHttp();
		expect(() => http.textRequest$('/other', 'get', 1, undefined, undefined)).to.throw('createTestHttp has no text response for get /other');
		expect(() => http.blobRequest$('/name', 'get', 1, undefined, undefined)).to.throw('createTestHttp has no blob response for get /name');
	});
	it('merkt sich die gestellten Anfragen', () => {
		const { http, getRequests } = createHttp();
		expect(getRequests()).to.equal(undefined);
		http.textRequest$('/name', 'get', 1, { accept: 'text/plain' }, 'x');
		expect(getRequests()).to.deep.equal([{ method: 'get', url: '/name', headers: { accept: 'text/plain' }, body: 'x' }]);
	});
});

describe('combine$', () => {
	it('liefert die Werte, wenn alle Quellen schon beendet sind', () => {
		const combined$ = combine$<any>(completed$<any>(1), completed$<any>('a'));
		expect(getCurrentValue(combined$)).to.deep.equal([1, 'a']);
		expect(combined$.completed).to.equal(true);
	});
	it('ist ohne Quellen Empty', () => {
		expect(getCurrentValue(combine$())).to.equal(undefined);
	});
	it('combines the latest values of all sources', () => {
		const { value$: first$, push: pushFirst } = createSource(1);
		const { value$: second$ } = createSource('a');
		const combined$ = combine$(first$, second$);
		const values: any[] = [];
		subscribe(combined$, (value: any) => values.push(value));
		pushFirst(2);
		expect(values).to.deep.equal([[1, 'a'], [2, 'a']]);
	});
	it('completes when all sources complete', () => {
		const { value$: first$ } = createSource(1);
		const { value$: second$ } = createSource('a');
		const combined$ = combine$(first$, second$);
		complete(first$);
		expect((combined$ as any).completed).to.equal(false);
		complete(second$);
		expect((combined$ as any).completed).to.equal(true);
	});
	// Ohne Quellen enden alle Quellen von Anfang an, der Stream liefert seinen Wert und ist beendet.
	it('delivers its value and completes without sources', () => {
		const combined$ = combine$();
		const values: any[] = [];
		subscribe(combined$, (value: any) => values.push(value));
		expect(values).to.deep.equal([undefined]);
		expect((combined$ as any).completed).to.equal(true);
	});
});

describe('flatMergeMap$', () => {
	it('gibt weiter, was der innere Stream nach dem Start liefert', () => {
		const { value$: outer$ } = createSource(1);
		const { value$: inner$, push: pushInner } = createSource('a');
		const flat$ = runtime.flatMergeMap$(outer$, () => inner$);
		const values: unknown[] = [];
		subscribe(flat$, (value: unknown) => values.push(value));
		pushInner('b');
		expect(values).to.deep.equal(['a', 'b']);
	});
	/** Der äußere Stream liefert 1 und wählt first$, danach 2 und wählt second$. */
	const createMerge = (first$: unknown, second$: unknown) => {
		const { value$: outer$, push: pushOuter } = createSource(1);
		const flat$ = runtime.flatMergeMap$(outer$, (value: number) => (value === 1 ? first$ : second$) as any);
		const values: unknown[] = [];
		subscribe(flat$, (value: unknown) => values.push(value));
		return { outer$, pushOuter, flat$, values };
	};
	it('gibt auch Werte der älteren inneren Streams weiter', () => {
		const { value$: first$, push: pushFirst } = createSource('a1');
		const { value$: second$, push: pushSecond } = createSource('b1');
		const { pushOuter, flat$, values } = createMerge(first$, second$);
		pushOuter(2);
		pushFirst('a2');
		pushSecond('b2');
		expect(values).to.deep.equal(['a1', 'b1', 'a2', 'b2']);
		pushFirst('a3');
		expect(getCurrentValue(flat$)).to.equal('a3');
	});
	it('zwei innere Streams mit gleichem Startwert bleiben getrennt', () => {
		const { value$: first$, push: pushFirst } = createSource('a');
		const { value$: second$, push: pushSecond } = createSource('a');
		const { pushOuter, values } = createMerge(first$, second$);
		pushOuter(2);
		pushSecond('b');
		pushFirst('c');
		expect(values).to.deep.equal(['a', 'b', 'c']);
	});
	it('liefert abgefragt den aktuellen Wert, auch ohne Abonnent', () => {
		const { value$: inner$, push: pushInner } = createSource(1);
		const flat$ = runtime.flatMergeMap$(createSource(1).value$, () => runtime.map$(inner$, (value: any) => value * 10) as any);
		pushInner(2);
		expect(getCurrentValue(flat$)).to.equal(20);
	});
	it('endet erst, wenn der äußere und alle inneren Streams beendet sind', () => {
		const { value$: first$, push: pushFirst } = createSource('a1');
		const { value$: second$ } = createSource('b1');
		const { outer$, pushOuter, flat$, values } = createMerge(first$, second$);
		pushOuter(2);
		complete(outer$);
		complete(second$);
		expect((flat$ as any).completed).to.equal(false);
		pushFirst('a2');
		complete(first$);
		expect((flat$ as any).completed).to.equal(true);
		expect(values).to.deep.equal(['a1', 'b1', 'a2']);
	});
	it('fragt einen beendeten inneren Stream nicht mehr ab', () => {
		const { value$: first$ } = createSource('a1');
		const { value$: second$ } = createSource('b1');
		const { pushOuter, flat$ } = createMerge(first$, second$);
		pushOuter(2);
		let readCount = 0;
		const getValue = (first$ as any).getValue;
		(first$ as any).getValue = () => {
			readCount++;
			return getValue();
		};
		// Ein Push auf einen fremden Stream macht den Wert von flat$ veraltet, das Lesen fragt die Quellen ab.
		const readAfterPush = () => {
			createSource(0).push(1);
			return getCurrentValue(flat$);
		};
		readAfterPush();
		expect(readCount).to.equal(1);
		complete(first$);
		expect(readAfterPush()).to.equal('b1');
		expect(readCount).to.equal(1);
	});
	it('ein schon beendeter innerer Stream liefert seinen Wert und hält das Ende nicht auf', () => {
		const { outer$, pushOuter, flat$, values } = createMerge(completed$('a'), completed$('b'));
		pushOuter(2);
		expect(values).to.deep.equal(['a', 'b']);
		expect((flat$ as any).completed).to.equal(false);
		complete(outer$);
		expect((flat$ as any).completed).to.equal(true);
	});
	it('meldet sich beim Beenden von allen Quellen ab', () => {
		const { value$: first$, push: pushFirst } = createSource('a1');
		const { value$: second$, push: pushSecond } = createSource('b1');
		const { pushOuter, flat$, values } = createMerge(first$, second$);
		pushOuter(2);
		complete(flat$);
		pushFirst('a2');
		pushSecond('b2');
		pushOuter(1);
		expect(values).to.deep.equal(['a1', 'b1']);
	});
});

describe('subscribe und complete', () => {
	it('nach dem Ende meldet subscribe nur noch den letzten Wert', () => {
		const values: number[] = [];
		const unsubscribe = subscribe(completed$(5) as any, (value: number) => values.push(value));
		unsubscribe();
		expect(values).to.deep.equal([5]);
	});
	it('nach dem Abmelden kommt nichts mehr', () => {
		const { value$, push } = createSource(1);
		const values: number[] = [];
		const unsubscribe = subscribe(value$, (value: number) => values.push(value));
		unsubscribe();
		push(2);
		expect(values).to.deep.equal([1]);
	});
	it('zweimal abmelden wirft', () => {
		const unsubscribe = subscribe(createSource(1).value$, () => { });
		unsubscribe();
		expect(unsubscribe).to.throw('listener was not subscribed');
	});
	it('abmelden nach dem Ende ist erlaubt', () => {
		const { value$ } = createSource(1);
		const unsubscribe = subscribe(value$, () => { });
		complete(value$);
		unsubscribe();
	});
	it('zweimal beenden meldet das Ende nur einmal', () => {
		const { value$ } = createSource(1);
		let completedCount = 0;
		value$.onCompleted(() => completedCount++);
		complete(value$);
		complete(value$);
		expect(completedCount).to.equal(1);
	});
	it('ein gleicher Wert wird nicht gemeldet', () => {
		const { value$, push } = createSource([1]);
		const values: unknown[] = [];
		subscribe(value$, (value: unknown) => values.push(value));
		push([1]);
		push([2]);
		expect(values).to.deep.equal([[1], [2]]);
	});
});

describe('map$', () => {
	it('bildet jeden Wert ab und endet mit der Quelle', () => {
		const { value$: source$, push } = createSource(1);
		const mapped$: any = runtime.map$(source$, (value: any) => value * 10);
		const values: unknown[] = [];
		subscribe(mapped$, (value: unknown) => values.push(value));
		push(2);
		complete(source$);
		expect(values).to.deep.equal([10, 20]);
		expect(mapped$.completed).to.equal(true);
	});
});

describe('aggregate$', () => {
	const collect = (stream$: unknown) => {
		const values: unknown[] = [];
		subscribe(stream$ as any, (value: unknown) => values.push(value));
		return values;
	};
	const sum = (accumulator: any, value: any) => accumulator + value;

	it('faltet auch den Startwert der Quelle und endet mit ihr', () => {
		const { value$: source$, push } = createSource(1);
		const sum$: any = aggregate$(source$, runtime.Any, 10, sum);
		const values = collect(sum$);
		push(2);
		push(3);
		complete(source$);
		expect(values).to.deep.equal([11, 13, 16]);
		expect(sum$.completed).to.equal(true);
	});
	it('faltet jeden Wert, auch ohne Abonnent', () => {
		const { value$: source$, push } = createSource(1);
		const sum$: any = aggregate$(source$, runtime.Any, 0, sum);
		push(2);
		push(3);
		expect(getCurrentValue(sum$)).to.equal(6);
	});
	it('rechnet jeden Wert nur einmal ein, egal wie oft er abgefragt wird', () => {
		const { value$: source$, push } = createSource(1);
		const sum$: any = aggregate$(source$, runtime.Any, 0, sum);
		collect(sum$);
		collect(sum$);
		push(2);
		getCurrentValue(sum$);
		expect(getCurrentValue(sum$)).to.equal(3);
	});
	it('der letzte Wert ist aggregate über die Werte der Quelle', () => {
		expectForRandomValues(values => {
			const pushed = Array.from({ length: 1 + values.int(8) }, () => values.int(3));
			const append = (accumulator: number[], value: number) => [...accumulator, value];
			const { value$: source$, push } = createSource(pushed[0]);
			const folded$: any = aggregate$(source$, runtime.Any, [-1], append);
			pushed.slice(1).forEach(push);
			// Ein Stream verwirft einen Wert, der dem vorigen gleicht.
			const distinct = pushed.filter((value, index) => index === 0 || value !== pushed[index - 1]);
			return equal(getCurrentValue(folded$) as any, aggregate(distinct, runtime.Any, [-1], append as any) as any);
		});
	});
});

describe('Ende abgeleiteter Streams', () => {
	it('take$ endet mit der Quelle, auch vor dem letzten Wert', () => {
		const { value$: source$ } = createSource(1);
		const taken$: any = take$(source$, 5);
		complete(source$);
		expect(taken$.completed).to.equal(true);
	});
	it('ein vorzeitig beendetes take$ hört nicht mehr auf die Quelle', () => {
		const { value$: source$, push } = createSource(1);
		const taken$: any = take$(source$, 5);
		complete(taken$);
		push(2);
		expect(source$.listeners).to.deep.equal([]);
		expect(taken$.lastValue).to.equal(1);
	});
	it('take$ bekommt den Wert nicht mehr, bei dem ein anderer Listener es beendet', () => {
		const { value$: source$, push } = createSource(1);
		let taken$: any;
		subscribe(source$, (value: any) => value === 2 && complete(taken$));
		taken$ = take$(source$, 5);
		push(2);
		expect(taken$.lastValue).to.equal(1);
	});
	it('flatMergeMap$ bekommt den Wert nicht mehr, bei dem ein anderer Listener es beendet', () => {
		const { value$: inner$, push } = createSource(1);
		let flat$: any;
		subscribe(inner$, (value: any) => value === 2 && complete(flat$));
		flat$ = runtime.flatMergeMap$(createSource(1).value$, () => inner$);
		push(2);
		expect(flat$.lastValue).to.equal(1);
	});
	it('flatSwitchMap$ endet auch mit dem ersten Wert eines neuen inneren Streams', () => {
		const { value$: outer$, push } = createSource(1);
		const second$ = createSource('b').value$;
		const flat$: any = runtime.flatSwitchMap$(outer$, (value: any) => (value === 1 ? createSource('a').value$ : second$) as any);
		subscribe(flat$, (value: any) => value === 'b' && complete(flat$));
		push(2);
		expect(flat$.lastValue).to.equal('b');
		expect(second$.listeners).to.deep.equal([]);
	});
	it('flatMergeMap$ endet auch mit dem ersten Wert eines neuen inneren Streams', () => {
		const { value$: outer$, push } = createSource(1);
		const second$ = createSource('b').value$;
		const flat$: any = runtime.flatMergeMap$(outer$, (value: any) => (value === 1 ? createSource('a').value$ : second$) as any);
		subscribe(flat$, (value: any) => value === 'b' && complete(flat$));
		push(2);
		expect(flat$.lastValue).to.equal('b');
		expect(second$.listeners).to.deep.equal([]);
	});
	it('ein beendetes flatMergeMap$ und flatSwitchMap$ ruft transform$ nicht mehr auf', () => {
		const { value$: source$, push } = createSource(1);
		const transformed: unknown[] = [];
		const transform = (value: any) => {
			transformed.push(value);
			return createSource(value).value$ as any;
		};
		complete(runtime.flatMergeMap$(source$, transform));
		complete(runtime.flatSwitchMap$(source$, transform));
		push(2);
		expect(transformed).to.deep.equal([1, 1]);
	});
	it('map$ darf enden, während es seinen Wert berechnet', () => {
		const { value$: source$, push } = createSource(1);
		const mapped$: any = runtime.map$(source$, (value: any) => {
			if (value === 2) {
				complete(mapped$);
			}
			return value * 10;
		});
		push(2);
		expect(mapped$.lastValue).to.equal(10);
	});
	it('Beendete Streams hängen an keiner Quelle mehr, und ihr Ende bricht nie ein Schreiben ab', () => {
		expectForRandomValues(values => {
			const sources = [createSource(0), createSource(1)];
			const streams: any[] = sources.map(({ value$ }) => value$);
			const derived: any[] = [];
			const ownListeners = new Set<unknown>();
			const pickStream = () => values.pick(streams);
			const pickInner = () => {
				const inners = [pickStream(), pickStream()];
				return (value: any) => inners[value % 2];
			};
			const createDerived = () => values.pick([
				() => runtime.map$(pickStream(), (value: any) => value % 2),
				() => {
					const combined$: any = combine$(pickStream(), pickStream());
					derived.push(combined$);
					return runtime.map$(combined$, ([first, second]: any) => first + second);
				},
				() => take$(pickStream(), 1 + values.int(2)),
				() => takeUntil$(pickStream(), pickStream()),
				() => runtime.flatMergeMap$(pickStream(), pickInner()),
				() => runtime.flatSwitchMap$(pickStream(), pickInner()),
			])();
			for (let step = 0; step < 12; step++) {
				if (values.int(2)) {
					values.pick(sources).push(values.int(3));
					continue;
				}
				const stream$: any = createDerived();
				streams.push(stream$);
				derived.push(stream$);
				const ended$ = values.pick(derived);
				const endValue = values.int(3);
				const listener = (value: any) => value === endValue && complete(ended$);
				ownListeners.add(listener);
				subscribe(pickStream(), listener);
			}
			derived.forEach(stream$ => complete(stream$));
			sources.forEach(({ push }, index) => push(10 + index));
			return derived.every(({ listeners }) => !listeners.length)
				&& sources.every(({ value$ }) => value$.listeners.every((listener: unknown) => ownListeners.has(listener)));
		});
	});
	it('ein beendetes combine$ hört nicht mehr auf seine Quellen', () => {
		const { value$: first$, push } = createSource(1);
		const combined$: any = combine$(first$, createSource('a').value$);
		complete(combined$);
		push(2);
		expect(first$.listeners).to.deep.equal([]);
		expect(combined$.lastValue).to.deep.equal([1, 'a']);
	});
});

describe('flatSwitchMap$', () => {
	const createSwitch = () => {
		const outer = createSource(1);
		const first = createSource('a1');
		const second = createSource('b1');
		const flat$: any = runtime.flatSwitchMap$(outer.value$, ((value: number) => value === 1 ? first.value$ : second.value$) as any);
		const values: unknown[] = [];
		subscribe(flat$, (value: unknown) => values.push(value));
		return { outer, first, second, flat$, values };
	};
	it('gibt nur Werte des zuletzt gewählten Streams weiter', () => {
		const { outer, first, second, values } = createSwitch();
		first.push('a2');
		outer.push(2);
		first.push('a3');
		second.push('b2');
		expect(values).to.deep.equal(['a1', 'a2', 'b1', 'b2']);
	});
	it('endet, wenn der äußere und der zuletzt gewählte Stream enden', () => {
		const { outer, first, second, flat$ } = createSwitch();
		outer.push(2);
		complete(outer.value$);
		complete(first.value$);
		expect(flat$.completed).to.equal(false);
		complete(second.value$);
		expect(flat$.completed).to.equal(true);
	});
	it('beendet hört er auf keinen Stream mehr', () => {
		const { outer, first, flat$, values } = createSwitch();
		complete(flat$);
		expect(first.value$.listeners).to.deep.equal([]);
		first.push('a2');
		outer.push(2);
		expect(values).to.deep.equal(['a1']);
	});
});

describe('systemHttp blobRequest$', () => {
	const { getActiveCount } = useManualTimers();
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});
	const request = async (answer: Response) => {
		const calls: unknown[][] = [];
		globalThis.fetch = async (url, init) => {
			calls.push([url, init?.method, init?.headers, init?.body]);
			return answer;
		};
		const response$: any = systemHttp.blobRequest$('https://example.org', 'post', 1000, { a: 'b' }, 'body');
		await new Promise<void>(resolve => response$.onCompleted(resolve));
		return { value: response$.lastValue, calls };
	};
	it('liefert die Antwort als Blob und reicht die Anfrage durch', async () => {
		const { value, calls } = await request(new Response('answer'));
		expect(value).to.be.instanceOf(Blob);
		expect(await value.text()).to.equal('answer');
		expect(calls).to.deep.equal([['https://example.org', 'post', { a: 'b' }, 'body']]);
		expect(getActiveCount()).to.equal(0);
	});
	it('ein Fehlerstatus liefert den Inhalt als Text', async () => {
		const { value } = await request(new Response('x', { status: 404, statusText: 'Not Found' }));
		expect(value).to.deep.equal({ type: 'status', status: 404, body: 'x' });
	});
});

describe('Streams ohne Abonnenten', () => {
	useManualTimers();
	it('ein Timer und was daraus abgeleitet ist enden mit dem letzten Abonnenten', () => {
		const source$: any = runtime.interval$(1000, undefined, systemClock);
		const view$: any = runtime.map$(source$, (value: unknown) => value);
		const inner$: any = runtime.map$(view$, (value: unknown) => value);
		runtime.complete(inner$);
		expect([view$.completed, source$.completed]).to.deep.equal([true, true]);
	});
	it('ein Timer läuft weiter, solange ihn noch jemand abonniert', () => {
		const source$: any = runtime.interval$(1000, undefined, systemClock);
		const first$: any = runtime.map$(source$, (value: unknown) => value);
		const second$: any = runtime.map$(source$, (value: unknown) => value);
		runtime.complete(first$);
		expect(source$.completed).to.equal(false);
		runtime.complete(second$);
		expect(source$.completed).to.equal(true);
	});
	it('ein Stream aus createStream und was daraus abgeleitet ist bleiben', () => {
		const { value$ } = runtime.createStream(Integer, 1) as any;
		const state$: any = runtime.map$(value$, (value: unknown) => value);
		const view$: any = runtime.map$(state$, (value: unknown) => value);
		runtime.complete(view$);
		expect([state$.completed, value$.completed]).to.deep.equal([false, false]);
	});
	it('flatSwitchMap$ behält einen inneren Stream, den transform$ erneut liefert', () => {
		const inner$: any = runtime.interval$(1000, undefined, systemClock);
		const { value$, push } = runtime.createStream(Integer, 1) as any;
		const result$: any = runtime.flatSwitchMap$(value$, () => inner$);
		push(2);
		expect(inner$.completed).to.equal(false);
		runtime.complete(result$);
		expect(inner$.completed).to.equal(true);
	});
	it('wechselt flatSwitchMap$, endet auch die Anfrage eines inneren flatSwitchMap$ über einem Zustand', () => {
		const request$: any = runtime.interval$(1000, undefined, systemClock);
		const query = createSource('a');
		const page = createSource(1);
		runtime.flatSwitchMap$(
			page.value$,
			((value: number) => value === 1 ? runtime.flatSwitchMap$(query.value$, () => request$) : runtime.completed$(0)) as any);
		page.push(2);
		expect([request$.completed, query.value$.completed]).to.deep.equal([true, false]);
	});
	it('wechselt flatSwitchMap$, enden auch die Anfragen eines inneren flatMergeMap$ über einem Zustand', () => {
		const request$: any = runtime.interval$(1000, undefined, systemClock);
		const query = createSource('a');
		const page = createSource(1);
		runtime.flatSwitchMap$(
			page.value$,
			((value: number) => value === 1 ? runtime.flatMergeMap$(query.value$, () => request$) : runtime.completed$(0)) as any);
		page.push(2);
		expect([request$.completed, query.value$.completed]).to.deep.equal([true, false]);
	});
	it('eine Anfrage, die erst nach dem letzten Abonnenten startet, endet sofort, auch hinter einer Ableitung', () => {
		const request$: any = runtime.interval$(1000, undefined, systemClock);
		const query = createSource('');
		const result$: any = runtime.flatSwitchMap$(
			query.value$,
			((value: string) => value ? request$ : runtime.completed$(0)) as any);
		const mapped$: any = runtime.map$(result$, (value: unknown) => value);
		const view$: any = runtime.map$(mapped$, (value: unknown) => value);
		runtime.complete(view$);
		expect([result$.completed, mapped$.completed]).to.deep.equal([false, false]);
		query.push('a');
		expect([request$.completed, result$.completed, mapped$.completed]).to.deep.equal([true, true, true]);
	});
	it('eine Anfrage läuft, wenn ihr flatSwitchMap$ nie einen Abonnenten hatte', () => {
		const request$: any = runtime.interval$(1000, undefined, systemClock);
		const query = createSource('');
		const result$: any = runtime.flatSwitchMap$(
			query.value$,
			((value: string) => value ? request$ : runtime.completed$(0)) as any);
		query.push('a');
		expect(request$.completed).to.equal(false);
		runtime.complete(result$);
		expect(request$.completed).to.equal(true);
	});
	it('flatSwitchMap$ und flatMergeMap$ nur über Zuständen bleiben', () => {
		const inner = createSource('a');
		const choice = createSource(1);
		const switched$: any = runtime.flatSwitchMap$(choice.value$, () => inner.value$);
		const merged$: any = runtime.flatMergeMap$(choice.value$, () => inner.value$);
		runtime.complete(runtime.map$(switched$, (value: unknown) => value) as any);
		runtime.complete(runtime.map$(merged$, (value: unknown) => value) as any);
		expect([switched$.completed, merged$.completed]).to.deep.equal([false, false]);
	});
});

describe('createTestClock', () => {
	function createClock() {
		const { clock, advanceTime } = runtime.createTestClock(undefined);
		const values: unknown[] = [];
		return {
			clock: clock,
			advanceTime: advanceTime,
			values: values,
			collect: (source$: any) => { subscribe(source$, (value: unknown) => values.push(value)); },
		};
	}

	it('führt Timer in der Reihenfolge ihrer Fälligkeit aus', () => {
		const { clock, advanceTime, values, collect } = createClock();
		collect(delay$(20, 'b', clock));
		collect(delay$(10, 'a', clock));
		advanceTime(9);
		expect(values).to.deep.equal([undefined, undefined]);
		advanceTime(11);
		expect(values).to.deep.equal([undefined, undefined, 'a', 'b']);
	});
	it('interval$ läuft je Intervall einmal, beendet nicht mehr', () => {
		const { clock, advanceTime, values, collect } = createClock();
		const counter$ = interval$(10, undefined, clock);
		collect(counter$);
		advanceTime(30);
		runtime.complete(counter$);
		advanceTime(30);
		expect(values).to.deep.equal([0, 1, 2, 3]);
	});
	it('beginnt ohne startDate 1970 in UTC', () => {
		const { clock } = runtime.createTestClock(undefined);
		expect(clock.getCurrentDate().getTime()).to.equal(0);
		expect(clock.getCurrentTimeZone()).to.equal('UTC');
	});
	it('getCurrentDate läuft ab startDate mit advanceTime weiter, auch während eines Timers', () => {
		const { clock, advanceTime } = runtime.createTestClock(new Date(1000));
		const times: number[] = [];
		clock.startTimer(5, false, () => times.push(clock.getCurrentDate().getTime()));
		advanceTime(20);
		times.push(clock.getCurrentDate().getTime());
		expect(times).to.deep.equal([1005, 1020]);
	});
	it('die gelieferte Funktion löscht den Timer', () => {
		const { clock, advanceTime } = runtime.createTestClock(undefined);
		let runCount = 0;
		const stopTimer = clock.startTimer(5, true, () => runCount++);
		advanceTime(5);
		stopTimer();
		advanceTime(20);
		expect(runCount).to.equal(1);
	});
	it('zwei Uhren laufen unabhängig', () => {
		const first = runtime.createTestClock(undefined);
		const second = runtime.createTestClock(undefined);
		first.advanceTime(10);
		expect(second.clock.getCurrentDate().getTime()).to.equal(0);
	});
	it('ein Timer, der sich endlos neu anlegt, bricht advanceTime ab', () => {
		const { clock, advanceTime } = runtime.createTestClock(undefined);
		const restart = () => { clock.startTimer(0, false, restart); };
		restart();
		expect(() => advanceTime(1_000_000)).to.throw('advanceTime ran');
	});
});

describe('createTestLog', () => {
	it('merkt sich je Aufruf die Argumente, ohne etwas auszugeben', () => {
		const { log, getEntries } = runtime.createTestLog();
		expect(getEntries()).to.equal(undefined);
		log.write('a', 1);
		log.write();
		expect(getEntries()).to.deep.equal([['a', 1], undefined]);
	});
});

describe('systemClock', () => {
	const timers = useManualTimers();

	it('getCurrentDate liegt zwischen den Zeitpunkten davor und danach', () => {
		const before = Date.now();
		const current = runtime.systemClock.getCurrentDate().getTime();
		expect(current).to.be.within(before, Date.now());
	});
	it('getCurrentTimeZone ist eine Zeitzone, die toLocalDateTime kennt', () => {
		expect(runtime.toLocalDateTime(new Date(0), runtime.systemClock.getCurrentTimeZone())).to.have.property('year');
	});
	it('startTimer nutzt die Timer des Rechners', () => {
		let runCount = 0;
		const stopTimer = runtime.systemClock.startTimer(5, true, () => runCount++);
		timers.tick();
		timers.tick();
		stopTimer();
		expect(runCount).to.equal(2);
		expect(timers.getActiveCount()).to.equal(0);
	});
});

//#endregion Stream

//#region core-lib.jul und Runtime

// Der Emitter gibt Builtin-Namen als JS-Bezeichner aus, die auf Exporte dieser Runtime verweisen. Fehlt ein
// Export, fällt das erst beim Ausführen auf (z.B. "JsonValue is not defined").
describe('core-lib.jul und Runtime', () => {
	// Namen, die der Compiler selbst übersetzt oder die aus test-runtime.ts kommen und deshalb keinen Runtime-Export brauchen
	const compiledByEmitter = new Set(['true', 'false', 'import', 'test', 'testProperty', 'advanceTime', 'assert', 'native']);
	const coreLib = readFileSync(join(import.meta.dirname, 'core-lib.jul'), 'utf8');
	const definitions = parseCode(coreLib, 'core-lib.jul').syntax.expressions!
		.filter(expression => expression.type === 'definition');
	const exports = runtime as Record<string, unknown>;
	// Über die Abbildung des Emitters: Mit einem anderen Namen fände das JS den Export nicht, bei Date sogar still
	// das gleichnamige JS-Objekt.
	const getExport = (name: string) => exports[escapeReservedJsVariableName(name)];
	it('hat zu jeder Definition in core-lib.jul einen Export', () => {
		const missing = definitions
			.map(definition => definition.name.name)
			.filter(name => !compiledByEmitter.has(name)
				&& getExport(name) === undefined);
		expect(missing).to.deep.equal([]);
	});
	// Ein solcher Name als Wert stünde im JS ohne Definition. Dagegen hilft nur eine Meldung des Checkers.
	it('jeder Name ohne Export ist als Wert ein Fehler', () => {
		const accepted = [...compiledByEmitter]
			// Der Emitter schreibt sie als JS-Literal.
			.filter(name => name !== 'true' && name !== 'false')
			.filter(name => {
				const parsed = parseCode(`x = [${name}]`, 'dummy.jul');
				checkTypes(parsed, {});
				return parsed.checked!.errors.every(error => errorInfos[error.code].severity !== 'error');
			});
		expect(accepted).to.deep.equal([]);
	});
	it('Without', () => {
		const type = runtime.Without(Or(Integer, _Text), _Text);
		expect(_isOfType(1, type)).to.equal(true);
		expect(_isOfType('a', type)).to.equal(false);
	});
	it('jeder Export hat die Parameternamen aus core-lib.jul', () => {
		const different = definitions.flatMap(({ name: { name }, value }) => {
			const functionType = value?.type === 'functionCall'
				&& value.functionExpression?.type === 'reference'
				&& value.functionExpression.name.name === 'native'
				&& value.arguments?.values[0];
			if (!functionType || functionType.type !== 'functionTypeLiteral' || functionType.params.type !== 'parameters'
				|| compiledByEmitter.has(name)) {
				return [];
			}
			const { singleFields, rest } = functionType.params;
			const declared = [...singleFields.map(field => field.name.name), ...rest ? [`...${rest.name.name}`] : []].join(' ');
			const { params } = getExport(name) as { params: { singleNames?: { name: string; }[]; rest?: { name: string; }; }; };
			const actual = [...params.singleNames?.map(param => param.name) ?? [], ...params.rest ? [`...${params.rest.name}`] : []].join(' ');
			return declared === actual
				? []
				: [`${name}: (${declared}) in core-lib.jul, (${actual}) in runtime.ts`];
		});
		expect(different).to.deep.equal([]);
	});
	it('JsonValue prüft verschachtelte Werte', () => {
		expect(_isOfType({ a: [1, 'x', true, undefined], b: { c: divide(1, 2) } }, runtime.JsonValue)).to.equal(true);
		// verschachtelte Listen (eine leere Liste ist in Jul Empty, also undefined, kein leeres Array)
		expect(_isOfType([[[1]], [undefined]], runtime.JsonValue)).to.equal(true);
		expect(_isOfType({ a: [() => 1] }, runtime.JsonValue)).to.equal(false);
		expect(_isOfType(1.5, runtime.JsonValue)).to.equal(false);
	});
	it('Ordering', () => {
		expect(_isOfType('less', runtime.Ordering)).to.equal(true);
		expect(_isOfType('equal', runtime.Ordering)).to.equal(true);
		expect(_isOfType('greater', runtime.Ordering)).to.equal(true);
		expect(_isOfType('bigger', runtime.Ordering)).to.equal(false);
	});
});

//#endregion core-lib.jul und Runtime

//#region Testabdeckung

describe('isPlainObject', () => {
	it('Objekte ohne Klasse, auch aus einem anderen Fenster oder ohne Prototyp', () => {
		expect([{}, Object.create(null), runInNewContext('({})'), new Date(), [], new runtime._Fraction(1, 2)].map(value => runtime.isPlainObject(value)))
			.to.deep.equal([true, true, true, false, false, false]);
	});
});

describe('valueToString', () => {
	it('schreibt Werte in JUL-Schreibweise, Texte und Listen ungekürzt', () => {
		const longText = 'x'.repeat(500);
		expect(runtime.valueToString({ b: [1, undefined, longText], a: new runtime._Fraction(1, 2) })).to.equal(`[a = 0.5 b = [1 [] §${longText}§]]`);
	});
});

describe('Testabdeckung der Runtime', () => {
	/** Exporte, die kein Test aufruft, mit Grund */
	const untested: { [name: string]: string; } = {
		MapElements: 'nur für den Checker, wirft zur Laufzeit',
		Concat: 'nur für den Checker, wirft zur Laufzeit',
		Add: 'nur für den Checker, wirft zur Laufzeit',
		FloatResult: 'nur für den Checker, wirft zur Laufzeit',
		Subtract: 'nur für den Checker, wirft zur Laufzeit',
		Is: 'nur für den Checker, wirft zur Laufzeit',
	};
	// Der Aufruf allein sagt nicht, dass der Test etwas prüft. Das zeigt nur der Mutationstest.
	it('diese Datei ruft jede exportierte Funktion auf', () => {
		const source = readFileSync(import.meta.filename, 'utf8');
		const calledNames = new Set<string>();
		const visit = (node: typescript.Node): void => {
			if (typescript.isCallExpression(node) || typescript.isNewExpression(node)) {
				const { expression } = node;
				if (typescript.isIdentifier(expression)) {
					calledNames.add(expression.text);
				}
				else if (typescript.isPropertyAccessExpression(expression)
					&& typescript.isIdentifier(expression.expression)
					&& expression.expression.text === 'runtime') {
					calledNames.add(expression.name.text);
				}
			}
			typescript.forEachChild(node, visit);
		};
		visit(typescript.createSourceFile('runtime.test.ts', source, typescript.ScriptTarget.Latest));
		const uncalledNames = Object.entries(runtime)
			.filter(([name, value]) => typeof value === 'function' && !calledNames.has(name))
			.map(([name]) => name);
		// Gleichheit statt Teilmenge: Eine Ausnahme, die ein Test inzwischen aufruft, muss weg.
		expect(uncalledNames.sort()).to.deep.equal(Object.keys(untested).sort());
	});
});

//#endregion Testabdeckung

describe('crash', () => {
	it('wirft mit der Meldung', () => {
		expect(() => crash('kaputt')).to.throw(Error, /^kaputt$/);
	});
	it('kein Wert ist vom Typ Never', () => {
		expect(_isOfType(undefined, Never)).to.equal(false);
		expect(_isOfType(1, Never)).to.equal(false);
		expect(_isOfType([], Never)).to.equal(false);
	});
});
