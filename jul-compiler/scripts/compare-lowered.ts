import { type CheckResult, getFileCheckResult } from '../src/checker/check-result.js';
import { builtInSymbols, type ParsedDocuments } from '../src/checker/checker.js';
import { irModuleToJs } from '../src/emitter/ir-to-js.js';
import { type BundleEmitOptions, type EmitOptions, syntaxTreeToJsWithMappings } from '../src/emitter/emitter.js';
import { errorInfos } from '../src/compiler-errors.js';
import { floatArithmeticOperators, integerArithmeticOperators } from '../src/emitter/js-operators.js';
import { lowerModule } from '../src/lowering/lower.js';
import { findIrProblems } from '../src/lowering/verify-ir.js';
import { isNamedFunction } from '../src/parser/parser.js';
import { loadFile, type ProjectHost } from '../src/project/project-loader.js';
import * as runtime from '../src/runtime/runtime.js';
import * as testRuntime from '../src/runtime/test-runtime.js';
import { forEachChild, type ParsedFile, type ParseExpression, type PositionedExpression } from '../src/syntax-tree.js';
import { getFreeNames, getJsSyntaxProblem } from './emitted-js-check.js';
import { describeJsDifference, getJsDifference } from './js-difference.js';

/**
 * Vergleicht das JS aus der Zwischendarstellung mit dem, das der Emitter direkt erzeugt. Genutzt von compare-emitted.ts
 * und den Tests.
 */

export interface LoweredComparison {
	/** Dateien mal Varianten, wo eine Datei abweicht, stattdessen ihre Anweisungen auf oberster Ebene */
	outputCount: number;
	equalCount: number;
	/** Gewollte Unterschiede, siehe isImprovedByLowering */
	improvedCount: number;
	differences: string[];
}

export interface OutputComparison {
	/** undefined: die ganze Datei */
	statement: ParseExpression | undefined;
	variant: keyof typeof variants;
	/** undefined: beide Wege ergeben dasselbe. */
	problem: LoweringProblem | undefined;
}

export interface LoweringProblem {
	kind: 'improved' | 'different';
	text: string;
}

const variants = {
	Build: {},
	Test: { checkAssertions: true, coverage: true },
} as const satisfies { [name: string]: EmitOptions; };

export function compareLowered(filePaths: string[], host: ProjectHost): LoweredComparison {
	const documents: ParsedDocuments = {};
	filePaths.forEach(filePath => loadFile(filePath, documents, host));
	const result: LoweredComparison = { outputCount: 0, equalCount: 0, improvedCount: 0, differences: [] };
	for (const [filePath, parsed] of Object.entries(documents)) {
		const source = host.readSource(filePath);
		if (source.type !== 'code') {
			continue;
		}
		for (const { statement, variant, problem } of compareFile(parsed, source.code)) {
			result.outputCount++;
			if (!problem) {
				result.equalCount++;
			}
			else if (problem.kind === 'improved') {
				result.improvedCount++;
			}
			else {
				result.differences.push(`${filePath}${statement ? `:${statement.startRowIndex + 1}` : ''} (${variant})\n${problem.text}`);
			}
		}
	}
	return result;
}

/** Die ganze Datei, bei einem Unterschied dazu jede Anweisung auf oberster Ebene für sich, damit er keinen anderen verdeckt */
export function compareFile(parsed: ParsedFile, sourceCode: string): OutputComparison[] {
	const { expressions, errors } = parsed.checked ?? parsed.syntax;
	if (!expressions || (parsed.extension !== '.jul' && parsed.extension !== '.json')) {
		return [];
	}
	const isValid = errors.every(error => errorInfos[error.code].severity !== 'error');
	return (Object.keys(variants) as (keyof typeof variants)[]).flatMap((variant): OutputComparison[] => {
		const compare = (statements: ParseExpression[]): LoweringProblem | undefined =>
			compareStatements(getFileCheckResult(parsed), statements, expressions, { ...variants[variant], sourceCode: sourceCode }, isValid);
		const file: OutputComparison = { statement: undefined, variant: variant, problem: compare(expressions) };
		if (!file.problem) {
			return [file];
		}
		const statements = expressions.map((statement): OutputComparison => ({ statement: statement, variant: variant, problem: compare([statement]) }));
		return statements.some(({ problem }) => problem)
			? statements
			: [file];
	});
}

