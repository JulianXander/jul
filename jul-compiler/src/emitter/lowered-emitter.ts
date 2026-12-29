import type { CheckResult } from '../checker/check-result.js';
import { lowerFoldedFunction, lowerModule, type Measurement } from '../lowering/lower.js';
import type { ParseExpression, ParseFunctionLiteral } from '../syntax-tree.js';
import { isTestFilePath } from '../util.js';
import type { BundleEmitOptions, EmitOptions } from './emitter.js';
import { foldedFunctionToJs, irModuleToJs, type EmittedModule } from './ir-to-js.js';

/**
 * Der Weg vom geprüften Syntaxbaum über die Zwischendarstellung zu JS, mit denselben Eingängen wie der direkte Weg
 * (syntaxTreeToJsWithMappings und functionLiteralToEvaluableJs in emitter.ts).
 */

const measurements: readonly Measurement[] = typeof process === 'undefined'
	? []
	: [
		...process.env['JUL_COUNT_COPIES'] === '1' ? ['copy'] as const : [],
		...process.env['JUL_COUNT_COMPARISONS'] === '1' ? ['comparison'] as const : [],
	];

export function emitLowered(
	checkResult: CheckResult,
	expressions: readonly ParseExpression[],
	bundle: BundleEmitOptions,
	{ checkAssertions, sourceCode, coverage }: EmitOptions = {},
): EmittedModule & { coverageIds: number[]; } {
	if (checkAssertions && sourceCode === undefined) {
		throw new Error('checkAssertions needs sourceCode');
	}
	const module = lowerModule(checkResult, expressions, {
		assertSource: checkAssertions
			? sourceCode
			: undefined,
		coverage: coverage,
		measurements: measurements,
	});
	const emitted = irModuleToJs(module, bundle);
	return {
		...emitted,
		// Sonst steht test nur in fehlerhaftem Code (JUL2700), und das Bundle enthält die Test-Runtime nicht.
		testRuntimeNames: isTestFilePath(checkResult.filePath) || coverage
			? emitted.testRuntimeNames
			: [],
		coverageIds: [...module.counterIds ?? []],
	};
}

export function foldedFunctionLiteralToJs(checkResult: CheckResult, literal: ParseFunctionLiteral): string {
	return foldedFunctionToJs(lowerFoldedFunction(checkResult, literal));
}
