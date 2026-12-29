import { expect } from 'chai';
import { readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

import { createTestReport, formatLoadFailure, formatTestResult, formatTestSummary, getTestPlatforms, parseCaseCount, parseSeed, toCwdRelativeLocation, toReportResult } from './test-runner.js';
import { stripAnsi } from '../test-util.js';

describe('toCwdRelativeLocation', () => {
	it('macht eine file-URL aus dem Stack relativ', () => {
		expect(toCwdRelativeLocation({ file: pathToFileURL(resolve('src/a.jul')).href, row: 4, column: 3 }))
			.to.deep.equal({ file: join('src', 'a.jul'), row: 4, column: 3 });
	});
	it('macht einen absoluten Pfad relativ', () => {
		expect(toCwdRelativeLocation({ file: resolve('a.jul'), row: 4, column: 3 }))
			.to.deep.equal({ file: 'a.jul', row: 4, column: 3 });
	});
	it('lässt eine relative Stelle des Emitters stehen', () => {
		expect(toCwdRelativeLocation({ file: 'b.jul', row: 7, column: 2 }))
			.to.deep.equal({ file: 'b.jul', row: 7, column: 2 });
	});
});

describe('getTestPlatforms', () => {
	it('node ist immer dabei', () => {
		expect(getTestPlatforms([{ platform: 'browser', outputFolderPath: 'out', cli: false }])).to.deep.equal(['browser', 'node']);
	});
	it('node nur einmal', () => {
		expect(getTestPlatforms([{ platform: 'node', outputFolderPath: 'out', cli: false }])).to.deep.equal(['node']);
	});
});

describe('formatTestResult', () => {
	const location = { file: 'a.test.jul', row: 3, column: 1 };
	it('passed', () => {
		expect(stripAnsi(formatTestResult({ name: 'a', location: location, failure: undefined, durationMs: 1 }))).to.equal('✓ a');
	});
	it('testProperty: alle Werte oder eine Stichprobe', () => {
		const format = (count: number, isComplete: boolean): string =>
			stripAnsi(formatTestResult({ name: 'a', location: location, failure: undefined, durationMs: 1, cases: { count: count, isComplete: isComplete } }));
		expect(format(12, true)).to.equal('✓ a - all 12 cases');
		expect(format(1, true)).to.equal('✓ a - all 1 case');
		expect(format(100, false)).to.equal('✓ a - 100 cases');
	});
	it('failed-with-location-of-exception', () => {
		expect(stripAnsi(formatTestResult({
			name: 'a',
			location: location,
			failure: 'threw Error: kaputt',
			failureKind: 'threw',
			failureLocation: { file: 'b.jul', row: 4, column: 2 },
			durationMs: 1,
		}))).to.equal('✗ a (a.test.jul:3:1)\n    threw Error: kaputt (b.jul:4:2)');
	});
	it('eine Exception mit ihrem Stacktrace', () => {
		expect(stripAnsi(formatTestResult({
			name: 'a',
			location: location,
			failure: 'threw Error: kaputt',
			failureKind: 'threw',
			failureLocation: { file: 'b.jul', row: 4, column: 2 },
			stack: '    at f (C:\\x\\b.jul:4:2)',
			durationMs: 1,
		}))).to.equal('✗ a (a.test.jul:3:1)\n    threw Error: kaputt (b.jul:4:2)\n        at f (C:\\x\\b.jul:4:2)');
	});
	it('ein verletztes assert direkt im Test ohne Stacktrace', () => {
		expect(stripAnsi(formatTestResult({
			name: 'a',
			location: location,
			failure: 'assert failed: m',
			failureKind: 'assert',
			failureLocation: { file: 'a.test.jul', row: 4, column: 2 },
			stack: '    at _assert (runtime.ts:1:1)\n    at Object.$test1 (C:\\x\\a.test.jul:4:2)\n    at _runTests (test-runtime.ts:1:1)',
			durationMs: 1,
		}))).to.equal('✗ a (a.test.jul:3:1)\n    assert failed: m (a.test.jul:4:2)');
	});
	it('ein verletztes assert in einer aufgerufenen Funktion mit Stacktrace', () => {
		expect(stripAnsi(formatTestResult({
			name: 'a',
			location: location,
			failure: 'assert failed: m',
			failureKind: 'assert',
			failureLocation: { file: 'b.jul', row: 7, column: 3 },
			stack: '    at f (C:\\x\\b.jul:7:3)\n    at Object.$test1 (C:\\x\\a.test.jul:4:2)',
			durationMs: 1,
		}))).to.equal('✗ a (a.test.jul:3:1)\n    assert failed: m (b.jul:7:3)\n        at f (C:\\x\\b.jul:7:3)\n        at Object.$test1 (C:\\x\\a.test.jul:4:2)');
	});
	it('eine mehrzeilige Meldung: die Stelle hinter der ersten Zeile, der Rest eingerückt', () => {
		expect(stripAnsi(formatTestResult({
			name: 'a',
			location: location,
			failure: 'assert failed: m\n  a.not()  →  false',
			failureKind: 'assert',
			failureLocation: { file: 'b.jul', row: 4, column: 2 },
			durationMs: 1,
		}))).to.equal('✗ a (a.test.jul:3:1)\n    assert failed: m (b.jul:4:2)\n      a.not()  →  false');
	});
});

describe('formatTestSummary', () => {
	const noFailures = { failedCount: 0, skippedCount: 0, loadFailedCount: 0, errorCount: 0 };
	it('alle grün ohne Fehler im Code', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 2 }))).to.equal('tests passed - 2 tests');
	});
	it('alle grün, aber Fehler im Code: kein "passed", mit Fehleranzahl', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 1, errorCount: 1 }))).to.equal('tests finished with errors - 1 test, 1 error');
	});
	it('fehlgeschlagen ohne Fehler im Code', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 2, failedCount: 1 }))).to.equal('tests failed - 2 tests, 1 failed');
	});
	it('fehlgeschlagen und Fehler im Code: nennt die Fehleranzahl', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 2, failedCount: 1, errorCount: 2 }))).to.equal('tests failed - 2 tests, 1 failed, 2 errors');
	});
	it('mit Coverage die Quote am Ende', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 2, coverage: { coveredCount: 412, functionCount: 473 } }))).to.equal('tests passed - 2 tests, coverage 87 % (412/473 functions)');
	});
	it('Coverage rundet ab, 100 % nur wenn alles lief', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 1, coverage: { coveredCount: 999, functionCount: 1000 } }))).to.equal('tests passed - 1 test, coverage 99 % (999/1000 functions)');
	});
	it('Coverage ohne Funktionsliterale ohne Quote', () => {
		expect(stripAnsi(formatTestSummary({ ...noFailures, testCount: 1, coverage: { coveredCount: 0, functionCount: 0 } }))).to.equal('tests passed - 1 test, coverage - (0 functions)');
	});
});

