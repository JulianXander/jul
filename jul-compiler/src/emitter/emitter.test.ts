import { getEmittedJsProblem } from '../../scripts/emitted-js-check.js';
import { expect } from 'chai';
import { parseCode } from '../parser/parser.js';
import { checkTypes } from '../checker/checker.js';
import { getFileCheckResult } from '../checker/check-result.js';
import { ErrorCode, errorInfos } from '../compiler-errors.js';
import { EmitOptions, functionLiteralToEvaluableJs, getUsedRuntimeNames, ImportedModule, jsonValueToJs, SourceMapping, syntaxTreeToJs, syntaxTreeToJsWithMappings } from './emitter.js';
import { forEachChild, ParseFunctionLiteral, ParseSingleDefinition, PositionedExpression } from '../syntax-tree.js';
import { reportAtCaller, standaloneModule } from '../test-util.js';
import * as runtime from '../runtime/runtime.js';
import { join, resolve } from 'path';
import typescript from 'typescript';
import { ParsedDocuments } from '../checker/checker.js';
import { emitToJs } from './emit-file.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';

const expectEmit = reportAtCaller((code: string, result: string) => {
	const parsed = parseCode(code, 'dummy.jul');
	const syntaxTree = parsed.syntax.expressions!;
	const compiled = syntaxTreeToJs(getFileCheckResult(parsed), syntaxTree, standaloneModule);
	expect(compiled).to.equal(result);
});

describe('Emitter', () => {
	it('true', () => {
		expectEmit('true', 'var $$m0 = true;');
	});
	it('Any', () => {
		expectEmit('Any', 'var $$m0 = Any;');
	});
	it('String', () => {
		expectEmit('String', 'var $$m0 = _String;');
	});
	// TODO parse comments
	// result: '// Destructuring import\n"a"'
	it('# Destructuring import\n§a§', () => {
		expectEmit('# Destructuring import\n§a§', 'var $$m0 = `a`;');
	});
	it('§12§', () => {
		expectEmit('§12§', 'var $$m0 = `12`;');
	});
	it('12', () => {
		expectEmit('12', 'var $$m0 = 12;');
	});
	it('[1 2]', () => {
		expectEmit('[1 2]', `var $$m0 = [
	1,
	2,
];`);
	});
	it('someVar = 12', () => {
		expectEmit('someVar = 12', 'const someVar = 12;\nvar $$m0 = { someVar };');
	});
	it('log()', () => {
		expectEmit('log()', 'var $$m0 = log();');
	});
	it('log-empty', () => {
		expectEmit('log([])', `var $$m0 = log(undefined);`);
	});
	it('log(1)', () => {
		expectEmit('log(1)', 'var $$m0 = log(1);');
	});
	// Eine reine Spread-Argumentliste ist ein List-Spread (der Checker lässt nur eine List zu).
	it('functionCall-spread-only', () => {
		expectEmit('log(...[])', 'var $$m0 = log(...undefined ?? []);');
	});
	it('1.log()', () => {
		expectEmit('1.log()', 'var $$m0 = log(1);');
	});
	it('1.log(1)', () => {
		expectEmit('1.log(1)', `var $$m0 = log(
	1,
	1,
);`);
	});
	// Ohne Check kennt der Emitter keine Parameterliste: Die Werte gehen der Reihe nach an die Funktion.
	it('function-call-named-args', () => {
		expectEmit('log(a = 1)', 'var $$m0 = log(1);');
	});
	it('text-argument', () => {
		expectEmit('log(§hallo welt§)', 'var $$m0 = log(`hallo welt`);');
	});
	it('someVar/1/test', () => {
		expectEmit('someVar/1/test', 'var $$m0 = someVar?.[1 - 1]?.[\'test\'];');
	});
	it('functionLiteral', () => {
		expectEmit('(a b) => log(a)', `let $fn1;
var $$m0 = ($fn1 = (a, b) => {
		return log(a)
	});`);
	});
	it('function-return-type-check', () => {
		expectEmit(`() =>
	a: Integer = 1`, `let $fn1;
var $$m0 = ($fn1 = () => {
		const a = 1;
		return a;
	});`);
	});
	it('multiline-function-body', () => {
		expectEmit('(a b) =>\n\tlog(a)\n\tlog(b)', `let $fn1;
var $$m0 = ($fn1 = (a, b) => {
		log(a);
		return log(b)
	});`);
	});
	it('branching', () => {
		expectEmit('_ = 4 ?\n\t(a) => log(a)\n\t(b) => log(b)', `let $branch1, $branch2;
_branch(
	[4],
	_createFunction(
		($branch1 = (a) => {
			return log(a)
		}),
		{singleNames: [{name: 'a'}]},
	),
	_createFunction(
		($branch2 = (b) => {
			return log(b)
		}),
		{singleNames: [{name: 'b'}]},
	),
);
var $$m0 = {};`);
	});
	it('[a: String]', () => {
		expectEmit('[a: String]', `var $$m0 = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {'a': _String},
}`);
	});
	it('[a: String b]', () => {
		expectEmit('[a: String b]', `var $$m0 = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		'a': _String,
		'b': Any,
	},
}`);
	});
	// Ein Feld, das fehlen darf, trägt das Kennzeichen am Typ des Felds.
	it('[a: String b?: String]', () => {
		expectEmit('[a: String b?: String]', `var $$m0 = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		'a': _String,
		'b': _optionalField(_String),
	},
}`);
	});
	// Der gespreadete Typ ist selbst ein Typobjekt, übernommen werden seine Fields.
	it('dictionary-type-spread', () => {
		expectEmit('[...a b: String]', `var $$m0 = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		...a.Fields,
		'b': _String,
	},
}`);
	});
	it('[1 ...a ...b]', () => {
		expectEmit('[1 ...a ...b]', `var $$m0 = [
	1,
	...a ?? [],
	...b ?? [],
];`);
	});
	it('type-function', () => {
		expectEmit('Any => []', `let $fn1;
var $$m0 = _createFunction(
	($fn1 = () => {
		return undefined
	}),
	{type: Any},
);`);
	});
	it('empty-type-function', () => {
		expectEmit('Empty => []', `let $fn1;
var $$m0 = _createFunction(
	($fn1 = () => {
		return undefined
	}),
	{type: Empty},
);`);
	});
});

/**
 * Emittiert nach dem Check, damit der Emitter die typeInfo sieht. Verglichen wird nur der Rumpf
 * der Funktion f: das _createFunction mit den Parametertypen dahinter ist hier nicht Gegenstand
 * und würde jeden Fall aufblähen.
 */
function emitCheckedFunctionBody(code: string, options: EmitOptions = {}): string {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	const checked = parsed.checked!;
	const errors = checked.errors.filter(error => errorInfos[error.code].severity === 'error');
	expect(errors.map(error => error.message)).to.deep.equal([]);
	const compiled = syntaxTreeToJs(parsed.checkResult!, checked.expressions!, standaloneModule, 'dummy.jul', { ...options, sourceCode: code });
	const functionStart = compiled.indexOf('const f = (');
	const bodyStart = compiled.indexOf(' => {', functionStart) + ' => {'.length;
	// Mit Parametertypen folgt ein _createFunction, sonst endet f nach dem Arrow.
	const bodyEndWithParams = compiled.indexOf('\n\t}\n\t_createFunction(\n\tf,', bodyStart);
	const bodyEnd = bodyEndWithParams >= 0
		? bodyEndWithParams
		: compiled.indexOf('\n\t};', bodyStart);
	expect(functionStart, 'f fehlt').to.be.greaterThan(-1);
	expect(bodyEnd, 'Ende von f nicht gefunden').to.be.greaterThan(-1);
	return compiled.slice(bodyStart, bodyEnd);
}

const expectBranchingEmit = reportAtCaller((code: string, bodyJs: string) => {
	expect(emitCheckedFunctionBody(code)).to.equal(bodyJs);
});

