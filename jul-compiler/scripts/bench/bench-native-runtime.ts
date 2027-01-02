import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

import { compileC, getOwnPlatform } from '../../src/cli/native-build.js';
import { appendEntries, BenchEntry, BenchResult, formatResult, getMachine, parseArgs, readPrevious, stats } from './bench-log.js';
import { createNativeBenchProgram } from './bench-native-cases.js';
import { getCaseLabel, selectCases } from './bench-runtime-cases.js';
import { measureCases, normCalls } from './bench-runtime-measure.js';

/**
 * Misst dieselben Fälle wie bench-runtime als natives Programm: die Zeit, auch im Verhältnis zu Node, und was ein Aufruf an
 * Speicher anlegt. Speicher zählt ein zweites Programm mit JUL_CHECK_LEAKS, das dabei auch prüft, ob es alles freigibt. Anders als
 * die Zeit ist er bei jedem Lauf gleich, jede Abweichung kommt vom Code.
 *
 * Braucht Zig (siehe native-build.ts).
 *
 * Aufruf: npm run bench-native-runtime [-- --save --note "grund"] [fixture ...]
 */

const timeTarget = 'bench-native-runtime';
const allocationTarget = 'native-allocations';
const byteTarget = 'native-bytes';
/** Wie MAX_RUN_MS in measure.c */
const maxRunMs = 30;
const logPath = join(import.meta.dirname, 'bench-log-native-runtime.tsv');
const chartScript = join(import.meta.dirname, 'bench-chart.mjs');

/** Was measure.c je Fall ausgibt */
interface TimeOutput {
	readonly label: string;
	/** Millisekunden je Aufruf */
	readonly durations: number[];
}

interface MemoryOutput {
	readonly label: string;
	readonly allocations: number;
	readonly bytes: number;
}

function runProgram<Output>(folderPath: string, isMemoryCounted: boolean): Output[] {
	const programPath = resolve(compileC(folderPath, getOwnPlatform(), { checkLeaks: isMemoryCounted, isOptimized: !isMemoryCounted }));
	return execFileSync(programPath, { encoding: 'utf8' })
		.trimEnd()
		.split('\n')
		.map(line => JSON.parse(line) as Output);
}

function formatCount(value: number, previous: BenchEntry | undefined): string {
	const text = value.toFixed(1).padStart(9);
	return !previous || previous.median.toFixed(1) === value.toFixed(1)
		? text
		: `${text} (vorher ${previous.median.toFixed(1)})`;
}

const { save, note, targets } = parseArgs(process.argv.slice(2));
const selectedCases = selectCases(targets);
const program = createNativeBenchProgram(selectedCases);
if (program.type === 'errors') {
	throw new Error(program.errors.map(({ filePath, message, startRowIndex }) => `${filePath}:${startRowIndex + 1} ${message}`).join('\n'));
}
const folderPath = mkdtempSync(join(tmpdir(), 'jul-bench-native-runtime-'));
let times: TimeOutput[];
let memory: MemoryOutput[];
try {
	writeFileSync(join(folderPath, 'program.c'), program.c);
	times = runProgram(folderPath, false);
	memory = runProgram(folderPath, true);
}
finally {
	rmSync(folderPath, { recursive: true, force: true });
}
const nodeResults = await measureCases(selectedCases, maxRunMs);
const timeResults: BenchResult[] = times.map(({ label, durations }) => ({
	label: label,
	values: stats(durations.map(duration => duration * normCalls)),
}));
const allocationResults: BenchResult[] = memory.map(({ label, allocations }) => ({ label: label, values: stats([allocations]) }));
const byteResults: BenchResult[] = memory.map(({ label, bytes }) => ({ label: label, values: stats([bytes]) }));

const [previousTimes, previousAllocations, previousBytes] = [timeTarget, allocationTarget, byteTarget]
	.map(target => readPrevious(logPath, target, getMachine()));
console.log(`${selectedCases.length} Fälle, ms je ${normCalls} Aufrufe`);
timeResults.forEach(({ label, values }, index) => {
	const factor = values.median / nodeResults[index]!.values.median;
	console.log(`${formatResult(label, values, previousTimes?.[label])}  ${factor.toFixed(1)}x Node`);
});
console.log('\nSpeicher je Aufruf:    Anlegevorgänge     Bytes');
selectedCases.map(getCaseLabel).forEach((label, index) => {
	const { allocations, bytes } = memory[index]!;
	console.log(`  ${label.padEnd(32)} ${formatCount(allocations, previousAllocations?.[label])} ${formatCount(bytes, previousBytes?.[label])}`);
});
if (save) {
	appendEntries(logPath, timeResults, timeTarget, note);
	appendEntries(logPath, allocationResults, allocationTarget, note);
	appendEntries(logPath, byteResults, byteTarget, note);
	execFileSync(process.execPath, [chartScript, '--log', logPath, '--target', timeTarget], { stdio: 'inherit' });
}
