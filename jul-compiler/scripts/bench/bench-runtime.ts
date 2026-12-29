import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, resolve } from 'path';
import { pathToFileURL } from 'url';

import {
	appendEntries,
	BenchResult,
	formatResult,
	getMachine,
	parseArgs,
	readPrevious,
	stats,
} from './bench-log.js';
import { BenchCase, benchCases, compileFixture, fixtureFolder, getCaseFunction, verify } from './bench-runtime-cases.js';

/**
 * Wall-Clock Messung des erzeugten Codes, nicht des Compilers: die Fixtures unter
 * scripts/bench/bench-runtime werden geparst, gecheckt und emittiert, danach ruft der Bench ihre
 * Funktionen auf oberster Ebene in einer heißen Schleife auf. Kein Test-Gate, nur Beleg für Umbauten
 * am Emitter und an der Runtime.
 * Emittiert wird gegen src/runtime/runtime.ts (über tsx), also ohne Build und ohne Bundler.
 * Aufruf: npm run bench-runtime [--save] [--note "grund"] [fixture ...]
 * Mit --save wird die Messung an scripts/bench/bench-log-runtime.tsv angehängt, sonst nur verglichen.
 * Protokolliert werden ms je normCalls Aufrufe, unabhängig davon, wie viele ein Durchlauf macht:
 * so bleibt ein Fall vergleichbar, wenn seine Aufrufzahl später angepasst werden muss.
 */

const runCount = 15;
const normCalls = 1_000_000;
const target = 'bench-runtime';
const logPath = resolve(import.meta.dirname, 'bench-log-runtime.tsv');
const chartScript = resolve(import.meta.dirname, 'bench-chart.mjs');
const runtimeUrl = pathToFileURL(resolve(import.meta.dirname, '../../src/runtime/runtime.ts')).href;

async function importFixture(file: string, outFolder: string): Promise<{ [name: string]: unknown; }> {
	const { js, runtimeNames } = compileFixture(file);
	// Die Runtime kommt statt aus dem Bundle über einen Import.
	const outPath = join(outFolder, basename(file, '.jul') + '.mjs');
	writeFileSync(outPath, `import { ${runtimeNames.join(', ')} } from '${runtimeUrl}';
${js}
export default $$m0;`);
	return (await import(pathToFileURL(outPath).href)).default;
}

function measure(benchCase: BenchCase, fn: Function): number[] {
	const { inputs, expected } = benchCase;
	const durations: number[] = [];
	// erster Lauf wärmt den JIT auf und zählt nicht
	for (let run = 0; run <= runCount; run++) {
		// Jedes Ergebnis wird verwendet: ein unbenutztes darf der JIT samt Aufruf wegwerfen, dann
		// misst die Schleife nichts mehr.
		let mismatches = 0;
		const start = performance.now();
		for (let call = 0; call < benchCase.calls; call++) {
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
			durations.push(duration * normCalls / benchCase.calls);
		}
	}
	return durations;
}

const { save, note, targets } = parseArgs(process.argv.slice(2));
// Weitere Argumente wählen Fixtures aus (Dateiname ohne .jul), für abwechselnde Läufe einzelner Fälle
const selectedCases = targets.length
	? benchCases.filter(benchCase => targets.includes(basename(benchCase.file, '.jul')))
	: benchCases;
const outFolder = mkdtempSync(join(tmpdir(), 'jul-bench-runtime-'));
try {
	const modules: { [file: string]: { [name: string]: unknown; }; } = {};
	for (const benchCase of selectedCases) {
		modules[benchCase.file] ??= await importFixture(benchCase.file, outFolder);
	}
	const results: BenchResult[] = selectedCases.map(benchCase => {
		const measured = getCaseFunction(benchCase, modules[benchCase.file]!);
		verify(benchCase, measured);
		return {
			label: benchCase.label ?? `${basename(benchCase.file, '.jul')}/${benchCase.functionName}`,
			values: stats(measure(benchCase, measured)),
		};
	});
	const previous = readPrevious(logPath, target, getMachine());
	console.log(fixtureFolder);
	console.log(`  ${selectedCases.length} Fälle, je ${runCount} Durchläufe, ms je ${normCalls} Aufrufe`);
	results.forEach(({ label, values }) =>
		console.log(formatResult(label, values, previous?.[label])));
	if (save) {
		appendEntries(logPath, results, target, note);
		console.log(`  protokolliert: ${logPath}`);
		if (existsSync(logPath)) {
			execFileSync(process.execPath, [chartScript, '--log', logPath, '--machine', getMachine()], { stdio: 'inherit' });
		}
	}
	else {
		console.log('  zum Protokollieren: npm run bench-runtime -- --save --note "grund"');
	}
}
finally {
	rmSync(outFolder, { recursive: true, force: true });
}
