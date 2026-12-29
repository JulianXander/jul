import { expect } from 'chai';

import { getFileCheckResult } from '../../checker/check-result.js';
import { checkTypes } from '../../checker/checker.js';
import { errorInfos } from '../../compiler-errors.js';
import { parseCode } from '../../parser/parser.js';
// Lädt die core-lib für den Checker
import '../../project/node-host.js';
import * as runtime from '../../runtime/runtime.js';
import { standaloneModule } from '../../test-util.js';
import { emitModule } from './emitter.js';

/** Für Tests, die das erzeugte JS ausführen */

export type JulFunction = (...args: unknown[]) => unknown;

export interface CompiledF {
	js: string;
	f: JulFunction;
}

/** Kompiliert den Code mit Typinformation und liefert f daraus */
export function compileF(code: string): CompiledF {
	const parsed = parseCode(code, 'dummy.jul');
	checkTypes(parsed, {});
	const errors = parsed.checked!.errors.filter(({ code: errorCode }) => errorInfos[errorCode].severity === 'error');
	expect(errors, 'Typfehler').to.deep.equal([]);
	const { js } = emitModule(getFileCheckResult(parsed), parsed.checked!.expressions!, standaloneModule);
	return { js: js, f: evaluateF(js) };
}

const runtimeEntries = Object.entries(runtime);

function evaluateF(js: string): JulFunction {
	return new Function(...runtimeEntries.map(([name]) => name), `'use strict';\n${js}\nreturn ${standaloneModule.moduleJs}.f;`)(
		...runtimeEntries.map(([, value]) => value)) as JulFunction;
}
