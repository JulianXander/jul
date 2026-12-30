import { expect } from 'chai';

import { MutantOutcome } from './run-mutant.js';
import { getDefaultWorkerCount, getMutantTimeoutMs, MutantJob, MutantJobOutcome, MutationWorker, runMutationPool } from './mutation-pool.js';

describe('runMutationPool', () => {
	const createJob = (filePath: string): MutantJob => ({
		filePath: filePath,
		mutant: {
			kind: 'number',
			replacement: '',
			functionId: undefined,
			startRowIndex: 0,
			startColumnIndex: 0,
			endRowIndex: 0,
			endColumnIndex: 0,
		},
		tests: [],
	});
	type FakeRun = (filePath: string, workerIndex: number) => Promise<MutantOutcome | { type: 'crashed'; }>;
	/** Ein Lauf mit nachgestellten Prozessen, run ersetzt den Mutanten. log hält fest, was die Prozesse tun. */
	const runPool = async (
		filePaths: string[],
		run: FakeRun,
		{ workerCount = 1, jobsPerWorker = 100 }: { workerCount?: number; jobsPerWorker?: number; } = {},
	) => {
		const log: string[] = [];
		const outcomes: { [filePath: string]: MutantJobOutcome['type']; } = {};
		let startedCount = 0;
		let stoppedCount = 0;
		let error: unknown;
		try {
			await runMutationPool(filePaths.map(createJob), {
				workerCount: workerCount,
				jobsPerWorker: jobsPerWorker,
				startWorker: async (): Promise<MutationWorker> => {
					const workerIndex = startedCount++;
					return {
						run: job => {
							log.push(`${workerIndex} ${job.filePath}`);
							return run(job.filePath, workerIndex);
						},
						stop: () => {
							stoppedCount++;
						},
					};
				},
				getTimeoutMs: () => 5,
				onOutcome: (job, outcome) => {
					outcomes[job.filePath] = outcome.type;
				},
			});
		}
		catch (thrown) {
			error = thrown;
		}
		expect(stoppedCount, 'jeder Prozess ist beendet').to.equal(startedCount);
		return { log: log, outcomes: outcomes, error: error };
	};
	const survive: FakeRun = async () => ({ type: 'survived' });
	const hang = (): Promise<never> => new Promise(() => { });

	it('ein Prozess führt mehrere Mutanten nacheinander aus', async () => {
		const { log, outcomes } = await runPool(['a', 'b'], survive);
		expect(log).to.deep.equal(['0 a', '0 b']);
		expect(outcomes).to.deep.equal({ a: 'survived', b: 'survived' });
	});
	it('mehrere Prozesse teilen sich die Mutanten, höchstens einer je Mutant', async () => {
		const { log } = await runPool(['a', 'b'], survive, { workerCount: 5 });
		expect(log).to.deep.equal(['0 a', '1 b']);
	});
	it('nach jobsPerWorker Mutanten kommt ein neuer Prozess', async () => {
		const { log } = await runPool(['a', 'b', 'c'], survive, { jobsPerWorker: 2 });
		expect(log).to.deep.equal(['0 a', '0 b', '1 c']);
	});
	it('nach einem Timeout läuft der nächste Mutant in einem neuen Prozess', async () => {
		const { log, outcomes } = await runPool(['a', 'b'], async (filePath, workerIndex) =>
			filePath === 'a' ? hang() : survive(filePath, workerIndex));
		expect(log).to.deep.equal(['0 a', '1 b']);
		expect(outcomes).to.deep.equal({ a: 'timeout', b: 'survived' });
	});
	it('ein Absturz in einem gebrauchten Prozess zählt erst, wenn auch ein frischer abstürzt', async () => {
		const { log, outcomes } = await runPool(['a', 'b', 'c'], async (filePath, workerIndex) =>
			filePath === 'c' || filePath === 'b' && workerIndex === 0 ? { type: 'crashed' } : { type: 'survived' });
		expect(log).to.deep.equal(['0 a', '0 b', '1 b', '1 c', '2 c']);
		expect(outcomes).to.deep.equal({ a: 'survived', b: 'survived', c: 'crashed' });
	});
	it('ein Fehler im Compiler bricht den Lauf ab und beendet auch die übrigen Prozesse', async () => {
		const { log, error } = await runPool(['a', 'b', 'c'], async filePath => {
			if (filePath === 'a') {
				throw new Error('kaputt');
			}
			return hang();
		}, { workerCount: 2 });
		expect((error as Error).message).to.equal('kaputt');
		expect(log).to.deep.equal(['0 a', '1 b']);
	});
	it('ein Prozess, der beim Abbruch noch startet, wird auch beendet und führt nichts mehr aus', async () => {
		const log: string[] = [];
		let startedCount = 0;
		let finishStart = (): void => { };
		const secondStart = new Promise<void>(resolve => {
			finishStart = resolve;
		});
		const pool = runMutationPool([createJob('a'), createJob('b')], {
			workerCount: 2,
			jobsPerWorker: 100,
			startWorker: async () => {
				const workerIndex = startedCount++;
				if (workerIndex === 1) {
					await secondStart;
				}
				return {
					run: async job => {
						log.push(`${workerIndex} ${job.filePath}`);
						throw new Error('kaputt');
					},
					stop: () => {
						log.push(`${workerIndex} beendet`);
					},
				};
			},
			getTimeoutMs: () => 5,
			onOutcome: () => { },
		});
		await pool.catch(() => { });
		finishStart();
		await new Promise(resolve => setTimeout(resolve));
		expect(log).to.deep.equal(['0 a', '0 beendet', '1 beendet']);
	});
});

describe('getMutantTimeoutMs', () => {
	it('wächst mit der Dauer der Tests', () => {
		const test = { name: 'a', location: undefined, durationMs: 1000 };
		expect(getMutantTimeoutMs({ tests: [] })).to.equal(20_000);
		expect(getMutantTimeoutMs({ tests: [test, test] })).to.equal(30_000);
	});
});

describe('getDefaultWorkerCount', () => {
	it('ein Drittel der Kerne', () => {
		expect(getDefaultWorkerCount(22, 64e9)).to.equal(7);
	});
	it('weniger bei wenig Speicher', () => {
		expect(getDefaultWorkerCount(22, 16e9)).to.equal(4);
	});
	it('mindestens einer', () => {
		expect(getDefaultWorkerCount(2, 2e9)).to.equal(1);
	});
});
