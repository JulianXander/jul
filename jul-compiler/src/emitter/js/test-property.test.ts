import { expect } from 'chai';
import { ErrorCode, errorInfos } from '../../compiler-errors.js';
import { checkTypes } from '../../checker/checker.js';
import { parseCode } from '../../parser/parser.js';
// Lädt die core-lib für den Checker
import '../../project/node-host.js';
import * as runtime from '../../runtime/runtime.js';
import { _runTests, testProperty } from '../../runtime/test-runtime.js';
import { reportAtCaller, standaloneModule } from '../../test-util.js';
import { emitModule } from './emitter.js';

/**
 * Führt die Tests im Code aus wie jul test. Je Test die Meldung, undefined, wenn er besteht. Welcher Fall zuerst
 * bricht, hängt am Generator, seine Nummer steht deshalb als N da.
 */
const expectFailures = reportAtCaller((code: string, failures: (string | undefined)[]) => {
	const parsed = parseCode(code, 'dummy.test.jul');
	checkTypes(parsed, {});
	// Dass ein assert sicher scheitert, zeigt jul test erst als Ergebnis.
	const errors = parsed.checked!.errors.filter(({ code: errorCode }) =>
		errorInfos[errorCode].severity === 'error' && errorCode !== ErrorCode.testFails);
	expect(errors, 'Typfehler').to.deep.equal([]);
	const { js } = emitModule(parsed.checkResult!, parsed.checked!.expressions!, standaloneModule, { checkAssertions: true, sourceCode: code });
	const bindings = Object.entries({ ...runtime, testProperty: testProperty });
	new Function(...bindings.map(([name]) => name), `'use strict';\n${js}`)(...bindings.map(([, value]) => value));
	const found: (string | undefined)[] = [];
	_runTests(result => found.push(result.failure?.replace(/case \d+ of/, 'case N of')));
	expect(found).to.deep.equal(failures);
});

describe('testProperty ausgeführt', () => {
	it('eine Regel, die immer gilt', () => {
		expectFailures('testProperty(§a§ (a: Integer b: Integer) => assert(§kommutativ§ equal(add(a b) add(b a))))', [undefined]);
	});
	it('meldet das kleinste Gegenbeispiel mit Werten und Seed', () => {
		expectFailures('testProperty(§a§ (a: Integer b: Integer) => assert(§höchstens 100§ a.greaterInteger(100).not()))', [`assert failed: höchstens 100
  a.greaterInteger(100).not()  →  false
    a.greaterInteger(100)      →  true
      a                        →  101
case N of 100, seed 1, simplified:
  a = 101
  b = 0`]);
	});
	it('Rest-Parameter, auch leer', () => {
		expectFailures('testProperty(§a§ (a: Text ...rest: Or([] List(Integer))) => assert(§leer§ equal(rest [])))', [`assert failed: leer: equal([0] []) returned false
case N of 100, seed 1, simplified:
  a = §§
  rest = [0]`]);
	});
	it('benannte Funktion mit Einstellungen', () => {
		expectFailures('check = (a: Integer) => assert(§nie§ false)\ntestProperty(§a§ check [cases = 1])', [`assert failed: nie
case N of 1, seed 1, simplified:
  a = 0`]);
	});
	it('ein Prädikat als Typ', () => {
		expectFailures('isBig = (a: Integer) => a.greaterInteger(10)\ntestProperty(§a§ (a: isBig) => assert(§nie§ false))', [`assert failed: nie
case N of 100, seed 1, simplified:
  a = 11`]);
	});
});
