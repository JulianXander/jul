import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { getFileCheckResult } from '../../src/checker/check-result.js';
import type { ParsedDocuments } from '../../src/checker/checker.js';
import { setFunctionLiteralToJs } from '../../src/checker/constant-folding.js';
import { compileC, getOwnPlatform } from '../../src/cli/native-build.js';
import { errorInfos } from '../../src/compiler-errors.js';
import { createNativeProgram, type NativeProgramResult } from '../../src/emitter/c/native-program.js';
import { emitModule } from '../../src/emitter/js/emitter.js';
// Lädt die core-lib für den Checker
import '../../src/project/node-host.js';
import { createInMemoryHost, loadFile } from '../../src/project/project-loader.js';
import * as runtime from '../../src/runtime/runtime.js';
import { standaloneModule } from '../../src/test-util.js';
import { isRecord, valuesToLine } from './native-log.js';
import { valueToText } from '../soundness/soundness-check.js';
import { createProgramGenerator, programToCode } from '../soundness/soundness-programs.js';

/**
 * Vergleicht erzeugte Programme (soundness-programs.ts) nativ und in JS: Beide rufen die Funktion mit denselben Argumenten auf und
 * geben jedes Ergebnis aus. Die Programme liegen zusammen in einer C-Datei, sonst kostete jedes einen eigenen Lauf des C-Compilers.
 * Was es nativ noch nicht gibt, wird übergangen.
 */

export interface ComparedProgram {
	readonly code: string;
	readonly c: string;
	readonly expected: string;
}

export interface GeneratedDifference {
	readonly code: string;
	readonly expected: string;
	readonly actual: string;
}

export interface GeneratedComparison {
	/** Programme ohne Fehler im Code */
	readonly validCount: number;
	/** Davon die, die sich für native übersetzen lassen */
	readonly comparedCount: number;
	readonly differences: readonly GeneratedDifference[];
}

const callsPerProgram = 6;
const runtimeNames = Object.keys(runtime);

/** Ein Argument als JUL-Code. Als Wert sieht ein Float aus wie ein Bruch oder ein großer Integer. */
function valueToCode(value: unknown): string {
	if (typeof value === 'number' && !Number.isSafeInteger(value)) {
		return Number.isInteger(value)
			? `${BigInt(value)}f`
			: `${value}f`;
	}
	if (value instanceof Error) {
		return `error(§${value.message}§)`;
	}
	return Array.isArray(value)
		? `[${value.map(valueToCode).join(' ')}]`
		: isRecord(value)
			? `[${Object.entries(value).map(([name, field]) => `${name} = ${valueToCode(field)}`).join(' ')}]`
			: valueToText(value);
}

/** Die Ausgabe in JS. Ein Abbruch steht mit seiner Meldung am Ende, wie nativ. */
function runJs(js: string): string {
	const lines: string[] = [];
	const values = runtimeNames.map(name => name === 'systemLog'
		? {
			write: (...args: unknown[]) => {
				lines.push(valuesToLine(args));
			},
		}
		: runtime[name as keyof typeof runtime]);
	try {
		new Function(...runtimeNames, js)(...values);
	}
	catch (error) {
		lines.push(`Error: ${(error as Error).message}`);
	}
	return lines.join('\n');
}

interface ComparisonAttempt {
	/** undefined, wenn sich das Programm nicht vergleichen lässt. Dann steht in errors oder exception, warum. */
	readonly program?: ComparedProgram;
	/** Hat der Checker etwas gemeldet? */
	readonly isValid: boolean;
	readonly errors: readonly string[];
	readonly exception?: Error;
}

export function createComparedProgram(code: string): ComparisonAttempt {
	const filePath = 'main.jul';
	const documents: ParsedDocuments = {};
	loadFile(filePath, documents, createInMemoryHost({ [filePath]: code }));
	const parsed = documents[filePath]!;
	const codeErrors = [...parsed.syntax.errors, ...parsed.checked?.errors ?? []].filter(({ code: errorCode }) => errorInfos[errorCode].severity === 'error');
	if (codeErrors.length) {
		return { isValid: false, errors: codeErrors.map(({ message }) => message) };
	}
	let native: NativeProgramResult;
	try {
		native = createNativeProgram(filePath, documents);
	}
	catch (error) {
		return { isValid: true, errors: [], exception: error as Error };
	}
	if (native.type === 'errors') {
		return { isValid: true, errors: native.errors.map(({ message }) => message) };
	}
	const { js } = emitModule(getFileCheckResult(parsed), parsed.syntax.expressions!, standaloneModule);
	return { isValid: true, errors: [], program: { code: code, c: native.c, expected: runJs(js) } };
}

