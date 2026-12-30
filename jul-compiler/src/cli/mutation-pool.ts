import { Mutant } from '../mutation/find-mutants.js';
import { ReachingTest } from '../mutation/test-reach.js';
import { MutantOutcome } from './run-mutant.js';

// Verteilt Mutanten auf Arbeitsprozesse: Ein Mutant kann endlos laufen oder den Prozess beenden, und Node gibt geladene
// Module nie frei. Was ein Arbeitsprozess ist, bestimmt der Aufrufer (mutation-process.ts).

//#region Typen

export interface MutantJob {
	filePath: string;
	mutant: Mutant;
	/** Die Tests, die seine Stelle erreichen, mit ihrer Dauer ohne Mutation */
	tests: readonly ReachingTest[];
}

export type MutantJobOutcome =
	| MutantOutcome
	| { type: 'timeout'; }
	/** Der Prozess endete, auch in einem zweiten, frischen. */
	| { type: 'crashed'; };

/** Führt einen Mutanten nach dem anderen aus. */
export interface MutationWorker {
	/** crashed, wenn der Prozess dabei endet. Danach ist er nicht mehr zu gebrauchen. Wirft bei einem Fehler im Compiler. */
	run(job: MutantJob): Promise<MutantOutcome | { type: 'crashed'; }>;
	/** Beendet den Prozess, auch wenn er gerade in einer Endlosschleife steckt. */
	stop(): void;
}

export interface MutationPoolOptions {
	workerCount: number;
	/** Nach so vielen Mutanten wird ein Prozess ersetzt, sein Speicher wächst mit jedem. */
	jobsPerWorker: number;
	/** Liefert einen Prozess, der das Projekt schon geladen hat: Das Laden zählt nicht zum Zeitlimit. */
	startWorker: () => Promise<MutationWorker>;
	getTimeoutMs: (job: MutantJob) => number;
	onOutcome: (job: MutantJob, outcome: MutantJobOutcome) => void;
}

//#endregion Typen

/** Führt alle Mutanten aus. Die Ergebnisse kommen in der Reihenfolge, in der sie feststehen. */
export async function runMutationPool(jobs: readonly MutantJob[], options: MutationPoolOptions): Promise<void> {
	const { workerCount, jobsPerWorker, startWorker, getTimeoutMs, onOutcome } = options;
	const queue = [...jobs];
	const workers = new Set<MutationWorker>();
	let isAborted = false;
	/** undefined, wenn der Lauf inzwischen abgebrochen ist */
	const start = async (): Promise<MutationWorker | undefined> => {
		const worker = await startWorker();
		if (isAborted) {
			worker.stop();
			return undefined;
		}
		workers.add(worker);
		return worker;
	};
	const stop = (worker: MutationWorker): void => {
		workers.delete(worker);
		worker.stop();
	};
	const runNextJobs = async (): Promise<void> => {
		let worker: MutationWorker | undefined;
		let jobCount = 0;
		let job: MutantJob | undefined;
		while (!isAborted && (job = queue.shift())) {
			if (worker && jobCount >= jobsPerWorker) {
				stop(worker);
				worker = undefined;
			}
			if (!worker) {
				worker = await start();
				jobCount = 0;
				if (!worker) {
					return;
				}
			}
			let outcome = await runWithTimeout(worker, job, getTimeoutMs(job));
			if (outcome.type === 'crashed' && jobCount) {
				// Vielleicht lag es am Speicher, den die Mutanten davor belegt haben.
				stop(worker);
				worker = await start();
				if (!worker) {
					return;
				}
				outcome = await runWithTimeout(worker, job, getTimeoutMs(job));
			}
			jobCount++;
			if (outcome.type === 'crashed' || outcome.type === 'timeout') {
				stop(worker);
				worker = undefined;
			}
			onOutcome(job, outcome);
		}
		if (worker) {
			stop(worker);
		}
	};
	try {
		await Promise.all(Array.from({ length: Math.min(workerCount, jobs.length) }, runNextJobs));
	}
	finally {
		// Nach einem Fehler laufen die übrigen Prozesse noch.
		isAborted = true;
		workers.forEach(stop);
	}
}

async function runWithTimeout(worker: MutationWorker, job: MutantJob, timeoutMs: number): Promise<MutantJobOutcome> {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<MutantJobOutcome>(resolve => {
		timer = setTimeout(() => resolve({ type: 'timeout' }), timeoutMs);
	});
	try {
		return await Promise.race([worker.run(job), timeout]);
	}
	finally {
		clearTimeout(timer);
	}
}

/**
 * Großzügig, ein zu knappes Limit zählte einen langsamen Mutanten als bemerkt: Prüfen und Bündeln dauern einige Sekunden,
 * dazu die Tests, die mit vielen Prozessen nebeneinander langsamer laufen als allein.
 */
export function getMutantTimeoutMs({ tests }: Pick<MutantJob, 'tests'>): number {
	const testsMs = tests.reduce((sum, { durationMs }) => sum + durationMs, 0);
	return 20_000 + 5 * testsMs;
}

/** Je Mutant bleibt ein Bundle im Speicher, bei einem großen Projekt rund 15 MB. */
export const defaultJobsPerWorker = 50;

/**
 * Standard für workerCount. Ein Drittel der Kerne: Gemessen auf 22 Kernen brachten mehr als 8 Prozesse nichts, das
 * Laden je Prozess dauert dann länger. Bei wenig Speicher weniger, ein Prozess belegt bei einem großen Projekt bis 2 GB.
 */
export function getDefaultWorkerCount(coreCount: number, totalMemoryBytes: number): number {
	return Math.max(1, Math.floor(Math.min(coreCount / 3, totalMemoryBytes / 4e9)));
}
