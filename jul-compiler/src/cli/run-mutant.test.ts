import { expect } from 'chai';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import typescript from 'typescript';

import { ParsedDocuments } from '../checker/checker.js';
import { RuntimeSource } from '../emitter/js/bundler.js';
import { findMutants } from '../mutation/find-mutants.js';
import { getReachingTests, measureTestReach } from '../mutation/test-reach.js';
import { executingDirectory } from '../node-util.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
import { removeModuleSyntax } from '../runtime/runtime-shaking.js';
import { reportAtCaller } from '../test-util.js';
import { MutantOutcome, runMutant } from './run-mutant.js';
import { bundleTests, runTestBundle, TestRuntimes } from './test-bundle.js';

describe('runMutant', () => {
	/** Die echte Runtime aus dem Quelltext, wie sie der Build für das Bündeln vorbereitet. */
	const readRuntime = (name: string): RuntimeSource => {
		const filePath = join(executingDirectory, 'runtime', name);
		const { outputText } = typescript.transpileModule(readFileSync(filePath + '.ts', 'utf8'), {
			compilerOptions: { target: typescript.ScriptTarget.ESNext, module: typescript.ModuleKind.ESNext },
		});
		return { js: removeModuleSyntax(outputText), filePath: filePath + '.js' };
	};
	let runtimes: TestRuntimes;
	before(() => {
		runtimes = { runtime: readRuntime('runtime'), testRuntime: readRuntime('test-runtime') };
	});

	const mainPath = resolve('/run-mutant/main.jul');
	const testPath = resolve('/run-mutant/main.test.jul');
	/** Führt den einzigen Mutanten in main.jul aus, mit den Tests, die ihn erreichen. */
	const run = async (code: string, testCode: string): Promise<MutantOutcome> => {
		const host = createInMemoryHost({ [mainPath]: code, [testPath]: testCode }, { platforms: ['node'] });
		const documents: ParsedDocuments = {};
		loadFile(testPath, documents, host);
		const errors = Object.values(documents).flatMap(({ checked }) => checked!.errors.map(({ message }) => message));
		expect(errors, 'ohne Mutation').to.deep.equal([]);
		const result = bundleTests('/run-mutant', [testPath], [mainPath], { documents: documents, host: host }, runtimes);
		if (result.type !== 'bundle') {
			throw new Error('bundle expected');
		}
		const failures: (string | undefined)[] = [];
		const reach = await runTestBundle(result, '/run-mutant', () => { }, testBundle =>
			measureTestReach(testBundle, ({ failure }) => failures.push(failure), {}));
		expect(failures.filter(failure => failure !== undefined), 'ohne Mutation').to.deep.equal([]);
		const mutants = findMutants(documents[mainPath]!, code);
		expect(mutants).to.have.length(1);
		return runMutant({
			rootFolder: '/run-mutant',
			testFilePaths: [testPath],
			documents: documents,
			host: host,
			runtimes: runtimes,
			propertyOptions: {},
		}, mainPath, mutants[0]!, getReachingTests(reach, mainPath, mutants[0]!.functionId));
	};
	const expectOutcome = reportAtCaller((outcome: MutantOutcome, expected: object) => {
		expect(outcome).to.deep.include(expected);
	});

	it('ein Test wird rot', async () => {
		// Mit test statt testProperty rechnete schon der Checker aus, dass das assert nicht gilt.
		expectOutcome(await run(
			'f = (x: Integer) => add(x x)\n',
			'(f) = import(§./main.jul§)\ntest(\n\t§andere§\n\t() => assert(§a§ equal(1 1))\n)\ntestProperty(\n\t§f§\n\t(x: Integer) => assert(§f§ f(x).equal(x.multiply(2)))\n)\n',
		), { type: 'testFailed', testName: 'f' });
	});
	it('der erste von zwei roten Tests zählt', async () => {
		expectOutcome(await run(
			'f = (x: Integer) => add(x x)\n',
			'(f) = import(§./main.jul§)\ntestProperty(\n\t§a§\n\t(x: Integer) => assert(§f§ f(x).equal(x.multiply(2)))\n)\ntestProperty(\n\t§b§\n\t(x: Integer) => assert(§f§ f(x).equal(x.multiply(2)))\n)\n',
		), { type: 'testFailed', testName: 'a' });
	});
	it('kein Test wird rot', async () => {
		expectOutcome(await run(
			'f = (x: Integer) => add(x x)\n',
			'(f) = import(§./main.jul§)\ntestProperty(\n\t§f§\n\t(x: Integer) => assert(§f§ f(x).equal(f(x)))\n)\n',
		), { type: 'survived' });
	});
	it('dass ein Test scheitert, entscheidet der Lauf, nicht der Checker', async () => {
		expectOutcome(await run(
			'f = (x: Integer) => add(x x)\n',
			'(f) = import(§./main.jul§)\ntest(\n\t§f§\n\t() => assert(§f§ f(2).equal(4))\n)\n',
		), { type: 'testFailed', testName: 'f' });
	});
	it('der Checker meldet einen Fehler in einem Importeur', async () => {
		expectOutcome(await run(
			'level = 4\n',
			'(level) = import(§./main.jul§)\nLevel = Or(1 2 3 4)\nx: Level = level\ntest(\n\t§x§\n\t() => assert(§x§ equal(x x))\n)\n',
		), { type: 'checkerError', filePath: testPath });
	});
});
