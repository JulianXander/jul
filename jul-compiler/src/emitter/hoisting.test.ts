import { expect } from 'chai';
import { compileF, type JulFunction } from './emit-test-util.js';

/**
 * Vorziehen aus Ausdrücken (HoistContext im Emitter): Schleifen, branchings und Aufrufe werden vor die Anweisung
 * gezogen, in der sie stehen. Die Tests führen den erzeugten Code aus und prüfen über `say` (protokolliert sein
 * Argument und gibt es zurück) die Reihenfolge der Auswertung und dass bedingt ausgewertete Teile (zweiter
 * Operand von and/or, ein Arm eines branchings) nur bei Bedarf laufen.
 */

type Run = (...args: unknown[]) => { result: unknown; said: unknown[]; };

/** Führt f mit `say` als erstem Argument aus, direkt emittiert und über die Zwischendarstellung. js stammt vom direkten Weg. */
function compileWithSay(code: string): { js: string; run: Run; } {
	const { direct, lowered } = compileF(code);
	const runF = (f: JulFunction, args: unknown[]): ReturnType<Run> => {
		const said: unknown[] = [];
		const say = (value: unknown): unknown => {
			said.push(value);
			return value;
		};
		return { result: f(say, ...args), said: said };
	};
	return {
		js: direct.js,
		run: (...args) => {
			const result = runF(direct.f, args);
			expect(runF(lowered.f, args), 'über die Zwischendarstellung').to.deep.equal(result);
			return result;
		},
	};
}

describe('Emitter Vorziehen aus Ausdrücken: Reihenfolge der Auswertung', () => {
	it('ein Aufruf vor einem vorgezogenen branching läuft vor ihm', () => {
		const { js, run } = compileWithSay(`f = (say: (value: Integer) :> Integer x: Or([] Text)) =>
	add(
		say(1)
		x ?
			(t: Text) => say(2)
			() => say(3)
	)`);
		expect(js, 'branching nicht vorgezogen').to.contain('_branchingOut');
		expect(run('a')).to.deep.equal({ result: 3, said: [1, 2] });
		expect(run(undefined)).to.deep.equal({ result: 4, said: [1, 3] });
	});
	it('ein Aufruf vor einer vorgezogenen Listenschleife läuft vor ihr', () => {
		const { js, run } = compileWithSay(`f = (say: (value: Integer) :> Integer xs: List(Integer)) =>
	add(
		say(1)
		xs.map((value) => say(value)).length()
	)`);
		expect(js, 'Schleife nicht vorgezogen').to.contain('_listOut');
		expect(run([5, 6])).to.deep.equal({ result: 3, said: [1, 5, 6] });
	});
	it('die Liste von aggregate läuft vor einem vorgezogenen Startwert', () => {
		const { run } = compileWithSay(`f = (say: (value: List(Integer)) :> List(Integer)) =>
	aggregate(
		say([1])
		Integer
		say([2]).aggregate(Integer 0 (accumulator value) => value)
		(accumulator value) => accumulator.add(value)
	)`);
		expect(run()).to.deep.equal({ result: 3, said: [[1], [2]] });
	});
	it('das Argument eines branchings läuft vor den Aufrufen in seinen Armen und nach den Aufrufen davor', () => {
		const { run } = compileWithSay(`f = (say: (value: Integer) :> Integer) =>
	add(
		say(1)
		say(2) ?
			[2] => say(3)
			() => say(4)
	)`);
		expect(run()).to.deep.equal({ result: 4, said: [1, 2, 3] });
	});
});

describe('Emitter Vorziehen aus Ausdrücken: bedingt ausgewertete Positionen', () => {
	it('and: ein vorgezogener zweiter Operand läuft nur, wenn der erste wahr ist', () => {
		const { js, run } = compileWithSay(`f = (say: (value: Boolean) :> Boolean x: Or([] Text) first: Boolean) =>
	say(first).and(
		x ?
			(t: Text) => say(true)
			() => say(false)
	)`);
		expect(js, 'and nicht in Anweisungen aufgelöst').to.contain('if (_t');
		expect(run('a', false)).to.deep.equal({ result: false, said: [false] });
		expect(run('a', true)).to.deep.equal({ result: true, said: [true, true] });
		expect(run(undefined, true)).to.deep.equal({ result: false, said: [true, false] });
	});
	it('or: ein vorgezogener zweiter Operand läuft nur, wenn der erste falsch ist', () => {
		const { js, run } = compileWithSay(`f = (say: (value: Boolean) :> Boolean x: Or([] Text) first: Boolean) =>
	say(first).or(
		x ?
			(t: Text) => say(true)
			() => say(false)
	)`);
		expect(js, 'or nicht in Anweisungen aufgelöst').to.contain('if (!_t');
		expect(run('a', true)).to.deep.equal({ result: true, said: [true] });
		expect(run('a', false)).to.deep.equal({ result: true, said: [false, true] });
	});
	it('ein vorgezogener Ausdruck in einem Arm läuft nur, wenn der Arm gewählt wird', () => {
		const { js, run } = compileWithSay(`g = (v: Any) => v
f = (say: (value: Integer) :> Integer x: Or([] Text) n: Integer) =>
	g(
		n ?
			[0] => say(0)
			() =>
				x ?
					(t: Text) => say(2)
					() => say(3)
	)`);
		expect(js, 'branch als IIFE emittiert').not.to.contain('})()');
		expect(run('a', 0)).to.deep.equal({ result: 0, said: [0] });
		expect(run('a', 1)).to.deep.equal({ result: 2, said: [2] });
		expect(run(undefined, 1)).to.deep.equal({ result: 3, said: [3] });
	});
	it('ein Aufruf in einem einfachen Arm der ?:-Kette läuft nur, wenn der Arm gewählt wird', () => {
		const { run } = compileWithSay(`g = (v: Any) => v
f = (say: (value: Integer) :> Integer x: Or([] Text)) =>
	g(
		x ?
			[Empty] => say(1)
			() => say(2)
	)`);
		expect(run(undefined)).to.deep.equal({ result: 1, said: [1] });
		expect(run('a')).to.deep.equal({ result: 2, said: [2] });
	});
});