/** Jede importierte Datei, ohne sie zu laden */
const bundle: BundleEmitOptions = {
	moduleJs: '$$m0',
	getImportedModule: path => {
		const isForeign = /\.[jt]s$/.test(path);
		return { js: isForeign ? '$$require(1)' : '$$m1', foreign: isForeign, hasDefaultExport: isForeign };
	},
};

/** isValid: Die Datei hat keine Fehler, die Zwischendarstellung muss also vollständig sein. */
function compareStatements(
	checkResult: CheckResult,
	statements: ParseExpression[],
	fileExpressions: readonly ParseExpression[],
	options: EmitOptions,
	isValid: boolean,
): LoweringProblem | undefined {
	const module = lowerModule(checkResult, statements, {
		assertSource: options.checkAssertions
			? options.sourceCode
			: undefined,
		coverage: options.coverage,
		fileExpressions: fileExpressions,
	});
	const lowered = irModuleToJs(module, bundle);
	const syntaxProblem = getJsSyntaxProblem(lowered.js);
	if (syntaxProblem) {
		return { kind: 'different', text: syntaxProblem };
	}
	if (!isValid) {
		// In fehlerhaftem Code ist offen, was das JS tut.
		return undefined;
	}
	const direct = syntaxTreeToJsWithMappings(checkResult, statements, bundle, checkResult.filePath, options);
	const difference = getJsDifference(direct.js, lowered.js);
	const isImproved = !!difference && (statements.some(isImprovedByLowering) || hasMoreLoops(direct.js, lowered.js));
	const problems = [
		...difference && !isImproved
			? [describeJsDifference(direct.js, lowered.js, difference)]
			: [],
		// Eine Verzweigung auf oberster Ebene hat jetzt mehr Anweisungen und damit mehr Stellen.
		...isImproved ? [] : getPositionProblems(direct, lowered),
		...getNameProblems(lowered),
		...getCounterProblems(direct.coverageIds, module.counterIds ?? []),
		...findIrProblems(module, {
			isBuiltin: name => Object.hasOwn(builtInSymbols, name),
			isOuterName: name => fileExpressions.some(expression =>
				!statements.includes(expression) && definesName(expression, name)),
		}),
	];
	if (problems.length) {
		return { kind: 'different', text: problems.join('\n') };
	}
	return isImproved
		? { kind: 'improved', text: '' }
		: undefined;
}

function getCounterProblems(directIds: readonly number[], loweredIds: readonly number[]): string[] {
	// Den Empfänger bei benannten Argumenten übersetzt der direkte Weg zweimal.
	const [direct, lowered] = [directIds, loweredIds].map(ids => [...new Set(ids)].sort((first, second) => first - second).join(' '));
	return direct === lowered
		? []
		: [`  Zähler ${direct}, jetzt ${lowered}`];
}

function definesName(expression: ParseExpression, name: string): boolean {
	switch (expression.type) {
		case 'definition':
			return expression.name.name === name;
		case 'destructuring':
			return expression.fields.fields.some(field => field.name.name === name);
		default:
			return false;
	}
}

/**
 * - Benannte Argumente sind nach der Absenkung gewöhnliche Argumente. Der direkte Emitter macht daraus dagegen nie einen
 *   JS-Operator, und den Empfänger übersetzt er zweimal, wovon ungenutzte Namen für anonyme Funktionen bleiben.
 * - Eine Verzweigung auf oberster Ebene oder in einem assert, die Anweisungen braucht, wird eine Funktion. Der direkte Emitter erzeugt eine je
 *   Zweig und noch eine für das Argument.
 */
