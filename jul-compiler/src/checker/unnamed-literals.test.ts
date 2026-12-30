import { ErrorCode, errorInfos } from '../compiler-errors.js';
import { expect } from 'chai';
import { parseCode } from '../parser/parser.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { reportAtCaller } from '../test-util.js';
import { checkTypes } from './checker.js';

const definitions = 'f = (a: Any b: Any c: Any) => [a b c]\ng = (a: Any ...rest: Or([] List(Any))) => a\nh = (a: Any) => a\n';

/** suggestions: was die Meldungen in code vorschlagen, der Reihe nach */
const expectSuggestions = reportAtCaller((code: string, suggestions: string[]) => {
	const parsed = parseCode(definitions + code, 'dummy.jul');
	checkTypes(parsed, {});
	const { errors } = parsed.checked!;
	expect(errors.filter(({ code: errorCode }) => errorInfos[errorCode].severity === 'error').map(({ message }) => message)).to.deep.equal([]);
	expect(errors
		.filter(({ code: errorCode }) => errorCode === ErrorCode.unnamedLiteralArgument)
		.map(({ message }) => /Write '(.*)'\.$/.exec(message)![1]))
		.to.deep.equal(suggestions);
});

describe('Literale ohne Namen', () => {
	it('true, false und [] brauchen den Namen ihres Parameters', () => {
		expectSuggestions('x = f(true false [])', ['a = true', 'b = false', 'c = []']);
	});
	it('jede Art von Zahl', () => {
		expectSuggestions('x = f(1 1.5 2f)\ny = f(-1 -1.5 -2.5f)', ['a = 1', 'b = 1.5', 'c = 2f', 'a = -1', 'b = -1.5', 'c = -2.5f']);
	});
	it('Text, Listen, Dictionaries, Funktionen und Variablen erklären sich selbst', () => {
		expectSuggestions('v = 1\nx = f(§main§ [1 2] [a = 1])\ny = f(() => 1 v x/1)', []);
	});
	it('mit Namen ist es gut', () => {
		expectSuggestions('x = f(a = 1 §b§ c = true)', []);
	});
	it('ein Argument ohne Namen hinter einem übersprungenen Parameter', () => {
		expectSuggestions('x = f(b = 1 2)', ['c = 2']);
	});
	it('der Empfänger zählt wie ein Argument in der Klammer, sein eigenes Literal nicht', () => {
		expectSuggestions('x = §a§.f(1)\ny = 1.f(§b§)', ['b = 1']);
	});
	it('bei nur einem Parameter erklärt die Funktion das Literal', () => {
		expectSuggestions('x = h(true)\ny = not(true)', []);
	});
	it('im Rest-Parameter zählen Positionen', () => {
		expectSuggestions('x = g(1 2 3)\ny = add(1 2)\nz = 5.equal(6)\nr = range(1 3)', ['a = 1']);
	});
	it('ein Parameter mit dem Namen _ sagt nichts', () => {
		expectSuggestions('k = (_ b: Any) => b\nx = k(1 2)', ['b = 2']);
	});
	it('hinter einem Spread fester Länge steht der Parameter fest, sonst nicht', () => {
		expectSuggestions('v = [1 2]\nx = f(...v 3)\nk = (values: List(Any)) => g(...values 3)', ['c = 3']);
	});
	it('ohne bekannte Parameternamen', () => {
		expectSuggestions('k = (call: [Any Any] :> Any) => call(1 2)', []);
	});
	it('auch im rekursiven Aufruf', () => {
		expectSuggestions('k = (n: Integer isDone: Boolean) =>\n\tisDone ?\n\t\t[true] => n\n\tk(n true)', ['isDone = true']);
	});
	it('eine Funktion der core-lib', () => {
		expectSuggestions('x = [1 2 3].slice(2 [])', ['start = 2', 'end = []']);
	});
});
