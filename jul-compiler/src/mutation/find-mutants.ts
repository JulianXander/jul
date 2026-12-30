import { getTypeInfo } from '../checker/check-result.js';
import { isTypeOfType, resolveAlias } from '../checker/type-algebra.js';
import { Positioned } from '../compiler-errors.js';
import { forEachChild, ParseBranching, ParsedFile, PositionedExpression } from '../syntax-tree.js';

// Sucht die Stellen für den Mutationstest von JUL-Projekten: kleine Fehler, die ein Test bemerken
// sollte. Ohne IO, und der Syntaxbaum bleibt unverändert, ein Mutant ändert den Quelltext.

//#region Typen

/**
 * - number: eine ganze Zahl wird um 1 größer
 * - boolean: true und false getauscht
 * - builtin: ein Builtin durch sein Gegenstück ersetzt (add und subtract)
 * - branch: ein Zweig eines Branchings entfernt
 */
export type MutationKind = 'number' | 'boolean' | 'builtin' | 'branch';

/** Eine Änderung am Quelltext, die Position ist der ersetzte Bereich (0-basiert, Ende exklusiv). */
export interface Mutant extends Positioned {
	kind: MutationKind;
	/** Leer, wenn der Bereich wegfällt */
	replacement: string;
	/**
	 * Knoten-Id des Funktionsliterals, das laufen muss, damit der Mutant etwas ändern kann: das
	 * innerste um die Stelle, bei branch der Zweig selbst. undefined auf oberster Ebene, dieser Code
	 * läuft beim Laden der Datei.
	 */
	functionId: number | undefined;
}

//#endregion Typen

/** Ein Gegenstück nimmt dieselben Argumente, sonst fände schon der Checker jeden Mutanten. */
const builtinReplacements = new Map([
	['add', 'subtract'],
	['subtract', 'add'],
	['and', 'or'],
	['or', 'and'],
	['all', 'exists'],
	['exists', 'all'],
	['findFirst', 'findLast'],
	['findLast', 'findFirst'],
]);

const booleanReplacements = new Map([
	['true', 'false'],
	['false', 'true'],
]);

/**
 * Alle Mutanten einer geprüften .jul-Datei, in der Reihenfolge des Syntaxbaums. Typen werden nicht
 * mutiert, und assert prüft selbst: Ein Mutant darin sagt nichts über die Tests.
 */
export function findMutants(parsed: ParsedFile, code: string): Mutant[] {
	const { checked, checkResult } = parsed;
	if (!checked?.expressions || !checkResult) {
		throw new Error(`findMutants needs a checked file: ${parsed.filePath}`);
	}
	const rows = code.split('\n');
	const mutants: Mutant[] = [];

	const isType = (expression: PositionedExpression): boolean => {
		const type = getTypeInfo(checkResult, expression)?.type;
		return !!type && isTypeOfType(resolveAlias(type));
	};
	const add = (kind: MutationKind, range: Positioned, replacement: string, functionId: number | undefined): void => {
		mutants.push({
			kind: kind,
			startRowIndex: range.startRowIndex,
			startColumnIndex: range.startColumnIndex,
			endRowIndex: range.endRowIndex,
			endColumnIndex: range.endColumnIndex,
			replacement: replacement,
			functionId: functionId,
		});
	};

	const visitBranching = (branching: ParseBranching): void => {
		const arms = branching.branches.filter(branch =>
			!(branch.type === 'functionLiteral' && branch.isRestOfBlock));
		const firstArm = arms[0];
		if (!firstArm || branching.branches.length < 2) {
			return;
		}
		arms.forEach(arm => {
			// Ohne den einzigen Zweig bleibt vom Branching nichts, der Rest des Blocks läuft dann immer.
			add('branch', getWholeRows(arms.length === 1 ? branching : arm, arm, rows), '', arm.id);
		});
	};

	const visit = (expression: PositionedExpression, functionId: number | undefined, isHead: boolean): void => {
		const visitChild = (child: PositionedExpression | undefined) => {
			if (child) {
				visit(child, functionId, isHead);
			}
		};
		switch (expression.type) {
			case 'definition':
			case 'namedArgument':
			case 'singleDictionaryField':
				visitChild(expression.value);
				return;
			case 'functionLiteral': {
				if (expression.params.type !== 'parameters') {
					visit(expression.params, functionId, true);
				}
				expression.body.forEach(child => visit(child, expression.id, false));
				return;
			}
			case 'dictionaryType':
			case 'functionTypeLiteral':
				return;
			case 'integer':
				add('number', expression, String(expression.value + 1n), functionId);
				return;
			case 'reference': {
				const { name } = expression.name;
				const booleanReplacement = booleanReplacements.get(name);
				if (booleanReplacement !== undefined && !isHead) {
					add('boolean', expression, booleanReplacement, functionId);
				}
				const builtinReplacement = builtinReplacements.get(name);
				if (builtinReplacement !== undefined) {
					add('builtin', expression, builtinReplacement, functionId);
				}
				return;
			}
			case 'functionCall': {
				const { functionExpression } = expression;
				if (isType(expression)
					|| (functionExpression?.type === 'reference' && functionExpression.name.name === 'assert')) {
					return;
				}
				break;
			}
			case 'branching':
				visitBranching(expression);
				break;
			default:
				break;
		}
		forEachChild(expression, child => {
			visitChild(child);
			return undefined;
		});
	};
	checked.expressions.forEach(expression => visit(expression, undefined, false));
	return mutants;
}

/**
 * Die ganzen Zeilen von first bis last samt Zeilenumbruch. Anderer Code steht dort nicht: Ein Zweig
 * beginnt in einer eigenen Zeile, und eine Klammer um ihn schließt erst in einer weiteren.
 */
function getWholeRows(first: Positioned, last: Positioned, rows: readonly string[]): Positioned {
	// Leerzeilen hinter einem Rumpf gehören zu ihm, die letzte davon bleibt stehen.
	const lastRowIndex = last.endColumnIndex === 0
		? last.endRowIndex - 1
		: last.endRowIndex;
	const isLastRow = lastRowIndex === rows.length - 1;
	return {
		startRowIndex: first.startRowIndex,
		startColumnIndex: 0,
		endRowIndex: isLastRow ? lastRowIndex : lastRowIndex + 1,
		endColumnIndex: isLastRow ? rows[lastRowIndex]!.length : 0,
	};
}

/** Der Quelltext mit dem Mutanten */
export function applyMutant(code: string, mutant: Mutant): string {
	const rows = code.split('\n');
	const before = [
		...rows.slice(0, mutant.startRowIndex),
		rows[mutant.startRowIndex]!.slice(0, mutant.startColumnIndex),
	].join('\n');
	const after = [
		rows[mutant.endRowIndex]!.slice(mutant.endColumnIndex),
		...rows.slice(mutant.endRowIndex + 1),
	].join('\n');
	return before + mutant.replacement + after;
}