/** Fälle, in denen die Typen keinen billigeren Test hergeben: dort bleibt der volle Check über _branch */
const expectBranchingFallback = reportAtCaller((code: string) => {
	// Davor höchstens die Deklaration der Namen der branches.
	expect(emitCheckedFunctionBody(code)).to.match(/^\n\t\t(let [^;]*;\n\t\t)?return _branch\(/);
});

describe('Emitter branching mit Typinformation', () => {
	// Ein Literal im sicheren Bereich ist number, jenseits davon bigint.
	it('Integer-Literal an der Grenze des sicheren Bereichs wird nach seiner Laufzeitart geprüft', () => {
		const expectKind = (literal: string, kind: string) => {
			expectBranchingEmit(`f = (a: Or(${literal} Text)) =>
	a ?
		[Integer] => 1
		() => 2`, `
		if (typeof a === '${kind}') {
			return 1
		}
		return 2`);
		};
		expectKind('9007199254740991', 'number');
		expectKind('-9007199254740991', 'number');
		expectKind('9007199254740992', 'bigint');
		expectKind('-9007199254740992', 'bigint');
	});
	it('Empty gegen komplexen Typ wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] [a: Integer b: Text])) =>
	x ?
		[[a: Integer b: Text]] => 1
	2`, `
		if (x !== undefined) {
			return 1
		}
		return 2`);
	});
	it('verschiedene Laufzeitarten werden mit typeof und Array.isArray unterschieden', () => {
		expectBranchingEmit(`f = (x: Or(Text List(Integer) [name: Text])) =>
	x ?
		[Text] => 1
		[List(Integer)] => 2
	3`, `
		if (typeof x === 'string') {
			return 1
		}
		if (Array.isArray(x)) {
			return 2
		}
		return 3`);
	});
	it('Literal-Kopf wird zu Gleichheitsvergleich', () => {
		expectBranchingEmit(`f = (x: Integer) =>
	x ?
		[1] => 1
	2`, `
		if (x === 1) {
			return 1
		}
		return 2`);
	});
	it('Branch mit Parameter bekommt das Argument direkt', () => {
		expectBranchingEmit(`f = (x: Or([] Text)) =>
	x ?
		(t: Text) => t
	§leer§`, `
		if (x !== undefined) {
			const t = x;
			return t
		}
		return \`leer\``);
	});
	it('erster Branch deckt alles ab: kein Test, keine weiteren Branches', () => {
		expectBranchingEmit(`f = (x: Text) =>
	x ?
		[Text] => 1
	2`, `
		return 1`);
	});
	it('nicht erschöpfend: nach dem letzten Test folgt _noBranchMatched', () => {
		expectBranchingEmit(`f = (x: Or(Text Integer)) =>
	x ?
		[Text] => 1`, `
		if (typeof x === 'string') {
			return 1
		}
		return _noBranchMatched(x);`);
	});
	it('letzter Literal-Branch fängt den Rest: Aufruf ohne Test statt offenem Zweig', () => {
		expectBranchingEmit(`f = (x: Or(§a§ §b§)) =>
	x ?
		[§a§] => 1
		[§b§] => 2`, `
		if (x === 'a') {
			return 1
		}
		return 2`);
	});
	it('Branch, der keinen der noch möglichen Werte fängt, entfällt', () => {
		expectBranchingEmit(`f = (x: Or([] §a§)) =>
	x ?
		[§a§] => 1
		[Text] => 2
	3`, `
		if (x === 'a') {
			return 1
		}
		return 3`);
	});
	it('unterscheidendes Feld wird direkt verglichen', () => {
		expectBranchingEmit(`f = (x: Or([kind: §circle§ radius: Float] [kind: §rect§ width: Float])) =>
	x ?
		[[kind: §circle§ radius: Float]] => 1
	2`, `
		if (x?.['kind'] === 'circle') {
			return 1
		}
		return 2`);
	});
	// position-driver in yugioh: undefined?.['type'] ist undefined, Empty wird also sicher verfehlt
	it('unterscheidendes Feld neben Empty', () => {
		expectBranchingEmit(`f = (x: Or([] [type: §pass§] [type: §attack§ id: Integer])) =>
	x ?
		[[type: §pass§]] => 1
	2`, `
		if (x?.['type'] === 'pass') {
			return 1
		}
		return 2`);
	});
	// blackwing in yugioh: Der Kopf ist eine Union von Records, das Feld wird mit mehreren Werten verglichen
	it('unterscheidendes Feld bei Union von Records als Kopf', () => {
		expectBranchingEmit(`f = (x: Or([type: §a§] [type: §b§ id: Integer] [type: §c§])) =>
	x ?
		[Or([type: §a§] [type: §b§ id: Integer])] => 1
	2`, `
		if (x?.['type'] === 'a' || x?.['type'] === 'b') {
			return 1
		}
		return 2`);
	});
	// scripted-ai in yugioh
	it('unterscheidendes Feld bei Not(Union von Records) neben Empty', () => {
		expectBranchingEmit(`f = (x: Or([] [type: §a§] [type: §b§] [type: §c§])) =>
	x ?
		[Not(Or([type: §a§] [type: §b§]))] => 1
	2`, `
		if (!(x?.['type'] === 'a' || x?.['type'] === 'b')) {
			return 1
		}
		return 2`);
	});
	// CardActionUiEvent in yugioh: Ein Record fasst mehrere Werte des Tag-Felds zusammen.
	it('unterscheidendes Feld mit Union aus Literalen', () => {
		expectBranchingEmit(`f = (x: Or([event: Or(§a§ §b§)] [event: §c§ id: Integer] [event: Or(§d§ §e§)])) =>
	x ?
		[Or([event: Or(§a§ §b§)] [event: §c§ id: Integer])] => 1
	2`, `
		if (x?.['event'] === 'a' || x?.['event'] === 'b' || x?.['event'] === 'c') {
			return 1
		}
		return 2`);
	});
	// Das Glied mit event §b§ oder §c§ liegt nur zum Teil im Kopf, das Feld entscheidet nicht.
	it('Rückfall: Feldwerte eines Glieds nur zum Teil im Kopf', () => {
		expectBranchingFallback(`f = (x: Or([event: §a§] [event: Or(§b§ §c§)])) =>
	x ?
		[Or([event: §a§] [event: §b§])] => 1
	2`);
	});
	// Das Glied mit type §a§ erfüllt den Kopf nicht sicher (id könnte 0 sein), das Feld entscheidet nicht.
	it('Rückfall: Feld gleich, aber Glied nicht ganz im Kopf', () => {
		expectBranchingFallback(`f = (x: Or([] [type: §a§ id: Integer] [type: §b§])) =>
	x ?
		[Or([type: §a§ id: PositiveInteger] [type: §b§])] => 1
	2`);
	});
	// 'abc'?.['length'] ist 3, nicht undefined: Text ist für dieses Feld nicht sicher verfehlt.
	it('Rückfall: Feld length neben Text', () => {
		expectBranchingFallback(`f = (x: Or(Text [length: 3] [length: 4])) =>
	x ?
		[[length: 3]] => 1
	2`);
	});
	// Mitten in einem Ausdruck: branches mit einem einzigen Ausdruck stehen direkt in der ?:-Kette.
	it('branching als Argument eines Aufrufs mit einfachen branches bleibt eine ?:-Kette ohne Arrows', () => {
		expectBranchingEmit(`g = (v: Any) => v
f = (x: Or([] Text)) =>
	g(
		x ?
			[Empty] => 1
			() => 2
	)`, `
		return g(x === undefined
				? 1
				: 2)`);
	});
	// Ein branch mit Parameter-Kopf ist kein einzelner Ausdruck: Das branching wird vor die Anweisung
	// gezogen, als if-Blöcke im benannten Block.
	it('branching als Argument eines Aufrufs mit Parameter-Kopf wird vorgezogen', () => {
		expectBranchingEmit(`g = (v: Any) => v
f = (x: Or([] Text)) =>
	g(
		x ?
			(t: Text) => t
			() => 2
	)`, `
		let _branchingOut0;
		_branching0: {
			if (x !== undefined) {
				const t = x;
				_branchingOut0 = t;
				break _branching0;
			}
			_branchingOut0 = 2;
		}
		return g(_branchingOut0)`);
	});
	// Als Wert einer Definition: if-Blöcke im benannten Block, nur der Catch-all ohne break.
	it('branching als Wert einer Definition wird zu if-Blöcken im benannten Block', () => {
		expectBranchingEmit(`f = (x: Or([] Text)) =>
	y = x ?
		[Empty] => 1
		() => 2
	y`, `
		let y;
		_branching0: {
			if (x === undefined) {
				y = 1;
				break _branching0;
			}
			y = 2;
		}
		return y`);
	});
	// Die Definition ist selbst der letzte Ausdruck und damit der Rückgabewert.
	it('branching als Wert der letzten Definition eines Rumpfs', () => {
		expectBranchingEmit(`f = (x: Or([] Text)) =>
	y = x ?
		[Empty] => 1
		() => 2`, `
		let y;
		_branching0: {
			if (x === undefined) {
				y = 1;
				break _branching0;
			}
			y = 2;
		}
		return y;`);
	});
	// Der innere Catch-all steht im Block des äußeren branch und muss den benannten Block verlassen,
	// der äußere Catch-all nicht.
	it('verschachteltes branching als Wert einer Definition', () => {
		expectBranchingEmit(`f = (x: Or([] Text) n: Integer) =>
	y = x ?
		[Text] =>
			n ?
				[0] => 1
				() => 2
		() => 3
	y.add(1)`, `
		let y;
		_branching0: {
			if (x !== undefined) {
				if (n === 0) {
					y = 1;
					break _branching0;
				}
				y = 2;
				break _branching0;
			}
			y = 3;
		}
		return (y + 1)`);
	});
	it('branching mit Hilfsargument als Wert einer Definition', () => {
		expectBranchingEmit(`g = (y: Or([] Text)) => y
f = (x: Or([] Text)) =>
	r = g(x) ?
		[Text] =>
			z = 1
			z
		() => 2
	r.add(1)`, `
		let r;
		_branching0: {
			const _arg3 = g(x);
			if (_arg3 !== undefined) {
				const z = 1;
				r = z;
				break _branching0;
			}
			r = 2;
		}
		return (r + 1)`);
	});
	it('branching als Ergebnis eines aggregate-Callbacks', () => {
		expectBranchingEmit(`f = (xs: List(Integer)) =>
	xs.aggregate(
		Integer
		0
		(accumulator value) =>
			value ?
				[0] => accumulator
				() => accumulator.add(value)
	)`, `
		const _listValues = xs;
		let _listAccumulator = 0;
		if (!_listValues) {
			return _listAccumulator;
		}
		for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
			const accumulator = _listAccumulator;
			const value = _listValues[_listIndex];
			if (value === 0) {
				_listAccumulator = accumulator;
				continue;
			}
			_listAccumulator = _addInteger(accumulator, value);
		}
		return _listAccumulator;`);
	});
	// exists verlässt die Schleife im step selbst, das continue folgt nur im Block.
	it('branching als Ergebnis eines exists-Callbacks', () => {
		expectBranchingEmit(`f = (xs: List(Or([] Text))) =>
	xs.exists(
		(value) =>
			value ?
				[Empty] => false
				() => true
	)`, `
		const _listValues = xs;
		if (!_listValues) {
			return false;
		}
		for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
			const value = _listValues[_listIndex];
			if (value === undefined) {
				if (false) {
					return true;
				}
				continue;
			}
			if (true) {
				return true;
			}
		}
		return false;`);
	});
	it('branching als Ergebnis eines filterMap-Callbacks', () => {
		expectBranchingEmit(`f = (xs: List(Integer)) =>
	xs.filterMap(
		(value) =>
			value ?
				[0] => []
				() => value
	)`, `
		const _listValues = xs;
		if (!_listValues) {
			return undefined;
		}
		const _listResult = [];
		for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
			const value = _listValues[_listIndex];
			if (value === 0) {
				const _listMapped = undefined;
				if (_listMapped !== undefined) {
					_listResult.push(_listMapped);
				}
				continue;
			}
			const _listMapped = value;
			if (_listMapped !== undefined) {
				_listResult.push(_listMapped);
			}
		}
		return _listResult.length ? _listResult : undefined;`);
	});
	// jul-examples aggregate.jul: Ein berechneter Wert als Kopf heißt "gleich diesem Wert". Sein Typ
	// (hier GreaterInteger(1)) beschreibt nur, welche Werte er haben kann, ein Test darauf wäre falsch.
	it('Rückfall: Kopf ist ein berechneter Wert mit Grenztyp', () => {
		expectBranchingFallback(`f = (values: List(Integer) index: PositiveInteger) =>
	index ?
		[values.length().add(1)] => 0
	1`);
	});
	it('Rückfall: Kopf ist ein Wert, dessen Typ eine Union von Literalen ist', () => {
		expectBranchingFallback(`f = (a: Or(1 2) x: Integer) =>
	x ?
		[a] => 0
	1`);
	});
	// Not eines berechneten Werts schließt nur diesen einen Wert aus, nicht seinen ganzen Typ.
	it('Rückfall: Not eines berechneten Werts mit Grenztyp', () => {
		expectBranchingFallback(`f = (values: List(Integer) x: PositiveInteger) =>
	x ?
		(y: Not(values.length().add(1))) => 1
	0`);
	});
	it('Argument ohne Referenz wird genau einmal ausgewertet', () => {
		expectBranchingEmit(`g = (y: Or([] Text)) => y
f = (x: Or([] Text)) =>
	g(x) ?
		[Text] => 1
	2`, `
		const _arg3 = g(x);
		if (_arg3 !== undefined) {
			return 1
		}
		return 2`);
	});
	it('Rückfall: Any in einem Glied, die Teilmengenprüfung wäre dort permissiv', () => {
		expectBranchingFallback(`f = (x: Or([] [a: Any])) =>
	x ?
		[[a: Integer]] => 1
	2`);
	});
	// getCount in der core-lib: Für Empty gegen eine Liste reicht der Vergleich mit undefined, die
	// Elemente unter Any spielen dafür keine Rolle.
	it('Empty gegen Liste mit Any wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] List(Any))) =>
	x ?
		[Empty] => 1
	2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	it('Rückfall: Liste mit Any gegen Liste mit engerem Elementtyp', () => {
		expectBranchingFallback(`f = (x: Or(Text List(Any))) =>
	x ?
		[List(Integer)] => 1
	2`);
	});
	// scenario-driver in yugioh: ein optionaler Index mit Obergrenze
	it('Empty gegen And mit Not wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] And(PositiveInteger Not(GreaterInteger(5))))) =>
	x ?
		[Empty] => 1
	2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	// Float und Integer teilen die Laufzeitart number, der Vergleich träfe auch 2.5f
	it('Rückfall: Grenze gegen And mit Float', () => {
		expectBranchingFallback(`f = (x: Or(Text And(Float Not(0.5f)))) =>
	x ?
		[GreaterInteger(1)] => 1
	2`);
	});
	// Ob ein beliebiger Integer gerade ist, entscheidet erst die Laufzeit. Ein Array-Test allein
	// würde [1 3] in den ersten branch schicken.
	it('Rückfall: Prädikat im Elementtyp, die Teilmenge ist unbekannt', () => {
		expectBranchingFallback(`isEven = (n: Integer) => n.modulo(2).equal(0)
f = (x: Or(Text List(Integer))) =>
	x ?
		[List(isEven)] => 1
	2`);
	});
	it('Rückfall: untypisiertes Argument', () => {
		expectBranchingFallback(`f = (x) =>
	x ?
		[Integer] => 1
	2`);
	});
	it('Rückfall: zwei Argumente', () => {
		expectBranchingFallback(`f = (x: Integer y: Integer) =>
	(x y) ?
		[1 Integer] => 1
	2`);
	});
	// Ein Schlüssel ist ein Text, die Quelle des KeyOf spielt für die Laufzeitart keine Rolle.
	it('KeyOf gegen Empty wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (d: Dictionary(Integer) key: Or([] KeyOf(d))) =>
	key ?
		[Empty] => 1
	2`, `
		if (key === undefined) {
			return 1
		}
		return 2`);
	});
	// Eine Länge ist eine positive ganze Zahl.
	it('LengthOf gegen Literal wird zu Gleichheitsvergleich', () => {
		expectBranchingEmit(`f = (values: List(Integer)) =>
	values.length() ?
		[1] => 1
	2`, `
		const _arg2 = length(values);
		if (_arg2 === 1) {
			return 1
		}
		return 2`);
	});
	it('Rückfall: komplexe Typen, die sich nur tief in der Struktur unterscheiden', () => {
		expectBranchingFallback(`f = (x: Or(List(Integer) List(Or(Integer Text)))) =>
	x ?
		[List(Integer)] => 1
	2`);
	});
	// bound (PositiveInteger = GreaterInteger(0)) hat als Laufzeitart bigint bzw. number. Ein Feld mit bound
	// macht den Record nicht unbestimmbar: gefragt ist nur, welcher der möglichen Fälle vorliegt.
	it('bound im Record: Error gegen Record mit PositiveInteger-Feld wird zu instanceof', () => {
		expectBranchingEmit(`f = (x: Or(Error [a: PositiveInteger])) =>
	x ?
		[Error] => 1
	2`, `
		if (x instanceof Error) {
			return 1
		}
		return 2`);
	});
	it('bound im Record: Empty gegen Record mit PositiveInteger-Feld wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] [a: PositiveInteger])) =>
	x ?
		[Empty] => 1
	2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	it('bound im Record: Kopf mit dem Record-Typ wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] [a: PositiveInteger])) =>
	x ?
		[[a: PositiveInteger]] => 1
	2`, `
		if (x !== undefined) {
			return 1
		}
		return 2`);
	});
	it('bound im Record: unterscheidendes Feld wird direkt verglichen', () => {
		expectBranchingEmit(`f = (x: Or([kind: §a§ id: PositiveInteger] [kind: §b§ id: PositiveInteger])) =>
	x ?
		[[kind: §a§ id: PositiveInteger]] => 1
	2`, `
		if (x?.['kind'] === 'a') {
			return 1
		}
		return 2`);
	});
	it('bound als Glied: Text gegen PositiveInteger wird zu typeof', () => {
		expectBranchingEmit(`f = (x: Or(Text PositiveInteger)) =>
	x ?
		[Text] => 1
	2`, `
		if (typeof x === 'string') {
			return 1
		}
		return 2`);
	});
	it('bound als Glied: Kopf PositiveInteger auf Or([] PositiveInteger) wird zu undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] PositiveInteger)) =>
	x ?
		[PositiveInteger] => 1
	2`, `
		if (x !== undefined) {
			return 1
		}
		return 2`);
	});
	it('bound im Record: Record mit PositiveInteger-Feld ist Teilmenge von Record mit Integer-Feld', () => {
		expectBranchingEmit(`f = (x: Or(Text [a: PositiveInteger])) =>
	x ?
		[[a: Integer]] => 1
	2`, `
		if (typeof x !== 'string') {
			return 1
		}
		return 2`);
	});
	it('Rückfall: Record mit Integer-Feld ist keine Teilmenge von Record mit PositiveInteger-Feld', () => {
		expectBranchingFallback(`f = (x: Or(Text [a: Integer])) =>
	x ?
		[[a: PositiveInteger]] => 1
	2`);
	});
	// Integer und PositiveInteger haben dieselbe Laufzeitart, die Grenze entscheidet der Vergleich.
	it('Kopf PositiveInteger auf Integer wird zu Vergleich', () => {
		expectBranchingEmit(`f = (x: Integer) =>
	x ?
		[PositiveInteger] => 1
	2`, `
		if (x > 0) {
			return 1
		}
		return 2`);
	});
	it('Kopf PositiveInteger auf Or([] Integer): erst typeof, dann Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] Integer)) =>
	x ?
		[PositiveInteger] => 1
	2`, `
		if (((typeof x === 'number' || typeof x === 'bigint') && x > 0)) {
			return 1
		}
		return 2`);
	});
	it('Rückfall: bound in einem Glied mit Any bleibt unbrauchbar', () => {
		expectBranchingFallback(`f = (x: Or([] [a: PositiveInteger b: Any])) =>
	x ?
		[[a: PositiveInteger b: Integer]] => 1
	2`);
	});
	// Literaltypen sind Einzelwerte: Ein Literal, das nicht zum Kopf gehört, ist sicher verfehlt, auch bei gleicher Laufzeitart.
	it('Kopf mit Union von Text-Literalen wird zu Gleichheitsvergleichen', () => {
		expectBranchingEmit(`Phase = Or(§draw§ §standby§ §main1§ §battle§ §main2§ §end§)
f = (x: Phase) =>
	x ?
		[Or(§draw§ §standby§)] => 1
		[Or(§main1§ §main2§)] => 2
		[Or(§battle§)] => 3
	4`, `
		if (x === 'draw' || x === 'standby') {
			return 1
		}
		if (x === 'main1' || x === 'main2') {
			return 2
		}
		if (x === 'battle') {
			return 3
		}
		return 4`);
	});
	it('Kopf mit Union von Integer-Literalen und Empty wird zu Gleichheitsvergleichen', () => {
		expectBranchingEmit(`f = (x: Or([] 1 2 3 4 5 6 7 8)) =>
	x ?
		[Or([] 1 2 3 4)] => 0
		[Or(5 6)] => 1
	2`, `
		if (x === undefined || x === 1 || x === 2 || x === 3 || x === 4) {
			return 0
		}
		if (x === 5 || x === 6) {
			return 1
		}
		return 2`);
	});
	it('Kopf mit Union von Literalen: Glieder außerhalb des Kopfs entfallen', () => {
		expectBranchingEmit(`f = (x: Or(§a§ §b§ §c§)) =>
	x ?
		[Or(§a§ §z§)] => 1
	2`, `
		if (x === 'a') {
			return 1
		}
		return 2`);
	});
	// Der Test nach Laufzeitart greift zuerst: a und b sind die einzigen Texte im Typ.
	it('Kopf mit Union von Literalen, Argument mit anderer Laufzeitart: typeof reicht', () => {
		expectBranchingEmit(`f = (x: Or(§a§ §b§ Integer)) =>
	x ?
		[Or(§a§ §b§)] => 1
	2`, `
		if (typeof x === 'string') {
			return 1
		}
		return 2`);
	});
	// Text wird nur zum Teil gefangen. Der Vergleich mit den Werten ist trotzdem für jeden Wert exakt.
	it('Kopf mit Union von Literalen, Argument mit Text: Vergleich mit den Werten', () => {
		expectBranchingEmit(`f = (x: Or(Text Integer)) =>
	x ?
		[Or(§a§ §b§)] => 1
	2`, `
		if (x === 'a' || x === 'b') {
			return 1
		}
		return 2`);
	});
	it('Kopf mit Union von Literalen, Argument mit Integer: Vergleich mit den Werten', () => {
		expectBranchingEmit(`f = (x: Or([] Integer)) =>
	x ?
		[Or(1 2)] => 1
	2`, `
		if (x === 1 || x === 2) {
			return 1
		}
		return 2`);
	});
	// scenario-driver in yugioh: Nach dem Not-branch bleibt der ganze Integer-Bereich möglich, nicht nur
	// was der Kopf ganz fängt.
	it('Not(Union von Literalen) auf einen Integer-Bereich', () => {
		expectBranchingEmit(`f = (x: And(PositiveInteger Not(GreaterInteger(8)))) =>
	x ?
		[Not(Or(1 2 3 4 5))] => 1
	2`, `
		if (!(x === 1 || x === 2 || x === 3 || x === 4 || x === 5)) {
			return 1
		}
		return 2`);
	});
	it('Kopf GreaterInteger mit Literal-Grenze auf Integer wird zu Vergleich', () => {
		expectBranchingEmit(`f = (x: Integer) =>
	x ?
		[GreaterInteger(1)] => 1
	2`, `
		if (x > 1) {
			return 1
		}
		return 2`);
	});
	it('Kopf LessInteger mit Literal-Grenze auf Integer wird zu Vergleich', () => {
		expectBranchingEmit(`f = (x: Integer) =>
	x ?
		[LessInteger(1)] => 1
	2`, `
		if (x < 1) {
			return 1
		}
		return 2`);
	});
	it('Kopf mit Grenze, Argument mit anderer Laufzeitart: erst typeof, dann Vergleich', () => {
		expectBranchingEmit(`f = (x: Or(Text Integer)) =>
	x ?
		[GreaterInteger(1)] => 1
	2`, `
		if (((typeof x === 'number' || typeof x === 'bigint') && x > 1)) {
			return 1
		}
		return 2`);
	});
	it('Kopf mit Grenze, die das Argument statisch erfüllt: kein Test', () => {
		expectBranchingEmit(`f = (x: GreaterInteger(5)) =>
	x ?
		[GreaterInteger(1)] => 1
	2`, `
		return 1`);
	});
	it('Rückfall: Kopf mit Grenze, die erst zur Laufzeit feststeht', () => {
		expectBranchingFallback(`f = (x: Integer count: Integer) =>
	x ?
		[GreaterInteger(count)] => 1
	2`);
	});
	it('Kopf Not(Integer) auf Or([] PositiveInteger) wird zum undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] PositiveInteger)) =>
	x ?
		[Not(Integer)] => 1
	2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	it('Kopf Not(Liste) auf Or([] List(Integer)) wird zum undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] List(Integer))) =>
	x ?
		[Not(List(Integer))] => 1
	2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	it('Kopf Not(Literal) wird zum verneinten Gleichheitsvergleich', () => {
		expectBranchingEmit(`f = (x: Or(§up§ §down§)) =>
	x ?
		[Not(§up§)] => 1
	2`, `
		if (!(x === 'up')) {
			return 1
		}
		return 2`);
	});
	it('Kopf Not(Union von Literalen) auf Or([] 1 2) wird zum undefined-Vergleich', () => {
		expectBranchingEmit(`f = (x: Or([] 1 2)) =>
	x ?
		[Not(Or(1 2))] => 1
	2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	it('Kopf Not(Record) mit unterscheidendem Feld wird zum verneinten Feldvergleich', () => {
		expectBranchingEmit(`f = (x: Or([kind: §circle§ radius: Float] [kind: §rect§ width: Float])) =>
	x ?
		[Not([kind: §circle§ radius: Float])] => 1
	2`, `
		if (!(x?.['kind'] === 'circle')) {
			return 1
		}
		return 2`);
	});
	it('nach Kopf Not(Text) bleibt Text: der folgende Text-Branch braucht keinen Test, kein _noBranchMatched', () => {
		expectBranchingEmit(`f = (x: Or([] Text)) =>
	x ?
		[Not(Text)] => 1
		[Text] => 2`, `
		if (x === undefined) {
			return 1
		}
		return 2`);
	});
	it('Rückfall: Kopf Not mit Grenze, die erst zur Laufzeit feststeht', () => {
		expectBranchingFallback(`f = (x: Integer count: Integer) =>
	x ?
		[Not(GreaterInteger(count))] => 1
	2`);
	});
});

const expectCallEmit = reportAtCaller((code: string, bodyJs: string) => {
	expect(emitCheckedFunctionBody(code)).to.equal(bodyJs);
});

describe('Emitter Integer-Arithmetik mit Typinformation', () => {
	it('Literal im sicheren Bereich wird number, darüber bigint', () => {
		expectCallEmit(`f = (a: Integer) => add(a 9007199254740991 9007199254740992 -9007199254740992)`, `
		return _addInteger(_addInteger(_addInteger(a, 9007199254740991), 9007199254740992n), -9007199254740992n)`);
	});
	it('add mit zwei Integer wird zum Integer-Helfer', () => {
		expectCallEmit(`f = (a: Integer b: Integer) => add(a b)`, `
		return _addInteger(a, b)`);
	});
	it('Präfix-Form mit Literal', () => {
		expectCallEmit(`f = (a: PositiveInteger) => a.add(1)`, `
		return _addInteger(a, 1)`);
	});
	it('subtract mit negativem Literal', () => {
		expectCallEmit(`f = (a: Integer) => a.subtract(-1)`, `
		return _subtractInteger(a, -1)`);
	});
	it('verschachtelt und variadisch', () => {
		expectCallEmit(`f = (a: Integer b: Integer c: Integer) => multiply(add(a b c) 2)`, `
		return _multiplyInteger(_addInteger(_addInteger(a, b), c), 2)`);
	});
	it('Rückfall: Rational-Operand bleibt beim Runtime-Aufruf', () => {
		expect(emitCheckedFunctionBody(`f = (a: Integer b: Rational) => add(a b)`)).to.contain('add(');
	});
	it('Rückfall: Any-Operand bleibt beim Runtime-Aufruf', () => {
		expect(emitCheckedFunctionBody(`f = (a: Integer b) => add(a b)`)).to.contain('add(');
	});
	it('Rückfall: Spread bleibt beim Runtime-Aufruf', () => {
		expect(emitCheckedFunctionBody(`f = (a: List(Integer)) => add(...a)`)).to.contain('add(');
	});
	it('Ergebnis eines Aufrufs über einen Alias auf einen Funktionstyp', () => {
		expect(emitCheckedFunctionBody(`Search = (nodeState: Integer) :> Integer
f = (search: Search) => search(1).add(1)`)).to.contain('_addInteger(');
	});
});

describe('Emitter Float-Arithmetik mit Typinformation', () => {
	it('ohne möglichen Überlauf: JS-Operator ohne Prüfung', () => {
		expectCallEmit(`f = (a: Float) => divideFloat(a 2f)`, `
		return (a / 2)`);
	});
	it('mit möglichem Überlauf: JS-Operator mit Prüfung', () => {
		expectCallEmit(`f = (a: Float b: Float) => addFloat(a b)`, `
		return _checkFloat(a + b)`);
	});
	it('mehr als zwei Operanden linksassoziativ', () => {
		expectCallEmit(`f = (a: Float b: Float c: Float) => multiplyFloat(a b c)`, `
		return _checkFloat(a * b * c)`);
	});
	it('Präfix-Form, verschachtelt mit negativem Literal', () => {
		expectCallEmit(`f = (a: Float) => a.divideFloat(2f).subtractFloat(-1f)`, `
		return ((a / 2) - -1)`);
	});
	it('Rückfall: Spread bleibt beim Runtime-Aufruf', () => {
		expect(emitCheckedFunctionBody(`f = (a: List(Float)) => addFloat(...a)`)).to.contain('addFloat(');
	});
	it('Rückfall: Any-Operand bleibt beim Runtime-Aufruf', () => {
		expect(emitCheckedFunctionBody(`f = (a: Float b) => addFloat(a b)`)).to.contain('addFloat(');
	});
});

describe('Emitter Integer-Arithmetik mit bekanntem Bereich', () => {
	const between = (min: number, max: number) => `And(GreaterInteger(${min - 1}) LessInteger(${max + 1}))`;
	it('ein Faktor mit dem höchsten Wert 0 kann mit einem negativen -0 ergeben', () => {
		expectCallEmit(`f = (a: ${between(-4, 0)} b: ${between(-4, -1)}) => multiply(a b)`, `
		return (a * b + 0)`);
		expectCallEmit(`f = (a: ${between(-4, -1)} b: ${between(-4, 0)}) => multiply(a b)`, `
		return (a * b + 0)`);
	});
	it('ein Faktor mit dem niedrigsten Wert 0 kann mit einem negativen -0 ergeben', () => {
		expectCallEmit(`f = (a: ${between(0, 4)} b: ${between(-4, -1)}) => multiply(a b)`, `
		return (a * b + 0)`);
	});
	it('ohne 0 in einem der Faktoren gibt es kein -0', () => {
		expectCallEmit(`f = (a: ${between(1, 4)} b: ${between(-4, -1)}) => multiply(a b)`, `
		return (a * b)`);
	});
	it('ein nach einer Seite offener Faktor braucht den Helfer', () => {
		expectCallEmit(`f = (a: GreaterInteger(0) b: ${between(1, 4)}) => multiply(a b)`, `
		return _multiplyInteger(a, b)`);
		expectCallEmit(`f = (a: ${between(1, 4)} b: LessInteger(0)) => multiply(a b)`, `
		return _multiplyInteger(a, b)`);
	});
	it('beide Operanden und Ergebnis im sicheren Bereich: JS-Operator ohne Prüfung', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(-1) LessInteger(100)) b: And(GreaterInteger(-1) LessInteger(100))) => add(a b)`, `
		return (a + b)`);
	});
	it('subtract und Literal-Operand ohne Klammern', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(0) LessInteger(100))) => a.subtract(1)`, `
		return (a - 1)`);
	});
	it('variadisch: jeder Schritt im sicheren Bereich', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(0) LessInteger(100)) b: And(GreaterInteger(0) LessInteger(100))) => add(a b 1)`, `
		return ((a + b) + 1)`);
	});
	it('Ergebnis genau an der Grenze 2^53 - 1: JS-Operator', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(0) LessInteger(9007199254740991))) => a.add(1)`, `
		return (a + 1)`);
	});
	it('Ergebnis kann den sicheren Bereich verlassen: Helfer', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(0) LessInteger(9007199254740992))) => a.add(1)`, `
		return _addInteger(a, 1)`);
	});
	it('Bereich nur einseitig bekannt: Helfer', () => {
		expectCallEmit(`f = (a: PositiveInteger b: And(GreaterInteger(0) LessInteger(100))) => add(a b)`, `
		return _addInteger(a, b)`);
	});
	it('multiply mit nichtnegativen Faktoren ohne Korrektur', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(-1) LessInteger(100))) => a.multiply(3)`, `
		return (a * 3)`);
	});
	it('multiply mit möglichem -0 bekommt + 0', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(-1) LessInteger(100))) => a.multiply(-3)`, `
		return (a * -3 + 0)`);
	});
	it('multiply mit offenem Faktor: Helfer', () => {
		expectCallEmit(`f = (a: And(GreaterInteger(-1) LessInteger(100)) b: Integer) => multiply(a b)`, `
		return _multiplyInteger(a, b)`);
	});
	it('Index im Callback ist durch die Länge beschränkt', () => {
		expect(emitCheckedFunctionBody(`f = (values: List(Text)) => values.map((value index) => index.add(1))`)).to.contain('(index + 1)');
	});
	it('Länge minus 1 ohne Prüfung', () => {
		expect(emitCheckedFunctionBody(`f = (values: List(Text)) => values.length().subtract(1)`)).to.contain(' - 1)');
	});
});

