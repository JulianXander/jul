import { expect } from 'chai';
import type { ParsedDocuments } from '../../checker/checker.js';
import { ErrorCode, errorInfos } from '../../compiler-errors.js';
// Lädt die core-lib für den Checker
import '../../project/node-host.js';
import { createInMemoryHost, loadFile } from '../../project/project-loader.js';
import { reportAtCaller } from '../../test-util.js';
import { createNativeProgram, type NativeProgramResult } from './native-program.js';

/**
 * Ob das C richtig rechnet, zeigt npm run compare-native, dafür braucht es einen C-Compiler. Hier steht, was dort nicht auffiele
 * oder was es nicht zu C schafft.
 */

function translate(code: string, otherFiles: { [filePath: string]: string; } = {}, getAssertSource?: (filePath: string) => string): NativeProgramResult {
	const documents: ParsedDocuments = {};
	loadFile('main.jul', documents, createInMemoryHost({ ...otherFiles, 'main.jul': code }));
	const errors = Object.values(documents).flatMap(({ checked }) => checked!.errors.filter(({ code: errorCode }) => errorInfos[errorCode].severity === 'error'));
	expect(errors.map(({ message }) => message)).to.deep.equal([]);
	return createNativeProgram('main.jul', documents, getAssertSource);
}

function getC(code: string, otherFiles?: { [filePath: string]: string; }): string {
	const result = translate(code, otherFiles);
	if (result.type === 'errors') {
		throw new Error(result.errors.map(({ message }) => message).join('\n'));
	}
	return result.c;
}

const expectC = reportAtCaller((code: string, lines: string[], otherFiles?: { [filePath: string]: string; }) => {
	expect(getC(code, otherFiles).trimEnd().split('\n')).to.deep.equal(['#include "runtime.c"', ...lines]);
});

/** what: was laut Meldung fehlt, mit seiner Zeile (1-basiert) */
const expectUnsupported = reportAtCaller((code: string, what: string[], getAssertSource?: (filePath: string) => string) => {
	const result = translate(code, {}, getAssertSource);
	const errors = result.type === 'errors'
		? result.errors
		: [];
	expect(errors.map(({ message, startRowIndex }) => `${startRowIndex + 1}: ${message}`))
		.to.deep.equal(what.map(line => `${line} is not supported for platform native yet.`));
	expect(errors.every(({ code: errorCode }) => errorCode === ErrorCode.unsupportedOnNative)).to.equal(true);
});

