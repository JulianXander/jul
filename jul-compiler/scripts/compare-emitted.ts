import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';
import { parseArgs } from 'util';

import { compareLowered, type LoweredComparison } from './compare-lowered.js';
import { describeJsDifference, getJsDifference } from './js-difference.js';
import { createFileSystemHost } from '../src/project/node-host.js';
import { createInMemoryHost } from '../src/project/project-loader.js';
import { createProgramGenerator, programToCode } from './soundness-programs.js';

/**
 * Vergleicht das JS, das der Compiler in diesem Arbeitsverzeichnis erzeugt, mit dem eines früheren Stands, je Modul.
 * Für Umbauten am Emitter, die das JS nicht ändern sollen. Verglichen werden auch die Zuordnungen der Source Map,
 * die benötigten Runtime-Namen und das JS, mit dem Constant Folding rechnet.
 *
 * Aufruf: npm run compare-emitted [-- Optionen] [ordner…]
 *   --against HEAD     der frühere Stand, ein beliebiger Commit
 *   --lowered          statt mit einem früheren Stand den Weg über die Zwischendarstellung mit dem direkten, siehe unten
 *   --programs 1000    Zahl der Programme aus dem Soundness-Generator
 *   --seed 42          ihr Seed
 *   --show 5           so viele Unterschiede zeigen
 *
 * Ohne Ordner: jul-examples, die Fixtures von bench-runtime und yugioh, falls vorhanden. Beide Stände prüfen und
 * emittieren selbst, eine Änderung am Checker zeigt sich also auch. Der frühere Stand liegt derweil unter
 * .compare-emitted. Was als gleich zählt, steht in js-difference.ts. Exit-Code 1 bei Unterschieden.
 *
 * Mit --lowered einzeln je Anweisung auf oberster Ebene, dazu die Prüfung der Zwischendarstellung (verify-ir.ts). Was
 * die Absenkung noch nicht kennt, zählt nicht als Unterschied, sondern steht mit Zahl und Grund dabei.
 */

//#region Compilerstände

const compilerRoot = join(import.meta.dirname, '..');
/** In jul-compiler, damit Node dessen node_modules findet */
const workFolder = join(compilerRoot, '.compare-emitted');

interface Compiler {
	loader: typeof import('../src/project/project-loader.js');
	nodeHost: typeof import('../src/project/node-host.js');
	emitFile: typeof import('../src/emitter/emit-file.js');
	emitter: typeof import('../src/emitter/emitter.js');
	checkResult: typeof import('../src/checker/check-result.js');
}

async function importCompiler(sourceFolder: string): Promise<Compiler> {
	const importModule = (path: string): Promise<any> => import(pathToFileURL(join(sourceFolder, path)).href);
	return {
		// Zuerst: prüft die core-lib
		nodeHost: await importModule('project/node-host.ts'),
		loader: await importModule('project/project-loader.ts'),
		emitFile: await importModule('emitter/emit-file.ts'),
		emitter: await importModule('emitter/emitter.ts'),
		checkResult: await importModule('checker/check-result.ts'),
	};
}

/** Legt src des Commits unter .compare-emitted ab, ohne Index und Arbeitsverzeichnis anzurühren. */
function extractSource(commit: string): string {
	mkdirSync(workFolder, { recursive: true });
	const targetFolder = join(workFolder, 'src');
	const git = (...args: string[]): string => execFileSync('git', args, {
		cwd: join(compilerRoot, '..'),
		encoding: 'utf8',
		env: { ...process.env, GIT_INDEX_FILE: join(workFolder, 'index') },
	});
	git('read-tree', `${commit}:jul-compiler/src`);
	git('checkout-index', '--all', `--prefix=${targetFolder.replaceAll('\\', '/')}/`);
	return targetFolder;
}

//#endregion Compilerstände

//#region Emittieren

interface Emitted {
	js: string;
	/** Alles außer dem JS, was gleich bleiben muss. Ohne die Stellen im JS, die verschiebt schon ein längerer Name. */
	details: string;
}

/** Schlüssel: Datei und Variante */
type EmittedModules = Map<string, Emitted>;

const variants = {
	Build: {},
	Test: { checkAssertions: true, coverage: true },
} as const;

