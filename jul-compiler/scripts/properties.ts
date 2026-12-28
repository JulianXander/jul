import { readdirSync, readFileSync } from 'fs';

import Mocha from 'mocha';

import { propertyRun } from '../src/test-util.js';

/**
 * Lässt die Property-Tests der Suite mit immer neuen Seeds laufen. In der Suite selbst ist der Seed fest, sie prüft
 * bei jedem Lauf dieselben Werte. Kein Test-Gate.
 * Aufruf: npm run properties [-- --seed 42 --seconds 20]
 * Gezählt wird ab --seed aufwärts, gleicher Seed, gleiche Werte. Je Eigenschaft wird der kürzeste Fund ausgegeben,
 * Exit-Code 1 bei Funden.
 */

function getNumber(name: string, defaultValue: number): number {
	const index = process.argv.indexOf(name);
	return index < 0
		? defaultValue
		: Number(process.argv[index + 1]);
}

interface Failure {
	title: string;
	message: string;
}

const seed = getNumber('--seed', Date.now() % 1000000);
const seconds = getNumber('--seconds', 20);
console.log(`Ab Seed ${seed}, ${seconds} s`);

const mocha = new Mocha({ reporter: class extends Mocha.reporters.Base { override epilogue() { } } });
// Dieselben Tests laufen mehrmals.
mocha.cleanReferencesAfterRun(false);
// Geladen wird hier statt über mocha.loadFilesAsync: Mocha löst die Dateien anders auf, die Tests bekämen ein
// eigenes Exemplar von test-util.ts, und der Seed käme dort nicht an.
mocha.suite.emit('pre-require', globalThis, '', mocha);
const sourceFolder = new URL('../src/', import.meta.url);
const testFiles = readdirSync(sourceFolder, { recursive: true, encoding: 'utf8' })
	.filter(path => path.endsWith('.test.ts'))
	.map(path => new URL(path.replaceAll('\\', '/'), sourceFolder))
	.filter(url => readFileSync(url, { encoding: 'utf8' }).includes('createPropertyCheck('));
for (const url of testFiles) {
	await import(url.href);
}

/** Der erste Lauf führt alle Tests der Dateien aus und merkt sich, welche eine Eigenschaft prüfen. */
const propertyTests = new Set<Mocha.Test>();

function runTests(): Promise<Failure[]> {
	return new Promise(finish => {
		const failures: Failure[] = [];
		let useCount = 0;
		const runner = mocha.run(() => finish(failures));
		runner.on('test', () => {
			useCount = propertyRun.useCount;
		});
		runner.on('test end', test => {
			if (propertyRun.useCount > useCount) {
				propertyTests.add(test);
			}
		});
		runner.on('fail', (test, error) => {
			failures.push({ title: test.fullTitle(), message: error.message });
		});
	});
}

function keepPropertyTests(suite: Mocha.Suite): void {
	suite.tests = suite.tests.filter(test => propertyTests.has(test));
	suite.suites.forEach(keepPropertyTests);
}

const groups = new Map<string, { count: number; shortest: string; }>();
const start = performance.now();
let seedCount = 0;
while (!seedCount || performance.now() - start < seconds * 1000) {
	propertyRun.seed = seed + seedCount;
	const failures = await runTests();
	if (!seedCount) {
		if (!propertyTests.size) {
			throw new Error('Keine Property-Tests gefunden');
		}
		keepPropertyTests(mocha.suite);
	}
	seedCount++;
	failures.forEach(({ title, message }) => {
		const group = groups.get(title);
		groups.set(title, {
			count: (group?.count ?? 0) + 1,
			shortest: group && group.shortest.length <= message.length
				? group.shortest
				: message,
		});
	});
}
[...groups]
	.sort(([, first], [, second]) => second.count - first.count)
	.forEach(([title, { count, shortest }]) => {
		console.log(`\n${count}x ${title}\n  ${shortest}`);
	});
console.log(`\n${seedCount} Seeds, ${propertyTests.size} Eigenschaften`);
console.log(`${groups.size} Eigenschaften verletzt`);
process.exitCode = groups.size
	? 1
	: 0;