describe('formatLoadFailure', () => {
	it('nennt die Datei und die Stelle des Fehlers', () => {
		expect(stripAnsi(formatLoadFailure('a.test.jul', { failure: 'assert failed: m', failureKind: 'assert', failureLocation: { file: 'b.jul', row: 7, column: 2 } })))
			.to.equal('✗ a.test.jul failed to load\n    assert failed: m (b.jul:7:2)');
	});
});

describe('createTestReport', () => {
	const reportPath = join(tmpdir(), 'jul-test-report.test.jsonl');
	afterEach(() => {
		rmSync(reportPath, { force: true });
	});
	it('writes-one-json-line-per-event', () => {
		const writeReport = createTestReport(reportPath);
		writeReport({ type: 'finished', testCount: 1, failedCount: 0, skippedCount: 0 });
		writeReport({ type: 'finished', testCount: 2, failedCount: 1, skippedCount: 0 });
		expect(readFileSync(reportPath, 'utf8').split('\n')).to.deep.equal([
			'{"type":"finished","testCount":1,"failedCount":0,"skippedCount":0}',
			'{"type":"finished","testCount":2,"failedCount":1,"skippedCount":0}',
			'',
		]);
	});
	// Ein zweiter Lauf hängt nicht an den ersten an.
	it('clears-existing-file', () => {
		writeFileSync(reportPath, 'alt\n');
		createTestReport(reportPath);
		expect(readFileSync(reportPath, 'utf8')).to.equal('');
	});
	it('result-has-absolute-paths', () => {
		expect(toReportResult({
			name: 'a',
			location: { file: 'a.test.jul', row: 3, column: 1 },
			failure: 'threw Error: kaputt',
			failureKind: 'threw',
			failureLocation: { file: join('src', 'b.jul'), row: 4, column: 2 },
			stack: '    at f',
			durationMs: 5,
		})).to.deep.equal({
			type: 'result',
			file: resolve('a.test.jul'),
			name: 'a',
			location: { file: resolve('a.test.jul'), row: 3, column: 1 },
			failure: 'threw Error: kaputt',
			failureLocation: { file: resolve('src', 'b.jul'), row: 4, column: 2 },
			stack: '    at f',
			durationMs: 5,
		});
	});
});

describe('parseSeed', () => {
	it('Zahl', () => {
		expect(parseSeed('0')).to.equal(0);
		expect(parseSeed('123')).to.equal(123);
	});
	it('random würfelt bei jedem Aufruf eine ganze Zahl, die sich wieder angeben lässt', () => {
		const seeds = Array.from({ length: 20 }, () => parseSeed('random'));
		expect(new Set(seeds).size).to.be.greaterThan(1);
		expect(seeds.map(seed => parseSeed(String(seed)))).to.deep.equal(seeds);
	});
	it('anderes ist ein Fehler', () => {
		for (const text of ['abc', '-1', '1.5', '1e3', ' 1', '99999999999999999999']) {
			expect(() => parseSeed(text), text).to.throw(`Invalid value for option --seed: ${text}. Expected a whole number or random.`);
		}
	});
});

describe('parseCaseCount', () => {
	it('positive ganze Zahl', () => {
		expect(parseCaseCount('5000')).to.equal(5000);
	});
	it('anderes ist ein Fehler', () => {
		for (const text of ['0', 'random', '-1', '1.5', '99999999999999999999']) {
			expect(() => parseCaseCount(text), text).to.throw(`Invalid value for option --cases: ${text}. Expected a positive whole number.`);
		}
	});
});
