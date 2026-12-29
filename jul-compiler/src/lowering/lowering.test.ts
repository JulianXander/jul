import { expect } from 'chai';

import { compareFile } from '../../scripts/compare-lowered.js';
import { getFileCheckResult } from '../checker/check-result.js';
import { builtInSymbols } from '../checker/checker.js';
import { irModuleToJs } from '../emitter/ir-to-js.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import { builtinInteger, builtinText, type ParsedFile } from '../syntax-tree.js';
import { reportAtCaller } from '../test-util.js';
import type { IrExpression, IrFunction, IrModule, IrStatement, IrVariable } from './ir.js';
import { lowerModule, NotLoweredError } from './lower.js';
import { findIrProblems } from './verify-ir.js';

function load(code: string): ParsedFile {
	return loadFile('main.jul', {}, createInMemoryHost({ 'main.jul': code }), code);
}

/** Beide Wege ergeben dasselbe JS, und die Zwischendarstellung ist vollständig. */
const expectSame = reportAtCaller((code: string) => {
	const parsed = load(code);
	expect(parsed.checked?.errors.map(error => error.message)).to.deep.equal([]);
	expect(compareFile(parsed).map(({ problem }) => problem?.text)).to.deep.equal(compareFile(parsed).map(() => undefined));
});

/** Der Weg über die Zwischendarstellung für die ganze Datei, wo er vom direkten abweichen soll */
const expectLoweredJs = reportAtCaller((code: string, js: string) => {
	const parsed = load(code);
	const module = lowerModule(getFileCheckResult(parsed), parsed.checked!.expressions!, { checkAssertions: false });
	expect(irModuleToJs(module, '$$m0').js).to.equal(js);
});

/** Was die Absenkung noch nicht kennt, meldet sie, statt etwas Falsches zu liefern. */
const expectNotLowered = reportAtCaller((code: string, construct: string, checkAssertions: boolean = false) => {
	const parsed = load(code);
	expect(() => lowerModule(getFileCheckResult(parsed), parsed.checked!.expressions!, { checkAssertions: checkAssertions }))
		.to.throw(NotLoweredError, `not lowered yet: ${construct}`);
});

/** Mit Fehlern im Code entsteht trotzdem gültiges JS. */
const expectTolerated = reportAtCaller((code: string) => {
	const parsed = load(code);
	expect(parsed.checked?.errors).to.not.deep.equal([]);
	expect(compareFile(parsed).map(({ problem }) => problem?.text)).to.deep.equal(compareFile(parsed).map(() => undefined));
});

