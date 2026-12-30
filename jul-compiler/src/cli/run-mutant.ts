import { ParsedDocuments } from '../checker/checker.js';
import { CompilerError, errorInfos } from '../compiler-errors.js';
import { applyMutant, Mutant } from '../mutation/find-mutants.js';
import { createTestSelection, ReachingTest } from '../mutation/test-reach.js';
import { ProjectHost } from '../project/project-loader.js';
import { replaceSource } from '../project/replace-source.js';
import { TestRunOptions } from '../runtime/test-runtime.js';
import { bundleTests, errorCodesDecidedByRun, runTestBundle, TestRuntimes } from './test-bundle.js';

/** Das geladene Projekt ohne Mutation: Es hat keine Fehler (außer errorCodesDecidedByRun), und alle Tests sind grün. */
export interface MutationProject {
	rootFolder: string;
	testFilePaths: string[];
	documents: ParsedDocuments;
	host: ProjectHost;
	runtimes: TestRuntimes;
	/** Wie im Lauf ohne Mutation, sonst prüfte testProperty andere Werte. */
	propertyOptions: Pick<TestRunOptions, 'seed' | 'caseCount'>;
}

/** Wer den Mutanten zuerst bemerkt hat, oder survived. */
export type MutantOutcome =
	| { type: 'checkerError'; filePath: string; error: CompilerError; }
	/** Eine Testdatei ließ sich nicht laden. */
	| { type: 'loadFailed'; testFilePath: string; failure: string; }
	| { type: 'testFailed'; testName: string; failure: string; }
	| { type: 'survived'; };

/**
 * Baut den Mutanten im Speicher in das Projekt ein und sucht, was ihn bemerkt: erst der Checker, dann die Tests bis zum
 * ersten roten. tests sind die, die seine Stelle erreichen (getReachingTests).
 */
export async function runMutant(
	project: MutationProject,
	filePath: string,
	mutant: Mutant,
	tests: readonly Pick<ReachingTest, 'name' | 'location'>[],
): Promise<MutantOutcome> {
	const source = project.host.readSource(filePath);
	if (source.type !== 'code') {
		throw new Error(`Cannot read ${filePath}: ${source.type}`);
	}
	const { documents, host, checkedPaths } = replaceSource(project.documents, project.host, filePath, applyMutant(source.code, mutant));
	for (const checkedPath of checkedPaths) {
		const error = documents[checkedPath]!.checked!.errors.find(({ code }) =>
			errorInfos[code].severity === 'error'
			&& !errorCodesDecidedByRun.includes(code));
		if (error) {
			return { type: 'checkerError', filePath: checkedPath, error: error };
		}
	}
	const result = bundleTests(project.rootFolder, project.testFilePaths, [], { documents: documents, host: host }, project.runtimes);
	if (result.type === 'errors') {
		// Bündelfehler betreffen fremden Code, den ein Mutant nicht ändert.
		throw new Error(`Bundling failed: ${result.errors.map(error => error.message).join(', ')}`);
	}
	// Ohne Source Map: Sie wäre größer als das Bundle, und die Stelle im Stacktrace braucht hier niemand.
	return runTestBundle({ js: result.js }, project.rootFolder, () => { }, (testBundle): MutantOutcome => {
		for (const [testFilePath, loadFailure] of testBundle.$$loadFailures) {
			if (loadFailure) {
				return { type: 'loadFailed', testFilePath: testFilePath, failure: testBundle._getLoadFailure(loadFailure).failure };
			}
		}
		let outcome: MutantOutcome = { type: 'survived' };
		testBundle._runTests(
			({ name, failure }) => {
				if (failure !== undefined) {
					outcome = { type: 'testFailed', testName: name, failure: failure };
				}
			},
			{ ...project.propertyOptions, isSelected: createTestSelection(tests), stopAfterFailure: true });
		return outcome;
	});
}
