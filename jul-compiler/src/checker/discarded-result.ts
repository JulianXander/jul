import { CompilerError, ErrorCode } from '../compiler-errors.js';
import { julHasDefaultExport } from '../parser/parser-utils.js';
import { builtinEmpty, CompileTimeType, forEachChild, ParsedExpressions2, ParseExpression, PositionedExpression } from '../syntax-tree.js';
import { CheckResult, getTypeInfo } from './check-result.js';
import { checkAssignability, upperBoundToString } from './type-algebra.js';

/**
 * Eine Anweisung hat den Typ Empty: Meldet jeden Ausdruck, dessen Ergebnis niemand bekommt, obwohl es
 * nicht (oder nicht beweisbar) Empty ist. Das trifft im Rumpf einer Funktion jede Anweisung außer der
 * letzten und auf oberster Ebene jede, außer der letzten einer Datei ohne Definition, die ist der Wert
 * der Datei. Ein Branching als Anweisung ist immer der letzte Ausdruck, der Parser hängt den Rest des
 * Rumpfs als Branch an.
 */
export function reportDiscardedResults(result: CheckResult, file: ParsedExpressions2): void {
	const { errors, expressions } = file;
	if (!expressions) {
		return;
	}
	const discarded = julHasDefaultExport(expressions)
		? expressions.slice(0, -1)
		: expressions;
	discarded.forEach(statement => reportIfDiscarded(result, statement, errors));
	expressions.forEach(expression => reportInFunctionBodies(result, expression, errors));
}

function reportInFunctionBodies(result: CheckResult, expression: PositionedExpression, errors: CompilerError[]): void {
	if (expression.type === 'functionLiteral') {
		expression.body.slice(0, -1).forEach(statement => reportIfDiscarded(result, statement, errors));
	}
	forEachChild(expression, child => {
		reportInFunctionBodies(result, child, errors);
	});
}

function reportIfDiscarded(result: CheckResult, statement: ParseExpression, errors: CompilerError[]): void {
	const message = getDiscardedMessage(result, statement);
	if (message) {
		errors.push({
			code: ErrorCode.discardedResult,
			message: message,
			startRowIndex: statement.startRowIndex,
			startColumnIndex: statement.startColumnIndex,
			endRowIndex: statement.endRowIndex,
			endColumnIndex: statement.endColumnIndex,
		});
	}
}

function getDiscardedMessage(result: CheckResult, statement: ParseExpression): string | undefined {
	switch (statement.type) {
		case 'definition':
		case 'destructuring':
			return undefined;
		case 'functionLiteral':
			return 'This function is never used. If it is a branch, indent it below its branching.';
		default: {
			const type = getTypeInfo(result, statement)?.type;
			// Invalid: Der Ausdruck hat schon eine Meldung.
			return type && type.julType !== 'invalid'
				? getDiscardedTypeMessage(type)
				: undefined;
		}
	}
}

function getDiscardedTypeMessage(type: CompileTimeType): string | undefined {
	const { assignable } = checkAssignability(type, builtinEmpty);
	switch (assignable) {
		case 'yes':
			return undefined;
		case 'no':
			return `The result is discarded, but it is ${upperBoundToString(type, 0, 1)}. Use it, or discard it with '_ = …'.`;
		case 'unknown':
			return `The result is discarded, and can not be proven to be []: it is ${upperBoundToString(type, 0, 1)}. Use it, or discard it with '_ = …'.`;
	}
}
