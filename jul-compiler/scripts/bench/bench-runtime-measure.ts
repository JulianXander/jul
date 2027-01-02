import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, resolve } from 'path';
import { pathToFileURL } from 'url';

import { BenchResult, stats } from './bench-log.js';
import { BenchCase, compileFixture, getCaseFunction, getCaseLabel, verify } from './bench-runtime-cases.js';

/** Misst die Fälle von bench-runtime in JS, für bench-runtime.ts und als Vergleich für bench-native-runtime.ts. */

export const runCount = 15;
export const normCalls = 1_000_000;
const runtimeUrl = pathToFileURL(resolve(import.meta.dirname, '../../src/runtime/runtime.ts')).href;

/** maxRunMs: Dauert ein Durchlauf länger, macht er nach dem Aufwärmen weniger Aufrufe. */
export async function measureCases(cases: readonly BenchCase[], maxRunMs = Infinity): Promise<BenchResult[]> {
	const outFolder = mkdtempSync(join(tmpdir(), 'jul-bench-runtime-'));
	try {
		const modules: { [file: string]: { [name: string]: unknown; }; } = {};
		for (const benchCase of cases) {
			modules[benchCase.file] ??= await importFixture(benchCase.file, outFolder);
		}
		return cases.map(benchCase => {
			const measured = getCaseFunction(benchCase, modules[benchCase.file]!);
			verify(benchCase, measured);
			return {
				label: getCaseLabel(benchCase),
				values: stats(measure(benchCase, measured, maxRunMs)),
			};
		});
	}
	finally {
		rmSync(outFolder, { recursive: true, force: true });
	}
}

async function importFixture(file: string, outFolder: string): Promise<{ [name: string]: unknown; }> {
	const { js, runtimeNames } = compileFixture(file);
	// Die Runtime kommt statt aus dem Bundle über einen Import.
	const outPath = join(outFolder, basename(file, '.jul') + '.mjs');
	writeFileSync(outPath, `import { ${runtimeNames.join(', ')} } from '${runtimeUrl}';
${js}
export default $$m0;`);
	return (await import(pathToFileURL(outPath).href)).default;
}

function measure(benchCase: BenchCase, fn: Function, maxRunMs: number): number[] {
	const { inputs, expected } = benchCase;
	const durations: number[] = [];
	let { calls } = benchCase;
	// erster Lauf wärmt den JIT auf und zählt nicht
	for (let run = 0; run <= runCount; run++) {
		// Jedes Ergebnis wird verwendet: ein unbenutztes darf der JIT samt Aufruf wegwerfen, dann
		// misst die Schleife nichts mehr.
		let mismatches = 0;
		const start = performance.now();
		for (let call = 0; call < calls; call++) {
			const index = call % inputs.length;
			if (fn(inputs[index]) !== expected[index]) {
				mismatches++;
			}
		}
		const duration = performance.now() - start;
		if (mismatches) {
			throw new Error(`${benchCase.file} ${benchCase.functionName}: ${mismatches} falsche Ergebnisse`);
		}
		if (run) {
			durations.push(duration * normCalls / calls);
		}
		else if (duration > maxRunMs) {
			// Jede Eingabe kommt gleich oft dran.
			calls = Math.max(1, Math.floor(calls * maxRunMs / duration / inputs.length)) * inputs.length;
		}
	}
	return durations;
}