describe('Emitter benannte Argumente mit Typinformation', () => {
	it('gleiche Reihenfolge wird zum positionalen Aufruf', () => {
		expectCallEmit(`g = (a: Integer b: Integer) => a
f = (x: Integer) =>
	g(a = x b = 1)`, `
		return g(
			x,
			1,
		)`);
	});
	it('fehlender letzter Parameter entfällt', () => {
		expectCallEmit(`g = (a: Integer b: Or([] Integer)) => a
f = (x: Integer) =>
	g(a = x)`, `
		return g(x)`);
	});
	it('fehlender Parameter in der Mitte wird undefined', () => {
		expectCallEmit(`g = (a: Or([] Integer) b: Integer) => b
f = (x: Integer) =>
	g(b = x)`, `
		return g(
			undefined,
			x,
		)`);
	});
	it('prefixArgument geht an den ersten Parameter', () => {
		expectCallEmit(`g = (a: Integer b: Integer) => a
f = (x: Integer) =>
	x.g(b = 1)`, `
		return g(
			x,
			1,
		)`);
	});
	it('überzähliges nicht-triviales Argument wird trotzdem ausgewertet', () => {
		expectCallEmit(`h = (y: Integer) => y
g = (a: Integer) => a
f = (x: Integer) =>
	g(a = x c = h(x))`, `
		return ((_arg0, _arg1) => g(_arg0))(
			x,
			h(x),
		)`);
	});
	// Der eigene Typ steht beim rekursiven Aufruf noch nicht fest (Any): Die Namen kommen vom Literal.
	it('rekursiver Aufruf mit Namen wird positional', () => {
		expectCallEmit(`f = (n: Integer acc: Integer) =>
	n ?
		[0] => acc
	f(n = subtract(n 1) acc = add(acc n))`, `
		if (n === 0) {
			return acc
		}
		return f(
			_subtractInteger(n, 1),
			_addInteger(acc, n),
		)`);
	});
	// Ohne bekannte Parameterliste (Any, JUL5011) gehen die Werte der Reihe nach, die Namen entfallen.
	it('Aufruf eines Any-Werts mit Namen wird positional in geschriebener Reihenfolge', () => {
		expectCallEmit(`f = (g: Any) =>
	g(a = 1 b = 2)`, `
		return g(
			1,
			2,
		)`);
	});
	it('Builtin wird direkt aufgerufen', () => {
		expectCallEmit(`f = (x: Integer) =>
	modulo(dividend = x divisor = 3)`, `
		return modulo(
			x,
			3,
		)`);
	});
	it('funktionswertiger Parameter wird direkt aufgerufen', () => {
		expectCallEmit(`f = (g: (a: Integer) -> Integer) =>
	g(a = 1)`, `
		return g(1)`);
	});
	it('Funktion mit Typ-Kopf bekommt die Argumente in Parameterreihenfolge, sie liest sie nicht', () => {
		expectCallEmit(`MyType = [a: Integer b: Integer]
typeFunction = MyType => 1
f = () =>
	typeFunction(a = 1 b = 2)`, `
		return typeFunction(
			1,
			2,
		)`);
	});
	it('List-Spread in der Argumentliste ist ein JS-Spread', () => {
		expectCallEmit(`g = (a: Integer b: Integer) => a
f = (values: [Integer Integer]) =>
	g(...values)`, `
		return g(...values ?? [])`);
	});
});

/** Der Rumpf von f mit der Prüfung von assume wie unter jul test */
const expectAssumeEmit = reportAtCaller((code: string, bodyJs: string) => {
	expect(emitCheckedFunctionBody(code, { checkAssertions: true })).to.equal(bodyJs);
});

/** Fälle, in denen assume auch unter jul test nur der Wert bleibt */
const expectAssumeUnchecked = reportAtCaller((code: string, valueJs: string) => {
	expect(emitCheckedFunctionBody(code, { checkAssertions: true })).to.equal(`
		return ${valueJs}`);
});

describe('Emitter assume', () => {
	it('ohne checkAssertions nur der Wert', () => {
		expect(emitCheckedFunctionBody('f = (a: Or([] Integer)) => assume(a Integer)')).to.equal(`
		return a`);
	});
	it('Empty gegen den behaupteten Typ wird zum undefined-Vergleich', () => {
		expectAssumeEmit('f = (a: Or([] Integer)) => assume(a Integer)', `
		return _checkAssumeTest(
			a,
			(_v) => _v !== undefined,
			'dummy.jul',
			1,
			28,
			'Integer',
		)`);
	});
	it('Präfixform wie Listenform', () => {
		expectAssumeEmit('f = (a: Or([] Integer)) => a.assume(Integer)', `
		return _checkAssumeTest(
			a,
			(_v) => _v !== undefined,
			'dummy.jul',
			1,
			28,
			'Integer',
		)`);
	});
	it('Literal-Union wird zum Vergleich mit den Werten', () => {
		expectAssumeEmit('f = (a: Or(1 2 3)) => assume(a Or(1 2))', `
		return _checkAssumeTest(
			a,
			(_v) => _v === 1 || _v === 2,
			'dummy.jul',
			1,
			23,
			'Or(1 2)',
		)`);
	});
	it('Tagged Union wird zum Feldvergleich', () => {
		expectAssumeEmit('f = (a: Or([kind: §a§ x: Integer] [kind: §b§ y: Text])) => assume(a [kind: §a§ x: Integer])', `
		return _checkAssumeTest(
			a,
			(_v) => _v?.['kind'] === 'a',
			'dummy.jul',
			1,
			60,
			'[ kind: §a§ x: Integer ]',
		)`);
	});
	it('Any als Wert wird voll geprüft', () => {
		expectAssumeEmit('f = (a: Any) => assume(a Integer)', `
		return _checkAssume(
			a,
			Integer,
			'dummy.jul',
			1,
			17,
			'Integer',
		)`);
	});
	it('bewiesener Typ wird nicht geprüft', () => {
		expectAssumeUnchecked('f = (a: Integer) => assume(a Integer)', 'a');
	});
	it('verbreitertes Literal wird nicht geprüft', () => {
		expectAssumeUnchecked('f = () => assume(5 Integer)', '5');
	});
	it('Zieltyp Any wird nicht geprüft', () => {
		expectAssumeUnchecked('f = (a: Integer) => assume(a Any)', 'a');
	});
	// Das Ziel ist ein berechneter Wert: geprüft wird die Gleichheit mit ihm, nicht der
	// Bereich, in dem er liegt (Jul-Fund 96 in yugioh).
	it('berechneter Wert als Ziel wird voll geprüft', () => {
		const body = emitCheckedFunctionBody('f = (values: List(Integer) x: PositiveInteger) => assume(x values.length().add(1))', { checkAssertions: true });
		expect(body).to.not.contain('_v > 1');
		expect(body).to.contain('_checkAssume(');
	});
	// Ein Wert, der an einem Parameter hängt, steht zur Laufzeit fest, der Typ daraus auch.
	it('Länge eines Parameters als Ziel wird geprüft', () => {
		const body = emitCheckedFunctionBody('f = (values: List(Integer) x: PositiveInteger) => assume(x values.length())', { checkAssertions: true });
		expect(body).to.contain('_checkAssume(');
	});
	it('Grenze aus der Länge eines Parameters wird geprüft', () => {
		const body = emitCheckedFunctionBody('f = (values: List(Integer) x: PositiveInteger) => assume(x And(PositiveInteger Not(GreaterInteger(length(values)))))', { checkAssertions: true });
		expect(body).to.contain('_checkAssume(');
		expect(body).to.contain('Not(GreaterInteger(length(values)))');
	});
	it('Zieltyp mit TypeOf eines Parameters in einer Grenze wird nicht geprüft', () => {
		expectAssumeUnchecked('f = (values: List(Any)) => assume(1 Or(Text TypeOf(values)/ElementType))', '1');
		expectAssumeUnchecked('f = (values: List(Any)) => assume([1] List(TypeOf(values)/ElementType))', '[1]');
	});
	// Der emittierte Ausdruck TypeOf(values)/ElementType wäre zur Laufzeit kein Typwert.
	it('Zieltyp abhängig vom Parameter wird nicht geprüft', () => {
		expectAssumeUnchecked('f = (values: List(Any)) => assume(1 TypeOf(values)/ElementType)', '1');
	});
	// Auch außerhalb von *.test.jul: geprüft wird jede Datei, die ein Test lädt.
	it('der Helfer kommt in die Runtime-Namen einer Nicht-Testdatei', () => {
		const code = 'f = (a: Any) => assume(a Integer)';
		const parsed = parseCode(code, 'dummy.jul');
		checkTypes(parsed, {});
		const { runtimeNames } = syntaxTreeToJsWithMappings(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, 'dummy.jul', { checkAssertions: true, sourceCode: code });
		expect(runtimeNames).to.include('_checkAssume');
	});
});


/** Der Rumpf von f mit der Prüfung von assert wie unter jul test */
const expectAssertEmit = reportAtCaller((code: string, bodyJs: string) => {
	expect(emitCheckedFunctionBody(code, { checkAssertions: true })).to.equal(bodyJs);
});

/** Der Rumpf von f im normalen Build, ohne checkAssertions */
const expectAssertRemoved = reportAtCaller((code: string, bodyJs: string) => {
	expect(emitCheckedFunctionBody(code)).to.equal(bodyJs);
});

