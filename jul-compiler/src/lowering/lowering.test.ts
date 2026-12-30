import { expect } from 'chai';

import { findLoweringProblems } from '../../scripts/emitted-js/lowering-check.js';
import { getFileCheckResult } from '../checker/check-result.js';
import { builtInSymbols } from '../checker/checker.js';
import { functionLiteralToEvaluableJs } from '../emitter/js/emitter.js';
import { type BundleEmitOptions, irModuleToJs } from '../emitter/js/ir-to-js.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import {
	builtinAny,
	builtinBoolean,
	builtinEmpty,
	builtinFloat,
	builtinInteger,
	builtinNever,
	builtinText,
	type CompileTimeType,
	createBooleanLiteral,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeFunctionType,
	createCompileTimeListType,
	createCompileTimeTupleType,
	createParametersType,
	type ParsedFile,
	type ParseFunctionLiteral,
	type ParseListLiteral,
	type ParseSingleDefinition,
} from '../syntax-tree.js';
import { reportAtCaller, standaloneModule } from '../test-util.js';
import type { ConvertedIrModule, IrExpression, IrFunction, IrModule, IrStatement, IrVariable } from './ir.js';
import { hasNoEffect } from './ir-util.js';
import { lowerModule, type LoweringOptions } from './lower.js';
import { anyValueType, getBuiltListType, positionType } from './value-types.js';
import { findIrProblems } from './verify-ir.js';

/** Jede importierte Datei: eigene unter $$m1, fremde unter $$require(1) */
const testBundle: BundleEmitOptions = {
	moduleJs: '$$m0',
	getImportedModule: path => path.endsWith('.ts')
		? { js: '$$require(1)', foreign: true, hasDefaultExport: true }
		: { js: '$$m1', foreign: false, hasDefaultExport: false },
	getImplementation: () => ({ js: '$$require(1)', typeScriptType: undefined }),
};

/** files: weitere Dateien, die code importiert */
function load(code: string, files: { [path: string]: string; } = {}, filePath: string = 'main.jul'): ParsedFile {
	return loadFile(filePath, {}, createInMemoryHost({ ...files, [filePath]: code }), code);
}

/** Das JS der ganzen Datei, und die Zwischendarstellung ist vollständig, auch mit Prüfungen und Zählern für Tests. */
const expectJs = reportAtCaller((code: string, js: string, files?: { [path: string]: string; }, filePath?: string) => {
	const parsed = load(code, files, filePath);
	expect(parsed.checked?.errors.map(error => error.message)).to.deep.equal([]);
	expect(findLoweringProblems(parsed, code)).to.deep.equal([]);
	const module = lowerModule(getFileCheckResult(parsed), parsed.checked!.expressions!, {});
	expect(irModuleToJs(module, testBundle).js).to.equal(js);
});

/** Wie expectJs, auch mit Fehlern im Code. isStart: js ist nur der Anfang. */
const expectLoweredJs = reportAtCaller((code: string, js: string, isStart: boolean = false, options: LoweringOptions = {}) => {
	const parsed = load(code);
	const module = lowerModule(getFileCheckResult(parsed), parsed.checked!.expressions!, options);
	const actualJs = irModuleToJs(module, standaloneModule).js;
	expect(isStart ? actualJs.slice(0, js.length) : actualJs).to.equal(js);
});

/** Der Rumpf, mit dem der Compiler die erste Definition ausführt */
const expectFoldedJs = reportAtCaller((code: string, js: string) => {
	const parsed = load(code);
	const literal = (parsed.checked!.expressions![0] as ParseSingleDefinition).value as ParseFunctionLiteral;
	expect(functionLiteralToEvaluableJs(getFileCheckResult(parsed), literal).slice(0, js.length)).to.equal(js);
});

/** Mit Fehlern im Code entsteht trotzdem gültiges JS. */
const expectTolerated = reportAtCaller((code: string) => {
	const parsed = load(code);
	expect(parsed.checked?.errors).to.not.deep.equal([]);
	expect(findLoweringProblems(parsed, code)).to.deep.equal([]);
});