describe('createNativeProgram', () => {
	it('Der Typ bestimmt die Darstellung, convert wechselt sie', () => {
		expectC('f = (value: Or([] Integer)) => value\ng = (a: Integer) => a\nx = g(f(1))', [
			'static int64_t x_5;',
			'static JulValue g_1(JulValue a_6);',
			'static JulValue f_2(JulValue value_8);',
			'static JulValue g_1(JulValue a_6) {',
			'\t{',
			'\t\treturn jul_retain_tagged(a_6);',
			'\t}',
			'\tjul_unreachable();',
			'}',
			'static JulValue f_2(JulValue value_8) {',
			'\t{',
			'\t\treturn jul_retain_tagged(value_8);',
			'\t}',
			'\tjul_unreachable();',
			'}',
			'int main(int argumentCount, char **arguments) {',
			'\tjul_start(argumentCount, arguments);',
			'\t{',
			'\t\tJUL_OWNED(tagged) JulValue result_3 = f_2(jul_tag_integer(INT64_C(1)));',
			'\t\tJUL_OWNED(tagged) JulValue result_4 = g_1(result_3);',
			'\t\tx_5 = jul_untag_integer(result_4);',
			'\t}',
			'\tjul_run_events();',
			'\t#ifdef JUL_CHECK_LEAKS',
			'\tjul_check_leaks();',
			'\t#endif',
			'\treturn jul_end();',
			'}',
		]);
	});
	it('Jeder Aufruf steht als eigene Anweisung da, C legt die Reihenfolge von Argumenten nicht fest', () => {
		const c = getC('f = (a: Integer) :> Integer =>\n\tsystemLog/write(a)\n\ta\nsystemLog/write(f(1) f(2))');
		expect(c).to.match(/ = f_\d+\(jul_tag_integer\(INT64_C\(1\)\)\);\n.* result_\d+ = f_\d+\(jul_tag_integer\(INT64_C\(2\)\)\);\n.* = jul_call\(.*, 2, /);
	});
	it('Eine Funktion, die niemand aufruft, kommt nicht ins Programm und stört nicht', () => {
		expectC('unused = (values: List(Integer)) => values', [
			'int main(int argumentCount, char **arguments) {',
			'\tjul_start(argumentCount, arguments);',
			'\tjul_run_events();',
			'\t#ifdef JUL_CHECK_LEAKS',
			'\tjul_check_leaks();',
			'\t#endif',
			'\treturn jul_end();',
			'}',
		]);
	});
	it('Ein Import ist dieselbe Funktion und dieselbe Variable', () => {
		const c = getC('(f a) = import(§./b.jul§)\nsystemLog/write(f(a) f(2))', { 'b.jul': 'f = (n: Integer) => n\na = f(1)' });
		expect(c.match(/^static JulValue f_\d+\(JulValue n_\d+\) \{$/gm)).to.have.length(1);
		expect(c.match(/^static int64_t a_\d+;$/gm)).to.have.length(1);
	});
	it('Eine Verzweigung als letzter Ausdruck der Datei verlässt nur sich selbst, nicht main', () => {
		const c = getC('f = (a: Integer) :> Integer =>\n\tsystemLog/write(a)\n\ta\nsystemLog/write(\n\tf(1) ?\n\t\t[0] => 5\n\t\t(b) =>\n\t\t\tsystemLog/write(b)\n\t\t\tb\n)');
		expect(c.match(/return [^;]*;/g)).to.have.length(2);
	});
	it('true und false', () => {
		expect(getC('systemLog/write(true false)')).to.contain('2, (JulValue[]){jul_tag_boolean(true), jul_tag_boolean(false)})');
	});
	it('Ein Text ist UTF-8, Sonderzeichen stehen als Oktalzahlen', () => {
		expect(getC('systemLog/write(§ä"?§)')).to.match(/^JUL_TEXT_LITERAL\(text_\d+, 4, "\\303\\244\\042\\077"\);$/m);
	});
	it('Der kleinste Integer mit 64 Bit', () => {
		expect(getC('systemLog/write(-9223372036854775808)')).to.contain('jul_tag_integer(INT64_MIN)');
	});

	it('Ein neuer Wert liegt in einer Variable, die ihn freigibt, ein Ergebnis übergibt seinen Verweis', () => {
		const c = getC('f = (a: Text) =>\n\tb = §x§(a)§\n\t[b a]\nsystemLog/write(f(§y§))');
		expect(c).to.contain([
			'\t\tJUL_OWNED(text) JulText *result_10 = jul_join_texts((JulValue[]){jul_tag_text(JUL_TEXT(text_9)), jul_tag_text(a_7)}, 2, NULL);',
			'\t\tJUL_OWNED(list) JulList *result_11 = jul_create_list(2, (JulValue[]){jul_retain_tagged(jul_tag_text(result_10)), jul_retain_tagged(jul_tag_text(a_7))});',
			'\t\treturn jul_take_list(&result_11);',
		].join('\n'));
	});
	it('Records mit denselben Feldern teilen sich eine Form', () => {
		const c = getC('systemLog/write([a = 1 b = 2])\nsystemLog/write([a = 3 b = 4])\nsystemLog/write([b = 3 a = 4])');
		expect(c.match(/^JUL_SHAPE_LITERAL\(/gm)).to.have.length(2);
	});
	it('Schließt der Typ einen Zweig aus, fehlt er', () => {
		const code = (type: string): string => `f = (a: ${type}) => a.map((value) => value)\nsystemLog/write(f([1]))`;
		expect(getC(code('List(Integer)'))).not.to.contain('JUL_EMPTY');
		expect(getC(code('Or([] List(Integer))'))).to.contain('JUL_EMPTY');
	});
	it('Eine Verzweigung auf oberster Ebene ist auch in einer Funktion sichtbar', () => {
		const c = getC('read = (n: Integer) :> Integer =>\n\tsystemLog/write(n)\n\tn\na = read(1) ?\n\t[0] => 5\n\t(b) =>\n\t\tsystemLog/write(b)\n\t\tb\nf = () => systemLog/write(a)\nf()');
		expect(c.match(/^static JulValue a_\d+;$/gm)).to.have.length(1);
	});
	it('Ein Typ braucht keinen Code, außer als Wert', () => {
		getC('Point = [x: Integer]\nf = (a: Point) => a/x\nsystemLog/write(f([x = 1]))');
		expectUnsupported('Point = [x: Integer]\nsystemLog/write(Point)', ['2: The type \'Point\' as a value']);
	});

	it('Ein importierter Typ als Wert wird gemeldet', () => {
		const result = translate('(Point) = import(§./b.jul§)\nsystemLog/write(Point)', { 'b.jul': 'Point = [x: Integer]' });
		expect(result.type === 'errors' && result.errors.map(({ message }) => message))
			.to.deep.equal(['The type \'Point\' as a value is not supported for platform native yet.']);
	});
	it('Eine Liste mit einem Typ ist auch ein Typ, was daneben etwas bewirkt, läuft trotzdem', () => {
		expect(getC('Pair = [§a§ Integer]\nsystemLog/write(1)')).not.to.contain('Pair');
		expectUnsupported('Pair = [§a§ Integer]\nsystemLog/write(Pair)', ['2: The type \'Pair\' as a value']);
		expectUnsupported('read = () :> Integer =>\n\tsystemLog/write(1)\n\t1\npair = [Integer read()]', ['4: The core library value \'Integer\'']);
	});

	it('findFirst, das laut Checker immer trifft: Ohne Fund geht es nicht weiter', () => {
		expect(getC('systemLog/write(findFirst([§a§ §b§] (value) => true))')).to.contain('jul_unreachable();');
	});
	it('Ein Typ aus einem Aufruf, der etwas bewirkt, verschwindet nicht still', () => {
		expectUnsupported('Create = () =>\n\tsystemLog/write(1)\n\tInteger\nT = Create()\nsystemLog/write(2)', ['4: A type as a value']);
	});
	it('Ein Kopf prüft den vollen Typ, je zusammengesetztem Typ mit einer Funktion', () => {
		const c = getC('Tree = Or(Integer List(Tree))\nf = (a: Any) =>\n\ta ?\n\t\t[Tree] => 1\n\t\t() => 2\ng = (a: Any) =>\n\ta ?\n\t\t[Tree] => 3\n\t\t() => 4\nsystemLog/write(f(1) g(1))');
		const [name, ...others] = [...c.matchAll(/^static bool (is_of_type_\d+)\(JulValue value\);$/gm)].map(match => match[1]!);
		expect(others).to.deep.equal([]);
		// Zwei Verzweigungen und die Funktion selbst für ihre Elemente
		expect(c.match(new RegExp(`jul_is_integer\\(.*\\) \\|\\| \\(${name}\\(`, 'g'))).to.have.length(3);
	});
	it('Ein Record-Kopf zählt die Felder, ein weiteres passt nicht', () => {
		const c = getC('f = (a: Any) =>\n\ta ?\n\t\t[[x: GreaterInteger(3) y?: Text]] => 1\n\t\t() => 2\nsystemLog/write(f(1))');
		expect(c.match(/count\+\+;/g)).to.have.length(2);
		expect(c).to.contain('return count == value.value.dictionary->shape->length;');
		expect(c).to.match(/jul_is_integer\(\(\*field_\d+\)\) && jul_order_integers\(\(\*field_\d+\), jul_tag_integer\(INT64_C\(3\)\)\) > 0/);
	});
	it('Eine Verzweigung über mehrere Argumente legt nur eine Liste an, wenn ein Kopf sie braucht', () => {
		const code = (head: string): string => `f = (a: Any b: Any) =>\n\t(a b) ?\n\t\t${head} => 1\n\t\t() => 2\nsystemLog/write(f(1 2))`;
		expect(getC(code('[Integer Text]'))).not.to.contain('jul_create_list');
		expect(getC(code('List(Integer)'))).to.contain('jul_create_list');
	});
	it('Ein Kopf, der erst zur Laufzeit feststeht, wird gemeldet', () => {
		const code = (head: string): string => `isBig = (value: Integer) => value.greaterInteger(4)\nread = (n: Integer) :> Integer =>\n\tsystemLog/write(n)\n\tn\nlimit = read(4)\nf = (a: Any) =>\n\ta ?\n\t\t${head} => 1\n\t\t() => 2\nsystemLog/write(f(1))`;
		expectUnsupported(code('[isBig]'), ['7: A function as a type in a branch']);
		expectUnsupported(code('[List(isBig)]'), ['7: A function as a type in a branch']);
		expectUnsupported(code('[GreaterInteger(limit)]'), ['7: A branch with a bound that is only known at runtime']);
		expectUnsupported(code('[Type]'), ['7: A branch with a type that is only known at runtime']);
	});
	it('Ein Kopf, der einen anderen Parameter nennt, wird gemeldet', () => {
		expectUnsupported('f = (a: Any b: Any) =>\n\t(a b) ?\n\t\t(m: Integer n: GreaterInteger(m)) => 1\n\t\t() => 2\nsystemLog/write(f(1 2))', ['2: A branch with a bound that is only known at runtime']);
	});
	it('Eine Funktion als Zweig wird gemeldet', () => {
		expectUnsupported('g = (a: Integer) => 1\nf = (a: Any) =>\n\ta ?\n\t\tg\n\t\t() => 2\nsystemLog/write(f(1))', ['3: A branch that is not a function literal']);
	});

	it('Eine Float-Rechnung prüft nur auf Überlauf, wenn ihr Typ Error zulässt', () => {
		const getAddition = (type: string): string | undefined => /^\t*.* = (.* \+ .*);$/m.exec(getC(`f = (a: ${type}) => a.addFloat(a)\nsystemLog/write(equal(f(0.5f) 1))`))?.[1];
		expect(getAddition('Float')).to.match(/^jul_check_float\(a_\d+ \+ a_\d+\)$/);
		expect(getAddition('And(Float GreaterFloat(0f) LessFloat(1f))')).to.match(/^a_\d+ \+ a_\d+$/);
	});
	it('Ein ganzzahliger Float wechselt zwischen den Darstellungen von Integer und Float', () => {
		const c = getC('f = (a: Float) => a.greaterFloat(2f)\nsystemLog/write(f(1f))');
		expect(c).to.match(/^static bool f_\d+\(double a_\d+\);$/m);
		expect(c).to.contain('(jul_untag_float(jul_tag_integer(INT64_C(1))))');
	});
	it('Trifft kein Zweig, entsteht ein Error', () => {
		expect(getC('f = (a: Integer) =>\n\ta ?\n\t\t[1] => 5\nsystemLog/write(f(1))')).to.contain(' = jul_no_branch_matched(');
	});
	it('Ein Integer mit mehr als 64 Bit steht zur Basis 2^32 da, einmal je Wert', () => {
		const c = getC('systemLog/write(-18446744073709551621 -18446744073709551621)');
		expect(c.match(/^JUL_LARGE_INTEGER_LITERAL\(integer_\d+, true, 3, UINT32_C\(5\), UINT32_C\(0\), UINT32_C\(1\)\);$/gm)).to.have.length(1);
	});
	it('Ein Bruch aus dem Quellcode steht gekürzt da, einmal je Wert', () => {
		const c = getC('systemLog/write(0.5 2/4 -18446744073709551616/3)');
		expect(c.match(/^JUL_FRACTION_LITERAL\(.*$/gm)).to.have.length(2);
		expect(c).to.match(/^JUL_FRACTION_LITERAL\(fraction_\d+, JUL_STATIC_INTEGER\(INT64_C\(1\)\), JUL_STATIC_INTEGER\(INT64_C\(2\)\)\);$/m);
		expect(c).to.match(/^JUL_FRACTION_LITERAL\(fraction_\d+, JUL_STATIC_LARGE_INTEGER\(integer_\d+\), JUL_STATIC_INTEGER\(INT64_C\(3\)\)\);$/m);
	});
	it('Ein Integer liegt nur ohne Kennung, wenn sein Typ in 64 Bit passt', () => {
		const getParameter = (type: string): string | undefined => /^static bool f_\d+\((.*) a_\d+\);$/m.exec(getC(`f = (a: ${type}) => a.greaterInteger(2)\nsystemLog/write(f(1))`))?.[1];
		expect(getParameter('Integer')).to.equal('JulValue');
		expect(getParameter('GreaterInteger(0)')).to.equal('JulValue');
		expect(getParameter('And(GreaterInteger(-9223372036854775809) LessInteger(9223372036854775808))')).to.equal('int64_t');
		expect(getParameter('And(GreaterInteger(-9223372036854775809) LessInteger(9223372036854775809))')).to.equal('JulValue');
		expect(getParameter('And(GreaterInteger(0) LessInteger(10) Not(5))')).to.equal('int64_t');
	});
	it('Verglichen wird ohne Aufruf, wenn beide Integer in 64 Bit passen', () => {
		expect(getC('f = (a: And(GreaterInteger(0) LessInteger(10))) => a.greaterInteger(2)\nsystemLog/write(f(1))')).to.match(/a_\d+ > INT64_C\(2\)/);
		expect(getC('f = (a: Integer) => a.greaterInteger(2)\nsystemLog/write(f(1))')).to.match(/jul_order_integers\(a_\d+, jul_tag_integer\(INT64_C\(2\)\)\) > 0/);
	});
	it('Ein Float ist nie eine ganze Zahl, die nur ein Integer sein kann', () => {
		const code = (literal: string): string => `f = (a: Float) =>\n\ta ?\n\t\t[${literal}] => 1\n\t\t() => 2\nsystemLog/write(f(0.5f))`;
		expect(getC(code('4'))).to.match(/a_\d+ == 4\.0/);
		expect(getC(code('9007199254740992f'))).to.match(/a_\d+ == 9007199254740992\.0/);
		expect(getC(code('9007199254740992'))).not.to.contain('9007199254740992');
	});
	it('Jede Stelle wird gemeldet, eine Folge daraus nicht', () => {
		expectUnsupported('a = toLowerCase(§A§)\nsystemLog/write(a)\nsystemLog/write(toLowerCase(§B§))', ['1: The core library function \'toLowerCase\'', '3: The core library function \'toLowerCase\'']);
	});
	it('Die Meldung steht in der Funktion, die etwas nicht kann', () => {
		expectUnsupported('f = (a: Text) =>\n\tb = [a toLowerCase(a)]\n\tb/1\nsystemLog/write(f(§A§))', ['2: The core library function \'toLowerCase\'']);
	});
	it('Eine Funktion wird erst als Wert zum Objekt, einmal im Programm', () => {
		const definitions = 'f = (value: Integer) :> Integer => value\ncall = (g: (value: Integer) :> Integer) => g(1)\n';
		expect(getC(`${definitions}systemLog/write(f(1))`)).not.to.contain('JUL_FUNCTION_LITERAL');
		expect(getC(`${definitions}systemLog/write(call(f) call(f))`).match(/^JUL_FUNCTION_LITERAL\(f_\d+, f_\d+\);$/gm)).to.have.length(1);
	});
	it('Ein Funktionswert behält nur, was er verwendet, eine Variable auf oberster Ebene sieht er auch so', () => {
		const c = getC('top = (a: Integer) :> Integer =>\n\tsystemLog/write(a)\n\ta\nglobal = top(1)\ncreate = (used: Integer unused: Text) => (b: Integer) => [used global b]\nsystemLog/write(create(2 §x§)(3))');
		expect(c).to.match(/ = jul_create_function\(function_\d+, 1, \(JulValue\[\]\)\{jul_retain_tagged\(used_\d+\)\}\);/);
	});
	it('Eine lokale Funktion ruft sich über self auf, eine Kopie wäre ein Zyklus', () => {
		const c = getC('f = (a: Integer) =>\n\tloop = (n: Integer) :> Integer =>\n\t\tn ?\n\t\t\t[0] => 0\n\t\t\t() => loop(n.subtract(1)).add(1)\n\tloop(a)\nsystemLog/write(f(3))');
		expect(c).to.match(/ = jul_call\(self, 1, /);
		expect(c).to.match(/ = jul_create_function\(loop_\d+, 0, NULL\);/);
	});
	it('Ein Parameter vom Typ Never bekommt nie einen Wert und fehlt in C', () => {
		const c = getC('never = (value: Never) => 1\nstop = () :> Never => crash(§x§)\ncall = (f: (value: Never) :> Integer) => f(stop())\nsystemLog/write(never(stop()))\nsystemLog/write(call(never))');
		expect(c).not.to.contain('void value');
		expect(c).to.match(/^static int64_t never_\d+\(void\);$/m);
	});
	it('Ein Aufruf mit einem Argument vom Typ Never findet nie statt, auch wenn ihm danach ein Pflichtargument fehlt', () => {
		const define = (call: string) => `callee = (list: List(Integer) text: Text) => text\nf = (q: [a: List(Integer) class: And(GreaterInteger(-1) LessInteger(3))]) =>\n\tq/class ?\n\t\t[Or([] GreaterInteger(2))] => ${call}\n\t\t() => 1\nsystemLog/write(f([a = [1] class = 1]))`;
		expect(getC(define('q.mapDictionary()'))).not.to.contain('jul_map_dictionary');
		expect(getC(define('q.callee()'))).not.to.match(/= callee_\d+\(/);
	});
	it('Eine Funktion, die ihre eigene Definition über einen Aufruf erreicht', () => {
		expectUnsupported('wrap = (g: () :> Any) => g\nf = wrap(() => f())', ['2: \'f\' inside of its own definition']);
	});
	it('Ein Wert der core-lib', () => {
		expectUnsupported('systemLog/write(Integer)', ['1: The core library value \'Integer\'']);
	});
	it('Eine Funktion der core-lib als Wert, aber nicht mit beliebig vielen Argumenten', () => {
		const definition = 'run = (f: Any) => equal(f [])\n';
		expect(getC(`${definition}systemLog/write(run(not))`)).to.match(/^JUL_FUNCTION_LITERAL\(not_\d+, not_\d+\);$/m);
		// Ein Rest-Parameter mit fester Länge
		expect(getC(`${definition}systemLog/write(run(subtract))`)).to.match(/^JUL_FUNCTION_LITERAL\(subtract_\d+, subtract_\d+\);$/m);
		expectUnsupported(`${definition}systemLog/write(run(add))`, ['2: The core library value \'add\'']);
	});
	it('Der Wert einer Datendatei steht fertig im Programm, auch bei mehreren Importen einmal', () => {
		const c = getC('(first) = import(§./b.jul§)\ndata = import(§./data.json§)\nsystemLog/write(data first)', {
			'b.jul': 'data = import(§./data.json§)\nfirst = data/list',
			'data.json': '{"list": [1, "x"]}',
		});
		expect(c.match(/^JUL_LIST_LITERAL\(.*$/gm)).to.have.length(1);
		expect(c.match(/^JUL_DICTIONARY_LITERAL\(.*$/gm)).to.have.length(1);
		// Die Ausgabe selbst legt ihr Log an.
		expect(c.replaceAll('jul_create_system_log', '')).not.to.contain('jul_create_');
	});
	it('Ein Feld aus einer Datendatei', () => {
		const c = getC('(count) = import(§./data.yaml§)\nsystemLog/write(count)', { 'data.yaml': 'count: 3\nother: [1]' });
		expect(c).to.contain('1, (JulValue[]){jul_tag_integer(INT64_C(3))})');
		expect(c).not.to.contain('JUL_LIST_LITERAL');
	});
	it('datei/name ist die Definition selbst, das Dictionary aller Definitionen entsteht nur, wo es gebraucht wird', () => {
		const files = { 'b.jul': 'Point = [x: Integer]\ndouble = (value: Integer) => add(value value)' };
		const c = getC('lib = import(§./b.jul§)\nsystemLog/write(lib/double(2))', files);
		expect(c).to.match(/ = double_\d+\(/);
		// Der einzige Feldzugriff ist der auf die Operation write.
		expect(c.match(/jul_get_field\(jul/g)).to.have.length(1);
		const result = translate('lib = import(§./b.jul§)\nsystemLog/write(lib)', files);
		expect(result.type === 'errors' && result.errors.map(({ message }) => message)).to.deep.equal(['The type \'Point\' as a value is not supported for platform native yet.']);
	});
	it('Eine Datei mit einem Wert läuft einmal, auch wenn niemand den Wert verwendet', () => {
		const c = getC('_ = import(§./b.jul§)\nvalue = import(§./b.jul§)\nsystemLog/write(value)', { 'b.jul': '[§einmal§ 1]' });
		expect(c.match(/einmal/g)).to.have.length(1);
	});
	it('Eine Funktion mit native steht als Deklaration vor ihrer .c-Datei', () => {
		const c = getC('(next stop) = import(§./b.jul§)\nsystemLog/write(next(1 1f))', {
			'b.jul': 'next = native((a: Integer b: Float) ~> Text)\nstop = native(() ~> Never)\nlisten = native((a: Stream(Integer)) ~> Text)\nage = native((a: Date) ~> Text)',
		});
		expect(c.split('\n').slice(1, 5)).to.deep.equal([
			'static JulText *next(JulValue parameter_1, double parameter_2);',
			'static _Noreturn void stop(void);',
			'static JulText *listen(JulStream *parameter_1);',
			'#include "b.c"',
		]);
		expect(c).to.contain(' = next(jul_tag_integer(INT64_C(1)), ');
	});
	it('Eine Funktion mit native, die es in C so nicht geben kann, wird gemeldet, wo das Programm sie verwendet', () => {
		const getErrors = (code: string, files: { [filePath: string]: string; }): string[] => {
			const result = translate(code, files);
			return result.type === 'errors'
				? result.errors.map(({ message }) => message.replace(' is not supported for platform native yet.', ''))
				: [];
		};
		expect(getErrors('(f) = import(§./b.jul§)\nsystemLog/write(f(1 2))', { 'b.jul': 'f = native((...values: List(Integer)) ~> Text)' }))
			.to.deep.equal(['The function \'f\' implemented in C with any number of arguments']);
		expect(getErrors('(f) = import(§./b.jul§)\n(g = f) = import(§./c.jul§)\nsystemLog/write(f())\nsystemLog/write(g())', { 'b.jul': 'f = native(() ~> Text)', 'c.jul': 'f = native(() ~> Text)' }))
			.to.deep.equal(['A second function with the name \'f\' implemented in C']);
	});
	it('Ein Feld aus dem Wert einer Datei', () => {
		const c = getC('(size) = import(§./b.jul§)\nsystemLog/write(size)', { 'b.jul': '[size = add(1 2)]' });
		expect(c).to.match(/size_\d+ = .*jul_get_field\(jul_tag_dictionary\(value_\d+\), /);
	});
	it('assert mit checkAssertions', () => {
		const code = 'f = (a: Integer) => assert(§a§ equal(a 1))\nf(2)';
		expectUnsupported(code, []);
		expectUnsupported(code, ['1: Checking assert'], () => code);
	});
});
