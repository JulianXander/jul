import { expect } from 'chai';

import { getFileCheckResult } from '../checker/check-result.js';
import { checkTypes } from '../checker/checker.js';
import { errorInfos } from '../compiler-errors.js';
import { lowerModule } from '../lowering/lower.js';
import { parseCode } from '../parser/parser.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import * as runtime from '../runtime/runtime.js';
import { standaloneModule } from '../test-util.js';
import { syntaxTreeToJs } from './emitter.js';
import { irModuleToJs } from './ir-to-js.js';

/** Für Tests, die das erzeugte JS ausführen */

export type JulFunction = (...args: unknown[]) => unknown;

export interface CompiledF {
	js: string;
	f: JulFunction;
}

/** Kompiliert den Code mit Typinformation und liefert f daraus, direkt emittiert und über die Zwischendarstellung */
export function compileF(code: string): { direct: CompiledF; lowered: CompiledF; } {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	const errors = parsed.checked!.errors.filter(({ code: errorCode }) => errorInfos[errorCode].severity === 'error');
	expect(errors, 'Typfehler').to.deep.equal([]);
	const checkResult = getFileCheckResult(parsed);
	const expressions = parsed.checked!.expressions!;
	const directJs = syntaxTreeToJs(checkResult, expressions, standaloneModule);
	const loweredJs = irModuleToJs(lowerModule(checkResult, expressions, { checkAssertions: false }), standaloneModule.moduleJs).js;
	return {
		direct: { js: directJs, f: evaluateF(directJs) },
		lowered: { js: loweredJs, f: evaluateF(loweredJs) },
	};
}

const runtimeEntries = Object.entries(runtime);

function evaluateF(js: string): JulFunction {
	return new Function(...runtimeEntries.map(([name]) => name), `'use strict';\n${js}\nreturn ${standaloneModule.moduleJs}.f;`)(
		...runtimeEntries.map(([, value]) => value)) as JulFunction;
}