describe('Zwischendarstellung', () => {
	//#region Werte
	it('Zahlen', () => {
		expectJs('a = [1 -1 9007199254740993 1.5 -2.5f 0f]', `const a = [
	1,
	-1,
	9007199254740993n,
	/*#__PURE__*/ new _Fraction(3, 2),
	-2.5,
	0,
];
var $$m0 = { a };`);
	});
	it('Empty und Boolean', () => {
		expectJs('a = [[] true false]', `const a = [
	undefined,
	true,
	false,
];
var $$m0 = { a };`);
	});
	it('Text mit Sonderzeichen und eingesetzten Werten', () => {
		expectJs('f = (a: Text b: Integer) => §x ${1} ` \\ (a) - (b.add(1))§', `const f = (a, b) => {
	return \`x \\\${1} \\\` \\\\ (a) - (b.add(1))\`;
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: _Text,
		},
		{
			name: 'b',
			type: Integer,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Text über mehrere Zeilen', () => {
		expectJs('a = §\n\tx\n\ty\n§', `const a = \`x
y\`;
var $$m0 = { a };`);
	});
	it('Regex', () => {
		expectJs('a = regex§a/b§', `const a = /a\\/b/u;
var $$m0 = { a };`);
	});
	it('Regex mit eingesetztem Pattern', () => {
		expectJs('digits = regex§[0-9]+§\na = regex§x§(digits)y§(digits)§', `const digits = /[0-9]+/u;
const a = _createRegex(['x', 'y', ''], [digits, digits]);
var $$m0 = { digits, a };`);
	});
	it('Regex mit unbekanntem Pattern', () => {
		expectJs('f = (a: Regex) => regex§x§(a)§', `const f = (a) => {
	return _tryCreateRegex(['x', ''], [a]);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: _Regex,
	}]},
);
var $$m0 = { f };`);
	});
	it('Liste mit Spread', () => {
		expectJs('f = (a: Or([] List(Integer))) => [1 ...a]', `const f = (a) => {
	return [
		1,
		...a ?? [],
	];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			List(Integer),
		),
	}]},
);
var $$m0 = { f };`);
	});
	it('Dictionary mit Spread und reserviertem Namen', () => {
		expectJs('f = (a: [b: Integer]) => [...a class = 1]', `const f = (a) => {
	return {
		...a,
		'class': 1,
	};
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: {
			[_julTypeSymbol]: 'dictionaryLiteral',
			Fields: {'b': Integer},
		},
	}]},
);
var $$m0 = { f };`);
	});
	it('nur Spreads', () => {
		expectJs('f = (a: [b: Integer] c: [d: Integer]) => [...a ...c]', `const f = (a, c) => {
	return _combineObject(
		a,
		c,
	);
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: {
				[_julTypeSymbol]: 'dictionaryLiteral',
				Fields: {'b': Integer},
			},
		},
		{
			name: 'c',
			type: {
				[_julTypeSymbol]: 'dictionaryLiteral',
				Fields: {'d': Integer},
			},
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Zugriff auf Feld und Element', () => {
		expectJs('f = (a: [b: [Integer Text]]) => a/b/2', `const f = (a) => {
	return a?.['b']?.[2 - 1];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: {
			[_julTypeSymbol]: 'dictionaryLiteral',
			Fields: {'b': [
				Integer,
				_Text,
			]},
		},
	}]},
);
var $$m0 = { f };`);
	});
	it('Datei mit Wert', () => {
		expectJs('[a = 1]', `var $$m0 = {'a': 1};`);
	});
	//#endregion Werte

	//#region Funktionen und Aufrufe
	it('Rest-Parameter, der Empty sein kann', () => {
		expectJs('f = (a: Integer ...rest: Or([] List(Integer))) => [a rest]', `const f = (a, ...rest) => {
	if (!rest.length) { rest = undefined; }
	return [
		a,
		rest,
	];
};
_createFunction(
	f,
	{
		singleNames: [{
			name: 'a',
			type: Integer,
		}],
		rest: {
			name: 'rest',
			type: Or(
				undefined,
				List(Integer),
			),
		},
	},
);
var $$m0 = { f };`);
	});
	it('Rest-Parameter mit mindestens einem Element', () => {
		expectJs('f = (...rest: List(Integer)) => rest', `const f = (...rest) => {
	return rest;
};
_createFunction(
	f,
	{rest: {
		name: 'rest',
		type: List(Integer),
	}},
);
var $$m0 = { f };`);
	});
	it('Parametertyp, der einen früheren Parameter nennt', () => {
		expectJs('f = (m: Integer n: GreaterInteger(m)) => [m n]', `const f = (m, n) => {
	return [
		m,
		n,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'm',
			type: Integer,
		},
		{
			name: 'n',
			getType: ([m]) => GreaterInteger(m),
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Parametertyp, der den vorletzten Parameter nennt', () => {
		expectJs('f = (T: Type _ value: T) => value', `const f = (T, _1, value) => {
	return value;
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'T',
			type: Type,
		},
		{name: '_'},
		{
			name: 'value',
			getType: ([T]) => T,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('umbenannter Parameter', () => {
		expectJs('f = (a: List(Integer)) => a.findLast((x = value) => x.equal(1))', `const f = (a) => {
	let f$findLast1;
	return findLast(
		a,
		f$findLast1 = (x) => {
			return x === 1;
		},
	);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
	});
	it('Funktion mit einem Typ als Kopf', () => {
		expectJs('f = [Integer] => 1', `const f = () => {
	return 1;
};
_createFunction(
	f,
	{head: [Integer]},
);
var $$m0 = { f };`);
	});
	it('Typ der ganzen Argumentkollektion als Kopf', () => {
		expectJs('f = Any => 1', `const f = () => {
	return 1;
};
_createFunction(
	f,
	{type: Any},
);
var $$m0 = { f };`);
	});
	it('Funktionstyp mit dem Namen eines früheren Parameters', () => {
		expectJs('f = (m: Integer g: (x: GreaterInteger(m)) :> Integer) => [m g]', `const f = (m, g) => {
	return [
		m,
		g,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'm',
			type: Integer,
		},
		{
			name: 'g',
			type: _Function,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('_ als Parameter und als Definition', () => {
		expectJs('f = (_ _ c: Integer) =>\n\t_ = log(c)\n\tc', `const f = (_0, _1, c) => {
	log(c);
	return c;
};
_createFunction(
	f,
	{singleNames: [
		{name: '_'},
		{name: '_'},
		{
			name: 'c',
			type: Integer,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Definitionen und Destructuring im Rumpf', () => {
		expectJs('f = (a: [b: Integer class: Integer]) =>\n\tx = a/b\n\t(b y = class) = a\n\tg = () => [x y]\n\t[g() b]', `const f = (a) => {
	const x = a?.['b'];
	let b;
	let y;
	{
		const _temp = a;
		const _isArray = Array.isArray(_temp);
		b = _isArray ? _temp[0] : _temp?.b;
		y = _isArray ? _temp[1] : _temp?.class;
	}
	const g = () => {
		return [
			x,
			y,
		];
	};
	return [
		g(),
		b,
	];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: {
			[_julTypeSymbol]: 'dictionaryLiteral',
			Fields: {
				'b': Integer,
				'class': Integer,
			},
		},
	}]},
);
var $$m0 = { f };`);
	});
	it('Definition als Ergebnis', () => {
		expectJs('f = (a: Integer) =>\n\tb = a', `const f = (a) => {
	const b = a;
	return b;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
	});
	it('Namen verschachtelter anonymer Funktionen', () => {
		expectJs('f = (g: Any) =>\n\ta = [() => 1 () => [() => 2]]\n\ta', `const f = (g) => {
	let f$fn1, f$fn2;
	const a = [
		f$fn1 = () => {
			return 1;
		},
		f$fn2 = () => {
			let f$fn3;
			return [f$fn3 = () => {
				return 2;
			}];
		},
	];
	return a;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'g',
		type: Any,
	}]},
);
var $$m0 = { f };`);
	});
	it('anonyme Funktion in einem Literal als Argument', () => {
		expectJs('x = log([a = [() => 1]])', `let x$log1;
const x = log({'a': [x$log1 = () => {
	return 1;
}]});
var $$m0 = { x };`);
	});
	it('benannte Argumente mit Empfänger', () => {
		expectJs('g = (a: Integer b: Or([] Integer) c: Integer) => [a b c]\nx = 1.g(c = 3)', `const g = (a, b, c) => {
	return [
		a,
		b,
		c,
	];
};
_createFunction(
	g,
	{singleNames: [
		{
			name: 'a',
			type: Integer,
		},
		{
			name: 'b',
			type: Or(
				undefined,
				Integer,
			),
		},
		{
			name: 'c',
			type: Integer,
		},
	]},
);
const x = g(
	1,
	undefined,
	3,
);
var $$m0 = { g, x };`);
	});
	it('benannte Argumente, ein ausgelassener in der Mitte', () => {
		expectJs('g = (a: Integer b: Or([] Integer) c: Integer) => [a b c]\nx = g(a = 1 c = 3)', `const g = (a, b, c) => {
	return [
		a,
		b,
		c,
	];
};
_createFunction(
	g,
	{singleNames: [
		{
			name: 'a',
			type: Integer,
		},
		{
			name: 'b',
			type: Or(
				undefined,
				Integer,
			),
		},
		{
			name: 'c',
			type: Integer,
		},
	]},
);
const x = g(
	1,
	undefined,
	3,
);
var $$m0 = { g, x };`);
	});
	it('benannter Rest', () => {
		expectJs('g = (a: Integer ...rest: Or([] List(Any))) => [a rest]\nx = g(a = 1 rest = [2 3])', `const g = (a, ...rest) => {
	if (!rest.length) { rest = undefined; }
	return [
		a,
		rest,
	];
};
_createFunction(
	g,
	{
		singleNames: [{
			name: 'a',
			type: Integer,
		}],
		rest: {
			name: 'rest',
			type: Or(
				undefined,
				List(Any),
			),
		},
	},
);
const x = g(
	1,
	...[
		2,
		3,
	] ?? [],
);
var $$m0 = { g, x };`);
	});
	it('Empfänger und Spread als Argument', () => {
		expectJs('g = (...values: Or([] List(Integer))) => values\nf = (a: List(Integer)) => 1.g(...a)', `const g = (...values) => {
	if (!values.length) { values = undefined; }
	return values;
};
_createFunction(
	g,
	{rest: {
		name: 'values',
		type: Or(
			undefined,
			List(Integer),
		),
	}},
);
const f = (a) => {
	return g(
		1,
		...a ?? [],
	);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: List(Integer),
	}]},
);
var $$m0 = { g, f };`);
	});
	it('assert fällt ohne Prüfung weg', () => {
		expectJs('f = (a: Integer) =>\n\tassert(§positive§ a.greaterInteger(0))\n\ta', `const f = (a) => {
	return a;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
	});
	//#endregion Funktionen und Aufrufe

	//#region Operatoren
	it('and und or verschachtelt', () => {
		expectJs('f = (a: Boolean b: Boolean c: Boolean) => a.and(b.or(c)).or(a.and(b.and(c)))', `const f = (a, b, c) => {
	return a && (b || c) || a && (b && c);
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: _Boolean,
		},
		{
			name: 'b',
			type: _Boolean,
		},
		{
			name: 'c',
			type: _Boolean,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Ergebnis von or als Spread', () => {
		expectJs('f = (a: Boolean b: Boolean) => [[a.or(b)] a.or(b).equal(b)]', `const f = (a, b) => {
	return [
		[a || b],
		(a || b) === b,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: _Boolean,
		},
		{
			name: 'b',
			type: _Boolean,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('equal ohne und mit Vergleich nach Inhalt', () => {
		expectJs('f = (a: Any b: Any) => [a.equal(1) a.equal(b) a.equal([1]) not(a.equal(b)) not(a.equal(1))]', `const f = (a, b) => {
	return [
		a === 1,
		a === b || typeof a === 'object' && equal(a, b),
		equal(
			a,
			[1],
		),
		!(a === b || typeof a === 'object' && equal(a, b)),
		a !== 1,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Any,
		},
		{
			name: 'b',
			type: Any,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Operator nur mit bekannter Zahl von Operanden', () => {
		expectJs('f = (a: [Boolean] b: [Integer Integer]) => [not(...a) add(...b) equal(...b)]', `const f = (a, b) => {
	return [
		not(...a ?? []),
		add(...b ?? []),
		equal(...b ?? []),
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: [_Boolean],
		},
		{
			name: 'b',
			type: [
				Integer,
				Integer,
			],
		},
	]},
);
var $$m0 = { f };`);
	});
	it('fehlende und überzählige Operanden', () => {
		expectTolerated('a = [equal() not() not(true false) subtract(1 2 3) subtractFloat(1f 2f 3f) addFloat(1f §a§)]');
		expectLoweredJs('a = [not() not(true false)]', 'const a = [\n\t!undefined,\n\tnot(\n\t\ttrue,\n\t\tfalse,\n\t),\n];\nvar $$m0 = { a };');
	});
	it('mit einem überzähligen Operanden bleibt es beim Aufruf', () => {
		const expectCall = reportAtCaller((name: string, operands: string[], operandsJs: string[] = operands) => {
			expectLoweredJs(`a = ${name}(${operands.join(' ')})`, `const a = ${name}(\n${operandsJs.map(operand => `\t${operand},\n`).join('')});\nvar $$m0 = { a };`);
		});
		expectCall('equal', ['1', '2', '3']);
		expectCall('subtract', ['1', '2', '3']);
		expectCall('subtractFloat', ['1f', '2f', '3f'], ['1', '2', '3']);
	});
	it('assert als Ergebnis ist ohne Prüfung Empty', () => {
		expectJs('f = (a: Integer) => assert(§positive§ a.greaterInteger(0))', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
	});
	it('not eines Operators', () => {
		expectJs('f = (a: Boolean b: Boolean) => not(a.and(b))', `const f = (a, b) => {
	return !(a && b);
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: _Boolean,
		},
		{
			name: 'b',
			type: _Boolean,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Rechnung mit Integern im und außerhalb des sicheren Bereichs', () => {
		expectJs([
			'Small = And(GreaterInteger(-9) LessInteger(9))',
			'f = (a: Small b: Small c: Integer) => [a.add(b).multiply(a) a.multiply(b).subtract(b.subtract(a)) a.add(b c)]',
		].join('\n'), `const Small = And(
	GreaterInteger(-9),
	LessInteger(9),
);
const f = (a, b, c) => {
	return [
		_multiplyInteger(a + b, a),
		_subtractInteger(a * b + 0, b - a),
		_addInteger(a + b, c),
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Small,
		},
		{
			name: 'b',
			type: Small,
		},
		{
			name: 'c',
			type: Integer,
		},
	]},
);
var $$m0 = { Small, f };`);
	});
	it('Rechnung mit Integer und Bruch', () => {
		expectJs('f = (a: Integer b: Rational) => [a.add(b) b.subtract(a) a.multiply(1.5)]', `const f = (a, b) => {
	return [
		add(
			a,
			b,
		),
		subtract(
			b,
			a,
		),
		multiply(
			a,
			/*#__PURE__*/ new _Fraction(3, 2),
		),
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Integer,
		},
		{
			name: 'b',
			type: Rational,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('Float-Rechnungen verschachtelt', () => {
		expectJs('x = [1f.addFloat(2f).multiplyFloat(3f) 1f.subtractFloat(2f.addFloat(3f)) 2f.multiplyFloat(3f.divideFloat(4f))]', `const x = [
	_checkFloat((1 + 2) * 3),
	1 - (2 + 3),
	2 * (3 / 4),
];
var $$m0 = { x };`);
	});
	it('Rechnung mit Floats', () => {
		expectJs('f = (a: Float b: Float) => [a.addFloat(b) a.divideFloat(4f) 1f.addFloat(2f) 1f.subtractFloat(2f.multiplyFloat(3f))]', `const f = (a, b) => {
	return [
		_checkFloat(a + b),
		a / 4,
		1 + 2,
		1 - 2 * 3,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Float,
		},
		{
			name: 'b',
			type: Float,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('benannte Argumente werden auch zum Operator', () => {
		expectLoweredJs('x = equal(first = 1 second = 2)', 'const x = 1 === 2;\nvar $$m0 = { x };');
	});
	//#endregion Operatoren

	//#region Typen als Werte
	it('Dictionary-Typ mit optionalem Feld und Spread', () => {
		expectJs('A = [a: Integer b?: Text]\nB = [...A c: Integer]', `const A = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		'a': Integer,
		'b': _optionalField(_Text),
	},
};
const B = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		...A.Fields,
		'c': Integer,
	},
};
var $$m0 = { A, B };`);
	});
	it('Funktionstyp', () => {
		expectJs('A = List((a: Integer) :> Integer)', `const A = List(_Function);
var $$m0 = { A };`);
	});
	it('rekursiver Typ', () => {
		expectJs('Tree = [children: Or([] List(Tree))]', `const Tree = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {'children': Or(
		undefined,
		List(_lazyType('Tree', () => Tree)),
	)},
};
var $$m0 = { Tree };`);
	});
	it('rekursive Typfunktion', () => {
		expectJs('Tree = (T: Type) => [value: T children: Or([] List(Tree(T)))]', `const Tree = (T) => {
	return {
		[_julTypeSymbol]: 'dictionaryLiteral',
		Fields: {
			'value': T,
			'children': Or(
				undefined,
				List(_lazyType('Tree', () => Tree(T))),
			),
		},
	};
};
_createFunction(
	Tree,
	{singleNames: [{
		name: 'T',
		type: Type,
	}]},
);
var $$m0 = { Tree };`);
	});
	//#endregion Typen als Werte

	//#region Verzweigung
	it('als Ergebnis, das Argument unter neuem Namen', () => {
		expectJs('f = (a: Or([] Integer Text)) =>\n\ta ?\n\t\t[Integer] => 1\n\t\t(t: Text) => t\n\t\t() => 2', `const f = (a) => {
	if (a !== undefined && typeof a !== 'string') {
		return 1;
	}
	if (a !== undefined) {
		const t = a;
		return t;
	}
	return 2;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			Integer,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
	});
	it('nicht erschöpfend', () => {
		expectJs('f = (a: Integer) =>\n\ta ?\n\t\t[1] => 2\n\t\t[2] => 3', `const f = (a) => {
	if (a === 1) {
		return 2;
	}
	if (a === 2) {
		return 3;
	}
	return _noBranchMatched(a);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
	});
	it('jede Art von Test', () => {
		expectJs('f = (a: Or([] Integer Float Rational Text Boolean List(Integer) Date Error)) =>\n\ta ?\n\t\t[Text] => 1\n\t\t[Or([] Boolean)] => 2\n\t\t[Date] => 3\n\t\t[Or(5 6)] => 4\n\t\t() => 5', `const f = (a) => {
	if (typeof a === 'string') {
		return 1;
	}
	if (a === undefined || typeof a === 'boolean') {
		return 2;
	}
	if (a instanceof Date) {
		return 3;
	}
	if (a === 5 || a === 6) {
		return 4;
	}
	return 5;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			Integer,
			Float,
			Rational,
			_Text,
			_Boolean,
			List(Integer),
			_Date,
			_Error,
		),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Or([kind: §a§] [kind: §b§])) =>\n\ta ?\n\t\t[[kind: §a§]] => 1\n\t\t() => 2', `const f = (a) => {
	if (a?.['kind'] === 'a') {
		return 1;
	}
	return 2;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			{
				[_julTypeSymbol]: 'dictionaryLiteral',
				Fields: {'kind': \`a\`},
			},
			{
				[_julTypeSymbol]: 'dictionaryLiteral',
				Fields: {'kind': \`b\`},
			},
		),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Or(Integer Text)) =>\n\ta ?\n\t\t[GreaterInteger(3)] => 1\n\t\t[Not(Text)] => 2\n\t\t() => 3', `const f = (a) => {
	if (((typeof a === 'number' || typeof a === 'bigint') && a > 3)) {
		return 1;
	}
	if (typeof a !== 'string') {
		return 2;
	}
	return 3;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			Integer,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Or(Integer Rational Text) b: Or([x: Integer] Stream(Integer))) =>\n\tc = a ?\n\t\t[Integer] => 1\n\t\t[Rational] => 2\n\t\t() => 3\n\tb ?\n\t\t[Stream(Integer)] => c\n\t\t() => 4', `const f = (a, b) => {
	let c;
	c: {
		if (typeof a === 'number' || typeof a === 'bigint') {
			c = 1;
			break c;
		}
		if (typeof a !== 'string') {
			c = 2;
			break c;
		}
		c = 3;
	}
	if (_isStream(b)) {
		return c;
	}
	return 4;
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Or(
				Integer,
				Rational,
				_Text,
			),
		},
		{
			name: 'b',
			type: Or(
				{
					[_julTypeSymbol]: 'dictionaryLiteral',
					Fields: {'x': Integer},
				},
				Stream(Integer),
			),
		},
	]},
);
var $$m0 = { f };`);
	});
	it('als Definition, verschachtelt und mit einem Argument, das kein Name ist', () => {
		expectJs('f = (a: Or([] Text) b: Boolean) =>\n\tx = a ?\n\t\t[Text] =>\n\t\t\tb ?\n\t\t\t\t[true] => 1\n\t\t\t\t() => 2\n\t\t() => 3\n\ty = b.not() ?\n\t\t[true] => x\n\t\t() => 4\n\t[x y]', `const f = (a, b) => {
	let x;
	x: {
		if (a !== undefined) {
			if (b === true) {
				x = 1;
				break x;
			}
			x = 2;
			break x;
		}
		x = 3;
	}
	let y;
	y: {
		const _argument$0 = !b;
		if (_argument$0 === true) {
			y = x;
			break y;
		}
		y = 4;
	}
	return [
		x,
		y,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Or(
				undefined,
				_Text,
			),
		},
		{
			name: 'b',
			type: _Boolean,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('mitten im Ausdruck: Werte als conditional, sonst Anweisungen davor', () => {
		expectJs('f = (a: Or([] Text)) => [\n\ta ?\n\t\t[Text] => 1\n\t\t() => log(2)\n]', `const f = (a) => {
	return [a !== undefined
		? 1
		: log(2)];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Or([] Text)) => [\n\tlog(1)\n\ta ?\n\t\t[Text] =>\n\t\t\tb = log(3)\n\t\t\t[b b]\n\t\t() => 2\n\tlog(4)\n]', `const f = (a) => {
	const _value$0 = log(1);
	let _result$1;
	_result$1: {
		if (a !== undefined) {
			const b = log(3);
			_result$1 = [
				b,
				b,
			];
			break _result$1;
		}
		_result$1 = 2;
	}
	return [
		_value$0,
		_result$1,
		log(4),
	];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Or([] Text)) =>\n\t_ = a ?\n\t\t[Text] =>\n\t\t\tb = 1\n\t\t\tb\n\t\t() => 2\n\t3', `const f = (a) => {
	let _result$0;
	_result$0: {
		if (a !== undefined) {
			const b = 1;
			_result$0 = b;
			break _result$0;
		}
		_result$0 = 2;
	}
	_result$0;
	return 3;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
	});
	it('Zweige, die denselben Namen definieren, nebeneinander in einem Ausdruck', () => {
		expectJs('f = (a: Or([] Text)) => [\n\tlog(a) ?\n\t\t(t) => [t t]\n\tlog(a) ?\n\t\t(t) => [t t]\n]', `const f = (a) => {
	let _result$0;
	_result$0: {
		const _argument$1 = log(a);
		const t = _argument$1;
		_result$0 = [
			t,
			t,
		];
	}
	let _result$2;
	_result$2: {
		const _argument$3 = log(a);
		const t = _argument$3;
		_result$2 = [
			t,
			t,
		];
	}
	return [
		_result$0,
		_result$2,
	];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			undefined,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
	});
	it('ein Zweig, der nichts mehr fängt, fällt weg', () => {
		expectTolerated('f = (a: Integer) =>\n\ta ?\n\t\t[Date] => 1\n\t\t[2] => 3\n\t\t() => 2');
	});
	it('ohne billigen Test entscheidet die Laufzeit', () => {
		expectJs('f = (a: Any) =>\n\ta ?\n\t\t(b: List(Integer)) => b\n\t\t() => 2', `const f = (a) => {
	let f$branch1, f$branch2;
	return _branch(
		[a],
		_createFunction(
			f$branch1 = (b) => {
				return b;
			},
			{singleNames: [{
				name: 'b',
				type: List(Integer),
			}]},
		),
		_createFunction(
			f$branch2 = () => {
				return 2;
			},
			{},
		),
	);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Any,
	}]},
);
var $$m0 = { f };`);
	});
	it('auf oberster Ebene: Werte als conditional, sonst eine Funktion', () => {
		expectJs('a = log(1)\nb = a ?\n\t[Any] => 1', `const a = log(1);
const b = 1;
var $$m0 = { a, b };`);
		expectLoweredJs('a: Or(Integer Text) = 1\nb = a ?\n\t[Integer] =>\n\t\tc = 1\n\t\tc\n\t() => 2', [
			'let b$branching1;',
			'const a = 1;',
			'const b = (b$branching1 = () => {',
			'	if (typeof a !== \'string\') {',
			'		const c = 1;',
			'		return c;',
			'	}',
			'	return 2;',
			'})();',
			'var $$m0 = { a, b };',
		].join('\n'));
	});
	it('ein späterer Operand von and und or mit Anweisungen', () => {
		expectJs('f = (a: Or([] Text) b: Boolean) => [\n\tb.and(\n\t\tb\n\t\ta ?\n\t\t\t[Text] =>\n\t\t\t\tc = b\n\t\t\t\tc\n\t\t\t() => true\n\t)\n\tb.or(\n\t\ta ?\n\t\t\t(t: Text) => t.equal(§a§)\n\t\t\t() => true\n\t)\n]', `const f = (a, b) => {
	let _junction$0 = b;
	if (_junction$0) {
		_junction$0 = b;
	}
	if (_junction$0) {
		let _result$1;
		_result$1: {
			if (a !== undefined) {
				const c = b;
				_result$1 = c;
				break _result$1;
			}
			_result$1 = true;
		}
		_junction$0 = _result$1;
	}
	let _junction$2 = b;
	if (!_junction$2) {
		let _result$3;
		_result$3: {
			if (a !== undefined) {
				const t = a;
				_result$3 = t === \`a\`;
				break _result$3;
			}
			_result$3 = true;
		}
		_junction$2 = _result$3;
	}
	return [
		_junction$0,
		_junction$2,
	];
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: Or(
				undefined,
				_Text,
			),
		},
		{
			name: 'b',
			type: _Boolean,
		},
	]},
);
var $$m0 = { f };`);
	});
	//#endregion Verzweigung

	//#region Listenschleifen
	it('jede Listenfunktion', () => {
		expectJs('f = (xs: List(Integer)) => xs.exists((value) => value.equal(1))', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return false;
	}
	for (let _index$1 = 0; _index$1 < _values$0.length; _index$1++) {
		const value = _values$0[_index$1];
		if (value === 1) {
			return true;
		}
	}
	return false;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => xs.all((value) => value.equal(1))', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return true;
	}
	for (let _index$1 = 0; _index$1 < _values$0.length; _index$1++) {
		const value = _values$0[_index$1];
		if (value !== 1) {
			return false;
		}
	}
	return true;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => xs.findFirst((value index) => index.equal(value))', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	for (let _index$1 = 0; _index$1 < _values$0.length; _index$1++) {
		const value = _values$0[_index$1];
		const index = _index$1 + 1;
		if (index === value) {
			return _values$0[_index$1];
		}
	}
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => xs.filter((value) => value.equal(1))', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		if (value === 1) {
			_list$1.push(_values$0[_index$2]);
		}
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => xs.map((value index) => [value index])', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		const index = _index$2 + 1;
		_list$1.push([
			value,
			index,
		]);
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Or([] Integer))) => xs.filterMap((value) => value)', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		const _mapped$3 = value;
		if (!(_mapped$3 === undefined)) {
			_list$1.push(_mapped$3);
		}
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Or(
			undefined,
			Integer,
		)),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => xs.aggregate(Integer 0 (accumulator value index) => add(accumulator value index))', `const f = (xs) => {
	const _values$0 = xs;
	let _accumulator$1 = 0;
	if (_values$0 === undefined) {
		return _accumulator$1;
	}
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const accumulator = _accumulator$1;
		const value = _values$0[_index$2];
		const index = _index$2 + 1;
		_accumulator$1 = _addInteger(_addInteger(accumulator, value), index);
	}
	return _accumulator$1;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
	});
	it('Ergebnis über jeden Ausgang', () => {
		expectJs('f = (xs: List(Integer)) =>\n\ta = xs.exists((value) => value.equal(1))\n\tb = [xs.map((value) => value) xs.all(() => true)]\n\t[a b]', `const f = (xs) => {
	let a;
	a: {
		const _values$0 = xs;
		if (_values$0 === undefined) {
			a = false;
			break a;
		}
		for (let _index$1 = 0; _index$1 < _values$0.length; _index$1++) {
			const value = _values$0[_index$1];
			if (value === 1) {
				a = true;
				break a;
			}
		}
		a = false;
	}
	let _result$2;
	_result$2: {
		const _values$3 = xs;
		if (_values$3 === undefined) {
			_result$2 = undefined;
			break _result$2;
		}
		const _list$4 = [];
		for (let _index$5 = 0; _index$5 < _values$3.length; _index$5++) {
			const value = _values$3[_index$5];
			_list$4.push(value);
		}
		_result$2 = _list$4.length ? _list$4 : undefined;
	}
	let _result$6;
	_result$6: {
		const _values$7 = xs;
		if (_values$7 === undefined) {
			_result$6 = true;
			break _result$6;
		}
		for (let _index$8 = 0; _index$8 < _values$7.length; _index$8++) {
			if (!true) {
				_result$6 = false;
				break _result$6;
			}
		}
		_result$6 = true;
	}
	const b = [
		_result$2,
		_result$6,
	];
	return [
		a,
		b,
	];
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(List(Integer))) => xs.map((value) => value.map((x = value) => x))', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		let _result$3;
		_result$3: {
			const _values$4 = value;
			if (_values$4 === undefined) {
				_result$3 = undefined;
				break _result$3;
			}
			const _list$5 = [];
			for (let _index$6 = 0; _index$6 < _values$4.length; _index$6++) {
				const x = _values$4[_index$6];
				_list$5.push(x);
			}
			_result$3 = _list$5.length ? _list$5 : undefined;
		}
		_list$1.push(_result$3);
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(List(Integer)),
	}]},
);
var $$m0 = { f };`);
	});
	it('Callback mit Verzweigung und Definition', () => {
		expectJs('f = (xs: List(Or([] Integer))) =>\n\txs.map(\n\t\t(value) =>\n\t\t\tx = value\n\t\t\tx ?\n\t\t\t\t[Empty] => 1\n\t\t\t\t() => 2\n\t)', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		const x = value;
		if (x === undefined) {
			_list$1.push(1);
			continue;
		}
		_list$1.push(2);
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Or(
			undefined,
			Integer,
		)),
	}]},
);
var $$m0 = { f };`);
	});
	it('kein Callback mit Rest, zu vielen Parametern oder als eines von mehreren Argumenten', () => {
		expectJs('f = (xs: List(Integer)) => xs.map((...values) => values)', `const f = (xs) => {
	let f$map1;
	return map(
		xs,
		f$map1 = (...values) => {
			if (!values.length) { values = undefined; }
			return values;
		},
	);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => xs.map((value index more) => value)', `const f = (xs) => {
	let f$map1;
	return map(
		xs,
		f$map1 = (value, index, more) => {
			return value;
		},
	);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectTolerated('f = (xs: List(Integer)) => xs.map(1 (value) => value)');
		expectTolerated('f = (xs: List(Integer)) => xs.map(...[1] (value) => value)');
	});
	it('auf oberster Ebene eine Funktion', () => {
		expectJs('x = [1 2].map((value) => value)', `let x$map1;
const x = (x$map1 = () => {
	const _values$0 = [
		1,
		2,
	];
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		_list$1.push(value);
	}
	return _list$1.length ? _list$1 : undefined;
})();
var $$m0 = { x };`);
	});
	it('Listenschleife nur mit Funktionsliteral ohne Typ', () => {
		expectJs('x = [1 2].map(log)', `const x = map(
	[
		1,
		2,
	],
	log,
);
var $$m0 = { x };`);
		expectJs('f = (xs: List(Integer)) => xs.map((value: Integer) => value)', `const f = (xs) => {
	let f$map1;
	return map(
		xs,
		_createFunction(
			f$map1 = (value) => {
				return value;
			},
			{singleNames: [{
				name: 'value',
				type: Integer,
			}]},
		),
	);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (xs: List(Integer)) => map(xs (value) => value)', `const f = (xs) => {
	const _values$0 = xs;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		_list$1.push(value);
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'xs',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
	});
	//#endregion Listenschleifen

	//#region Endrekursion
	it('ein und mehrere Parameter', () => {
		expectJs('f = (n: Integer) :> Integer =>\n\tn ?\n\t\t[0] => 1\n\t\t() => f(n.subtract(1))', `const f = (n) => {
	while (true) {
		if (n === 0) {
			return 1;
		}
		n = _subtractInteger(n, 1);
		continue;
	}
};
_createFunction(
	f,
	{singleNames: [{
		name: 'n',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (n: Integer _ m: Integer) :> Integer =>\n\tn ?\n\t\t[0] => m\n\t\t() => f(n.subtract(1) 2 m.add(n))', `const f = (n, _1, m) => {
	while (true) {
		if (n === 0) {
			return m;
		}
		[n, _1, m] = [_subtractInteger(n, 1), 2, _addInteger(m, n)];
		continue;
	}
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'n',
			type: Integer,
		},
		{name: '_'},
		{
			name: 'm',
			type: Integer,
		},
	]},
);
var $$m0 = { f };`);
	});
	it('nicht mit einer Closure, einem Rest oder weniger Argumenten', () => {
		expectJs('f = (n: Integer) :> Any =>\n\tn ?\n\t\t[0] => () => n\n\t\t() => f(n.subtract(1))', `const f = (n) => {
	let f$fn1;
	if (n === 0) {
		return f$fn1 = () => {
			return n;
		};
	}
	return f(_subtractInteger(n, 1));
};
_createFunction(
	f,
	{singleNames: [{
		name: 'n',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (n: Integer ...rest: Or([] List(Integer))) :> Any =>\n\tn ?\n\t\t[0] => rest\n\t\t() => f(n.subtract(1))', `const f = (n, ...rest) => {
	if (!rest.length) { rest = undefined; }
	if (n === 0) {
		return rest;
	}
	return f(_subtractInteger(n, 1));
};
_createFunction(
	f,
	{
		singleNames: [{
			name: 'n',
			type: Integer,
		}],
		rest: {
			name: 'rest',
			type: Or(
				undefined,
				List(Integer),
			),
		},
	},
);
var $$m0 = { f };`);
		expectJs('f = (n: Integer m: Or([] Integer)) :> Any =>\n\tn ?\n\t\t[0] => m\n\t\t() => f(n.subtract(1))', `const f = (n, m) => {
	if (n === 0) {
		return m;
	}
	return f(_subtractInteger(n, 1));
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'n',
			type: Integer,
		},
		{
			name: 'm',
			type: Or(
				undefined,
				Integer,
			),
		},
	]},
);
var $$m0 = { f };`);
	});
	it('nicht mit einer Closure in einem Literal', () => {
		expectJs('f = (n: Integer) :> Any =>\n\tn ?\n\t\t[0] => [() => n]\n\t\t() => f(n.subtract(1))', `const f = (n) => {
	let f$fn1;
	if (n === 0) {
		return [f$fn1 = () => {
			return n;
		}];
	}
	return f(_subtractInteger(n, 1));
};
_createFunction(
	f,
	{singleNames: [{
		name: 'n',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
	});
	it('nicht, wenn mit dem Ergebnis noch etwas geschieht', () => {
		expectJs('f = (n: Integer) :> Integer =>\n\tn ?\n\t\t[0] => 1\n\t\t() => f(n.subtract(1)).add(1)', `const f = (n) => {
	if (n === 0) {
		return 1;
	}
	return _addInteger(f(_subtractInteger(n, 1)), 1);
};
_createFunction(
	f,
	{singleNames: [{
		name: 'n',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
	});
	it('auch mit Listenschleife im Rumpf und mit Empfänger', () => {
		expectLoweredJs('f = (n: Integer xs: List(Integer)) :> Boolean =>\n\tfound = xs.exists((value) => value.equal(n))\n\tfound ?\n\t\t[true] => true\n\t\t() => n.f(xs)', [
			'const f = (n, xs) => {',
			'	while (true) {',
			'		let found;',
			'		found: {',
			'			const _values$0 = xs;',
			'			if (_values$0 === undefined) {',
			'				found = false;',
			'				break found;',
			'			}',
			'			for (let _index$1 = 0; _index$1 < _values$0.length; _index$1++) {',
			'				const value = _values$0[_index$1];',
			'				if (value === n) {',
			'					found = true;',
			'					break found;',
			'				}',
			'			}',
			'			found = false;',
			'		}',
			'		if (found === true) {',
			'			return true;',
			'		}',
			'		[n, xs] = [n, xs];',
			'		continue;',
			'	}',
			'};',
		].join('\n'), true);
	});
	//#endregion Endrekursion

	//#region Import
	it('Import einer Datei und einzelner Definitionen, vor dem übrigen Code', () => {
		const files = { 'b.jul': 'a = 1\nc = §x§' };
		expectJs('x = 1\nb = import(§./b.jul§)\ny = [x b/a]', `const b = $$m1;
const x = 1;
const y = [
	x,
	b?.['a'],
];
var $$m0 = { x, b, y };`, files);
		expectJs('x = 1\n(a d = c) = import(§./b.jul§)\ny = [x a d]', `const a = $$m1.a;
const d = $$m1.c;
const x = 1;
const y = [
	x,
	a,
	d,
];
var $$m0 = { x, y };`, files);
	});
	it('Import von Daten', () => {
		expectJs('x = import(§./b.json§)\ny = x', `const x = $$m1;
const y = x;
var $$m0 = { x, y };`, { 'b.json': '{ "a": [1, 2.5, null, true, "x"] }' });
	});
	it('Import aus TypeScript, umgewandelt wird nur, was Integer enthält', () => {
		const files = {
			'b.ts': 'export function count(value: bigint): bigint { return value; }\nexport const name = "x";',
			'c.ts': 'export default function count(value: bigint): bigint { return value; }',
		};
		expectJs('(count name) = import(§./b.ts§)\ny = [count(1) name]', `const count = _fromTs($$require(1).count, ["f",["i"],null,"i"]);
const name = $$require(1).name;
const y = [
	count(1),
	name,
];
var $$m0 = { y };`, files);
		expectJs('b = import(§./b.ts§)\ny = b/name', `const b = _fromTs($$require(1).default, ["d",{"count":["f",["i"],null,"i"]}]);
const y = b?.['name'];
var $$m0 = { b, y };`, files);
		expectJs('count = import(§./c.ts§)\ny = [count]', `const count = $$require(1).default;
const y = [count];
var $$m0 = { count, y };`, files);
	});
	it('Import einer Datei, die nicht geladen ist', () => {
		expectLoweredJs('(a) = import(§./b.jul§)', 'const a = undefined;\nvar $$m0 = {};');
	});
	it('typisiertes JSON', () => {
		expectJs('{ "a": [1, -2.5, null, true, "x§"], "class": {} }', `var $$m0 = {
	'a': [
		1,
		/*#__PURE__*/ new _Fraction(-5, 2),
		undefined,
		true,
		\`x§\`,
	],
	'class': undefined,
};`, {}, 'main.json');
	});
	//#endregion Import

	//#region Tests
	it('test mit seiner Stelle, auch benannt', () => {
		expectJs('test(§a§ () => assert(§b§ equal(1 1)))\ntest(name = §c§ callback = () => assert(§d§ true))', `let $test1, $test2;
test(
	\`a\`,
	$test1 = () => {
		return undefined;
	},
	{ file: 'main.test.jul', row: 1, column: 1 },
);
var $$m0 = test(
	\`c\`,
	$test2 = () => {
		return undefined;
	},
	{ file: 'main.test.jul', row: 2, column: 1 },
);`, {}, 'main.test.jul');
	});
	it('assert: jede Art, Zwischenwerte zu zeigen', () => {
		expectJs('f = (a: Integer) => assert(§Zeile§ a.greaterInteger(0))', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Integer) => assert(§Baum§ a.add(1).greaterInteger(0).and(a.equal(2).not()))', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Integer,
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: List(Integer) b: List(Integer)) => assert(§Unterschiede§ a.equal(b))', `const f = (a, b) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [
		{
			name: 'a',
			type: List(Integer),
		},
		{
			name: 'b',
			type: List(Integer),
		},
	]},
);
var $$m0 = { f };`);
		expectJs('f = (a: List(Integer)) => assert(§Einträge§ a.exists((value) => value.equal(1)).and(a.all((value) => value.equal(2))))', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: () :> Boolean) => assert(§ohne Werte§ a())', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: _Function,
	}]},
);
var $$m0 = { f };`);
		expectJs('f = (a: Boolean) => assert(§selbst der Wert§ a)', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: _Boolean,
	}]},
);
var $$m0 = { f };`);
	});
	it('assert: die Meldung entsteht nur bei Bedarf, ihre Listenschleife steht in ihr', () => {
		expectJs('f = (a: List(Text)) => assert(§x (a.map((value) => value).length())§ a.equal(a))', `const f = (a) => {
	return undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: List(_Text),
	}]},
);
var $$m0 = { f };`);
	});
	it('assert mitten im Rumpf und mit Verzweigung in der Bedingung', () => {
		expectJs('f = (a: Or(Integer Text)) =>\n\tassert(\n\t\t§x§\n\t\ta ?\n\t\t\t[Integer] => true\n\t\t\t[Text] => false\n\t)\n\ta', `const f = (a) => {
	return a;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: Or(
			Integer,
			_Text,
		),
	}]},
);
var $$m0 = { f };`);
	});
	it('Zähler: Arme und Schleifenrumpf zählen selbst, Endrekursion nur den Aufruf', () => {
		expectJs('f = (a: List(Integer)) => a.map((value) => value.add(1))', `const f = (a) => {
	const _values$0 = a;
	if (_values$0 === undefined) {
		return undefined;
	}
	const _list$1 = [];
	for (let _index$2 = 0; _index$2 < _values$0.length; _index$2++) {
		const value = _values$0[_index$2];
		_list$1.push(_addInteger(value, 1));
	}
	return _list$1.length ? _list$1 : undefined;
};
_createFunction(
	f,
	{singleNames: [{
		name: 'a',
		type: List(Integer),
	}]},
);
var $$m0 = { f };`);
		expectLoweredJs('f = (n: Integer) =>\n\tn ?\n\t\t[0] => n\n\t\t() => f(n.subtract(1))', [
			'const _coverageCounts = _coverageCounters(\'main.jul\', 15);',
			'const f = (n) => {',
			'	_coverageCounts[2]++;',
			'	while (true) {',
			'		if (n === 0) {',
			'			_coverageCounts[10]++;',
			'			return n;',
			'		}',
			'		_coverageCounts[14]++;',
			'		n = _subtractInteger(n, 1);',
			'		continue;',
			'	}',
			'};',
		].join('\n'), true, { coverage: true });
	});
	//#endregion Tests

	//#region Messinstrumente
	it('Kopien: Spreads und Builtins, die ihr erstes Argument kopieren', () => {
		expectLoweredJs('f = (a: [b: Integer] c: Or([] List(Integer))) => [[...a b = 1] [...c 1] a.setField(§b§ 2)]', [
			'const f = (a, c) => {',
			'	return [',
			'		{',
			'			...globalThis._julCountCopy(\'main.jul:1:dictSpread:param\', a),',
			'			\'b\': 1,',
			'		},',
			'		[',
			'			...globalThis._julCountCopy(\'main.jul:1:listSpread:param\', c) ?? [],',
			'			1,',
			'		],',
			'		setField(',
			'			globalThis._julCountCopy(\'main.jul:1:setField:param\', a),',
			'			`b`,',
			'			2,',
			'		),',
			'	];',
			'};',
		].join('\n'), true, { measurements: ['copy'] });
	});
	it('Vergleiche: nur die, für die === nicht genügt', () => {
		expectLoweredJs('f = (a: List(Integer) b: List(Integer)) => [a.equal(b) a.equal(1)]', [
			'const f = (a, b) => {',
			'	return [',
			'		equal(...globalThis._julCountComparison(\'main.jul:1\', a, b)),',
			'		a === 1,',
			'	];',
			'};',
		].join('\n'), true, { measurements: ['comparison'] });
	});
	//#endregion Messinstrumente

	//#region Falten
	it('Falten: ohne Typen kein Operator und keine Endrekursion, Selbstaufrufe laufen über _createFunction', () => {
		expectFoldedJs('f = (n) =>\n\tn ?\n\t\t[0] => n\n\t\t() => f(n.subtract(1))', [
			'let f = (n) => {',
			'	let $branch1, $branch2;',
			'	return _branch(',
		].join('\n'));
	});
	it('Falten: equal entscheidet selbst, ob das Ergebnis feststeht', () => {
		expectFoldedJs('f = (a b) => a.equal(b)', [
			'let f = (a, b) => {',
			'	return equal(',
			'		a,',
			'		b,',
			'	);',
			'};',
			'f = _createFunction(',
			'	f,',
			'	{singleNames: [',
			'		{name: \'a\'},',
			'		{name: \'b\'},',
			'	]},',
			');',
			'return f;',
		].join('\n'));
	});
	it('Falten: eine Funktion ohne Definition', () => {
		const parsed = load('[() => 1]');
		const list = parsed.checked!.expressions![0] as ParseListLiteral;
		const js = functionLiteralToEvaluableJs(getFileCheckResult(parsed), list.values[0] as ParseFunctionLiteral);
		expect(js).to.equal('let _folded$0 = () => {\n\treturn 1;\n};\n_folded$0 = _createFunction(\n\t_folded$0,\n\t{},\n);\nreturn _folded$0;');
	});
	//#endregion Falten

	//#region Fehler im Code
	it('Argument ohne Parameter, das man nicht merkt', () => {
		expectLoweredJs('g = (a) => a\nx = g(a = 1 b = §c§)', 'const g = (a) => {\n\treturn a;\n};\nconst x = g(1);\nvar $$m0 = { g, x };');
	});
	it('Argument ohne Parameter, das man merkt, läuft nach denen davor', () => {
		expectLoweredJs('g = (a) => a\nf = () => g(a = log(1) b = log(2))', [
			'const g = (a) => {',
			'	return a;',
			'};',
			'const f = () => {',
			'	const _value$0 = log(1);',
			'	const _value$1 = log(2);',
			'	return g(_value$0);',
			'};',
		].join('\n'), true);
		expectLoweredJs('g = (a) => a\nx = g(a = 1 b = log(2))', [
			'let x$fn1;',
			'const g = (a) => {',
			'	return a;',
			'};',
			'const x = (x$fn1 = () => {',
			'	const _value$0 = log(2);',
			'	return g(1);',
			'})();',
		].join('\n'), true);
	});
	it('ein Name verdeckt einen äußeren', () => {
		expectLoweredJs('f = (a: Integer) =>\n\ta ?\n\t\t[1] => 1\n\t\t() =>\n\t\t\ta = 2\n\t\t\ta', [
			'const f = (a) => {',
			'	if (a === 1) {',
			'		return 1;',
			'	}',
			'	const _a$0 = 2;',
			'	return _a$0;',
			'};',
		].join('\n'), true);
	});
	it('Name doppelt definiert', () => {
		expectLoweredJs('a = 1\na = 2', 'const a = 1;\nvar $$m0 = { a };');
	});
	it('Import an falscher Stelle', () => {
		expectTolerated('a = [import(§./b.jul§) import]');
	});
	it('Name schon vor dem Import definiert', () => {
		expectLoweredJs('(a) = import(§./b.jul§)\na = import(§./c.jul§)', 'const a = undefined;\nvar $$m0 = {};');
	});
	it('test und assert ohne eines ihrer Argumente', () => {
		expectLoweredJs('test(§a§)', 'var $$m0 = undefined;');
		expectLoweredJs('test(callback = () => [])', 'var $$m0 = undefined;');
		expectLoweredJs('testProperty(§a§)', 'var $$m0 = undefined;');
		expectLoweredJs('assert(§a§)', 'var $$m0 = undefined;', false, { assertSource: '' });
		expectLoweredJs('assert(condition = true)', 'var $$m0 = undefined;', false, { assertSource: '' });
	});
	it('Kopien zählen nur mit bekannter Quelle', () => {
		expectLoweredJs('f = (a: Any) => setField(...a)', 'const f = (a) => {\n\treturn setField(...a ?? []);\n};', true, { measurements: ['copy'] });
		expectLoweredJs('f = () => setField()', 'const f = () => {\n\treturn setField();\n};', true, { measurements: ['copy'] });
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
	const createVariable = (name: string, type: CompileTimeType = builtinInteger): IrVariable => ({ name: name, isGenerated: true, type: type });
	const variable: IrVariable = { ...createVariable('a'), isGenerated: false };
	const one: IrExpression = { kind: 'constant', type: builtinInteger, value: 1n };
	const text: IrExpression = { kind: 'text', type: builtinText, parts: ['a'] };
	const variableValue: IrExpression = { kind: 'variable', type: builtinInteger, variable: variable };
	const define = (value: IrExpression): IrStatement => ({ kind: 'define', position: position, variable: variable, value: value });
	const evaluate = (value: IrExpression): IrStatement => ({ kind: 'evaluate', position: position, value: value });
	const returnStatement = (value: IrExpression): IrStatement => ({ kind: 'return', position: position, value: value });
	const createFunction = (irFunction: Partial<IrFunction>, returnType: CompileTimeType = builtinInteger): IrExpression => {
		const { parameters = [] } = irFunction;
		return {
			kind: 'function',
			type: createCompileTimeFunctionType(
				createParametersType(parameters.map(parameter => ({ name: parameter.name!, type: parameter.type }))),
				returnType,
				'pure'),
			function: { parameters: parameters, body: [returnStatement(one)], isRepeated: false, ...irFunction },
		};
	};
	const createIf = (body: IrStatement[]): IrStatement => ({ kind: 'if', position: position, condition: one, body: body });
	const nope: IrExpression = { kind: 'builtin', type: builtinInteger, name: 'nope' };
	const anyNope: IrExpression = { ...nope, type: builtinAny };
	const expectProblems = reportAtCaller((
		statements: IrStatement[],
		problems: string[],
		exports: IrModule['exports'] = [],
		value?: IrModule['value'],
		counterIds?: IrModule['counterIds'],
	) => {
		const module: ConvertedIrModule = {
			filePath: 'main.jul',
			statements: statements,
			exports: exports,
			value: value,
			counterIds: counterIds,
			areConversionsExplicit: true,
		};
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
		expectProblems([define(one), evaluate({ kind: 'variable', type: builtinInteger, variable: { ...variable } })], ['variable a is not defined']);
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
			parameters: [variable, createVariable('b')],
			runtimeParameters: { kind: 'parameters', single: [{ name: 'b', type: variableValue, typeDependencies: dependencies }] },
		});
		expectProblems([evaluate(createWithType([variable]))], []);
		expectProblems([evaluate(createWithType([]))], ['variable a is not defined']);
	});
	it('return nur in einer Funktion, und dort auf jedem Weg', () => {
		expectProblems([returnStatement(one)], ['return outside of a function']);
		expectProblems([evaluate(createFunction({ body: [returnStatement(one), returnStatement(one)] }))], ['return is unreachable']);
		expectProblems([evaluate(createFunction({ body: [] }))], ['function does not end with return']);
		expectProblems([evaluate(createFunction({ body: [createIf([returnStatement(one)])] }))], ['function does not end with return']);
	});
	it('compute weist seine Variable auf jedem Weg zu', () => {
		const assign: IrStatement = { kind: 'assign', position: position, variable: variable, value: one };
		const leave: IrStatement = { kind: 'leave', position: position, variable: variable };
		const compute = (body: IrStatement[]): IrStatement => ({ kind: 'compute', position: position, variable: variable, body: body });
		expectProblems([compute([createIf([assign, leave]), assign]), evaluate(variableValue)], []);
		expectProblems([compute([createIf([leave]), assign])], ['compute does not always assign a']);
		expectProblems([compute([createIf([assign])])], ['compute does not always assign a']);
		expectProblems([leave], ['leave without compute of a']);
		expectProblems([compute([assign]), leave], ['leave without compute of a']);
		expectProblems([assign], ['variable a cannot be assigned']);
		expectProblems([compute([assign]), assign], ['variable a cannot be assigned']);
		expectProblems([compute([assign]), compute([assign])], ['variable a is defined twice']);
	});
	it('eine Variable gilt nur in ihrem Block', () => {
		expectProblems([createIf([define(one), evaluate(variableValue)]), evaluate(variableValue)], ['variable a is not defined']);
	});
	it('Schleife: Element, Index und next', () => {
		const list = createVariable('list', createCompileTimeListType(builtinInteger));
		const index = createVariable('index', positionType);
		const createLoop = (body: IrStatement[]): IrStatement =>
			({ kind: 'forEach', position: position, list: list, element: variable, index: index, body: body });
		const defineList: IrStatement = { kind: 'define', position: position, variable: list, value: { kind: 'list', type: createCompileTimeListType(builtinInteger), elements: [one] } };
		const next: IrStatement = { kind: 'next', position: position };
		const indexValue: IrExpression = { kind: 'variable', type: positionType, variable: index };
		expectProblems([defineList, createLoop([evaluate(variableValue), evaluate(indexValue), createIf([next])])], []);
		expectProblems([createLoop([])], ['variable list is not defined']);
		expectProblems([defineList, createLoop([]), evaluate(variableValue)], ['variable a is not defined']);
		expectProblems([next], ['next without forEach']);
		expectProblems([defineList, createLoop([]), next], ['next without forEach']);
		expectProblems([defineList, createLoop([next, next])], ['next is unreachable']);
		const restart: IrStatement = { kind: 'restart', position: position, arguments: [] };
		expectProblems([defineList, evaluate(createFunction({ isRepeated: true, body: [createLoop([restart]), returnStatement(one)] }))], ['restart in forEach']);
	});
	it('restart passt zu den Parametern und zu isRepeated', () => {
		const restart = (args: IrExpression[]): IrStatement => ({ kind: 'restart', position: position, arguments: args });
		expectProblems([evaluate(createFunction({ parameters: [variable], isRepeated: true, body: [restart([variableValue])] }))], []);
		expectProblems([evaluate(createFunction({ parameters: [variable], isRepeated: true, body: [restart([])] }))], ['restart does not match the parameters']);
		expectProblems([evaluate(createFunction({ parameters: [variable], body: [restart([one])] }))], ['isRepeated does not match the body']);
		expectProblems([evaluate(createFunction({ isRepeated: true }))], ['isRepeated does not match the body']);
	});
	it('append und builtList nur mit listBuilder', () => {
		const listType = createCompileTimeListType(builtinInteger);
		const list = createVariable('a', listType);
		const defineList = (value: IrExpression): IrStatement => ({ kind: 'define', position: position, variable: list, value: value });
		const append: IrStatement = { kind: 'append', position: position, builder: list, value: one };
		const built = evaluate({ kind: 'builtList', type: getBuiltListType(listType), builder: list });
		expectProblems([defineList({ kind: 'listBuilder', type: listType }), append, built], []);
		expectProblems([defineList({ kind: 'list', type: listType, elements: [] }), append, built], ['variable a is not a listBuilder', 'variable a is not a listBuilder']);
	});
	it('test nur mit einem Wert, den man wiederholen darf', () => {
		const test = (value: IrExpression): IrStatement => evaluate({ kind: 'test', type: builtinInteger, test: { kind: 'always' }, value: value });
		expectProblems([test(one)], []);
		expectProblems([test({ kind: 'list', type: builtinInteger, elements: [] })], ['test of list']);
	});
	it('eine Konstante hat einen Typ, zu dem sie gehört', () => {
		const constant = (value: undefined | boolean | bigint | number, type: CompileTimeType): IrStatement => evaluate({ kind: 'constant', type: type, value: value });
		expectProblems([constant(undefined, builtinEmpty), constant(true, builtinBoolean), constant(1n, builtinInteger), constant(1.5, builtinFloat)], []);
		expectProblems([constant(undefined, builtinInteger)], ['constant undefined is not of type Integer']);
		expectProblems([constant(true, createBooleanLiteral(false))], ['constant true is not of type false']);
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
		expectNested({ kind: 'conditional', type: type, condition: nope, then: nope, else: nope }, 3);
		expectNested({ kind: 'match', type: anyValueType, arguments: nope, branches: [nope] }, 2);
		expectNested({ kind: 'unmatched', type: type, value: nope });
		expectNested({ kind: 'test', type: type, test: { kind: 'always' }, value: nope });
		expectNested({ kind: 'list', type: type, elements: [nope] });
		expectNested({ kind: 'dictionary', type: type, fields: [{ kind: 'singleField', key: 'a', value: nope }] });
		expectNested({ kind: 'dictionaryType', type: type, fields: [{ kind: 'spread', value: nope }] });
		expectNested({ kind: 'combine', type: type, values: [nope] });
		expectNested({ kind: 'field', type: builtinAny, source: anyNope, key: 'a' });
		expectNested({ kind: 'element', type: builtinAny, source: anyNope, index: 1 });
		expectNested({ kind: 'convert', type: builtinAny, value: nope });
		expectNested({ kind: 'lazyType', type: type, name: 'a', value: nope });
		expectNested(createFunction({ runtimeParameters: { kind: 'collection', type: nope } }));
		expectNested(createFunction({ runtimeParameters: { kind: 'parameters', single: [], rest: { name: 'a', type: nope, typeDependencies: [] } } }));
	});
	it('geprüft wird der Wert jeder Anweisung', () => {
		const expectInBody = reportAtCaller((body: IrStatement[]) => {
			const isRepeated = body.some(({ kind }) => kind === 'restart');
			expectProblems([evaluate(createFunction({ parameters: [variable], isRepeated: isRepeated, body: body }))], ['nope is not a builtin']);
		});
		const other = createVariable('b');
		const builder = createVariable('c', createCompileTimeListType(builtinInteger));
		const assign: IrStatement = { kind: 'assign', position: position, variable: other, value: nope };
		expectInBody([{ kind: 'define', position: position, variable: other, value: nope }, returnStatement(one)]);
		expectInBody([{ kind: 'declare', position: position, variable: other, value: nope }, returnStatement(one)]);
		expectInBody([{ kind: 'destructure', position: position, value: nope, fields: [] }, returnStatement(one)]);
		expectInBody([{ kind: 'compute', position: position, variable: other, body: [assign] }, returnStatement(one)]);
		expectInBody([{ kind: 'if', position: position, condition: nope, body: [] }, returnStatement(one)]);
		expectInBody([
			{ kind: 'define', position: position, variable: builder, value: { kind: 'listBuilder', type: builder.type } },
			{ kind: 'append', position: position, builder: builder, value: nope },
			returnStatement(one),
		]);
		expectInBody([returnStatement(nope)]);
		expectInBody([{ kind: 'restart', position: position, arguments: [nope] }]);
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
	it('jeder Zähler genau einmal', () => {
		const count: IrStatement = { kind: 'count', position: position, counterId: 1 };
		const counted = evaluate(createFunction({ counterId: 2 }));
		expectProblems([count, counted], [], [], undefined, [1, 2]);
		expectProblems([count, count, counted], ['counter 1 is unknown or used twice', 'counter 2 is unknown or used twice'], [], undefined, [1]);
		expectProblems([count], ['counter 2 is not used'], [], undefined, [1, 2]);
	});
	it('Import nur auf oberster Ebene', () => {
		const importValue: IrExpression = { kind: 'import', type: builtinInteger, path: './b.jul', exportName: undefined };
		expectProblems([define(importValue)], []);
		expectProblems([evaluate(createFunction({ body: [returnStatement(importValue)] }))], ['import in a function']);
	});
	it('assert merkt sich jeden Wert genau einmal, in der Bedingung', () => {
		const record = (id: number): IrExpression => ({ kind: 'record', type: builtinInteger, id: id, value: one });
		const createAssert = (condition: IrExpression, recordedCount: number, message: IrExpression = one): IrStatement =>
			evaluate({ kind: 'assert', type: builtinEmpty, position: position, condition: condition, recordedCount: recordedCount, message: message, description: {} });
		const both: IrExpression = { kind: 'list', type: builtinInteger, elements: [record(0), { kind: 'recordIndex', type: builtinInteger, id: 1, value: one }] };
		expectProblems([createAssert(both, 2)], []);
		expectProblems([createAssert(both, 1)], ['value 1 is unknown or recorded twice']);
		expectProblems([createAssert(record(0), 2)], ['value 1 is not recorded']);
		expectProblems([createAssert(record(0), 1, record(0))], ['value 0 is unknown or recorded twice']);
		expectProblems([evaluate(record(0))], ['value 0 is unknown or recorded twice']);
		expectProblems([createAssert(nope, 0, nope)], ['nope is not a builtin', 'nope is not a builtin']);
	});
	it('test und Messinstrument', () => {
		expectProblems([
			evaluate({ kind: 'registerTest', type: builtinEmpty, position: position, name: nope, callback: nope }),
			evaluate({ kind: 'registerProperty', type: builtinEmpty, position: position, name: nope, callback: nope, settings: nope }),
			evaluate({ kind: 'registerProperty', type: builtinEmpty, position: position, name: one, callback: nope, settings: undefined }),
			evaluate({ kind: 'measured', type: builtinInteger, measurement: 'copy', site: 'main.jul:1', value: nope }),
		], Array.from({ length: 7 }, () => 'nope is not a builtin'));
	});
	//#region Typen
	it('Variable: Der Wert hat ihren Typ, Never passt überall', () => {
		const wrong: IrStatement = { kind: 'assign', position: position, variable: variable, value: text };
		expectProblems([define(text)], ['variable a needs Integer, but gets Text']);
		expectProblems([{ kind: 'declare', position: position, variable: variable, value: one }, wrong], ['variable a needs Integer, but gets Text']);
		expectProblems([define({ kind: 'convert', type: builtinInteger, value: text })], []);
		expectProblems([define({ kind: 'unmatched', type: builtinNever, value: one })], []);
		expectProblems([define(one), evaluate({ ...variableValue, type: builtinAny })], ['variable needs Integer, but gets Any']);
		expectProblems([{ kind: 'define', position: position, variable: { ...variable, type: undefined }, value: one }], ['variable a has no type']);
	});
	it('convert wechselt den Typ', () => {
		expectProblems([evaluate({ kind: 'convert', type: builtinInteger, value: one })], ['convert does not change Integer']);
		const inner: IrExpression = { kind: 'convert', type: builtinAny, value: one };
		expectProblems([evaluate({ kind: 'convert', type: builtinText, value: inner })], ['convert inside convert']);
	});
	it('Liste aus einer Schleife: Elemente und Ergebnis haben den Typ des Builders', () => {
		const builder = createVariable('builder', createCompileTimeListType(builtinInteger));
		const defineBuilder: IrStatement = { kind: 'define', position: position, variable: builder, value: { kind: 'listBuilder', type: builder.type } };
		expectProblems([defineBuilder, { kind: 'append', position: position, builder: builder, value: text }], ['append needs Integer, but gets Text']);
		expectProblems([defineBuilder, evaluate({ kind: 'builtList', type: builtinInteger, builder: builder })], ['builtList needs Or(Empty List(Integer)), but gets Integer']);
	});
	it('Verzweigung zur Laufzeit liefert Any, eine Messstelle den Typ ihres Werts', () => {
		expectProblems([evaluate({ kind: 'match', type: builtinInteger, arguments: one, branches: [] })], ['match needs Any, but gets Integer']);
		expectProblems([evaluate({ kind: 'measured', type: builtinText, measurement: 'copy', site: 'main.jul:1', value: one })], ['measured needs Integer, but gets Text']);
	});
	it('Destructuring: Jede Variable hat einen Typ', () => {
		const untyped = { ...variable, type: undefined };
		expectProblems([{ kind: 'destructure', position: position, value: one, fields: [{ variable: untyped, index: 0, key: 'a' }] }], ['variable a has no type']);
	});
	it('Funktion: Rückgabe, Parameter und restart haben die Typen der Signatur', () => {
		expectProblems([evaluate(createFunction({ body: [returnStatement(text)] }))], ['return needs Integer, but gets Text']);
		expectProblems([evaluate(createFunction({}, builtinText))], ['return needs Text, but gets Integer']);
		expectProblems(
			[evaluate({ ...createFunction({ parameters: [variable] }), type: createFunction({ parameters: [createVariable('a', builtinText)] }).type } as IrExpression)],
			['parameter a needs Text, but gets Integer']);
		expectProblems(
			[evaluate(createFunction({ parameters: [variable], isRepeated: true, body: [{ kind: 'restart', position: position, arguments: [text] }] }))],
			['restart needs Integer, but gets Text']);
	});
	it('Aufruf: Argumente und Ergebnis haben die Typen der Signatur, ohne bekannte Funktion Any', () => {
		const callee = createFunction({ parameters: [variable] });
		const createCall = (args: IrExpression[], type: CompileTimeType, calledFunction: IrExpression = callee): IrStatement =>
			evaluate({ kind: 'call', type: type, callee: calledFunction, arguments: args });
		const anyValue: IrExpression = { kind: 'convert', type: builtinAny, value: one };
		expectProblems([createCall([one], builtinInteger)], []);
		// Ein überzähliges Argument hat keinen Parameter.
		expectProblems([createCall([one, text], builtinInteger)], []);
		expectProblems([createCall([text], builtinInteger)], ['argument needs Integer, but gets Text']);
		expectProblems([createCall([one], builtinAny)], ['call needs Integer, but gets Any']);
		expectProblems([createCall([anyValue], builtinAny, anyValue)], []);
		expectProblems([createCall([one], builtinInteger, anyValue)], ['call needs Any, but gets Integer', 'argument needs Any, but gets Integer']);
		expectProblems(
			[createCall([anyValue], builtinAny, { kind: 'convert', type: builtinAny, value: callee })],
			['callee is converted although its function is known']);
	});
	it('Teile von Literalen haben den Typ ihrer Position', () => {
		const createList = (type: CompileTimeType, elements: Extract<IrExpression, { kind: 'list'; }>['elements']): IrStatement =>
			evaluate({ kind: 'list', type: type, elements: elements });
		const pair = createCompileTimeTupleType([builtinInteger, builtinText]);
		const spread = { kind: 'spread', value: anyNope } as const;
		expectProblems([createList(pair, [one, text])], []);
		expectProblems([createList(pair, [text, text])], ['list element needs Integer, but gets Text']);
		expectProblems([createList(createCompileTimeListType(builtinInteger), [text])], ['list element needs Integer, but gets Text']);
		// Nach einem Spread zählt ein Tupel von hinten.
		expectProblems([createList(pair, [spread, one])], ['list element needs Text, but gets Integer', 'nope is not a builtin']);
		const record = createCompileTimeDictionaryLiteralType({ a: { type: builtinInteger, optional: false } }, true);
		const field = { kind: 'singleField', key: 'a', value: text } as const;
		expectProblems([evaluate({ kind: 'dictionary', type: record, fields: [field] })], ['field needs Integer, but gets Text']);
		// Der Spread danach kann es überschreiben.
		expectProblems([evaluate({ kind: 'dictionary', type: record, fields: [field, spread] })], ['nope is not a builtin']);
	});
	it('Zugriff und bedingter Wert', () => {
		const pair: IrExpression = { ...nope, type: createCompileTimeTupleType([builtinInteger, builtinText]) };
		expectProblems([evaluate({ kind: 'element', type: builtinInteger, source: pair, index: 2 })], ['element needs Text, but gets Integer', 'nope is not a builtin']);
		const record: IrExpression = { ...nope, type: createCompileTimeDictionaryLiteralType({ a: { type: builtinText, optional: false } }, true) };
		expectProblems([evaluate({ kind: 'field', type: builtinInteger, source: record, key: 'a' })], ['field needs Text, but gets Integer', 'nope is not a builtin']);
		expectProblems([evaluate({ kind: 'conditional', type: builtinInteger, condition: one, then: one, else: text })], ['conditional needs Integer, but gets Text']);
		expectProblems([evaluate({ kind: 'conditional', type: builtinInteger, condition: one, then: text, else: one })], ['conditional needs Integer, but gets Text']);
	});
	it('Schleife: Element und Index haben die Typen der Liste', () => {
		const list = createVariable('list', createCompileTimeListType(builtinText));
		const defineList: IrStatement = { kind: 'define', position: position, variable: list, value: { kind: 'list', type: list.type, elements: [] } };
		const loop: IrStatement = { kind: 'forEach', position: position, list: list, element: variable, index: createVariable('index'), body: [] };
		expectProblems([defineList, loop], ['variable a needs Text, but gets Integer', 'variable index needs GreaterInteger(0), but gets Integer']);
	});
	//#endregion Typen
	it('Export ohne Definition', () => {
		expectProblems([], ['export a is not defined'], [variable]);
	});
	it('leere Verknüpfung, unpassendes Pattern, Element 0', () => {
		expectProblems([evaluate({ kind: 'and', type: builtinInteger, operands: [] })], ['and without operands']);
		expectProblems([evaluate({ kind: 'regex', type: builtinText, sources: [], patterns: [] })], ['regex needs one source more than patterns']);
		expectProblems([evaluate({ kind: 'element', type: builtinAny, source: anyNope, index: 0 })], ['element 0 is out of range', 'nope is not a builtin']);
	});
});

describe('hasNoEffect', () => {
	const one: IrExpression = { kind: 'constant', type: builtinInteger, value: 1n };
	const call: IrExpression = { kind: 'call', type: builtinInteger, callee: one, arguments: [] };

	it('ein Aufruf hat eine Wirkung, auch in einem Literal', () => {
		expect(hasNoEffect(one)).to.equal(true);
		expect(hasNoEffect(call)).to.equal(false);
		expect(hasNoEffect({ kind: 'match', type: builtinInteger, arguments: one, branches: [] })).to.equal(false);
		expect(hasNoEffect({ kind: 'list', type: builtinInteger, elements: [one, call] })).to.equal(false);
	});
	it('was erst später läuft, zählt nicht', () => {
		expect(hasNoEffect({ kind: 'lazyType', type: builtinInteger, name: 'a', value: call })).to.equal(true);
	});
});