describe('Zwischendarstellung', () => {
	//#region Werte
	it('Zahlen', () => {
		expectSame('a = [1 -1 9007199254740993 1.5 -2.5f 0f]');
	});
	it('Empty und Boolean', () => {
		expectSame('a = [[] true false]');
	});
	it('Text mit Sonderzeichen und eingesetzten Werten', () => {
		expectSame('f = (a: Text b: Integer) => §x ${1} ` \\ (a) - (b.add(1))§');
	});
	it('Text über mehrere Zeilen', () => {
		expectSame('a = §\n\tx\n\ty\n§');
	});
	it('Regex', () => {
		expectSame('a = regex§a/b§');
	});
	it('Regex mit eingesetztem Pattern', () => {
		expectSame('digits = regex§[0-9]+§\na = regex§x§(digits)y§(digits)§');
	});
	it('Regex mit unbekanntem Pattern', () => {
		expectSame('f = (a: Regex) => regex§x§(a)§');
	});
	it('Liste mit Spread', () => {
		expectSame('f = (a: Or([] List(Integer))) => [1 ...a]');
	});
	it('Dictionary mit Spread und reserviertem Namen', () => {
		expectSame('f = (a: [b: Integer]) => [...a class = 1]');
	});
	it('nur Spreads', () => {
		expectSame('f = (a: [b: Integer] c: [d: Integer]) => [...a ...c]');
	});
	it('Zugriff auf Feld und Element', () => {
		expectSame('f = (a: [b: [Integer Text]]) => a/b/2');
	});
	it('Datei mit Wert', () => {
		expectSame('[a = 1]');
	});
	//#endregion Werte

	//#region Funktionen und Aufrufe
	it('Rest-Parameter, der Empty sein kann', () => {
		expectSame('f = (a: Integer ...rest: Or([] List(Integer))) => [a rest]');
	});
	it('Rest-Parameter mit mindestens einem Element', () => {
		expectSame('f = (...rest: List(Integer)) => rest');
	});
	it('Parametertyp, der einen früheren Parameter nennt', () => {
		expectSame('f = (m: Integer n: GreaterInteger(m)) => [m n]');
	});
	it('Parametertyp, der den vorletzten Parameter nennt', () => {
		expectSame('f = (T: Type _ value: T) => value');
	});
	it('umbenannter Parameter', () => {
		expectSame('f = (a: List(Integer)) => a.findLast((x = value) => x.equal(1))');
	});
	it('Funktion mit einem Typ als Kopf', () => {
		expectSame('f = [Integer] => 1');
	});
	it('Typ der ganzen Argumentkollektion als Kopf', () => {
		expectSame('f = Any => 1');
	});
	it('Funktionstyp mit dem Namen eines früheren Parameters', () => {
		expectSame('f = (m: Integer g: (x: GreaterInteger(m)) :> Integer) => [m g]');
	});
	it('_ als Parameter und als Definition', () => {
		expectSame('f = (_ _ c: Integer) =>\n\t_ = log(c)\n\tc');
	});
	it('Definitionen und Destructuring im Rumpf', () => {
		expectSame('f = (a: [b: Integer class: Integer]) =>\n\tx = a/b\n\t(b y = class) = a\n\tg = () => [x y]\n\t[g() b]');
	});
	it('Definition als Ergebnis', () => {
		expectSame('f = (a: Integer) =>\n\tb = a');
	});
	it('Namen verschachtelter anonymer Funktionen', () => {
		expectSame('f = (g: Any) =>\n\ta = [() => 1 () => [() => 2]]\n\ta');
	});
	it('anonyme Funktion in einem Literal als Argument', () => {
		expectSame('x = log([a = [() => 1]])');
	});
	it('benannte Argumente mit Empfänger', () => {
		expectSame('g = (a: Integer b: Or([] Integer) c: Integer) => [a b c]\nx = 1.g(c = 3)');
	});
	it('benannte Argumente, ein ausgelassener in der Mitte', () => {
		expectSame('g = (a: Integer b: Or([] Integer) c: Integer) => [a b c]\nx = g(a = 1 c = 3)');
	});
	it('benannter Rest', () => {
		expectSame('g = (a: Integer ...rest: Or([] List(Any))) => [a rest]\nx = g(a = 1 rest = [2 3])');
	});
	it('Empfänger und Spread als Argument', () => {
		expectSame('g = (...values: Or([] List(Integer))) => values\nf = (a: List(Integer)) => 1.g(...a)');
	});
	it('assert fällt ohne Prüfung weg', () => {
		expectSame('f = (a: Integer) =>\n\tassert(§positive§ a.greaterInteger(0))\n\ta');
	});
	//#endregion Funktionen und Aufrufe

	//#region Operatoren
	it('and und or verschachtelt', () => {
		expectSame('f = (a: Boolean b: Boolean c: Boolean) => a.and(b.or(c)).or(a.and(b.and(c)))');
	});
	it('Ergebnis von or als Spread', () => {
		expectSame('f = (a: Boolean b: Boolean) => [[a.or(b)] a.or(b).equal(b)]');
	});
	it('equal ohne und mit Vergleich nach Inhalt', () => {
		expectSame('f = (a: Any b: Any) => [a.equal(1) a.equal(b) a.equal([1]) not(a.equal(b)) not(a.equal(1))]');
	});
	it('Operator nur mit bekannter Zahl von Operanden', () => {
		expectSame('f = (a: [Boolean] b: [Integer Integer]) => [not(...a) add(...b) equal(...b)]');
	});
	it('fehlende und überzählige Operanden', () => {
		expectTolerated('a = [equal() not() not(true false) subtract(1 2 3) subtractFloat(1f 2f 3f) addFloat(1f §a§)]');
		expectLoweredJs('a = [not() not(true false)]', 'const a = [\n\t!undefined,\n\tnot(\n\t\ttrue,\n\t\tfalse,\n\t),\n];\nvar $$m0 = { a };');
	});
	it('assert als Ergebnis ist ohne Prüfung Empty', () => {
		expectSame('f = (a: Integer) => assert(§positive§ a.greaterInteger(0))');
	});
	it('not eines Operators', () => {
		expectSame('f = (a: Boolean b: Boolean) => not(a.and(b))');
	});
	it('Rechnung mit Integern im und außerhalb des sicheren Bereichs', () => {
		expectSame([
			'Small = And(GreaterInteger(-9) LessInteger(9))',
			'f = (a: Small b: Small c: Integer) => [a.add(b).multiply(a) a.multiply(b).subtract(b.subtract(a)) a.add(b c)]',
		].join('\n'));
	});
	it('Rechnung mit Integer und Bruch', () => {
		expectSame('f = (a: Integer b: Rational) => [a.add(b) b.subtract(a) a.multiply(1.5)]');
	});
	it('Float-Rechnungen verschachtelt', () => {
		expectSame('x = [1f.addFloat(2f).multiplyFloat(3f) 1f.subtractFloat(2f.addFloat(3f)) 2f.multiplyFloat(3f.divideFloat(4f))]');
	});
	it('Rechnung mit Floats', () => {
		expectSame('f = (a: Float b: Float) => [a.addFloat(b) a.divideFloat(4f) 1f.addFloat(2f) 1f.subtractFloat(2f.multiplyFloat(3f))]');
	});
	it('benannte Argumente werden auch zum Operator', () => {
		expectLoweredJs('x = equal(first = 1 second = 2)', 'const x = 1 === 2;\nvar $$m0 = { x };');
	});
	//#endregion Operatoren

	//#region Typen als Werte
	it('Dictionary-Typ mit optionalem Feld und Spread', () => {
		expectSame('A = [a: Integer b?: Text]\nB = [...A c: Integer]');
	});
	it('Funktionstyp', () => {
		expectSame('A = List((a: Integer) :> Integer)');
	});
	it('rekursiver Typ', () => {
		expectSame('Tree = [children: Or([] List(Tree))]');
	});
	it('rekursive Typfunktion', () => {
		expectSame('Tree = (T: Type) => [value: T children: Or([] List(Tree(T)))]');
	});
	//#endregion Typen als Werte

	//#region noch nicht abgesenkt
	it('Verzweigung', () => {
		expectNotLowered('f = (a: Boolean) =>\n\ta ?\n\t\t[true] => 1\n\t\t[false] => 2', 'branching');
	});
	it('Import', () => {
		expectNotLowered('a = import(§./b.jul§)', 'import');
		expectNotLowered('(a) = import(§./b.jul§)', 'import');
	});
	it('Listenschleife nur mit Funktionsliteral', () => {
		expectNotLowered('x = [1 2].map((a) => a)', 'Listenschleife');
		expectSame('x = [1 2].map(log)');
	});
	it('Endaufruf', () => {
		expectNotLowered('f = (a: Integer) => f(a)', 'Endaufruf');
	});
	it('assert nur mit Prüfung', () => {
		expectNotLowered('f = (a: Integer) => assert(§positive§ a.greaterInteger(0))', 'assert', true);
	});
	it('test', () => {
		expectNotLowered('test(§a§ () => 1)', 'test');
	});
	it('ein Argument ohne Parameter, das man merkt', () => {
		expectNotLowered('g = (a: Integer) => a\nx = g(a = 1 b = log(2))', 'Argument ohne Parameter');
	});
	//#endregion noch nicht abgesenkt

	//#region Fehler im Code
	it('Argument ohne Parameter, das man nicht merkt', () => {
		expectLoweredJs('g = (a) => a\nx = g(a = 1 b = §c§)', 'const g = (a) => {\n\treturn a;\n};\nconst x = g(1);\nvar $$m0 = { g, x };');
	});
	it('Name doppelt definiert', () => {
		expectLoweredJs('a = 1\na = 2', 'const a = 1;\nvar $$m0 = { a };');
	});
	it('Import an falscher Stelle', () => {
		expectTolerated('a = [import(§./b.jul§) import]');
	});
	it('Zugriff ohne Schlüssel, Definition ohne Wert, Aufruf mit ungültigen Argumenten', () => {
		expectTolerated('a = [1]\nb = a/');
		expectTolerated('a =');
		expectTolerated('(a b) =');
		expectTolerated('a = log(b: Integer)');
		expectTolerated('g = (a: Integer) => a\nx = g(...[1] a = 1)');
	});
	it('Funktion ohne Rumpf und mit Destructuring am Ende', () => {
		expectTolerated('f = (a: Integer) =>');
		expectTolerated('f = (a: [b: Integer]) =>\n\t(b) = a');
		expectTolerated('f = (a: Integer) =>\n\t_ = a');
	});
	//#endregion Fehler im Code

	it('ganze Datei: Definitionen als Exporte, anonyme Funktionen der Reihe nach', () => {
		expectLoweredJs('class = [() => 1 () => 2]\n_ = log(1)', [
			'let _class$fn1, _class$fn2;',
			'const _class = [',
			'	_class$fn1 = () => {',
			'		return 1;',
			'	},',
			'	_class$fn2 = () => {',
			'		return 2;',
			'	},',
			'];',
			'log(1);',
			'var $$m0 = { class: _class };',
		].join('\n'));
	});
});

