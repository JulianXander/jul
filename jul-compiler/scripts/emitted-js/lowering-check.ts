import { getFileCheckResult } from '../../src/checker/check-result.js';
import { builtInSymbols } from '../../src/checker/checker.js';
import { errorInfos } from '../../src/compiler-errors.js';
import type { EmitOptions } from '../../src/emitter/js/emitter.js';
import { type BundleEmitOptions, type EmittedModule, irModuleToJs } from '../../src/emitter/js/ir-to-js.js';
import { insertConversions } from '../../src/lowering/insert-conversions.js';
import { lowerModule } from '../../src/lowering/lower.js';
import { findIrProblems } from '../../src/lowering/verify-ir.js';
import * as runtime from '../../src/runtime/runtime.js';
import * as testRuntime from '../../src/runtime/test-runtime.js';
import type { ParsedFile } from '../../src/syntax-tree.js';
import { getFreeNames, getJsSyntaxProblem } from './emitted-js-check.js';

/**
 * Prüft die Zwischendarstellung einer Datei und das JS daraus, im Build und mit Prüfungen und Zählern für Tests.
 * Genutzt vom Fuzzer (scripts/fuzz.ts) und von den Tests.
 */

const variants = {
	Build: {},
	Test: { checkAssertions: true, coverage: true },
} as const satisfies { [name: string]: EmitOptions; };

/** Jede importierte Datei, ohne sie zu laden */
const bundle: BundleEmitOptions = {
	moduleJs: '$$m0',
	getImportedModule: path => {
		const isForeign = /\.[jt]s$/.test(path);
		return { js: isForeign ? '$$require(1)' : '$$m1', foreign: isForeign, hasDefaultExport: isForeign };
	},
	getImplementation: () => ({ js: '$$require(1)', typeScriptType: undefined }),
};

/** Das JS muss immer gültig sein, vollständig muss die Zwischendarstellung nur ohne Fehler im Code sein. */
export function findLoweringProblems(parsed: ParsedFile, sourceCode: string): string[] {
	const { expressions, errors } = parsed.checked ?? parsed.syntax;
	if (!expressions || (parsed.extension !== '.jul' && parsed.extension !== '.json')) {
		return [];
	}
	const isValid = errors.every(error => errorInfos[error.code].severity !== 'error');
	return Object.entries<EmitOptions>(variants).flatMap(([variant, { checkAssertions, coverage }]) => {
		const module = lowerModule(getFileCheckResult(parsed), expressions, {
			assertSource: checkAssertions
				? sourceCode
				: undefined,
			coverage: coverage,
		});
		const emitted = irModuleToJs(module, bundle);
		const syntaxProblem = getJsSyntaxProblem(emitted.js);
		const problems = syntaxProblem
			? [syntaxProblem]
			: isValid
				? [
					...getNameProblems(emitted),
					...findIrProblems(insertConversions(module), { isBuiltin: name => Object.hasOwn(builtInSymbols, name) }),
				]
				: [];
		return problems.map(problem => `${variant}: ${problem}`);
	});
}

/** Die gesammelten Namen der Runtime und der Test-Runtime sind genau die, die im JS frei vorkommen. */
function getNameProblems({ js, runtimeNames, testRuntimeNames }: EmittedModule): string[] {
	const usedNames = getFreeNames(js).filter(name => Object.hasOwn(runtime, name) || Object.hasOwn(testRuntime, name)).sort().join(' ');
	const collectedNames = [...runtimeNames, ...testRuntimeNames].sort().join(' ');
	return usedNames === collectedNames
		? []
		: [`Runtime-Namen ${collectedNames}, verwendet werden ${usedNames}`];
}
