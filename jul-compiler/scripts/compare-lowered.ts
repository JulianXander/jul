import { type CheckResult, getFileCheckResult } from '../src/checker/check-result.js';
import { builtInSymbols, type ParsedDocuments } from '../src/checker/checker.js';
import { irModuleToJs } from '../src/emitter/ir-to-js.js';
import { syntaxTreeToJsWithMappings } from '../src/emitter/emitter.js';
import { errorInfos } from '../src/compiler-errors.js';
import { floatArithmeticOperators, integerArithmeticOperators } from '../src/emitter/js-operators.js';
import type { IrModule } from '../src/lowering/ir.js';
import { lowerModule, NotLoweredError } from '../src/lowering/lower.js';
import { findIrProblems } from '../src/lowering/verify-ir.js';
import { loadFile, type ProjectHost } from '../src/project/project-loader.js';
import * as runtime from '../src/runtime/runtime.js';
import { forEachChild, type ParsedFile, type ParseExpression, type PositionedExpression } from '../src/syntax-tree.js';
import { getFreeNames, getJsSyntaxProblem } from './emitted-js-check.js';
import { describeJsDifference, getJsDifference } from './js-difference.js';

/**
 * Vergleicht das JS aus der Zwischendarstellung mit dem, das der Emitter direkt erzeugt. Genutzt von compare-emitted.ts
 * und den Tests.
 */

export interface LoweredComparison {
	statementCount: number;
	equalCount: number;
	/** Gewollte Unterschiede, siehe isImprovedByLowering */
	improvedCount: number;
	/** Wie oft die Absenkung ein Konstrukt noch nicht kennt */
	notLowered: Map<string, number>;
	differences: string[];
}

/** Jede Anweisung auf oberster Ebene für sich, sonst verhinderte ein einziges unbekanntes Konstrukt die ganze Datei. */
export function compareLowered(filePaths: string[], host: ProjectHost): LoweredComparison {
	const documents: ParsedDocuments = {};
	filePaths.forEach(filePath => loadFile(filePath, documents, host));
	const result: LoweredComparison = { statementCount: 0, equalCount: 0, improvedCount: 0, notLowered: new Map(), differences: [] };
	for (const [filePath, parsed] of Object.entries(documents)) {
		for (const { statement, problem } of compareFile(parsed)) {
			result.statementCount++;
			if (!problem) {
				result.equalCount++;
			}
			else if (problem.kind === 'notLowered') {
				result.notLowered.set(problem.text, (result.notLowered.get(problem.text) ?? 0) + 1);
			}
			else if (problem.kind === 'improved') {
				result.improvedCount++;
			}
			else {
				result.differences.push(`${filePath}:${statement.startRowIndex + 1}\n${problem.text}`);
			}
		}
	}
	return result;
}

/** problem undefined: beide Wege ergeben dasselbe. */
export function compareFile(parsed: ParsedFile): { statement: ParseExpression; problem: LoweringProblem | undefined; }[] {
	const { expressions = [], errors } = parsed.checked ?? parsed.syntax;
	const isValid = errors.every(error => errorInfos[error.code].severity !== 'error');
	return parsed.extension === '.jul'
		? expressions.map(statement => ({
			statement: statement,
			problem: compareStatement(getFileCheckResult(parsed), statement, expressions, isValid),
		}))
		: [];
}

export interface LoweringProblem {
	kind: 'notLowered' | 'improved' | 'different';
	text: string;
}

/** isValid: Die Datei hat keine Fehler, die Zwischendarstellung muss also vollständig sein. */
function compareStatement(
	checkResult: CheckResult,
	statement: ParseExpression,
	fileExpressions: readonly ParseExpression[],
	isValid: boolean,
): LoweringProblem | undefined {
	let module: IrModule;
	try {
		module = lowerModule(checkResult, [statement], { checkAssertions: false, fileExpressions: fileExpressions });
	}
	catch (error) {
		if (error instanceof NotLoweredError) {
			return { kind: 'notLowered', text: error.construct };
		}
		throw error;
	}
	const direct = syntaxTreeToJsWithMappings(checkResult, [statement], { moduleJs: '$$m0', getImportedModule: () => undefined });
	const lowered = irModuleToJs(module, '$$m0');
	const difference = getJsDifference(direct.js, lowered.js);
	const isImproved = !!difference && (isImprovedByLowering(statement) || hasMoreLoops(direct.js, lowered.js));
	const syntaxProblem = getJsSyntaxProblem(lowered.js);
	if (syntaxProblem) {
		return { kind: 'different', text: syntaxProblem };
	}
	if (!isValid) {
		// In fehlerhaftem Code ist offen, was das JS tut.
		return undefined;
	}
	const problems = [
		...difference && !isImproved
			? [describeJsDifference(direct.js, lowered.js, difference)]
			: [],
		// Eine Verzweigung auf oberster Ebene hat jetzt mehr Anweisungen und damit mehr Stellen.
		...isImproved ? [] : getPositionProblems(direct, lowered),
		...getNameProblems(lowered),
		...findIrProblems(module, {
			isBuiltin: name => Object.hasOwn(builtInSymbols, name),
			isOuterName: name => fileExpressions.some(expression =>
				expression !== statement && definesName(expression, name)),
		}),
	];
	if (problems.length) {
		return { kind: 'different', text: problems.join('\n') };
	}
	return isImproved
		? { kind: 'improved', text: '' }
		: undefined;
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
 * - Eine Verzweigung auf oberster Ebene, die Anweisungen braucht, wird eine Funktion. Der direkte Emitter erzeugt eine je
 *   Zweig und noch eine für das Argument.
 */
function isImprovedByLowering(expression: PositionedExpression): boolean {
	return hasNamedArguments(expression)
		|| containsBranchingOutsideFunction(expression);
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

type Emitted = Pick<ReturnType<typeof irModuleToJs>, 'js' | 'mappings' | 'runtimeNames'>;

function getPositionProblems(direct: Emitted, lowered: Emitted): string[] {
	// Mehrere Anweisungen dürfen von derselben Stelle stammen. Von zwei Einträgen für dieselbe Stelle im JS gilt der letzte.
	const getPositions = ({ mappings }: Emitted): string =>
		[...new Set(mappings.filter((mapping, index) => {
			const next = mappings[index + 1];
			return next?.generatedLine !== mapping.generatedLine
				|| next.generatedColumn !== mapping.generatedColumn;
		}).map(({ sourceLine, sourceColumn }) => `${sourceLine}:${sourceColumn}`))].join(' ');
	return getPositions(direct) === getPositions(lowered)
		? []
		: [`  Stellen für die Source Map: ${getPositions(direct)}, jetzt ${getPositions(lowered)}`];
}

/** Die gesammelten Runtime-Namen sind genau die, die im JS frei vorkommen. */
function getNameProblems({ js, runtimeNames }: Emitted): string[] {
	const usedNames = getFreeNames(js).filter(name => Object.hasOwn(runtime, name)).sort().join(' ');
	return usedNames === runtimeNames.toSorted().join(' ')
		? []
		: [`  Runtime-Namen ${runtimeNames.join(' ')}, verwendet werden ${usedNames}`];
}
