import { MutationProjectSource, WorkerRequest, WorkerResponse } from './mutation-process.js';
import { MutationProject, runMutant } from './run-mutant.js';
import { loadTestDocuments, readTestRuntimes } from './test-bundle.js';

// Das Programm eines Arbeitsprozesses für den Mutationstest (startMutationProcess).

let project: MutationProject | undefined;

process.on('message', (request: WorkerRequest) => {
	void handleRequest(request).then(
		respond,
		error => respond({ type: 'failed', message: error instanceof Error ? error.stack ?? error.message : String(error) }));
});
process.on('disconnect', () => process.exit());

function respond(response: WorkerResponse): void {
	process.send!(response);
}

async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
	switch (request.type) {
		case 'load':
			project = loadProject(request.project);
			return { type: 'loaded' };
		case 'run': {
			const { filePath, mutant, tests } = request.job;
			return { type: 'outcome', outcome: await runMutant(project!, filePath, mutant, tests) };
		}
		default: {
			const assertNever: never = request;
			throw new Error(`Unexpected request: ${JSON.stringify(assertNever)}`);
		}
	}
}

function loadProject({ rootFolder, testFilePaths, propertyOptions, configFilePath, targets, sources }: MutationProjectSource): MutationProject {
	const { documents, host } = loadTestDocuments(testFilePaths, targets, { configFilePath: configFilePath, hints: false, sources: sources });
	return {
		rootFolder: rootFolder,
		testFilePaths: testFilePaths,
		documents: documents,
		host: host,
		runtimes: readTestRuntimes(),
		propertyOptions: propertyOptions,
	};
}
