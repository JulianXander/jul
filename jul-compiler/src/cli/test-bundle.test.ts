import { expect } from 'chai';

import { getTestPlatforms, runTestBundle } from './test-bundle.js';

describe('getTestPlatforms', () => {
	it('node ist immer dabei', () => {
		expect(getTestPlatforms([{ platform: 'browser', outputFolderPath: 'out', cli: false }])).to.deep.equal(['browser', 'node']);
	});
	it('node nur einmal', () => {
		expect(getTestPlatforms([{ platform: 'node', outputFolderPath: 'out', cli: false }])).to.deep.equal(['node']);
	});
});

describe('runTestBundle', () => {
	const sourceMap = { version: '3', sources: [], names: [], mappings: '', file: '' };
	/** Ein Bundle ohne Tests, das beim Laden code ausführt und value als Ladefehler exportiert. */
	const runBundle = (code: string, value: string, logs: string[] = []): Promise<unknown> =>
		runTestBundle(
			{ js: `${code}\nexport const $$loadFailures = ${value};`, sourceMap },
			'.',
			text => logs.push(text),
			testBundle => testBundle.$$loadFailures);

	it('ein zweites Bundle im selben Prozess bekommt seine eigenen Exporte', async () => {
		expect(await runBundle('', '[1]')).to.deep.equal([1]);
		expect(await runBundle('', '[2]')).to.deep.equal([2]);
	});
	it('Konsolenausgaben gehen an log', async () => {
		const logs: string[] = [];
		await runBundle(`console.log('a', 1); console.error('b');`, '[]', logs);
		expect(logs).to.deep.equal(['a 1', 'b']);
	});
	it('stellt Konsole und Stacktrace-Länge auch nach einem Fehler beim Laden wieder her', async () => {
		const originalLog = console.log;
		const originalLimit = Error.stackTraceLimit;
		let message: string | undefined;
		try {
			await runBundle(`throw new Error('kaputt');`, '[]');
		}
		catch (error) {
			message = (error as Error).message;
		}
		expect(message).to.equal('kaputt');
		expect(console.log).to.equal(originalLog);
		expect(Error.stackTraceLimit).to.equal(originalLimit);
	});
});
