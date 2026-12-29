import type { CheckResult } from '../../checker/check-result.js';
import { lowerFoldedFunction, lowerModule, type Measurement } from '../../lowering/lower.js';
import type { ParseExpression, ParseFunctionLiteral } from '../../syntax-tree.js';
import { isTestFilePath } from '../../util.js';
import { foldedFunctionToJs, irModuleToJs, type BundleEmitOptions, type EmittedModule } from './ir-to-js.js';

/** Der Weg vom geprüften Syntaxbaum über die Zwischendarstellung (lowering/) zu JS (ir-to-js.ts) */

export interface EmitOptions {
	/**
	 * assert prüft seine Bedingung zur Laufzeit. Immer unter jul test, im normalen Build
	 * nach der jul-config. Ohne fällt assert samt Argumenten weg.
	 */
	checkAssertions?: boolean;
	/**
	 * Der Quelltext der Datei. Pflicht mit checkAssertions: Die Meldung eines assert zeigt Ausdrücke daraus.
	 */
	sourceCode?: string;
	/**
	 * Für jul test --coverage: Jedes Funktionsliteral zählt seine Aufrufe in
	 * `_coverageCounts[<Knoten-Id>]`, das Array legt die Test-Runtime unter dem Pfad der Datei an
	 * (_coverageCounters). Die Ids der gezählten Literale liefert emitModule.
	 */
	coverage?: boolean;
}

/**
 * Messinstrumente, nur mit gesetzter Umgebungsvariable: Das erzeugte JS zählt seine Kopien (scripts/bench/count-copies.mjs)
 * bzw. Vergleiche (scripts/bench/count-comparisons.mjs).
 */
const measurements: readonly Measurement[] = typeof process === 'undefined'
	? []
	: [
		...process.env['JUL_COUNT_COPIES'] === '1' ? ['copy'] as const : [],
		...process.env['JUL_COUNT_COMPARISONS'] === '1' ? ['comparison'] as const : [],
	];

export function emitModule(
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

/**
 * Der Rumpf, mit dem der Checker eine Funktion aus dem Quelltext beim Constant Folding ausführt. Er läuft mitten im
 * Check, deshalb ohne Typen.
 */
export function functionLiteralToEvaluableJs(checkResult: CheckResult, literal: ParseFunctionLiteral): string {
	return foldedFunctionToJs(lowerFoldedFunction(checkResult, literal));
}