describe('findIrProblems', () => {
	const position = { startRowIndex: 0, startColumnIndex: 0 };
	const variable: IrVariable = { name: 'a' };
	const one: IrExpression = { kind: 'constant', type: builtinInteger, value: 1n };
	const variableValue: IrExpression = { kind: 'variable', type: builtinInteger, variable: variable };
	const define = (value: IrExpression): IrStatement => ({ kind: 'define', position: position, variable: variable, value: value });
	const evaluate = (value: IrExpression): IrStatement => ({ kind: 'evaluate', position: position, value: value });
	const returnStatement = (value: IrExpression): IrStatement => ({ kind: 'return', position: position, value: value });
	const createFunction = (irFunction: Partial<IrFunction>): IrExpression => ({
		kind: 'function',
		type: builtinInteger,
		function: { parameters: [], body: [returnStatement(one)], ...irFunction },
	});
	const nope: IrExpression = { kind: 'builtin', type: builtinInteger, name: 'nope' };
	const expectProblems = reportAtCaller((
		statements: IrStatement[],
		problems: string[],
		exports: IrModule['exports'] = [],
		value?: IrModule['value'],
	) => {
		const module: IrModule = { statements: statements, exports: exports, value: value };
		expect(findIrProblems(module, { isBuiltin: name => Object.hasOwn(builtInSymbols, name) })).to.deep.equal(problems);
	});

	it('Verwendung vor der Definition', () => {
		expectProblems([evaluate(variableValue), define(one)], ['variable a is used before its definition']);
	});
	it('Verwendung im eigenen Wert', () => {
		expectProblems([define(variableValue)], ['variable a is used before its definition']);
	});
	it('in einer Funktion oder einem lazyType darf die Definition folgen', () => {
		expectProblems([
			evaluate(createFunction({ body: [returnStatement(variableValue)] })),
			define({ kind: 'lazyType', type: builtinInteger, name: 'a', value: variableValue }),
		], []);
	});
	it('Variable ohne Definition', () => {
		expectProblems([evaluate(variableValue)], ['variable a is not defined']);
	});
	it('gleichnamige andere Variable zählt nicht', () => {
		expectProblems([define(one), evaluate({ kind: 'variable', type: builtinInteger, variable: { name: 'a' } })], ['variable a is not defined']);
	});
	it('zweimal definiert', () => {
		expectProblems([define(one), define(one)], ['variable a is defined twice']);
	});
	it('Parameter gelten nur im Rumpf', () => {
		expectProblems(
			[evaluate(createFunction({ parameters: [variable], body: [returnStatement(variableValue)] })), evaluate(variableValue)],
			['variable a is not defined']);
	});
	it('Parameter in den Laufzeittypen nur, wenn der Typ von ihm abhängt', () => {
		const createWithType = (dependencies: IrVariable[]) => createFunction({
			parameters: [variable, { name: 'b' }],
			runtimeParameters: { kind: 'parameters', single: [{ name: 'b', type: variableValue, typeDependencies: dependencies }] },
		});
		expectProblems([evaluate(createWithType([variable]))], []);
		expectProblems([evaluate(createWithType([]))], ['variable a is not defined']);
	});
	it('return nur am Ende einer Funktion, und dort immer', () => {
		expectProblems([returnStatement(one)], ['return is not the last statement of a function']);
		expectProblems([evaluate(createFunction({ body: [returnStatement(one), returnStatement(one)] }))], ['return is not the last statement of a function']);
		expectProblems([evaluate(createFunction({ body: [] }))], ['function does not end with return']);
	});
	it('unbekanntes Builtin', () => {
		expectProblems([evaluate(nope)], ['nope is not a builtin']);
	});
	it('geprüft wird jeder Teilausdruck', () => {
		const type = builtinInteger;
		const expectNested = reportAtCaller((expression: IrExpression, count: number = 1) => {
			expectProblems([evaluate(expression)], Array(count).fill('nope is not a builtin'));
		});
		expectNested({ kind: 'text', type: type, parts: ['a', nope] });
		expectNested({ kind: 'regex', type: type, sources: ['', ''], patterns: [nope] });
		expectNested({ kind: 'call', type: type, callee: nope, arguments: [nope, { kind: 'spread', value: nope }] }, 3);
		expectNested({ kind: 'or', type: type, operands: [one, nope] });
		expectNested({ kind: 'list', type: type, elements: [nope] });
		expectNested({ kind: 'dictionary', type: type, fields: [{ kind: 'singleField', key: 'a', value: nope }] });
		expectNested({ kind: 'dictionaryType', type: type, fields: [{ kind: 'spread', value: nope }] });
		expectNested({ kind: 'combine', type: type, values: [nope] });
		expectNested({ kind: 'field', type: type, source: nope, key: 'a' });
		expectNested({ kind: 'element', type: type, source: nope, index: 1 });
		expectNested({ kind: 'lazyType', type: type, name: 'a', value: nope });
		expectNested(createFunction({ runtimeParameters: { kind: 'collection', type: nope } }));
		expectNested(createFunction({ runtimeParameters: { kind: 'parameters', single: [], rest: { name: 'a', type: nope, typeDependencies: [] } } }));
	});
	it('Wert der Datei', () => {
		expectProblems([], ['nope is not a builtin'], [], { position: position, expression: nope });
	});
	it('Parameter doppelt', () => {
		expectProblems([evaluate(createFunction({ parameters: [variable], rest: { variable: variable, mayBeEmpty: true } }))], ['parameter is defined twice']);
	});
	it('Wert ohne Typ und Lücke', () => {
		expectProblems([evaluate({ kind: 'constant', type: undefined, value: 1n })], ['constant has no type']);
		expectProblems([evaluate({ kind: 'missing', type: undefined })], ['missing value']);
	});
	it('Export ohne Definition', () => {
		expectProblems([], ['export a is not defined'], [variable]);
	});
	it('leere Verknüpfung, unpassendes Pattern, Element 0', () => {
		expectProblems([evaluate({ kind: 'and', type: builtinInteger, operands: [] })], ['and without operands']);
		expectProblems([evaluate({ kind: 'regex', type: builtinText, sources: [], patterns: [] })], ['regex needs one source more than patterns']);
		expectProblems([evaluate({ kind: 'element', type: builtinText, source: one, index: 0 })], ['element 0 is out of range']);
	});
});
