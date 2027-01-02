import { execFileSync } from 'child_process';
import { existsSync } from 'fs';
import { resolve } from 'path';

import { appendEntries, formatResult, getMachine, parseArgs, readPrevious } from './bench-log.js';
import { fixtureFolder, selectCases } from './bench-runtime-cases.js';
import { measureCases, normCalls, runCount } from './bench-runtime-measure.js';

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

const target = 'bench-runtime';
const logPath = resolve(import.meta.dirname, 'bench-log-runtime.tsv');
const chartScript = resolve(import.meta.dirname, 'bench-chart.mjs');

const { save, note, targets } = parseArgs(process.argv.slice(2));
// Weitere Argumente wählen Fixtures aus (Dateiname ohne .jul), für abwechselnde Läufe einzelner Fälle
const selectedCases = selectCases(targets);
const results = await measureCases(selectedCases);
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
