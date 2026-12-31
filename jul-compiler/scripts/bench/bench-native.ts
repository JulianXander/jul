import { execFileSync } from 'child_process';
import { join, resolve } from 'path';

import { appendEntries, BenchResult, formatResult, getCommit, getMachine, parseArgs, readPrevious, stats } from './bench-log.js';

/**
 * Misst ein natives Programm gegen dasselbe unter Node: engine-bench von yugioh, Partien der KI ohne Oberfläche. Beide Programme
 * laufen abwechselnd, und beide müssen bis auf die Zeiten dasselbe ausgeben.
 *
 * Braucht den gebauten Compiler (npm run build) und Zig.
 *
 * Aufruf: npm run bench-native [-- --save --note "grund"]
 */

const projectFolder = resolve(import.meta.dirname, '../../../../yugioh');
const cliPath = resolve(import.meta.dirname, '../../out/cli/cli.js');
const logPath = join(import.meta.dirname, 'bench-log-native.tsv');
const chartScript = join(import.meta.dirname, 'bench-chart.mjs');
const target = 'engine-bench';
const runCount = 7;
const gameCount = '20';
const repetitionCount = '10';

/** Zeiten enden auf Ms, alles andere ist das Ergebnis der Partien. */
type Output = { readonly [name: string]: number; };

function run(program: string, programArguments: string[]): Output {
	return JSON.parse(execFileSync(program, [...programArguments, gameCount, repetitionCount], { cwd: projectFolder, encoding: 'utf8' }));
}

function getOutcome(output: Output): string {
	return JSON.stringify(Object.entries(output).filter(([name]) => !name.endsWith('Ms')));
}

const { save, note } = parseArgs(process.argv.slice(2));
['engine-bench', 'engine-bench-native'].forEach(name => {
	execFileSync(process.execPath, [cliPath, '--config', `${name}.jul-config.yaml`], { cwd: projectFolder, stdio: ['ignore', 'ignore', 'inherit'] });
});
const programs: { name: string; run: () => Output; }[] = [
	{ name: 'node', run: () => run(process.execPath, ['out/engine-bench/bundle.js']) },
	{ name: 'native', run: () => run(join(projectFolder, 'out/engine-bench-native', process.platform === 'win32' ? 'program.exe' : 'program'), []) },
];
const outputs = Array.from({ length: runCount }, () => programs.map(program => program.run()));
const outcomes = new Set(outputs.flat().map(getOutcome));
if (outcomes.size > 1) {
	throw new Error(`Die Programme spielen verschieden:\n${[...outcomes].join('\n')}`);
}
const results: BenchResult[] = ['gameMs', 'applyMs', 'legalMs'].flatMap(timeName =>
	programs.map(({ name }, index) => ({
		label: `${name} ${timeName.slice(0, -'Ms'.length)}`,
		values: stats(outputs.map(run => run[index]![timeName]!)),
	})));
const previous = readPrevious(logPath, target, getMachine());
results.forEach(({ label, values }) => {
	console.log(formatResult(label, values, previous?.[label]));
});
if (save) {
	appendEntries(logPath, results, target, note, `yugioh ${getCommit(projectFolder)}`);
	execFileSync(process.execPath, [chartScript, '--log', logPath], { stdio: 'inherit' });
}
