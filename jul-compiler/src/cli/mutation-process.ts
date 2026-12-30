import { ChildProcess, fork } from 'child_process';
import { join } from 'path';

import { executingDirectory } from '../node-util.js';
import { LibraryTarget } from './build.js';
import { MutantJob, MutationWorker } from './mutation-pool.js';
import { MutantOutcome, MutationProject } from './run-mutant.js';

// Ein Arbeitsprozess für den Mutationstest. Sein Programm ist mutation-worker.ts.

/** Woraus ein Arbeitsprozess das Projekt lädt. */
export interface MutationProjectSource extends Pick<MutationProject, 'rootFolder' | 'testFilePaths' | 'propertyOptions'> {
	configFilePath: string;
	targets: readonly LibraryTarget[];
	/** Je Datei ihr Text im Hauptprozess: Wer während des Laufs speichert, verschiebt sonst die Stellen der Mutanten. */
	sources: Map<string, string>;
}

export type WorkerRequest =
	| { type: 'load'; project: MutationProjectSource; }
	| { type: 'run'; job: MutantJob; };

export type WorkerResponse =
	| { type: 'loaded'; }
	| { type: 'outcome'; outcome: MutantOutcome; }
	/** Eine Exception im Compiler, nicht im Code des Projekts */
	| { type: 'failed'; message: string; };

const workerPath = join(executingDirectory, 'cli', 'mutation-worker.js');

const runningChildren = new Set<ChildProcess>();

/** Ein Prozess in einer Endlosschleife merkt nicht, dass der Hauptprozess weg ist. */
function killRunningChildren(): void {
	runningChildren.forEach(child => child.kill('SIGKILL'));
}

/** Startet einen Arbeitsprozess und wartet, bis er das Projekt geladen hat. */
export async function startMutationProcess(project: MutationProjectSource): Promise<MutationWorker> {
	// Die Ausgaben des Projekts interessieren nicht. advanced, weil Map und bigint nicht durch JSON gehen.
	const child = fork(workerPath, { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
	if (!runningChildren.size) {
		process.on('exit', killRunningChildren);
	}
	runningChildren.add(child);
	const stop = (): void => {
		child.kill('SIGKILL');
		runningChildren.delete(child);
		if (!runningChildren.size) {
			process.off('exit', killRunningChildren);
		}
	};
	/** undefined, wenn der Prozess vor der Antwort endet */
	const request = (message: WorkerRequest): Promise<Exclude<WorkerResponse, { type: 'failed'; }> | undefined> =>
		new Promise((resolve, reject) => {
			const finish = (): void => {
				child.off('message', onMessage);
				child.off('exit', onExit);
				child.off('error', onError);
			};
			const onMessage = (response: WorkerResponse): void => {
				finish();
				if (response.type === 'failed') {
					reject(new Error(response.message));
				}
				else {
					resolve(response);
				}
			};
			const onExit = (): void => {
				finish();
				resolve(undefined);
			};
			const onError = (error: Error): void => {
				finish();
				reject(error);
			};
			child.on('message', onMessage);
			child.on('exit', onExit);
			child.on('error', onError);
			child.send(message, error => {
				if (error) {
					// Der Prozess ist schon vorher geendet, exit kommt nicht noch einmal.
					onExit();
				}
			});
		});
	const loaded = await request({ type: 'load', project: project });
	if (loaded?.type !== 'loaded') {
		stop();
		throw new Error('The mutation worker process ended while loading the project.');
	}
	return {
		run: async job => {
			const response = await request({ type: 'run', job: job });
			return response?.type === 'outcome'
				? response.outcome
				: { type: 'crashed' };
		},
		stop: stop,
	};
}