function isImprovedByLowering(expression: PositionedExpression): boolean {
	return hasNamedArguments(expression)
		|| containsBranchingOutsideFunction(expression)
		|| containsBranchingInAssert(expression);
}

function containsBranchingInAssert(expression: PositionedExpression): boolean {
	return expression.type === 'functionCall'
		&& !!expression.functionExpression
		&& isNamedFunction(expression.functionExpression, 'assert')
		&& containsBranchingOutsideFunction(expression)
		|| !!forEachChild(expression, child => containsBranchingInAssert(child) || undefined);
}

function containsBranchingOutsideFunction(expression: PositionedExpression): boolean {
	return expression.type === 'branching'
		|| (expression.type !== 'functionLiteral'
			&& !!forEachChild(expression, child => containsBranchingOutsideFunction(child) || undefined));
}

/**
 * Endrekursion wird auch dann zur Schleife, wenn im Rumpf eine Listenschleife steht oder der Aufruf einen Empfänger hat.
 * Der direkte Emitter lässt sie dann als Rekursion.
 */
function hasMoreLoops(directJs: string, loweredJs: string): boolean {
	const countLoops = (js: string): number => js.split('while (true)').length;
	return countLoops(loweredJs) > countLoops(directJs);
}

function hasNamedArguments(expression: PositionedExpression): boolean {
	return expression.type === 'functionCall'
		&& expression.arguments?.type === 'dictionary'
		&& expression.functionExpression?.type === 'reference'
		&& (operatorNames.has(expression.functionExpression.name.name)
			|| (!!expression.prefixArgument && containsFunction(expression.prefixArgument)))
		|| !!forEachChild(expression, child => hasNamedArguments(child) || undefined);
}

const operatorNames: ReadonlySet<string> = new Set(['equal', 'not', ...Object.keys(integerArithmeticOperators), ...Object.keys(floatArithmeticOperators)]);

function containsFunction(expression: PositionedExpression): boolean {
	return expression.type === 'functionLiteral'
		|| !!forEachChild(expression, child => containsFunction(child) || undefined);
}

type Emitted = Pick<ReturnType<typeof irModuleToJs>, 'js' | 'mappings'>;

function getPositionProblems(direct: Emitted, lowered: Emitted): string[] {
	// Mehrere Anweisungen dürfen von derselben Stelle stammen. Von zwei Einträgen für dieselbe Stelle im JS gilt der letzte.
	// Der Zähler eines Zweigs stand bisher bei der Verzweigung, jetzt beim Zweig.
	const getPositions = ({ js, mappings }: Emitted): string => {
		const rows = js.split('\n');
		return [...new Set(mappings.filter((mapping, index) => {
			const next = mappings[index + 1];
			return (next?.generatedLine !== mapping.generatedLine
				|| next.generatedColumn !== mapping.generatedColumn)
				&& !rows[mapping.generatedLine]!.startsWith('_coverageCounts[', mapping.generatedColumn);
		}).map(({ sourceLine, sourceColumn }) => `${sourceLine}:${sourceColumn}`))].join(' ');
	};
	return getPositions(direct) === getPositions(lowered)
		? []
		: [`  Stellen für die Source Map: ${getPositions(direct)}, jetzt ${getPositions(lowered)}`];
}

/** Die gesammelten Namen der Runtime und der Test-Runtime sind genau die, die im JS frei vorkommen. */
function getNameProblems({ js, runtimeNames, testRuntimeNames }: ReturnType<typeof irModuleToJs>): string[] {
	const usedNames = getFreeNames(js).filter(name => Object.hasOwn(runtime, name) || Object.hasOwn(testRuntime, name)).sort().join(' ');
	const collectedNames = [...runtimeNames, ...testRuntimeNames].sort().join(' ');
	return usedNames === collectedNames
		? []
		: [`  Runtime-Namen ${collectedNames}, verwendet werden ${usedNames}`];
}