/** Lädt alle Dateien mit gemeinsamen Dokumenten und emittiert jedes Modul, auch die nur importierten. */
function emitModules(compiler: Compiler, filePaths: string[], host: ReturnType<Compiler['nodeHost']['createFileSystemHost']>): EmittedModules {
	const documents: Parameters<Compiler['loader']['loadFile']>[1] = {};
	filePaths.forEach(filePath => compiler.loader.loadFile(filePath, documents, host));
	const modules: EmittedModules = new Map();
	for (const [filePath, parsed] of Object.entries(documents)) {
		const source = host.readSource(filePath);
		if (source.type !== 'code' || parsed.extension === '.ts' || parsed.extension === '.js') {
			continue;
		}
		for (const [variant, options] of Object.entries(variants)) {
			modules.set(`${filePath} (${variant})`, emitOrThrown(() => {
				const { compiled, mappings, ...rest } = compiler.emitFile.emitToJs(
					parsed,
					source.code,
					documents,
					{ moduleJs: '$$m0', getModuleJs: () => '$$m1' },
					options,
				);
				return {
					js: compiled,
					details: JSON.stringify({
						runtimeNames: rest.runtimeNames.toSorted(),
						testRuntimeNames: rest.testRuntimeNames.toSorted(),
						coverageIds: rest.coverageIds,
						sourcePositions: mappings?.map(({ sourceLine, sourceColumn }) => `${sourceLine}:${sourceColumn}`),
					}),
				};
			}));
		}
		if (parsed.extension !== '.jul') {
			continue;
		}
		const expressions = (parsed.checked ?? parsed.syntax).expressions ?? [];
		for (const expression of expressions) {
			if (expression.type === 'definition' && expression.value?.type === 'functionLiteral') {
				const literal = expression.value;
				modules.set(`${filePath} (Constant Folding ${expression.name.name})`, emitOrThrown(() => ({
					// Der Rumpf einer Funktion, mit return
					js: `(() => {${compiler.emitter.functionLiteralToEvaluableJs(compiler.checkResult.getFileCheckResult(parsed), literal)}\n})`,
					details: '',
				})));
			}
		}
	}
	return modules;
}

function emitOrThrown(emit: () => Emitted): Emitted {
	try {
		return emit();
	}
	catch (error) {
		return { js: '', details: `wirft: ${(error as Error).message}` };
	}
}

function findJulFiles(folder: string): string[] {
	return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
		const path = join(folder, entry.name);
		if (entry.isDirectory()) {
			return ['out', 'node_modules', '.git'].includes(entry.name)
				? []
				: findJulFiles(path);
		}
		return entry.name.endsWith('.jul')
			? [path]
			: [];
	});
}

//#endregion Emittieren

//#region Vergleichen

interface Comparison {
	moduleCount: number;
	identicalCount: number;
	equivalentCount: number;
	/** Text je Unterschied */
	differences: string[];
}

function compareModules(oldModules: EmittedModules, newModules: EmittedModules): Comparison {
	const keys = new Set([...oldModules.keys(), ...newModules.keys()]);
	const result: Comparison = { moduleCount: keys.size, identicalCount: 0, equivalentCount: 0, differences: [] };
	for (const key of keys) {
		const oldModule = oldModules.get(key);
		const newModule = newModules.get(key);
		if (!oldModule || !newModule) {
			result.differences.push(`${key}\n  gibt es nur ${oldModule ? 'vorher' : 'jetzt'}`);
			continue;
		}
		const difference = oldModule.js === newModule.js
			? undefined
			: getJsDifference(oldModule.js, newModule.js);
		if (difference) {
			result.differences.push(`${key}\n${describeJsDifference(oldModule.js, newModule.js, difference)}`);
			continue;
		}
		if (oldModule.details !== newModule.details) {
			result.differences.push(`${key}\n  JS gleich, der Rest nicht:\n${getDetailsDifference(oldModule.details, newModule.details)}`);
			continue;
		}
		if (oldModule.js === newModule.js) {
			result.identicalCount++;
		}
		else {
			result.equivalentCount++;
		}
	}
	return result;
}