/** Alle Programme in einer C-Datei: Jedes bekommt eigene Namen, main wählt eines über seine Nummer. */
function combinePrograms(programs: readonly ComparedProgram[]): string {
	return [
		'#include "runtime.c"',
		...programs.map(({ c }, index) => c
			.replace('#include "runtime.c"', '')
			.replace('int main(', `static int main_program_${index}(`)
			// Nur vom Compiler vergebene Namen enden so.
			.replaceAll(/\b(?!INT64|main_program)([A-Za-z]\w*_\d+)\b/g, `$1_p${index}`)),
		'int main(int argumentCount, char **arguments) {',
		'\tswitch (atoi(arguments[1])) {',
		...programs.map((_, index) => `\t\tcase ${index}: return main_program_${index}(argumentCount, arguments);`),
		'\t}',
		'\treturn 2;',
		'}',
		'',
	].join('\n');
}

/** Welchen Wert eine Verzweigung ohne passenden Zweig in ihrer Meldung nennt, schreibt JS anders: Ein Dictionary ist dort [object Object]. */
function hideUnmatchedValues(output: string): string {
	// Der Wert kann selbst so ein Error sein.
	return output.replaceAll(/\[Error: .*? did not match any branch\]( did not match any branch\])*/g, '[Error: … did not match any branch]');
}

/** JS stellt Felder, deren Schlüssel wie eine Zahl aussieht, nach vorn. Dann zählt nur, dass dieselben Zeichen dastehen. */
function isSameOutput(expected: string, actual: string): boolean {
	const sort = (text: string): string => [...text].sort().join('');
	return hideUnmatchedValues(expected) === hideUnmatchedValues(actual)
		|| (/'-?\d+':/.test(expected) && sort(expected) === sort(actual));
}

/** Baut die Programme, führt jedes aus und liefert die mit einer anderen Ausgabe als in JS. */
export function comparePrograms(programs: readonly ComparedProgram[], folderPath: string): GeneratedDifference[] {
	mkdirSync(folderPath, { recursive: true });
	writeFileSync(join(folderPath, 'program.c'), combinePrograms(programs));
	const programPath = resolve(compileC(folderPath, getOwnPlatform(), { checkLeaks: true, isOptimized: false }));
	return programs.flatMap(({ code, expected }, index): GeneratedDifference[] => {
		const { stdout, stderr, status, signal } = spawnSync(programPath, [String(index)], { encoding: 'utf8', timeout: 20000 });
		const actual = `${stdout}${stderr}${status ? '' : signal ?? ''}`.trimEnd();
		return isSameOutput(expected.trimEnd(), actual)
			? []
			: [{ code: code, expected: expected, actual: actual }];
	});
}

/** seconds: So lange entstehen Programme, Übersetzen und Ausführen kommen dazu. */
export function compareGenerated(seed: number, seconds: number, folderPath: string): GeneratedComparison {
	// Der Checker rechnete die Aufrufe sonst schon beim Übersetzen aus, und beide Ziele gäben nur noch das Ergebnis aus.
	setFunctionLiteralToJs(() => {
		throw new Error('no folding');
	});
	const createProgram = createProgramGenerator(seed);
	const programs: ComparedProgram[] = [];
	const exceptions: GeneratedDifference[] = [];
	let validCount = 0;
	const end = performance.now() + seconds * 1000;
	while (performance.now() < end) {
		const generated = createProgram();
		const calls = generated.argumentSets.slice(0, callsPerProgram)
			.map(args => `log(f(${args.map(({ value }) => valueToCode(value)).join(' ')}))`);
		const code = ['log = systemLog/write', programToCode(generated), ...calls].join('\n');
		const { isValid, program, exception } = createComparedProgram(code);
		if (isValid) {
			validCount++;
		}
		if (program) {
			programs.push(program);
		}
		if (exception) {
			exceptions.push({ code: code, expected: 'ein Programm oder eine Meldung', actual: exception.stack ?? exception.message });
		}
	}
	const differences = comparePrograms(programs, folderPath);
	return { validCount: validCount, comparedCount: programs.length, differences: [...exceptions, ...differences] };
}