describe('Emitter assert', () => {
	it('ohne checkAssertions fällt die Zeile samt Argumenten weg', () => {
		expectAssertRemoved(`f = (a: Integer) =>
	assert(§positiv§ greaterInteger(a 0))
	a`, `
		return a`);
	});
	it('ohne checkAssertions wird es als letzte Zeile zu Empty', () => {
		expectAssertRemoved(`f = (a: Integer) =>
	assert(§positiv§ greaterInteger(a 0))`, `
		return undefined`);
	});
	it('die Bedingung merkt sich ihre Werte, die Meldung entsteht nur bei einem Bruch', () => {
		expectAssertEmit(`f = (a: Integer) =>
	assert(§positiv§ greaterInteger(a 0))
	a`, `
		_assert(
			(_v) => greaterInteger(
				_v(0, a),
				0,
			),
			() => ({ message: \`positiv\`, line: ['greaterInteger(', 0, ' 0)'] }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('als letzte Zeile liefert es undefined', () => {
		expectAssertEmit(`f = (a: Integer) =>
	assert(§a ist §(a)§ equal(a 0))`, `
		return _assert(
			(_v) => _v(0, a) === 0,
			() => ({ message: \`a ist \${a}\`, line: ['equal(', 0, ' 0)'] }),
			'dummy.jul',
			2,
			2,
		)`);
	});
	it('mit Zwischenwerten unter den Argumenten ein Baum', () => {
		expectAssertEmit(`f = (a: Integer) =>
	assert(§m§ a.equal(3).not())
	a`, `
		_assert(
			(_v) => !_v(0, _v(1, a) === 3),
			() => ({ message: \`m\`, tree: [['a.equal(3).not()', 0], ['a.equal(3)', 1], ['a', 2]] }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('equal merkt sich beide Operanden, auch ein Literal', () => {
		expectAssertEmit(`f = (a: Any) =>
	assert(§m§ equal(a [1]))
	a`, `
		_assert(
			(_v) => equal(
				_v(0, a),
				_v(1, [1]),
			),
			() => ({ message: \`m\`, line: ['equal(', 0, ' [1])'], comparisons: [[-1, 0, 1]], source: 'equal(a [1])' }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('equal mit zwei Texten merkt sich beide Operanden', () => {
		expectAssertEmit(`f = (a: Text b: Or([] Text)) =>
	assert(§m§ a.equal(b))
	a`, `
		_assert(
			(_v) => _v(0, a) === _v(1, b),
			() => ({ message: \`m\`, line: ['equal(', 0, ' ', 1, ')'], comparisons: [[-1, 0, 1]], source: 'a.equal(b)' }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('equal mit einem kurzen Text-Literal hat keine Unterschiede zu zeigen', () => {
		expectAssertEmit(`f = (a: Text) =>
	assert(§m§ a.equal(§b§))
	a`, `
		_assert(
			(_v) => _v(0, a) === \`b\`,
			() => ({ message: \`m\`, line: ['equal(', 0, ' §b§)'] }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('exists merkt sich den Index des letzten Aufrufs', () => {
		expectAssertEmit(`f = (a: List(Integer)) =>
	assert(§m§ a.exists((value) => value.equal(1)))
	a`, `
		_assert(
			(_v) => {
				let f$exists1;
				return exists(
				_v(0, a),
				_recordIndex(_v, 1, (f$exists1 = (value) => {
						return value === 1
					})),
			);
			},
			() => ({ message: \`m\`, line: ['exists(', 0, ' (value) => value.equal(1))'], entries: [[-1, true, 0, 1]] }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('and bleibt &&', () => {
		expectAssertEmit(`f = (a: Boolean b: Boolean) =>
	assert(§m§ and(a b))
	a`, `
		_assert(
			(_v) => _v(0, a) && _v(1, b),
			() => ({ message: \`m\`, line: ['and(', 0, ' ', 1, ')'] }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('Präfixform wie Listenform', () => {
		expectAssertEmit(`f = (a: Boolean) =>
	§m§.assert(a)
	a`, `
		_assert(
			() => a,
			() => ({ message: \`m\` }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	it('benannte Argumente wie Listenform', () => {
		expectAssertEmit(`f = (a: Boolean) =>
	assert(message = §m§ condition = a)
	a`, `
		_assert(
			() => a,
			() => ({ message: \`m\` }),
			'dummy.jul',
			2,
			2,
		);
		return a`);
	});
	// Auch außerhalb von *.test.jul: geprüft wird jede Datei, die ein Test lädt.
	it('der Helfer kommt in die Runtime-Namen einer Nicht-Testdatei', () => {
		const code = 'f = (a: Integer) =>\n\tassert(§m§ greaterInteger(a 0))\n\ta';
		const parsed = parseCode(code, 'dummy.jul');
		checkTypes(parsed, {});
		const { runtimeNames } = syntaxTreeToJsWithMappings(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, 'dummy.jul', { checkAssertions: true, sourceCode: code });
		expect(runtimeNames).to.include('_assert');
	});
	it('ohne checkAssertions fällt es auf oberster Ebene weg', () => {
		const parsed = parseCode('a = 1\nassert(§m§ greaterInteger(a 0))\nb = 2', 'dummy.jul');
		checkTypes(parsed, {});
		const compiled = syntaxTreeToJs(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, 'dummy.jul');
		expect(compiled).to.equal('const a = 1;\nconst b = 2;\nvar $$m0 = { a, b };');
	});
});
const expectTestEmit = reportAtCaller((code: string, result: string) => {
	const parsed = parseCode(code, 'dummy.test.jul');
	const compiled = syntaxTreeToJs(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule, 'dummy.test.jul');
	expect(compiled).to.equal(result);
});

describe('Emitter test', () => {
	// Die Stelle geht als drittes Argument mit. Der Callback bleibt unverändert, geprüft wird nur mit assert.
	it('location-is-third-argument', () => {
		expectTestEmit('test(§a§ () => log(1))', `let $test1;
var $$m0 = test(
	\`a\`,
	($test1 = () => {
			return log(1)
		}),
	{ file: 'dummy.test.jul', row: 1, column: 1 },
);`);
	});
	// Benannte Argumente werden positionell emittiert, damit die Stelle mitgehen kann.
	it('named-arguments-are-emitted-positionally', () => {
		expectTestEmit('test(name = §a§ callback = () => [])', `let $test1;
var $$m0 = test(
	\`a\`,
	($test1 = () => {
			return undefined
		}),
	{ file: 'dummy.test.jul', row: 1, column: 1 },
);`);
	});
});

/**
 * An der Quellposition (0-basiert) beginnt ein Statement, dessen erzeugtes JS mit generatedJs
 * anfängt.
 */
const expectMapping = reportAtCaller((
	code: string,
	sourceLine: number,
	sourceColumn: number,
	generatedJs: string,
) => {
	const parsed = parseCode(code, 'dummy.jul');
	const { js, mappings } = syntaxTreeToJsWithMappings(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule);
	const mapping = mappings.find(candidate =>
		candidate.sourceLine === sourceLine
		&& candidate.sourceColumn === sourceColumn);
	expect(mapping, `mapping für ${sourceLine}:${sourceColumn}`).to.not.equal(undefined);
	const generatedLine = js.split('\n')[mapping!.generatedLine]!;
	expect(generatedLine.slice(mapping!.generatedColumn)).to.satisfy(
		(generated: string) => generated.startsWith(generatedJs),
		`erzeugt: ${generatedLine}`);
});

describe('Emitter source map', () => {
	it('top-level-definition', () => {
		expectMapping('a = 1\n\nb = 2', 2, 0, 'const b = 2;');
	});
	it('Wert der Datei', () => {
		expectMapping('§a§', 0, 0, 'var $$m0 = `a`;');
	});
	it('expression-in-function-body-maps-to-own-line', () => {
		expectMapping('f = (x: Integer) =>\n\ty = x\n\ty', 1, 1, 'const y = x;');
	});
	// Der Marker steht vor dem return, nicht dahinter.
	it('last-expression-in-function-body-includes-return', () => {
		expectMapping('f = (x: Integer) =>\n\ty = x\n\ty', 2, 1, 'return y');
	});
	it('last-definition-in-function-body', () => {
		expectMapping('f = (x: Integer) =>\n\ty = x', 1, 1, 'const y = x;');
	});
	it('nested-function-body', () => {
		expectMapping('f = (x: Integer) =>\n\tg = (y: Integer) =>\n\t\tz = y\n\t\tz\n\tg(x)', 2, 2, 'const z = y;');
	});
	it('statement-after-nested-function', () => {
		expectMapping('f = (x: Integer) =>\n\tg = (y: Integer) =>\n\t\ty\n\tg(x)', 3, 1, 'return g(x)');
	});
	// Ein Markerzeichen aus dem Quelltext darf nicht als Marker gelesen werden.
	it('marker-character-in-text-is-escaped', () => {
		const parsed = parseCode('a = §x\u0001y\u0002z§', 'dummy.jul');
		const { js, mappings } = syntaxTreeToJsWithMappings(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule);
		expect(js).to.equal('const a = `x\\u0001y\\u0002z`;\nvar $$m0 = { a };');
		expect(mappings).to.have.length(1);
	});
	it('constant-folding-emits-without-markers', () => {
		const parsed = parseCode('f = (x: Integer) =>\n\ty = x\n\ty', 'dummy.jul');
		const literal = (parsed.syntax.expressions![0] as ParseSingleDefinition).value as ParseFunctionLiteral;
		expect(functionLiteralToEvaluableJs(getFileCheckResult(parsed), literal)).to.not.match(/[\u0001\u0002]/);
	});
});

const expectRuntimeNames = reportAtCaller((code: string, names: string[], filePath: string = 'dummy.jul') => {
	const parsed = parseCode(code, filePath);
	const { runtimeNames } = syntaxTreeToJsWithMappings(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule, filePath);
	expect(runtimeNames).to.deep.equal(names);
});

const expectTestRuntimeNames = reportAtCaller((code: string, names: string[]) => {
	const parsed = parseCode(code, 'dummy.test.jul');
	const { testRuntimeNames } = syntaxTreeToJsWithMappings(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule, 'dummy.test.jul');
	expect(testRuntimeNames).to.deep.equal(names);
});

describe('Emitter Runtime-Namen', () => {
	it('Referenz auf ein Builtin verwendet genau dieses', () => {
		expectRuntimeNames('log(1)', ['log']);
	});
	it('ohne Runtime-Bezug keine Namen', () => {
		expectRuntimeNames('x = 1\ny = [1 2]', []);
	});
	it('Funktionsliteral ohne Typen verwendet nichts', () => {
		expectRuntimeNames('f = (a) => a', []);
	});
	it('Funktionsliteral mit Typ verwendet _createFunction', () => {
		expectRuntimeNames('f = (a: Integer) => a', ['Integer', '_createFunction']);
	});
	it('Branching verwendet _branch', () => {
		expectRuntimeNames('_ = 4 ?\n\t(a) => log(a)\n\t(b) => log(b)', ['_branch', '_createFunction', 'log']);
	});
	it('Builtin-Name in einem Textliteral zählt mit', () => {
		expectRuntimeNames('a = §map§', ['map']);
	});
	it('Testdatei verwendet aus der Runtime nur die benutzten Namen', () => {
		expectRuntimeNames('test(§x§ () => log(1))', ['log'], 'dummy.test.jul');
	});
	it('Testdatei verwendet aus der Test-Runtime nur die benutzten Namen', () => {
		expectTestRuntimeNames('test(§x§ () => log(1))', ['test']);
	});
	it('Testdatei ohne test-Aufruf verwendet die Test-Runtime nicht', () => {
		expectTestRuntimeNames('x = 1', []);
	});
	it('Scan: Bezeichner hinter einem Punkt ist ein Feldzugriff', () => {
		expect(getUsedRuntimeNames('values.map(f); x?.filter', ['map', 'filter'])).to.deep.equal([]);
	});
	it('Scan: Bezeichner hinter einem Spread ist eine Referenz', () => {
		expect(getUsedRuntimeNames('[...map]', ['map'])).to.deep.equal(['map']);
	});
	it('Scan: Namen mit $ und Unterstrich', () => {
		expect(getUsedRuntimeNames('combine$(a); _branch(b)', ['_branch', 'combine$', 'combine'])).to.deep.equal(['_branch', 'combine$']);
	});
	it('Scan: Suffix einer Zahl ist kein Bezeichner', () => {
		expect(getUsedRuntimeNames('f(1)', ['n'])).to.deep.equal([]);
	});
});

/**
 * Führt den emittierten Code einer Datei aus, ohne Dateizugriff: Die Runtime-Exporte werden als
 * Parameter gebunden (wie beim constant folding). Liefert die Definition resultName, ohne sie den
 * Wert der Datei.
 */
function runEmitted(code: string, resultName?: string): unknown {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	expect(parsed.checked?.errors).to.deep.equal([]);
	const compiled = syntaxTreeToJs(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule);
	const body = compiled + (resultName ? `\nreturn $$m0.${resultName};` : '\nreturn $$m0;');
	const runtimeNames = Object.keys(runtime);
	return new Function(...runtimeNames, body)(...runtimeNames.map(name => (runtime as { [name: string]: unknown; })[name]));
}

function emitChecked(code: string): string {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	expect(parsed.checked?.errors).to.deep.equal([]);
	return syntaxTreeToJs(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule);
}

const expectEmitChecked = reportAtCaller((code: string, result: string) => {
	expect(emitChecked(code)).to.equal(result);
});

describe('Emitter benannte Argumente mit Rest-Parameter', () => {
	const f = 'f = (a: Integer ...args: Or([] List(Any))) => [a args]\n';
	it('ohne seinen Namen ist der Rest Empty', () => {
		expect(runEmitted(f + 'r = f(a = 1)', 'r')).to.deep.equal([1, undefined]);
	});
	it('über seinen Namen bekommt der Rest die Elemente', () => {
		expect(runEmitted(f + 'r = f(a = 1 args = [2 3])', 'r')).to.deep.equal([1, [2, 3]]);
	});
	it('ein Wert, der Empty sein kann, ergibt einen leeren Rest', () => {
		const g = runEmitted(f + 'g = (values: Or([] List(Integer))) => f(a = 1 args = values)', 'g') as Function;
		expect(g(undefined)).to.deep.equal([1, undefined]);
		expect(g([2])).to.deep.equal([1, [2]]);
	});
	it('ohne übrige Argumente nimmt der Rumpf den Zweig für Empty', () => {
		expect(runEmitted(`f = (...args: Or([] List(Integer))) =>
	args ?
		[[]] => §leer§
		[List(Integer)] => §liste§
r = [f() f(1)]`, 'r')).to.deep.equal(['leer', 'liste']);
	});
	it('ein Rest, der nie Empty ist, wird nicht umgewandelt', () => {
		expect(emitChecked('f = (...args: List(Integer)) => args')).to.not.contain('undefined');
	});
	it('ein Empfänger belegt den ersten Parameter', () => {
		expect(runEmitted(f + 'r = 1.f(args = [2 3])', 'r')).to.deep.equal([1, [2, 3]]);
	});
	it('rekursiver Aufruf', () => {
		expect(runEmitted(`count = (n: Integer ...args: Or([] List(Integer))) :> Or([] List(Integer)) =>
	n ?
		[0] => args
		() => count(n = subtract(n 1) args = [n])
r = count(2)`, 'r')).to.deep.equal([1]);
	});
});

describe('Emitter Brüche', () => {
	it('Literal ist gleich dem gerechneten Bruch', () => {
		expect((runEmitted('f = (a: Rational) => equal(0.5 a)', 'f') as Function)(runtime.divide(1, 2))).to.equal(true);
	});
	it('Feldzugriff auf ein Literal', () => {
		expect(runEmitted('x = 0.5\ny = x/denominator', 'y')).to.equal(2);
	});
	it('Verzweigung auf Decimal unterscheidet 1/2 und 1/3', () => {
		const f = runEmitted('f = (x: Rational) =>\n\tx ?\n\t\t[Decimal] => toJson(x)\n\t\t[Integer] => §integer§\n\t\t() => §fraction§', 'f') as Function;
		expect(f(runtime.divide(1, 2))).to.equal('0.5');
		expect(f(runtime.divide(1, 3))).to.equal('fraction');
		expect(f(2)).to.equal('integer');
	});
	it('Verzweigung auf Fraction prüft nur die Klasse', () => {
		expect(emitChecked('f = (x: Rational) =>\n\tx ?\n\t\t[Fraction] => 0\n\t\t() => 1')).to.contain('instanceof _Fraction');
	});
});

describe('Emitter and/or kurzschließend', () => {
	it('and mit mehreren Argumenten wird zu &&', () => {
		expectEmitChecked(
			'x = true\ny = false\nz = true\nresult = and(x y z)',
			'const x = true;\nconst y = false;\nconst z = true;\nconst result = x && y && z;\nvar $$m0 = { x, y, z, result };',
		);
	});
	it('or mit mehreren Argumenten wird zu ||', () => {
		expectEmitChecked(
			'x = true\ny = false\nresult = or(x y)',
			'const x = true;\nconst y = false;\nconst result = x || y;\nvar $$m0 = { x, y, result };',
		);
	});
	it('verschachtelte Aufrufe werden geklammert', () => {
		expectEmitChecked(
			'x = true\ny = false\nresult = and(x or(y x))',
			'const x = true;\nconst y = false;\nconst result = x && (y || x);\nvar $$m0 = { x, y, result };',
		);
	});
	it('and mit Spread bleibt ein Funktionsaufruf', () => {
		const js = emitChecked('list = [true false]\nresult = and(...list)');
		expect(js).to.not.contain('&&');
	});
	it('and liefert weiterhin das richtige Ergebnis', () => {
		expect(runEmitted('x = true\ny = false\nresult = and(x y)', 'result')).to.equal(false);
	});
});

describe('Emitter equal und not als Operator', () => {
	it('equal wird zu ===', () => {
		expectEmitChecked(
			'x = 1\ny = 2\nresult = equal(x y)',
			'const x = 1;\nconst y = 2;\nconst result = x === y;\nvar $$m0 = { x, y, result };',
		);
	});
	it('not wird zu !', () => {
		expectEmitChecked(
			'x = true\nresult = not(x)',
			'const x = true;\nconst result = !x;\nvar $$m0 = { x, result };',
		);
	});
	it('not über equal wird zu !==', () => {
		expectEmitChecked(
			'x = 1\ny = 2\nresult = not(equal(x y))',
			'const x = 1;\nconst y = 2;\nconst result = x !== y;\nvar $$m0 = { x, y, result };',
		);
	});
	it('Präfixschreibweise wird zu !==', () => {
		expectEmitChecked(
			'x = 1\ny = 2\nresult = x.equal(y).not()',
			'const x = 1;\nconst y = 2;\nconst result = x !== y;\nvar $$m0 = { x, y, result };',
		);
	});
	it('ein Literal als Operand bleibt ungeklammert', () => {
		expectEmitChecked(
			'x = 1\nresult = x.equal(50)',
			'const x = 1;\nconst result = x === 50;\nvar $$m0 = { x, result };',
		);
	});
	it('ein weggelassenes Argument von equal ist undefined', () => {
		expectEmitChecked(
			'x = 1\nresult = x.equal()',
			'const x = 1;\nconst result = x === undefined;\nvar $$m0 = { x, result };',
		);
	});
	it('not über and klammert den Operanden', () => {
		expectEmitChecked(
			'x = true\ny = false\nresult = not(and(x y))',
			'const x = true;\nconst y = false;\nconst result = !(x && y);\nvar $$m0 = { x, y, result };',
		);
	});
	it('equal als Operand von and wird geklammert', () => {
		expectEmitChecked(
			'x = 1\ny = 2\nresult = and(equal(x y) not(equal(y x)))',
			'const x = 1;\nconst y = 2;\nconst result = (x === y) && (y !== x);\nvar $$m0 = { x, y, result };',
		);
	});
	it('equal mit Spread bleibt ein Funktionsaufruf', () => {
		const js = emitChecked('list = [1 2]\nresult = equal(...list)');
		expect(js).to.not.contain('===');
	});
	it('ein Vergleich mit einem Text reicht als Beleg für ===, auch wenn die andere Seite offen ist', () => {
		expect(emitChecked('f = (x: Any) => equal(x §a§)')).to.contain('x === `a`');
	});
	it('mit einem Float, einem Boolean und Empty wird equal zu ===', () => {
		expect(emitChecked('f = (x: Any y: Or([] Boolean Float)) => equal(x y)')).to.contain('x === y');
	});
	// Der Aufruf kostet in heißen Schleifen, und meist entscheidet schon die Vorprüfung.
	it('mit offenem Typ kommt vor dem Aufruf eine Vorprüfung', () => {
		expect(emitChecked('f = (x y) => equal(x y)')).to.contain(`return x === y || typeof x === 'object' && equal(x, y)`);
		expect(emitChecked('f = (x: Rational y: Rational) => equal(x y)')).to.contain(`x === y || typeof x === 'object' && equal(x, y)`);
	});
	it('verneint steht die Vorprüfung in Klammern', () => {
		expect(emitChecked('f = (x: List(Integer) y: List(Integer)) => not(equal(x y))'))
			.to.contain(`!(x === y || typeof x === 'object' && equal(x, y))`);
	});
	it('als Operand von and steht die Vorprüfung in Klammern', () => {
		expect(emitChecked('f = (x y) => and(equal(x y) equal(y x))'))
			.to.contain(`(x === y || typeof x === 'object' && equal(x, y)) && (y === x || typeof y === 'object' && equal(y, x))`);
	});
	it('ein Feldzugriff wird für die Vorprüfung wiederholt', () => {
		expect(emitChecked('f = (x: [a: [Integer]] y: [Integer]) => equal(x/a y)'))
			.to.contain(`x?.['a'] === y || typeof x?.['a'] === 'object' && equal(x?.['a'], y)`);
	});
	it('ein Aufruf als Operand läuft nur einmal', () => {
		const js = emitChecked('g = (a: Integer) => [a]\nf = (x: [Integer] y: Integer) => equal(x g(y))');
		expect(js).to.contain('equal(\n');
		expect(js.split('g(y)').length).to.equal(2);
	});
	it('equal vergleicht Kollektionen und Brüche nach Wert', () => {
		expect(runEmitted(`x = [1 2]
y = [1 2]
result = [equal(x y) equal(x [1 3]) not(equal(x y)) equal(0.5 0.5) equal([a = x] [a = y])]`, 'result'))
			.to.deep.equal([true, false, false, true, true]);
	});
	it('equal und not liefern weiterhin das richtige Ergebnis', () => {
		expect(runEmitted('x = 1\ny = 2\nresult = [equal(x x) equal(x y) not(equal(x y)) x.equal().not() not(true)]', 'result'))
			.to.deep.equal([true, false, true, true, false]);
	});
});

describe('Emitter Ausführung', () => {
	it('Kopf mit Grenze fängt keinen Text, dessen Inhalt jenseits der Grenze liegt', () => {
		const code = [
			'f = (x: Or(Text Integer)) =>',
			'\tx ?',
			'\t\t[GreaterInteger(1)] => 1',
			'\t2',
			'result = [f(§5§) f(0) f(5)]',
		].join('\n');
		expect(runEmitted(code, 'result')).to.deep.equal([2, 2, 1]);
	});
	it('mapDictionary bildet jeden Wert mit seinem Schlüssel ab', () => {
		const code = [
			'd = [a = 1 b = 2]',
			'result = d.mapDictionary((value key) => §§(key)§(value)§)',
		].join('\n');
		expect(runEmitted(code, 'result')).to.deep.equal({ a: 'a1', b: 'b2' });
	});
	it('mapDictionary über Empty liefert Empty', () => {
		const code = [
			'f = (d: Or([] Dictionary(Integer))) => d.mapDictionary((value) => value)',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('findField liefert den passenden Wert', () => {
		const code = [
			'd = [a = 1 b = 2 c = 3]',
			'result = d.findField((value key) => value.greaterInteger(2))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(3);
	});
	it('findField reicht den Schlüssel an das Prädikat', () => {
		const code = [
			'd = [a = 1 b = 2]',
			'result = d.findField((value key) => key.equal(§b§))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(2);
	});
	it('findField über Empty liefert Empty', () => {
		const code = [
			'f = (d: Or([] Dictionary(Integer))) => d.findField((value) => value.greaterInteger(1))',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('findKey liefert den Schlüssel des passenden Werts', () => {
		const code = [
			'd = [a = 1 b = 2 c = 3]',
			'result = d.findKey((value key) => value.equal(2))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal('b');
	});
	it('findKey ohne Treffer liefert Empty', () => {
		const code = [
			'd = [a = 1 b = 2]',
			'result = d.findKey((value key) => value.greaterInteger(5))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('findKey über Empty liefert Empty', () => {
		const code = [
			'f = (d: Or([] Dictionary(Integer))) => d.findKey((value) => value.greaterInteger(1))',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	// Die Selbstreferenz steht in einer Kollektion und ist damit produktiv, der Checker lässt sie
	// durch. Zur Laufzeit darf sie dann nicht vor der fertigen Definition ausgewertet werden.
	it('ein rekursiver Typ lässt sich laden', () => {
		expect(() => runEmitted('Node = [value: Integer children?: List(Node)]')).to.not.throw();
	});
	// Die Elemente von children werden gegen die Selbstreferenz geprüft, sie wird also aufgelöst.
	it('ein verschachtelter Wert besteht die Prüfung gegen einen rekursiven Typ', () => {
		const code = [
			'Node = [value: Integer children?: List(Node)]',
			'f = (node: Node) => node/value',
			'result = f([value = 1 children = [[value = 2 children = [[value = 3]]]]])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(1);
	});
	// Der Aufruf Tree(T) im eigenen Rumpf darf erst beim Prüfen ausgewertet werden, sonst ruft
	// jeder Aufruf von Tree sofort den nächsten auf.
	it('ein verschachtelter Wert besteht die Prüfung gegen eine rekursive Typfunktion', () => {
		const code = [
			'Tree = (T: Type) => [value: T children?: List(Tree(T))]',
			'f = (tree: Tree(Integer)) => tree/value',
			'result = f([value = 1 children = [[value = 2 children = [[value = 3]]]]])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(1);
	});
	// Ein Datentupel ist geschlossen: [Integer] als Typ trifft
	// nur ein Array mit genau einem Element.
	it('ein Tupeltyp als Kopf trifft kein längeres Array', () => {
		const code = [
			'f = (x: Any) =>',
			'	x ?',
			'		[[Integer]] => 1',
			'	2',
			'result = f([1 2])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(2);
	});
	it('ein Tupeltyp als Kopf trifft ein Array mit genau so vielen Elementen', () => {
		const code = [
			'f = (x: Any) =>',
			'	x ?',
			'		[[Integer]] => 1',
			'	2',
			'result = f([1])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(1);
	});
	// Ein Kopf ist dagegen eine Parameterliste: Er prüft die Positionen, die er nennt, und lässt
	// weitere Operanden zu.
	it('ein Kopf mit weniger Positionen als Operanden trifft', () => {
		const code = [
			'f = (a: Any b: Any) =>',
			'	(a b) ?',
			'		[Integer] => 1',
			'	2',
			'result = f(1 §x§)',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(1);
	});
	it('ein Kopf mit weniger Positionen als Operanden prüft die genannte Position', () => {
		const code = [
			'f = (a: Any b: Any) =>',
			'	(a b) ?',
			'		[Integer] => 1',
			'	2',
			'result = f(§x§ 1)',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(2);
	});
});

describe('Emitter Anweisungen ohne Zuweisung', () => {
	// JS setzt kein Semikolon automatisch vor einer Zeile, die mit (, [ oder ` beginnt. Ohne
	// Trennzeichen würde das Ergebnis der Zeile davor aufgerufen, indiziert oder als Tag benutzt.
	it('Aufruf gefolgt von map im Funktionsrumpf', () => {
		const code = [
			'g = (x: Integer) => x',
			'f = () =>',
			'	g(1)',
			'	[1 2].map((value) => value)',
			'	3',
			'result = f()',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(3);
	});
	it('Definition gefolgt von map im Funktionsrumpf', () => {
		const code = [
			'f = () =>',
			'	x = 1',
			'	[1 2].map((value) => value)',
			'	x',
			'result = f()',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(1);
	});
	it('Aufruf gefolgt von Text im Funktionsrumpf', () => {
		const code = [
			'g = (x: Integer) => x',
			'f = () =>',
			'	g(1)',
			'	§a§',
			'	3',
			'result = f()',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(3);
	});
	it('Aufruf gefolgt von map auf oberster Ebene', () => {
		const code = [
			'g = (x: Integer) => x',
			'g(1)',
			'[1 2].map((value) => value)',
			'result = 3',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(3);
	});
});

describe('Emitter Branching als Anweisung und _', () => {
	it('ein Treffer beendet die Funktion, sonst läuft der Rest', () => {
		const code = [
			'f = (x: Integer) =>',
			'\tx ?',
			'\t\t[0] => §null§',
			'\tsuffix = §!§',
			'\t§sonst§(suffix)§',
			'result = [f(0) f(1)]',
		].join('\n');
		expect(runEmitted(code, 'result')).to.deep.equal(['null', 'sonst!']);
	});
	it('mehrere Branchings nacheinander', () => {
		const code = [
			'f = (x: Integer) =>',
			'\tx ?',
			'\t\t[0] => §null§',
			'\tx ?',
			'\t\t[1] => §eins§',
			'\t§viele§',
			'result = [f(0) f(1) f(2)]',
		].join('\n');
		expect(runEmitted(code, 'result')).to.deep.equal(['null', 'eins', 'viele']);
	});
	it('ein Treffer im Callback beendet nur den Callback', () => {
		const code = [
			'result = [1 2 3].map(',
			'\t(value) =>',
			'\t\tvalue ?',
			'\t\t\t[2] => 0',
			'\t\tvalue',
			')',
		].join('\n');
		expect(runEmitted(code, 'result')).to.deep.equal([1, 0, 3]);
	});
	it('_ = … ? beendet die Funktion nicht', () => {
		const code = [
			'f = (x: Integer) =>',
			'\t_ = x ?',
			'\t\t[0] => 1',
			'\t\t() => 2',
			'\t3',
			'result = [f(0) f(1)]',
		].join('\n');
		expect(runEmitted(code, 'result')).to.deep.equal([3, 3]);
	});
	it('mehrere Parameter _', () => {
		const code = [
			'f = (_ _ c: Integer) => c',
			'result = f(1 2 3)',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(3);
	});
	it('_ im Destructuring überspringt eine Position', () => {
		const code = [
			'f = () =>',
			'\t(_ b) = [1 2]',
			'\tb',
			'result = f()',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(2);
	});
	it('_ als Parameter eines Callbacks', () => {
		const code = 'result = [5 6].map((_ index) => index)';
		expect(runEmitted(code, 'result')).to.deep.equal([1, 2]);
	});
});

describe('Emitter Tail-Call-Optimierung', () => {
	it('ein Selbstaufruf in Tail-Position wird zur Schleife', () => {
		expectBranchingEmit(`f = (n: Integer sum: Integer) =>
	n ?
		[0] => sum
	f(subtract(n 1) add(sum n))`, `
		while (true) {
			if (n === 0) {
				return sum
			}
			;[n, sum] = [_subtractInteger(n, 1), _addInteger(sum, n)];
			continue;
		}`);
	});
	it('die Rekursion überläuft den Stack nicht', () => {
		const code = [
			'f = (n: Integer sum: Integer) =>',
			'\tn ?',
			'\t\t[0] => sum',
			'\tf(subtract(n 1) add(sum n))',
			'result = f(200000 0)',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(20000100000);
	});
	it('ein einzelner Parameter wird ohne Array zugewiesen', () => {
		const code = [
			'f = (n: Integer) =>',
			'\tn ?',
			'\t\t[0] => 0',
			'\tf(subtract(n 1))',
			'result = f(200000)',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(0);
	});
	it('ein Aufruf außerhalb der Tail-Position bleibt Rekursion', () => {
		expect(emitCheckedFunctionBody(`f = (n: Integer) =>
	n ?
		[0] => 0
	add(1 f(subtract(n 1)))`)).to.not.contain('while');
	});
	// Eine Closure sähe sonst die Parameter der Folgeiterationen
	it('eine Closure im Rumpf verhindert die Schleife', () => {
		expect(emitCheckedFunctionBody(`f = (n: Integer g: Any) =>
	n ?
		[0] => g
	f(subtract(n 1) () => n)`)).to.not.contain('while');
	});
});

// Ein Kopf aus einem Listenliteral ist eine Parameterliste ohne Namen (der Checker gibt ihm den Typ
// parameters): Der Emitter schreibt ihn als Positionen unter head. Ein Typ-Kopf beschreibt dagegen
// die ganze Argumentkollektion und bleibt unter type, auch wenn er ein Tupeltyp ist: Ein Alias
// auf ein Tupel ist zur Laufzeit ein Array wie das Listenliteral.
describe('Emitter: Kopf aus Positionen', () => {
	it('Listenliteral als Kopf steht unter head', () => {
		const js = emitChecked('f = [Integer] => 1');
		expect(js).to.contain('head: [Integer]');
		expect(js).not.to.contain('type: [Integer]');
	});
	it('Listenliteral als Kopf eines Branch-Arms steht unter head', () => {
		const js = emitChecked(`f = (a: Any b: Any) =>
	(a b) ?
		[Integer] => 1
	2`);
		expect(js).to.contain('head: [Integer]');
	});
	it('Alias auf ein Tupel als Kopf bleibt ein Typ-Kopf', () => {
		const js = emitChecked(`Pair = [Integer Integer]
f = Pair => 1`);
		expect(js).to.contain('type: Pair');
		expect(js).not.to.contain('head:');
	});
	it('Any als Kopf bleibt ein Typ-Kopf', () => {
		const js = emitChecked('f = Any => 1');
		expect(js).to.contain('type: Any');
		expect(js).not.to.contain('head:');
	});
});

describe('Emitter: params nur, wo die Laufzeit sie liest', () => {
	const emitUnchecked = (code: string): string => {
		const parsed = parseCode(code, 'dummy.jul');
		return syntaxTreeToJs(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule);
	};

	it('Funktionsliteral ohne Typen ist ein nacktes Arrow', () => {
		expect(emitUnchecked('f = (x) => x')).not.to.contain('_createFunction');
	});
	it('verschachtelter Callback ohne Typen ist ein nacktes Arrow', () => {
		const js = emitUnchecked(`f = (x) =>
	map(x (value) => value)`);
		expect(js).not.to.contain('_createFunction');
		expect(js).not.to.contain('singleNames');
	});
	it('Parametertyp: die Parameterliste bleibt', () => {
		const js = emitUnchecked('f = (x: Integer) => x');
		expect(js).to.contain('_createFunction');
		expect(js).to.contain('type: Integer');
	});
	it('verschachtelter Callback mit Parametertyp behält die Parameterliste', () => {
		const js = emitUnchecked(`f = (x) =>
	map(x (value: Integer) => value)`);
		expect(js).to.contain('_createFunction');
		expect(js).to.contain('type: Integer');
	});
	it('Typ-Kopf: die Parameterliste bleibt', () => {
		expect(emitUnchecked('Any => []')).to.contain('{type: Any}');
	});
	it('Typ eines Rest-Parameters: die Parameterliste bleibt', () => {
		const js = emitUnchecked('f = (...rest: List(Integer)) => rest');
		expect(js).to.contain('_createFunction');
	});
	it('Branch in _branch behält die Parameterliste auch ohne Typen', () => {
		const js = emitUnchecked(`_ = 4 ?
	(a) => log(a)
	(b) => log(b)`);
		expect(js.match(/_createFunction/g)).to.have.length(2);
	});
	it('constant folding emittiert weiter mit _createFunction', () => {
		const parsed = parseCode('f = (x) => x', 'dummy.jul');
		const literal = (parsed.syntax.expressions![0] as ParseSingleDefinition).value as ParseFunctionLiteral;
		expect(functionLiteralToEvaluableJs(getFileCheckResult(parsed), literal)).to.contain('_createFunction');
	});
});

describe('Emitter exists als Schleife', () => {
	const listOf3 = 'values = [1 2 3]';
	it('ein Treffer liefert true', () => {
		expect(runEmitted(`${listOf3}\nresult = exists(values (value) => equal(value 2))`, 'result')).to.equal(true);
	});
	it('kein Treffer liefert false', () => {
		expect(runEmitted(`${listOf3}\nresult = exists(values (value) => equal(value 9))`, 'result')).to.equal(false);
	});
	it('Empty liefert false', () => {
		const code = [
			'f = (values: Or([] List(Integer))) => values.exists((value) => true)',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(false);
	});
	it('die Schreibweise mit Präfix wird ebenfalls zur Schleife', () => {
		const code = `${listOf3}\nresult = values.exists((value) => equal(value 3))`;
		expect(emitChecked(code)).to.contain('_listValues');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('der Index ist 1-basiert und wird nur mit zweitem Parameter gebildet', () => {
		const withIndex = `${listOf3}\nresult = exists(values (value index) => equal(index 3))`;
		expect(emitChecked(withIndex)).to.contain('(_listIndex + 1)');
		expect(runEmitted(withIndex, 'result')).to.equal(true);
		const withoutIndex = `${listOf3}\nresult = exists(values (value) => equal(value 3))`;
		expect(emitChecked(withoutIndex)).to.not.contain('BigInt');
	});
	it('der Rumpf darf mehrere Anweisungen haben', () => {
		const code = [
			listOf3,
			'result = exists(',
			'	values',
			'	(value) =>',
			'		doubled = add(value value)',
			'		equal(doubled 6)',
			')',
		].join('\n');
		expect(emitChecked(code)).to.contain('_listValues');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('der Callback sieht Werte der Umgebung', () => {
		const code = [
			'f = (values: List(Integer) limit: Integer) => values.exists((value) => greaterInteger(value limit))',
			'result = and(f([1 2 3] 2) not(f([1 2 3] 3)))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('verschachtelte exists', () => {
		const code = [
			'hasFour = (values: List(Integer)) => exists(values (value) => equal(value 4))',
			'result = exists([[1 2] [3 4]] (value) => hasFour(value))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('als Rückgabewert einer Funktion steht die Schleife ohne IIFE im Rumpf', () => {
		const code = [
			'contains = (values: Or([] List(Integer)) element: Integer) => values.exists((value) => equal(value element))',
			'result = and(contains([1 2 3] 3) not(contains([1 2 3] 9)) not(contains([] 1)))',
		].join('\n');
		const js = emitChecked(code);
		expect(js).to.contain('_listValues');
		expect(js).to.not.contain('(() =>');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('als Rückgabewert: aggregate, filter und map in Armen einer Verzweigung', () => {
		const code = [
			'f = (values: List(Integer) mode: Integer) =>',
			'	mode ?',
			'		[1] => values.aggregate(Integer 0 (accumulator value) => add(accumulator value))',
			'		[2] => values.filter((value) => greaterInteger(value 1)).length()',
			'		() => values.map((value) => add(value 1)).length()',
			'result = and(equal(f([1 2 3] 1) 6) equal(f([1 2 3] 2) 2) equal(f([1 2 3] 3) 3))',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('als Definition in einem Rumpf steht die Schleife ohne IIFE in einem benannten Block', () => {
		const code = [
			'f = (values: Or([] List(Integer)) element: Integer) =>',
			'	found = values.exists((value) => equal(value element))',
			'	found ?',
			'		[true] => 1',
			'	0',
			'result = and(equal(f([1 2 3] 2) 1) equal(f([1 2 3] 9) 0) equal(f([] 1) 0))',
		].join('\n');
		const js = emitChecked(code);
		expect(js).to.contain('let found;');
		expect(js).to.contain('break _list');
		expect(js).to.not.contain('(() =>');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('als Definition: verschachtelte Definitionen im Callback bekommen eigene Labels', () => {
		const code = [
			'f = (rows: List(List(Integer))) =>',
			'	sums = rows.map(',
			'		(row = value) =>',
			'			total = row.aggregate(Integer 0 (accumulator value) => add(accumulator value))',
			'			hasTwo = row.exists((value) => equal(value 2))',
			'			hasTwo ?',
			'				[true] => add(total 100)',
			'			total',
			'	)',
			'	sums.aggregate(Integer 0 (accumulator value) => add(accumulator value))',
			'result = f([[1 2] [3 4]])',
		].join('\n');
		const js = emitChecked(code);
		// Die Arme der Verzweigung im Ausdruck bleiben IIFEs, nur Listenschleifen nicht mehr
		expect(js).to.not.match(/\(\(\) => \{\s*const _listValues/);
		expect(runEmitted(code, 'result')).to.equal(110);
	});
	it('auf oberster Ebene bleibt die Definition eine IIFE', () => {
		const code = `${listOf3}\nresult = values.exists((value) => equal(value 3))`;
		expect(emitChecked(code)).to.contain('(result$exists1 = () =>');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('ein Callback als Wert bleibt ein Funktionsaufruf', () => {
		const code = `${listOf3}\nisTwo = (value) => equal(value 2)\nresult = exists(values isTwo)`;
		const js = emitChecked(code);
		expect(js).to.not.contain('_listValues');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('ein Callback mit Typ-Guard bleibt ein Funktionsaufruf', () => {
		const code = `${listOf3}\nresult = exists(values (value: Integer) => equal(value 2))`;
		expect(emitChecked(code)).to.not.contain('_listValues');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
});

describe('Emitter filter, map und filterMap als Schleife', () => {
	const listOf3 = 'values = [1 2 3]';
	const expectLoop = (code: string) => {
		expect(emitChecked(code)).to.contain('_listValues');
	};
	it('filter behält die passenden Elemente', () => {
		const code = `${listOf3}\nresult = filter(values (value) => greaterInteger(value 1))`;
		expectLoop(code);
		expect(runEmitted(code, 'result')).to.deep.equal([2, 3]);
	});
	it('filter ohne Treffer liefert Empty', () => {
		const code = `${listOf3}\nresult = filter(values (value) => greaterInteger(value 9))`;
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('filter über Empty liefert Empty', () => {
		const code = [
			'f = (values: Or([] List(Integer))) => values.filter((value) => true)',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('filter reicht den 1-basierten Index', () => {
		const code = `${listOf3}\nresult = filter(values (value index) => greaterInteger(index 1))`;
		expectLoop(code);
		expect(runEmitted(code, 'result')).to.deep.equal([2, 3]);
	});
	it('map bildet jedes Element ab', () => {
		const code = `${listOf3}\nresult = values.map((value) => add(value 10))`;
		expectLoop(code);
		expect(runEmitted(code, 'result')).to.deep.equal([11, 12, 13]);
	});
	it('map reicht den 1-basierten Index', () => {
		const code = `${listOf3}\nresult = map(values (value index) => add(value index))`;
		expect(runEmitted(code, 'result')).to.deep.equal([2, 4, 6]);
	});
	it('map über Empty liefert Empty', () => {
		const code = [
			'f = (values: Or([] List(Integer))) => values.map((value) => value)',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('filterMap lässt Empty-Ergebnisse weg', () => {
		const code = [
			'f = (values: List(Or([] Integer))) => filterMap(values (value) => value)',
			'result = f([[] 5 [] 7])',
		].join('\n');
		expect(emitChecked(code)).to.contain('_listValues');
		expect(runEmitted(code, 'result')).to.deep.equal([5, 7]);
	});
	it('ein Callback als Wert bleibt ein Funktionsaufruf', () => {
		const code = `${listOf3}\ninc = (value) => add(value 1)\nresult = map(values inc)`;
		expect(emitChecked(code)).to.not.contain('_listValues');
		expect(runEmitted(code, 'result')).to.deep.equal([2, 3, 4]);
	});
	it('verkettete Aufrufe bleiben richtig geordnet', () => {
		const code = `${listOf3}\nresult = values.filter((value) => greaterInteger(value 1)).map((value) => add(value 10))`;
		expect(runEmitted(code, 'result')).to.deep.equal([12, 13]);
	});
});

describe('Emitter all, findFirst und aggregate als Schleife', () => {
	const listOf3 = 'values = [1 2 3]';
	const expectLoop = (code: string) => {
		expect(emitChecked(code)).to.contain('_listValues');
	};
	it('all ist true, wenn jedes Element passt', () => {
		const code = `${listOf3}\nresult = all(values (value) => greaterInteger(value 0))`;
		expectLoop(code);
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('all ist false, sobald ein Element nicht passt', () => {
		const code = `${listOf3}\nresult = all(values (value) => greaterInteger(value 1))`;
		expect(runEmitted(code, 'result')).to.equal(false);
	});
	it('all über Empty ist true', () => {
		const code = [
			'f = (values: Or([] List(Integer))) => values.all((value) => false)',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('all reicht den 1-basierten Index', () => {
		const code = `${listOf3}\nresult = all(values (value index) => equal(value index))`;
		expect(runEmitted(code, 'result')).to.equal(true);
	});
	it('findFirst liefert das erste passende Element', () => {
		const code = `${listOf3}\nresult = findFirst(values (value) => greaterInteger(value 1))`;
		expectLoop(code);
		expect(runEmitted(code, 'result')).to.equal(2);
	});
	it('findFirst ohne Treffer liefert Empty', () => {
		const code = `${listOf3}\nresult = findFirst(values (value) => greaterInteger(value 9))`;
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('findFirst über Empty liefert Empty', () => {
		const code = [
			'f = (values: Or([] List(Integer))) => values.findFirst((value) => true)',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(undefined);
	});
	it('aggregate summiert mit Startwert', () => {
		const code = `${listOf3}\nresult = values.aggregate(Integer 10 (accumulator value) => add(accumulator value))`;
		expectLoop(code);
		expect(runEmitted(code, 'result')).to.equal(16);
	});
	it('aggregate reicht den 1-basierten Index', () => {
		const code = `${listOf3}\nresult = aggregate(values Integer 0 (accumulator value index) => add(accumulator index))`;
		expect(runEmitted(code, 'result')).to.equal(6);
	});
	it('aggregate über Empty liefert den Startwert', () => {
		const code = [
			'f = (values: Or([] List(Integer))) => values.aggregate(Integer 7 (accumulator value) => add(accumulator value))',
			'result = f([])',
		].join('\n');
		expect(runEmitted(code, 'result')).to.equal(7);
	});
	it('aggregate mit einem Parameter sieht nur den Akkumulator', () => {
		const code = `${listOf3}\nresult = values.aggregate(Integer 0 (accumulator) => add(accumulator 2))`;
		expect(runEmitted(code, 'result')).to.equal(6);
	});
	it('aggregate mit Callback als Wert bleibt ein Funktionsaufruf', () => {
		const code = `${listOf3}\nsum = (accumulator value) => add(accumulator value)\nresult = values.aggregate(Rational 0 sum)`;
		expect(emitChecked(code)).to.not.contain('_listValues');
		expect(runEmitted(code, 'result')).to.equal(6);
	});
});

/** Der Rumpf von f, und f ausgeführt mit den Argumenten aus callJs */
const expectBodyAndResult = reportAtCaller((code: string, bodyJs: string, callJs: string, result: unknown) => {
	expect(emitCheckedFunctionBody(code)).to.equal(bodyJs);
	expect(runEmitted(`${code}\nresult = ${callJs}`, 'result')).to.deep.equal(result);
});

describe('Emitter Ausgänge: Rumpf, branching und Listenschleife verschachtelt ohne IIFE', () => {
	// Die innere Schleife gibt ihr Ergebnis über eine Hilfsvariable an den step der äußeren: Ihr continue und ihr
	// _listResult kämen der äußeren sonst in die Quere.
	it('Listenschleife als Ergebnis eines Callbacks', () => {
		expectBodyAndResult(`f = (rows: List(List(Integer))) =>
	rows.map(
		(row = value) =>
			row.filter((value) => greaterInteger(value 1))
	)`, `
		const _listValues = rows;
		if (!_listValues) {
			return undefined;
		}
		const _listResult = [];
		for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
			const row = _listValues[_listIndex];
			let _listOut0;
			_list0: {
				const _listValues = row;
				if (!_listValues) {
					_listOut0 = undefined;
					break _list0;
				}
				const _listResult = [];
				for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
					const value = _listValues[_listIndex];
					if (greaterInteger(
						value,
						1,
					)) {
						_listResult.push(_listValues[_listIndex]);
					}
				}
				_listOut0 = _listResult.length ? _listResult : undefined;
			}
			_listResult.push(_listOut0);
		}
		return _listResult.length ? _listResult : undefined;`, 'f([[1 2 3] [1]])', [[2, 3], undefined]);
	});
	it('Listenschleife in einem Arm einer Definition', () => {
		expectBodyAndResult(`f = (values: Or([] List(Integer))) =>
	sum = values ?
		[Empty] => 0
		(list: List(Integer)) => list.aggregate(Integer 0 (accumulator value) => add(accumulator value))
	sum.add(1)`, `
		let sum;
		_branching0: {
			if (values === undefined) {
				sum = 0;
				break _branching0;
			}
			const list = values;
			const _listValues = list;
			let _listAccumulator = 0;
			if (!_listValues) {
				sum = _listAccumulator;
				break _branching0;
			}
			for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
				const accumulator = _listAccumulator;
				const value = _listValues[_listIndex];
				_listAccumulator = _addInteger(accumulator, value);
			}
			sum = _listAccumulator;
		}
		return _addInteger(sum, 1)`, 'f([1 2 3])', 7);
	});
	it('Listenschleife in einem Arm eines Callback-Ergebnisses', () => {
		expectBodyAndResult(`f = (rows: List(Or([] List(Integer)))) =>
	rows.map(
		(row = value) =>
			row ?
				[Empty] => false
				(list: List(Integer)) => list.exists((value) => equal(value 2))
	)`, `
		const _listValues = rows;
		if (!_listValues) {
			return undefined;
		}
		const _listResult = [];
		for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
			const row = _listValues[_listIndex];
			if (row === undefined) {
				_listResult.push(false);
				continue;
			}
			const list = row;
			let _listOut0;
			_list0: {
				const _listValues = list;
				if (!_listValues) {
					_listOut0 = false;
					break _list0;
				}
				for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
					const value = _listValues[_listIndex];
					if (value === 2) {
						_listOut0 = true;
						break _list0;
					}
				}
				_listOut0 = false;
			}
			_listResult.push(_listOut0);
		}
		return _listResult.length ? _listResult : undefined;`, 'f([[1 2] [] [3]])', [true, false, false]);
	});
	it('Definition als letzter Ausdruck eines Callbacks', () => {
		expectBodyAndResult(`f = (values: List(Integer)) =>
	values.map(
		(value) =>
			doubled = value.add(value)
	)`, `
		const _listValues = values;
		if (!_listValues) {
			return undefined;
		}
		const _listResult = [];
		for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
			const value = _listValues[_listIndex];
			const doubled = _addInteger(value, value);
			_listResult.push(doubled);
		}
		return _listResult.length ? _listResult : undefined;`, 'f([1 2])', [2, 4]);
	});
});

describe('Emitter untypisiertes JSON', () => {
	function evaluateModule(js: string): unknown {
		return new Function('_Fraction', `${js}\nreturn $$m0;`)(runtime._Fraction);
	}

	// Der Baum ist die Referenz: die untypisierte Datei muss zur Laufzeit dieselben Werte liefern.
	const expectSameValue = reportAtCaller((json: string) => {
		const parsed = parseCode(json, 'data.json');
		const fromTree = syntaxTreeToJs(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule, 'data.json');
		const untyped = parseCode(json, 'data.json', true);
		expect(untyped.syntax.expressions).to.equal(undefined);
		const direct = jsonValueToJs(untyped.jsonValue, '$$m0').js;
		expect(evaluateModule(direct)).to.deep.equal(evaluateModule(fromTree));
	});

	it('Integer', () => {
		expectSameValue('5');
	});
	it('großer Integer bleibt exakt', () => {
		expectSameValue('[12345678901234567890]');
	});
	it('Bruch und Exponent', () => {
		expectSameValue('[0.1, 1.50, 1e3, -2.5e-2]');
	});
	it('nur ein Bruch braucht die Runtime', () => {
		const getRuntimeNames = (json: string) => jsonValueToJs(parseCode(json, 'data.json', true).jsonValue, '$$m0').runtimeNames;
		expect(getRuntimeNames('{"a": [0.1, 0.2]}')).to.deep.equal(['_Fraction']);
		expect(getRuntimeNames('{"a": [1, "x"]}')).to.deep.equal([]);
	});
	it('Text mit Anführungszeichen, Umbruch, Backtick und Backslash', () => {
		expectSameValue(JSON.stringify(['a"b', 'x' + String.fromCharCode(10) + 'y', '`', String.fromCharCode(92)]));
	});
	it('Text mit Platzhalter-Syntax bleibt Text', () => {
		const text = '$' + '{x}';
		const untyped = parseCode(JSON.stringify([text]), 'data.json', true);
		expect(evaluateModule(jsonValueToJs(untyped.jsonValue, '$$m0').js)).to.deep.equal([text]);
	});
	it('true, false, null', () => {
		expectSameValue('[true, false, null]');
	});
	it('leere Liste und leeres Objekt', () => {
		expectSameValue('{"a": [], "b": {}, "c": [[]]}');
	});
	it('verschachtelt', () => {
		expectSameValue('{"a": {"b": [1, {"c": "d"}]}, "e": [true]}');
	});
	it('ungültiges JSON meldet weiter invalidJson', () => {
		const untyped = parseCode('[1,', 'data.json', true);
		expect(untyped.syntax.errors.map(error => error.code)).to.deep.equal([ErrorCode.invalidJson]);
	});
});

//#region Modul im Bundle

/**
 * Im Bundle steht jedes JUL-Modul in einem eigenen Block und legt seinen Wert in einer Bindung ab
 * (hier $$m1). Importierte Module sind über ihre Bindung erreichbar: JUL-Module als $$m2, fremde als
 * $$require(3).
 */
const testBundleModules: { [importedPath: string]: ImportedModule; } = {
	'./b.jul': { js: '$$m2', foreign: false, hasDefaultExport: false },
	'./data.json': { js: '$$m2', foreign: false, hasDefaultExport: true },
	'./util.ts': { js: '$$require(3)', foreign: true, hasDefaultExport: false },
	'./default.ts': { js: '$$require(3)', foreign: true, hasDefaultExport: true },
};

function emitBundled(code: string): { js: string; runtimeNames: string[]; mappings: SourceMapping[]; } {
	const parsed = parseCode(code, 'dummy.jul');
	return syntaxTreeToJsWithMappings(getFileCheckResult(parsed), parsed.syntax.expressions!, {
		moduleJs: '$$m1',
		getImportedModule: importedPath => testBundleModules[importedPath],
	}, 'dummy.jul');
}

const expectBundleEmit = reportAtCaller((code: string, result: string) => {
	expect(emitBundled(code).js).to.equal(result);
});

describe('Emitter Modul im Bundle', () => {
	it('Definitionen gehen als Objekt in die Bindung des Moduls', () => {
		expectBundleEmit('a = 1\nb = 2', 'const a = 1;\nconst b = 2;\nvar $$m1 = { a, b };');
	});
	it('Datei mit Wert legt den Wert ab', () => {
		expectBundleEmit('§x§', 'var $$m1 = `x`;');
	});
	it('leere Datei legt ein leeres Objekt ab', () => {
		expectBundleEmit('', 'var $$m1 = {};');
	});
	it('_ kommt nicht in die Bindung', () => {
		expectBundleEmit('a = 1\n_ = a', 'const a = 1;\na;\nvar $$m1 = { a };');
	});
	it('reservierter Name wird maskiert', () => {
		expectBundleEmit('class = 1', 'const _class = 1;\nvar $$m1 = { _class };');
	});
	it('ohne Import der Runtime', () => {
		const { js, runtimeNames } = emitBundled('a = log(1)');
		expect(js).to.equal('const a = log(1);\nvar $$m1 = { a };');
		expect(runtimeNames).to.deep.equal(['log']);
	});
	it('Source Map beginnt in der ersten Zeile', () => {
		const { mappings } = emitBundled('a = log(1)');
		expect(mappings[0]).to.deep.include({ generatedLine: 0, generatedColumn: 0, sourceLine: 0, sourceColumn: 0 });
	});
	it('Wertimport bindet das Modul', () => {
		expectBundleEmit('x = import(§./data.json§)', 'const x = $$m2;\nvar $$m1 = { x };');
	});
	it('Definitionsimport bindet das Modul', () => {
		expectBundleEmit('x = import(§./b.jul§)', 'const x = $$m2;\nvar $$m1 = { x };');
	});
	it('Destructuring-Import bindet die Felder', () => {
		expectBundleEmit('(a b) = import(§./b.jul§)\nc = [a b]', 'const a = $$m2.a;\nconst b = $$m2.b;\nconst c = [\n\ta,\n\tb,\n];\nvar $$m1 = { c };');
	});
	it('Destructuring-Import mit anderem Namen', () => {
		expectBundleEmit('(c = a) = import(§./b.jul§)\nd = c', 'const c = $$m2.a;\nconst d = c;\nvar $$m1 = { d };');
	});
	it('Wertimport aus fremdem Code bindet den default-Export', () => {
		expectBundleEmit('x = import(§./default.ts§)', 'const x = $$require(3).default;\nvar $$m1 = { x };');
	});
	it('Definitionsimport aus fremdem Code bindet das Modul', () => {
		expectBundleEmit('x = import(§./util.ts§)', 'const x = $$require(3);\nvar $$m1 = { x };');
	});
	it('Destructuring-Import aus fremdem Code', () => {
		expectBundleEmit('(count) = import(§./util.ts§)\nc = count', 'const count = $$require(3).count;\nconst c = count;\nvar $$m1 = { c };');
	});
	it('nicht geladene Datei wird undefined', () => {
		expectBundleEmit('(a) = import(§./fehlt.jul§)\nc = a', 'const a = undefined;\nconst c = a;\nvar $$m1 = { c };');
	});
	// Wie bei ES-Modulen: Importe werden vor dem übrigen Code der Datei ausgewertet.
	it('Importe stehen am Anfang', () => {
		expectBundleEmit('x = 1\n(a) = import(§./b.jul§)\ny = a', 'const a = $$m2.a;\nconst x = 1;\nconst y = a;\nvar $$m1 = { x, y };');
	});
	it('Wertdatei mit Import davor', () => {
		expectBundleEmit('(a) = import(§./b.jul§)\na', 'const a = $$m2.a;\nvar $$m1 = a;');
	});
	// Anonyme Funktionen auf oberster Ebene heißen $<Art><n>, ein $m1 könnte darauf treffen.
	it('Bindung ohne $$ am Anfang wird abgelehnt', () => {
		const parsed = parseCode('a = 1', 'dummy.jul');
		expect(() => syntaxTreeToJsWithMappings(getFileCheckResult(parsed), parsed.syntax.expressions!, {
			moduleJs: '$m1',
			getImportedModule: () => undefined,
		})).to.throw('must start with $$');
	});
	it('untypisiertes JSON', () => {
		expect(jsonValueToJs(5n, '$$m1').js).to.equal('var $$m1 = 5;');
	});
	// Gleiche Namen in zwei Modulen stoßen sich nicht, jedes Modul hat seinen Block.
	it('zwei Module im selben Scope', () => {
		const imported = emitBundled('x = 1\na = x').js.split('$$m1').join('$$m2');
		const importer = emitBundled('x = 2\n(a) = import(§./b.jul§)\nresult = [x a]').js;
		const run = new Function(`{\n${imported}\n}\n{\n${importer}\n}\nreturn $$m1.result;`);
		expect(run()).to.deep.equal([2, 1]);
	});
	it('Integer aus TypeScript wird an der Grenze umgewandelt', () => {
		const root = resolve('/emitter-bundle-test');
		const files = {
			[join(root, 'main.jul')]: '(count) = import(§./util.ts§)\nc = count()',
			[join(root, 'util.ts')]: 'export function count(): bigint { return 1n; }',
		};
		const documents: ParsedDocuments = {};
		loadFile(join(root, 'main.jul'), documents, createInMemoryHost(files));
		const { compiled } = emitToJs(documents[join(root, 'main.jul')]!, files[join(root, 'main.jul')]!, documents, {
			moduleJs: '$$m1',
			getModuleJs: filePath => filePath === join(root, 'util.ts') ? '$$require(2)' : undefined,
		});
		expect(compiled.split('\n')[0]).to.equal('const count = _fromTs($$require(2).count, ["f",[],null,"i"]);');
	});
	it('Record mit einem Integerfeld aus TypeScript wird an der Grenze umgewandelt', () => {
		const root = resolve('/emitter-bundle-test');
		const files = {
			[join(root, 'main.jul')]: '(load) = import(§./util.ts§)\nc = load()',
			[join(root, 'util.ts')]: 'export function load(): { name: string; size: bigint } { return { name: "a", size: 1n }; }',
		};
		const documents: ParsedDocuments = {};
		loadFile(join(root, 'main.jul'), documents, createInMemoryHost(files));
		const { compiled } = emitToJs(documents[join(root, 'main.jul')]!, files[join(root, 'main.jul')]!, documents, {
			moduleJs: '$$m1',
			getModuleJs: filePath => filePath === join(root, 'util.ts') ? '$$require(2)' : undefined,
		});
		expect(compiled.split('\n')[0]).to.equal('const load = _fromTs($$require(2).load, ["f",[],null,["d",{"size":"i"}]]);');
	});
	it('YAML legt den Wert in der Bindung ab', () => {
		const filePath = join(resolve('/emitter-bundle-test'), 'data.yaml');
		const code = 'a: 1\nb: text';
		const documents: ParsedDocuments = {};
		loadFile(filePath, documents, createInMemoryHost({ [filePath]: code }));
		const { compiled } = emitToJs(documents[filePath]!, code, documents, { moduleJs: '$$m1', getModuleJs: () => undefined });
		expect(compiled).to.equal('var $$m1 = {"a":1,"b":"text"};');
	});
});

//#endregion Modul im Bundle

//#region Fehler im Code

const errorRoot = resolve('/emitter-fehler-test');

/**
 * Lädt und emittiert main.jul wie der Testlauf, samt Importen über den Loader. Der Code ist
 * unvollständig oder hat Fehler, der Emitter muss trotzdem durchlaufen.
 */
function emitWithErrors(code: string, otherFiles: { [fileName: string]: string; } = {}, fileName = 'main.jul'): string {
	const filePath = join(errorRoot, fileName);
	const files = Object.fromEntries(Object.entries(otherFiles).map(([fileName, fileCode]) => [join(errorRoot, fileName), fileCode]));
	const documents: ParsedDocuments = {};
	loadFile(filePath, documents, createInMemoryHost({ ...files, [filePath]: code }));
	const document = documents[filePath]!;
	return emitToJs(document, code, documents, { moduleJs: '$$m0', getModuleJs: () => undefined }, { checkAssertions: true }).compiled;
}

/**
 * Der Emitter läuft durch und erzeugt syntaktisch gültiges JS, was es tut, ist offen.
 */
const expectValidJs = reportAtCaller((code: string, fileName?: string) => {
	const filePath = join(errorRoot, fileName ?? 'main.jul');
	const documents: ParsedDocuments = {};
	const parsed = loadFile(filePath, documents, createInMemoryHost({ [filePath]: code }), code);
	const errors = [...parsed.syntax.errors, ...parsed.checked?.errors ?? []];
	const withoutErrors = errors.every(error => errorInfos[error.code].severity !== 'error');
	expect(getEmittedJsProblem(parsed, code, documents, withoutErrors)).to.equal(undefined);
});

describe('Emitter mit Fehlern im Code', () => {
	it('Dereferenz ohne Feld', () => {
		expectValidJs('d = [a = 1]\nx = d/\nlog(x)');
	});
	it('Punkt ohne Funktion', () => {
		expectValidJs('x = 1.\nlog(x)');
	});
	it('assert ohne Bedingung', () => {
		expectValidJs('f = (a: Integer) =>\n\tassert(§m§)\n\ta\nlog(f(1))');
	});
	it('assume ohne Argumente', () => {
		expectValidJs('x = assume()\nlog(x)');
	});
	it('assume mit Spread', () => {
		expectValidJs('l = [1 Integer]\nx = assume(...l)\nlog(x)');
	});
	it('benannte Argumente mit Spread', () => {
		expectValidJs('f = (a: Integer) => a\nlog(f(a = 1 ...[b = 2]))');
	});
	it('Definition ohne Wert im Rumpf', () => {
		expectValidJs('f = (a: Integer) =>\n\tb = \n\ta\nlog(f(1))');
	});
	it('test ohne Callback', () => {
		expectValidJs('test(§a§)', 'main.test.jul');
	});
	it('import an nicht unterstützter Stelle wird undefined', () => {
		expect(emitWithErrors('log(import(§./a.jul§))')).to.equal('var $$m0 = log(undefined);');
	});
	it('import als Wert', () => {
		expect(emitWithErrors('x = import')).to.equal('const x = undefined;\nvar $$m0 = { x };');
	});
	it('Destructuring ohne Wert', () => {
		expect(emitWithErrors('(a b) = ')).to.equal('const a = undefined;\nconst b = undefined;\nvar $$m0 = {};');
	});
	it('Destructuring ohne Felder und Wert', () => {
		expectValidJs('() = ');
	});
	it('Destructuring als Ergebnis', () => {
		expectValidJs('f = (v: Any) =>\n\t(n) = v');
	});
	it('Destructuring als Ergebnis eines Zweigs', () => {
		expectValidJs('f = (v: Integer) =>\n\tv ?\n\t\t[1] =>\n\t\t\t(a) = [1]\n\t\t() => 3');
	});
	it('Argumente mit und ohne Namen gemischt', () => {
		expectValidJs('log(1 b = 2)');
	});
	it('Argumentliste aus Feldtypen', () => {
		expectValidJs('log(a: Integer)');
	});
	it('Funktionskopf, der kein Kopf ist', () => {
		expectValidJs('(a.)=>');
	});
	it('Datenliteral, das weder List noch Dictionary ist', () => {
		expectValidJs('x = [1 b = 2]');
	});
	it('Feld ohne gültigen Namen fällt weg', () => {
		expectValidJs('M=[\n\t(a:I:g]');
	});
	it('Feld eines Record-Typs ohne gültigen Namen fällt weg', () => {
		expectValidJs('f=(x:P i?');
	});
	it('Name doppelt definiert: die erste Definition bleibt', () => {
		expect(emitWithErrors('x = 1\nx = 2\nlog(x)')).to.equal('const x = 1;\nlog(x);\nvar $$m0 = { x };');
	});
	it('Name im Destructuring doppelt', () => {
		expectValidJs('(a a) = [1 2]');
	});
	it('Name im Destructuring schon definiert', () => {
		expectValidJs('a = 1\n(a b) = [1 2]\nlog(b)');
	});
	it('Parameter doppelt', () => {
		expectValidJs('f = (a a ...a) => a');
	});
	it('Name eines Parameters im Rumpf definiert', () => {
		expectValidJs('f = (a: Integer) =>\n\ta = 2\n\ta');
	});
	it('Name eines Parameters als Ergebnis definiert', () => {
		expectValidJs('f = (a: Integer) =>\n\ta = 2');
	});
	it('Name im Zweig doppelt definiert', () => {
		expectValidJs('f = (a: Integer) =>\n\ta ?\n\t\t[1] =>\n\t\t\tb = 1\n\t\t\tb = 2\n\t\t\tb\n\t\t() => 3');
	});
	it('branching unter einem schon definierten Namen', () => {
		expectValidJs('g = (a: Integer) =>\n\tx = 1\n\tx = a ?\n\t\t[1] => 2\n\t\t() => 3\n\tx');
	});
	it('Name des äußeren Scopes im Rest eines Rumpfs definiert', () => {
		expectValidJs('f = (a: Integer) =>\n\tb = 1\n\ta ?\n\t\t[1] => 3\n\tb = 2\n\tb');
	});
	it('Name des äußeren Scopes als Parameter des Auffangzweigs', () => {
		expectValidJs('f = (a: Integer) =>\n\tb = 1\n\ta ?\n\t\t[1] => 3\n\t\t(b) => b');
	});
	it('_ als Ergebnis liefert undefined', () => {
		expect(emitWithErrors('f = () =>\n\t_ = 1')).to.equal('const f = () => {\n\t\t1;\n\t\treturn undefined;\n\t};\nvar $$m0 = { f };');
	});
	it('Parameter eines inline erzeugten Callbacks doppelt', () => {
		expectValidJs('x = [1 2].map((a a) => a)');
	});
	it('Parameter eines inline erzeugten Callbacks im Rumpf definiert', () => {
		expectValidJs('x = [1 2].map(\n\t(a) =>\n\t\ta = 3\n\t\ta\n)');
	});
	it('Dictionary-Feld ohne Wert wird undefined', () => {
		expect(emitWithErrors('d = [a = ]\nlog(d)')).to.equal('const d = {\'a\': undefined};\nlog(d);\nvar $$m0 = { d };');
	});
	it('import ohne Pfad wird undefined', () => {
		expect(emitWithErrors('a = import()\nlog(a)')).to.equal('const a = undefined;\nlog(a);\nvar $$m0 = { a };');
	});
	it('Wertimport einer fehlenden Datei wird undefined', () => {
		expect(emitWithErrors('a = import(§./fehlt.jul§)\nlog(a)')).to.equal('const a = undefined;\nlog(a);\nvar $$m0 = { a };');
	});
	it('Destructuring-Import einer fehlenden Datei wird undefined', () => {
		expect(emitWithErrors('(a b) = import(§./fehlt.jul§)\nlog(a b)')).to.equal('const a = undefined;\nconst b = undefined;\nvar $$m0 = log(\n\ta,\n\tb,\n);');
	});
});

describe('Verzweigung ohne erreichbaren Zweig', () => {
	it('in einem Ausdruck', () => {
		expectValidJs('f = (x: And(Integer Text)) =>\n\ty = [\n\t\tx ?\n\t\t\t[1] => 1\n\t]\n\ty');
	});
	it('in einem unerreichbaren Zweig', () => {
		expectValidJs('f = (x: Integer) =>\n\tx ?\n\t\t() => 1\n\t\t() =>\n\t\t\ty = [\n\t\t\t\tx ?\n\t\t\t\t\t[1] => 1\n\t\t\t]\n\t\t\ty');
	});
	it('ohne Zweige', () => {
		expectValidJs('(\n\td=>\n\t\t(\n\t\t\t(cellChange )=>\n\t\t\t\t_=cellChange?\n\t\t\t\t\t()=>\n\t\t\t\t\t()=>[cellChange/e?\n\t\t)\n)');
	});
});

it('Namen anonymer Funktionen, deren Art auf eine Ziffer endet, bleiben eindeutig', () => {
	expectValidJs(`fn = (f: Any) => f\nfn1 = (f: Any) => f\nrun = () =>${'\n\tfn(() => 1)'.repeat(11)}\n\tfn1(() => 1)`);
});

describe('Record als Rumpf eines Arrows', () => {
	it('Bedingung eines assert', () => {
		expectValidJs('f = () =>\n\tassert([a = ])\n\t1');
	});
	it('Parametertyp mit früherem Parameter', () => {
		expectValidJs('f = (m: Integer x: [a: GreaterInteger(m)]) => x');
	});
});

describe('Record als Anweisung', () => {
	// Ein { am Anfang einer Anweisung ist in JS ein Block.
	it('im Rumpf', () => {
		expectValidJs('f = () =>\n\t[a = 1]\n\t2');
	});
	it('auf oberster Ebene', () => {
		expectValidJs('[a = 1]\nx = 2');
	});
	it('als Quelle eines Zugriffs', () => {
		expectValidJs('[a = 1]/a\nx = 2');
	});
	it('Record-Typ', () => {
		expectValidJs('[a: Integer]\nx = 2');
	});
	it('mit _ verworfen', () => {
		expectValidJs('_ = [a = 1]\nx = 2');
	});
});

//#endregion Fehler im Code

//#region Regex

/**
 * Emittiert nach dem Check, mit Typen, und liefert die Zeile der letzten Definition.
 */
function emitLastDefinition(code: string): string {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	const compiled = syntaxTreeToJs(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, 'dummy.jul');
	// Danach steht nur noch die Bindung des Moduls.
	return compiled.split('\n').at(-2)!;
}

const expectRegexEmit = reportAtCaller((code: string, lastDefinitionJs: string) => {
	expect(emitLastDefinition(code)).to.equal(lastDefinitionJs);
});

describe('Emitter regex', () => {
	it('ohne Interpolation ein Regex-Literal', () => {
		expectRegexEmit('p = regex§^(?<year>[0-9]{4})$§', 'const p = /^(?<year>[0-9]{4})$/u;');
	});
	it('ein Schrägstrich wird escaped', () => {
		expectRegexEmit('p = regex§a/b[/]§', 'const p = /a\\/b[\\/]/u;');
	});
	it('ein escapter Schrägstrich bleibt', () => {
		expectRegexEmit('p = regex§a\\/b§', 'const p = /a\\/b/u;');
	});
	it('ein leeres Pattern ist kein Kommentar', () => {
		expectRegexEmit('p = regex§§', 'const p = /(?:)/u;');
	});
	it('ein ungültiges Pattern wird new RegExp', () => {
		expectRegexEmit('p = regex§(a§', 'const p = new RegExp(\'(a\', \'u\');');
	});
	it('mit Interpolation setzt die Runtime das Pattern zusammen', () => {
		expectRegexEmit('inner = regex§x§\np = regex§^§(inner)+$§', 'const p = _createRegex([\'^\', \'+$\'], [inner]);');
	});
	it('mit unbekannten Gruppen ohne zu werfen', () => {
		expect(emitCheckedFunctionBody('f = (inner: Regex) => regex§^§(inner)$§'))
			.to.equal('\n\t\treturn _tryCreateRegex([\'^\', \'$\'], [inner])');
	});
	it('das erzeugte Literal matcht wie das Pattern', () => {
		const js = emitLastDefinition('p = regex§^a/(?<rest>.*)$§').replace('const p = ', 'return ').replace(/;$/, '');
		const pattern = new Function(js)() as RegExp;
		expect('a/bc'.match(pattern)?.groups).to.deep.equal({ rest: 'bc' });
	});
});

//#endregion Regex

//#region Builtin-Namen, die es auch in JS gibt

describe('Emitter Typnamen aus JS', () => {
	it('Date ist der Typ, nicht der Konstruktor aus JS', () => {
		expect(runEmitted('isDate = (x: Any) =>\n\tx ?\n\t\t[List(Date)] => true\n\tfalse\nresult = isDate([currentDate()])', 'result')).to.equal(true);
	});
	it('Regex als Typ eines Parameters', () => {
		expect(runEmitted('getOne = (x: Regex) => 1\nresult = getOne(regex§a§)', 'result')).to.equal(1);
	});
	it('ein Date nimmt nicht den Zweig für Dictionary', () => {
		expect(runEmitted('getKind = (x: Or(Date Dictionary(Any))) =>\n\tx ?\n\t\t[Dictionary(Any)] => §dictionary§\n\t§date§\nresult = getKind(currentDate())', 'result')).to.equal('date');
	});
});

//#endregion Builtin-Namen, die es auch in JS gibt

//#region Coverage

interface CoverageEmit {
	js: string;
	coverageIds: number[];
	/**
	 * Die Knoten-Ids aller Funktionsliterale im Baum, in Quelltextreihenfolge.
	 */
	literalIds: number[];
}

function emitForCoverage(code: string, coverage: boolean): CoverageEmit {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	const errors = parsed.checked!.errors.filter(error => errorInfos[error.code].severity === 'error');
	expect(errors.map(error => error.message)).to.deep.equal([]);
	const expressions = parsed.checked!.expressions!;
	const { js, coverageIds } = syntaxTreeToJsWithMappings(parsed.checkResult!, expressions, standaloneModule, 'dummy.jul', { coverage });
	const literalIds: number[] = [];
	const collect = (expression: PositionedExpression): undefined => {
		if (expression.type === 'functionLiteral') {
			literalIds.push(expression.id!);
		}
		return forEachChild(expression, collect);
	};
	expressions.forEach(collect);
	return { js, coverageIds, literalIds };
}

/**
 * Das JS mit Coverage, ohne Zähler, Zähler-Array und dessen Import.
 */
function withoutCoverage(js: string): string {
	return js
		.replaceAll(/\n\t*_coverageCounts\[\d+\]\+\+;/g, '')
		.replace(/^const _coverageCounts = .*\n/m, '');
}

/**
 * Bis auf die Zähler dasselbe JS wie ohne Coverage, also keine Entscheidung des Emitters gekippt, und
 * je emittiertem Funktionsliteral genau ein Zähler.
 */
const expectCoverageNeutral = reportAtCaller((code: string, counterCount: number) => {
	const withCoverage = emitForCoverage(code, true);
	expect(withoutCoverage(withCoverage.js)).to.equal(emitForCoverage(code, false).js);
	expect(withCoverage.js.match(/_coverageCounts\[\d+\]\+\+;/g) ?? []).to.have.length(counterCount);
	expect(new Set(withCoverage.coverageIds).size).to.equal(counterCount);
});

describe('Emitter Coverage', () => {
	it('ohne Option weder Zähler noch Import', () => {
		const { js, coverageIds } = emitForCoverage('f = (x: Integer) => x', false);
		expect(js).to.not.contain('_coverage');
		expect(coverageIds).to.deep.equal([]);
	});
	it('ein Funktionsliteral zählt als erste Anweisung im Rumpf', () => {
		const { js, literalIds } = emitForCoverage('f = (x: Integer) => x', true);
		expect(js).to.contain(`(x) => {\n\t\t_coverageCounts[${literalIds[0]}]++;\n\t\treturn x`);
	});
	it('das Zähler-Array kommt aus der Test-Runtime, unter dem Pfad der Datei', () => {
		const { js, literalIds } = emitForCoverage('f = (x: Integer) => x', true);
		expect(js).to.contain(`const _coverageCounts = _coverageCounters('dummy.jul', ${literalIds[0]! + 1});\n`);
	});
	it('eine Datei ohne Funktionsliterale legt das Array trotzdem an', () => {
		const { js } = emitForCoverage('x = 1', true);
		expect(js).to.contain(`const _coverageCounts = _coverageCounters('dummy.jul', 0);`);
	});
	it('Funktionsliteral bleibt bis auf den Zähler gleich', () => {
		expectCoverageNeutral('f = (x: Integer) => x\ng = () => f(1)', 2);
	});
	it('Arme als if-Blöcke bleiben bis auf die Zähler gleich', () => {
		expectCoverageNeutral(`f = (x: Or(Text List(Integer) [name: Text])) =>
	x ?
		[Text] => 1
		[List(Integer)] => 2
	3`, 4);
	});
	it('Arme als ?:-Kette bleiben bis auf die Zähler gleich', () => {
		expectCoverageNeutral(`f = (x: Or([] Text)) =>
	y = x ?
		[Empty] => 1
		() => 2
	y`, 3);
	});
	it('Arme über _branch bleiben bis auf die Zähler gleich', () => {
		expectCoverageNeutral(`f = (x: Or(Text [length: 3] [length: 4])) =>
	x ?
		[[length: 3]] => 1
	2`, 3);
	});
	it('Tail-Call bleibt bis auf die Zähler gleich', () => {
		expectCoverageNeutral(`f = (n: Integer sum: Integer) =>
	n ?
		[0] => sum
	f(subtract(n 1) add(sum n))`, 3);
	});
	it('Tail-Call zählt den Aufruf vor der Schleife, nicht jeden Durchlauf', () => {
		const { js, literalIds } = emitForCoverage(`f = (n: Integer sum: Integer) =>
	n ?
		[0] => sum
	f(subtract(n 1) add(sum n))`, true);
		expect(js).to.contain(`_coverageCounts[${literalIds[0]}]++;\n\t\twhile (true) {`);
	});
	it('Callback als Schleife bleibt bis auf den Zähler gleich', () => {
		expectCoverageNeutral('values = [1 2 3]\nresult = values.map((value) => add(value 10))', 1);
	});
	it('Callback als Schleife zählt je Durchlauf', () => {
		const { js, literalIds } = emitForCoverage('values = [1 2 3]\nresult = values.map((value) => add(value 10))', true);
		expect(js.indexOf(`_coverageCounts[${literalIds[0]}]++;`)).to.be.greaterThan(js.indexOf('for (let _listIndex'));
	});
	it('ein unerreichbarer Arm bekommt keinen Zähler', () => {
		const { coverageIds, literalIds } = emitForCoverage(`f = (x: Integer) =>
	x ?
		[1] => 1
		(t: Text) => 2
	3`, true);
		// f, die beiden Arme und der flache Rest nach dem Branching, der ebenfalls ein Arm ist
		expect(literalIds).to.have.length(4);
		expect(coverageIds).to.have.members([literalIds[0], literalIds[1], literalIds[3]]);
	});
	it('constant folding emittiert ohne Zähler', () => {
		const parsed = parseCode('f = (x: Integer) => x', 'dummy.jul');
		checkTypes(parsed, {});
		const literal = (parsed.checked!.expressions![0] as ParseSingleDefinition).value as ParseFunctionLiteral;
		expect(functionLiteralToEvaluableJs(getFileCheckResult(parsed), literal)).to.not.contain('_coverage');
	});
	it('mit Fehlern im Code entsteht gültiges JS', () => {
		const filePath = join(errorRoot, 'main.jul');
		const code = 'f = (a: Integer) =>\n\tb = \n\ta ?\n\t\t[1] => \n\ta\nlog(f(1))';
		const documents: ParsedDocuments = {};
		loadFile(filePath, documents, createInMemoryHost({ [filePath]: code }));
		const js = emitToJs(documents[filePath]!, code, documents, { moduleJs: '$$m0', getModuleJs: () => undefined }, { coverage: true }).compiled;
		const syntaxErrors = typescript.transpileModule(js, { reportDiagnostics: true }).diagnostics ?? [];
		expect(syntaxErrors.map(error => typescript.flattenDiagnosticMessageText(error.messageText, '\n'))).to.deep.equal([]);
		expect(js).to.contain('_coverageCounts[');
	});
});

//#endregion Coverage

//#region Namen anonymer Funktionen

const expectNamedBody = reportAtCaller((code: string, bodyJs: string) => {
	expect(emitCheckedFunctionBody(code)).to.equal(bodyJs);
});

describe('Emitter Namen anonymer Funktionen', () => {
	it('Callback heißt nach Definition und aufgerufener Funktion, gezählt je Art', () => {
		expectNamedBody(`g = (h: Any) => h
f = () =>
	log(g((a) => a) g((b) => b))`, `
		let f$g1, f$g2;
		return log(
			g((f$g1 = (a) => {
						return a
					})),
			g((f$g2 = (b) => {
						return b
					})),
		)`);
	});
	// In einem Funktionsrumpf wird das Argument einer ?-Kette in eine Hilfsvariable gezogen, das Ergebnis
	// ebenso: kein Arrow um das Argument, die Reihenfolge der Auswertung bleibt.
	it('das Argument einer ?-Kette wird vorgezogen statt in ein Arrow gelegt', () => {
		expectNamedBody(`g = (y: Or([] Text)) => y
f = (x: Or([] Text)) =>
	r = add(
		g(x) ?
			[Text] => 1
			() => 2
		0
	)
	r.add(1)`, `
		const _t0 = g(x);
		const _t1 = _t0 !== undefined
			? 1
			: 2;
		const r = ((_t1) + 0);
		return _addInteger(r, 1)`);
	});
	// Auf oberster Ebene wird nicht vorgezogen. Das Präfix-Argument wird vor der IIFE emittiert, läuft aber
	// in ihr. Läge die Deklaration außen, finge die IIFE die Variable ein.
	it('Listenschleife als IIFE deklariert die Namen ihres Präfix-Arguments', () => {
		const parsed = parseCode(`xs = [1 2]
r = log(xs.filter((value) => value.equal(1)).map((value) => [value]))`, 'dummy.jul');
		checkTypes(parsed, {});
		const compiled = syntaxTreeToJs(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, 'dummy.jul');
		expect(compiled).to.contain(`const r = log((r$map1 = () => {
			let r$filter1;
			const _listValues = (r$filter1 = () => {
			const _listValues = xs;`);
	});
	// Im Funktionsrumpf werden beide Listenschleifen nacheinander vor die Anweisung gezogen.
	it('verkettete Listenschleifen im Argument werden nacheinander vorgezogen', () => {
		expectNamedBody(`f = (xs: List(Integer)) =>
	log(xs.filter((value) => value.equal(1)).map((value) => [value]))`, `
		let _listOut0;
		_list0: {
			const _listValues = xs;
			if (!_listValues) {
				_listOut0 = undefined;
				break _list0;
			}
			const _listResult = [];
			for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
				const value = _listValues[_listIndex];
				if (value === 1) {
					_listResult.push(_listValues[_listIndex]);
				}
			}
			_listOut0 = _listResult.length ? _listResult : undefined;
		}
		let _listOut1;
		_list1: {
			const _listValues = _listOut0;
			if (!_listValues) {
				_listOut1 = undefined;
				break _list1;
			}
			const _listResult = [];
			for (let _listIndex = 0; _listIndex < _listValues.length; _listIndex++) {
				const value = _listValues[_listIndex];
				_listResult.push([value]);
			}
			_listOut1 = _listResult.length ? _listResult : undefined;
		}
		return log(_listOut1)`);
	});
	it('auf oberster Ebene steht die Deklaration am Anfang des Moduls', () => {
		const parsed = parseCode('x = log((a) => a)', 'dummy.jul');
		checkTypes(parsed, {});
		const compiled = syntaxTreeToJs(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, 'dummy.jul');
		expect(compiled).to.equal(`let x$log1;
const x = log((x$log1 = (a) => {
			return a
		}));
var $$m0 = { x };`);
	});
});

//#endregion Namen anonymer Funktionen

/** Führt den Code aus und vergleicht den Wert der Definition r. */
const expectValue = reportAtCaller((code: string, value: unknown) => {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	const js = syntaxTreeToJs(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule);
	const runtimeNames = Object.keys(runtime);
	const run = new Function(...runtimeNames, `${js}\nreturn $$m0;`);
	expect(run(...runtimeNames.map(name => (runtime as { [name: string]: unknown; })[name])).r).to.deep.equal(value);
});

it('leerer Feldname', () => {
	expectValue('x = [§§ = 1]\nr = x/§§', 1);
});

// Die Parametertypen stehen neben der Funktion und werden beim Laden ausgewertet, ein früherer Parameter
// hat dort noch keinen Wert.
describe('Parametertyp mit früherem Parameter', () => {
	it('Typ aus einem Typparameter', () => {
		expectValue('f = (T: Type x: T) => x\nr = f(Integer 1)', 1);
	});
	it('TypeOf eines Parameters', () => {
		expectValue('f = (x: Integer y: TypeOf(x)) => y\nr = f(1 1)', 1);
	});
	it('Rest-Parameter', () => {
		expectValue('f = (T: Type ...xs: Or([] List(T))) => xs\nr = f(Integer 1 2)', [1, 2]);
	});
	it('Branch prüft gegen den Wert des früheren Parameters', () => {
		const code = `f = (a: Integer b: Integer) =>
	(a b) ?
		(_ m: Integer n: GreaterInteger(m)) => §nie§
		(m: Integer n: GreaterInteger(m)) => §größer§
		() => §sonst§
`;
		expectValue(`${code}r = f(1 2)`, 'größer');
		expectValue(`${code}r = f(2 1)`, 'sonst');
	});
	it('Branch prüft den Rest gegen den früheren Parameter', () => {
		const code = `f = (...args: List(Integer)) =>
	(...args) ?
		(m: Integer ...rest: List(GreaterInteger(m))) => §größer§
		() => §sonst§
`;
		expectValue(`${code}r = f(1 2 3)`, 'größer');
		expectValue(`${code}r = f(2 3 1)`, 'sonst');
	});
	it('umbenannter und reservierter Name', () => {
		expectValue(`f = (a: Integer b: Integer) =>
	(first = a second = b) ?
		(class: Integer = first n: GreaterInteger(class) = second) => n
		() => 0
r = f(1 2)`, 2);
	});
});

describe('crash', () => {
	const getOrCrash = `f = (a: Or([] Integer)) :> Integer =>
	a ?
		[[]] => crash(§leer§)
	a
`;
	it('der Hauptweg liefert seinen Wert', () => expectValue(`${getOrCrash}r = f(1)`, 1));
	it('bricht mit der Meldung ab', () => {
		expect(() => expectValue(`${getOrCrash}r = f([])`, undefined)).to.throw(Error, /^leer$/);
	});
	// Rein, aber der Wert wird gebraucht: Der Aufruf darf nicht wegfallen.
	it('bricht auch als Rückgabewert einer Funktion ab', () => {
		expect(() => expectValue('f = (a: Integer) => crash(§immer§)\nr = f(1)', undefined)).to.throw(Error, /^immer$/);
	});
});
