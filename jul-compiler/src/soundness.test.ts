import { expect } from 'chai';

import { checkSoundness, fitsType, SoundnessResult } from '../scripts/soundness-check.js';
import { crashMessage, createProgramGenerator, programToCode, TypedValue } from '../scripts/soundness-programs.js';
import { createNormalizedUnionType } from './checker/type-algebra.js';
import {
	builtinEmpty,
	builtinInteger,
	createCompileTimeListType,
	createCompileTimeTupleType,
	createIntegerLiteral,
	createTextLiteral,
} from './syntax-tree.js';
import { reportAtCaller } from './test-util.js';

// Prüft erzeugte Programme: Was der Checker ohne Fehler annimmt, liefert zur Laufzeit einen Wert seines Typs.
// Hier wenige Programme mit festem Seed, die Suche mit vielen macht `npm run soundness`.
describe('Soundness', () => {
	it('erzeugte Programme ohne Fehler liefern Werte ihres Typs', () => {
		const createProgram = createProgramGenerator(1);
		const states = { rejected: 0, sound: 0 };
		for (let index = 0; index < 150; index++) {
			const program = createProgram();
			const code = programToCode(program);
			const result = checkSoundness(code, program.argumentSets);
			if (result.state === 'found') {
				expect.fail(`${code}\n${result.finding.kind}: ${result.finding.detail}`);
			}
			states[result.state]++;
		}
		// Lehnt der Checker fast alles ab, prüft der Test nichts mehr.
		expect(states.sound).to.be.greaterThan(50);
	});

	describe('checkSoundness', () => {
		const one: TypedValue = { value: 1, type: createIntegerLiteral(1n) };
		const expectState = reportAtCaller((code: string, state: SoundnessResult['state'], argumentSets: TypedValue[][]) => {
			expect(checkSoundness(code, argumentSets).state).to.equal(state);
		});
		it('nimmt ein richtiges Programm an', () => {
			expectState('f = (p: Integer) => add(p 1)', 'sound', [[one]]);
		});
		it('ein Programm mit Fehler sagt nichts aus', () => {
			expectState('f = (p: Integer) :> Text => p', 'rejected', [[one]]);
		});
		it('findet ein Ergebnis außerhalb des Rückgabetyps', () => {
			// Die Signatur von native ist eine ungeprüfte Zusicherung.
			expectState('g = native((x: Integer) -> Text js§(x) => x§)\nf = (p: Integer) => g(p)', 'found', [[one]]);
		});
		it('findet eine Exception zur Laufzeit', () => {
			expectState('g = native((x: Integer) -> Integer js§(x) => x.a.b§)\nf = (p: Integer) => g(p)', 'found', [[one]]);
		});
	});

	describe('Abbruch mit crash', () => {
		const one: TypedValue = { value: 1, type: createIntegerLiteral(1n) };
		it('ein gewollter Abbruch ist kein Fund und zählt nicht als geprüfter Aufruf', () => {
			expect(checkSoundness(`f = (p: Integer) => crash(§${crashMessage}§)`, [[one]])).to.deep.equal({ state: 'sound', calls: 0, undecided: 0 });
		});
		it('ein anderer Abbruch ist einer', () => {
			expect(checkSoundness('f = (p: Integer) => crash(§anders§)', [[one]]).state).to.equal('found');
		});
	});

	describe('fitsType', () => {
		it('ein Tupel hat genau seine Positionen', () => {
			const pair = createCompileTimeTupleType([builtinInteger, builtinInteger]);
			expect(fitsType([1, 2], pair)).to.equal(true);
			expect(fitsType([1], pair)).to.equal(false);
			expect(fitsType([1, 'a'], pair)).to.equal(false);
		});
		it('eine Liste ist nicht leer', () => {
			expect(fitsType([], createCompileTimeListType(builtinInteger))).to.equal(false);
		});
		it('eine Union nimmt jeden ihrer Teile', () => {
			const union = createNormalizedUnionType([builtinEmpty, createTextLiteral('a')]);
			expect(fitsType(undefined, union)).to.equal(true);
			expect(fitsType('a', union)).to.equal(true);
			expect(fitsType('b', union)).to.equal(false);
		});
	});
});