function getDetailsDifference(oldDetails: string, newDetails: string): string {
	let start = 0;
	while (oldDetails[start] === newDetails[start]) {
		start++;
	}
	const getExcerpt = (details: string): string => details.slice(Math.max(0, start - 60), start + 60);
	return `  - ${getExcerpt(oldDetails)}\n  + ${getExcerpt(newDetails)}`;
}

//#endregion Vergleichen

//#region Hauptprogramm

async function main(): Promise<void> {
	const { values, positionals } = parseArgs({
		options: {
			against: { type: 'string', default: 'HEAD' },
			lowered: { type: 'boolean', default: false },
			programs: { type: 'string', default: '1000' },
			seed: { type: 'string', default: '42' },
			show: { type: 'string', default: '5' },
		},
		allowPositionals: true,
	});
	const folders = positionals.length
		? positionals.map(folder => resolve(folder))
		: [
			join(compilerRoot, '../jul-examples'),
			join(compilerRoot, 'scripts/bench-runtime'),
			resolve('C:/Projects/privat/yugioh'),
		].filter(folder => existsSync(folder));
	const createProgram = createProgramGenerator(Number(values.seed));
	const programs = Object.fromEntries(Array.from({ length: Number(values.programs) }, (_, index) =>
		[`programm-${index}.jul`, programToCode(createProgram())]));
	const programsName = `erzeugte Programme, Seed ${values.seed}`;
	if (values.lowered) {
		const comparisons = [
			...folders.map((folder): [string, LoweredComparison] =>
				[folder, compareLowered(findJulFiles(folder), createFileSystemHost({ platforms: ['node'] }))]),
			[programsName, compareLowered(Object.keys(programs), createInMemoryHost(programs))] as const,
		];
		for (const [name, { statementCount, equalCount, improvedCount, notLowered, differences }] of comparisons) {
			console.log(`${name}: ${statementCount} Anweisungen, ${equalCount} gleich, ${improvedCount} gewollt anders, ${differences.length} verschieden`);
			console.log(`  noch nicht abgesenkt: ${[...notLowered].sort(([, first], [, second]) => second - first).map(([construct, count]) => `${count} ${construct}`).join(', ')}`);
		}
		showDifferences(comparisons.flatMap(([, comparison]) => comparison.differences), Number(values.show));
		return;
	}
	rmSync(workFolder, { recursive: true, force: true });
	let comparisons: [string, Comparison][];
	try {
		const oldCompiler = await importCompiler(extractSource(values.against));
		const newCompiler = await importCompiler(join(compilerRoot, 'src'));
		const compare = (filePaths: string[], createHost: (compiler: Compiler) => Parameters<typeof emitModules>[2]): Comparison =>
			compareModules(
				emitModules(oldCompiler, filePaths, createHost(oldCompiler)),
				emitModules(newCompiler, filePaths, createHost(newCompiler)),
			);
		comparisons = [
			...folders.map((folder): [string, Comparison] => [
				folder,
				// Mit Plattform, sonst werden Importe in .ts und .js nicht aufgelöst.
				compare(findJulFiles(folder), compiler => compiler.nodeHost.createFileSystemHost({ platforms: ['node'] })),
			]),
			[
				programsName,
				compare(Object.keys(programs), compiler => compiler.loader.createInMemoryHost(programs)),
			],
		];
	}
	finally {
		rmSync(workFolder, { recursive: true, force: true });
	}
	for (const [name, { moduleCount, identicalCount, equivalentCount, differences }] of comparisons) {
		console.log(`${name}: ${moduleCount} Ausgaben, ${identicalCount} gleich, ${equivalentCount} gleich bis auf Namen und Klammern, ${differences.length} verschieden`);
	}
	showDifferences(comparisons.flatMap(([, comparison]) => comparison.differences), Number(values.show));
}

function showDifferences(differences: string[], limit: number): void {
	const shownCount = Math.min(limit, differences.length);
	differences.slice(0, shownCount).forEach(difference => console.log(`\n${difference}`));
	if (differences.length > shownCount) {
		console.log(`\n… und ${differences.length - shownCount} weitere (--show ${differences.length})`);
	}
	if (differences.length) {
		process.exitCode = 1;
	}
}

await main();

//#endregion Hauptprogramm
