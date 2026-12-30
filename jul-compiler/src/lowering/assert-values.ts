import { CheckResult, getPositionedArguments, getTypeInfo } from '../checker/check-result.js';
import { isFunctionType, resolveAlias } from '../checker/type-algebra.js';
import { Positioned } from '../compiler-errors.js';
import { _differenceContextLength, _shortenViolationText, AssertDescription } from '../runtime/runtime.js';
import { isNamedFunction } from '../parser/parser.js';
import { CompileTimeType, forEachChild, ParseExpression, ParseFunctionCall, ParseValueExpression, PositionedExpression } from '../syntax-tree.js';

/**
 * Welche Zwischenwerte ein verletztes assert zeigt und wie. Entschieden wird vorab am Baum der Bedingung, der
 * Emitter legt danach nur um das JS der ausgewählten Ausdrücke einen Aufruf, der den Wert merkt (expressionToJs).
 */
export interface AssertValues {
	/**
	 * Die Ausdrücke, deren Wert die Bedingung merkt, mit ihrer Id: erst die gezeigten in Quellreihenfolge, von
	 * außen nach innen, dann die Operanden von equal und die Listen von exists und all, die nur deren Anzeige
	 * braucht.
	 */
	readonly ids: ReadonlyMap<PositionedExpression, number>;
	/**
	 * Die Callbacks von exists und all, mit der Id, unter der die Bedingung den Index ihres letzten Aufrufs merkt.
	 */
	readonly indexIds: ReadonlyMap<PositionedExpression, number>;
	readonly line: AssertDescription['line'];
	readonly tree: AssertDescription['tree'];
	readonly comparisons: AssertDescription['comparisons'];
	readonly entries: AssertDescription['entries'];
	readonly source: AssertDescription['source'];
}

/**
 * Gezeigt werden Aufrufe, Verzweigungen, Namen und Pfade (`card/stats/atk` als ein Wert, sonst stünde bei
 * `gameState/turn` der ganze Zustand da). Literale stehen schon im Quelltext, von einem Listenliteral werden nur
 * die Teile gezeigt. Typen und Funktionen haben keinen lesbaren Wert. Funktionsliterale (Callbacks, Arme einer
 * Verzweigung) laufen mehrfach oder gar nicht, ihr Inneres hat nicht den einen Wert.
 *
 * Hat kein gezeigter Wert selbst Zwischenwerte, sagt ein Baum nicht mehr als der Aufruf mit eingesetzten Werten:
 * Dann eine Zeile (line), sonst ein Baum (tree).
 *
 * Bei equal kommen die Unterschiede dazu (comparisons). Dafür merkt sich die Bedingung beide
 * Operanden, auch Literale. Ein equal, dessen Operanden laut Typ keine Stelle zum Zeigen haben (`x.equal(4)`),
 * bleibt ohne.
 *
 * Bei exists und all kommt der Eintrag dazu, der das Ergebnis entschieden hat (entries): der Treffer bei true
 * bzw. der erste unpassende bei false. Beide hören dort auf, es ist also der zuletzt geprüfte.
 */
export function getAssertValues(checkResult: CheckResult, condition: ParseValueExpression, sourceRows: readonly string[]): AssertValues {
	const ids = new Map<PositionedExpression, number>();
	const tree: [string, number][] = [[getSourceText(condition, sourceRows), 0]];
	const calls: ParseFunctionCall[] = [];
	const visit = (expression: PositionedExpression, depth: number): undefined => {
		if (isShown(checkResult, expression)) {
			ids.set(expression, ids.size);
			tree.push([getSourceText(expression, sourceRows), depth]);
			visitOperands(expression, depth + 1);
		}
		else {
			visitOperands(expression, depth);
		}
	};
	const visitOperands = (expression: PositionedExpression, depth: number): void => {
		if (expression.type === 'functionCall') {
			calls.push(expression);
		}
		getOperands(expression).forEach(operand => visit(operand, depth));
	};
	visitOperands(condition, 1);
	const line = condition.type === 'functionCall' && tree.every(([, depth]) => depth <= 1)
		? getCallLine(condition, ids, sourceRows)
		: undefined;
	const hasTree = !line && ids.size > 0;
	// Erst hier: Quelltext und Baum zeigen nur die Ausdrücke, die bis jetzt eine Id haben.
	const indexIds = new Map<PositionedExpression, number>();
	const getOrAddId = (operand: PositionedExpression, operandIds = ids): number => {
		const id = operandIds.get(operand) ?? ids.size + indexIds.size;
		operandIds.set(operand, id);
		return id;
	};
	const comparisons: NonNullable<AssertDescription['comparisons']> = [];
	const entries: NonNullable<AssertDescription['entries']> = [];
	calls.forEach(call => {
		const functionExpression = call.functionExpression;
		if (!functionExpression) {
			return;
		}
		const callId = ids.get(call) ?? -1;
		if (isNamedFunction(functionExpression, 'equal')) {
			const [first, second] = getArguments(checkResult, call);
			if (first && second
				&& canDifferInside(checkResult, first)
				&& canDifferInside(checkResult, second)) {
				comparisons.push([callId, getOrAddId(first), getOrAddId(second)]);
			}
			return;
		}
		const isExists = isNamedFunction(functionExpression, 'exists');
		if (isExists || isNamedFunction(functionExpression, 'all')) {
			const [values, predicate] = getArguments(checkResult, call);
			if (values && predicate) {
				entries.push([callId, isExists, getOrAddId(values), getOrAddId(predicate, indexIds)]);
			}
		}
	});
	const hasComparisons = comparisons.length > 0;
	return {
		ids: ids,
		indexIds: indexIds,
		line: line,
		tree: hasTree
			? tree
			: undefined,
		comparisons: hasComparisons
			? comparisons
			: undefined,
		entries: entries.length
			? entries
			: undefined,
		source: line && hasComparisons
			? tree[0]![0]
			: undefined,
	};
}

/** Die Argumente samt Empfänger in der Reihenfolge der Parameter. Für einen Spread steht undefined. */
function getArguments(checkResult: CheckResult, { prefixArgument, arguments: args }: ParseFunctionCall): (ParseValueExpression | undefined)[] {
	return [
		...prefixArgument ? [prefixArgument] : [],
		...getPositionedArguments(checkResult, args).map(argument => argument?.type === 'spread' ? undefined : argument),
	];
}

function isShown(checkResult: CheckResult, expression: PositionedExpression): boolean {
	switch (expression.type) {
		case 'reference':
			return expression.name.name !== 'true'
				&& expression.name.name !== 'false'
				&& hasReadableValue(checkResult, expression);
		case 'branching':
		case 'functionCall':
		case 'access':
			return hasReadableValue(checkResult, expression);
		default:
			return false;
	}
}

function hasReadableValue(checkResult: CheckResult, expression: ParseExpression): boolean {
	const type = getTypeInfo(checkResult, expression)?.type;
	if (!type) {
		return true;
	}
	const resolvedType = resolveAlias(type);
	return resolvedType.julType !== 'typeOf'
		&& resolvedType.julType !== 'type'
		&& !isFunctionType(resolvedType);
}

/**
 * Ob der Wert eine Kollektion oder ein Text sein kann, in dem sich eine abweichende Stelle zeigen lässt. Im Zweifel
 * ja, die Laufzeit entscheidet dann am Wert.
 */
function canDifferInside(checkResult: CheckResult, expression: ParseExpression): boolean {
	const type = getTypeInfo(checkResult, expression)?.type;
	return !type || canTypeDifferInside(resolveAlias(type));
}

function canTypeDifferInside(type: CompileTimeType): boolean {
	switch (type.julType) {
		case 'never':
		case 'empty':
		case 'boolean':
		case 'booleanLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
			return false;
		case 'textLiteral':
			return type.value.length > _differenceContextLength;
		case 'or':
			return type.ChoiceTypes.some(canTypeDifferInside);
		default:
			return true;
	}
}

/**
 * Die Teile, deren Werte in den Ausdruck eingehen und die genau dann laufen, wenn er läuft (bei and und or
 * höchstens dann). Die aufgerufene Funktion gehört nicht dazu.
 */
function getOperands(expression: PositionedExpression): PositionedExpression[] {
	switch (expression.type) {
		case 'functionLiteral':
		case 'functionTypeLiteral':
		case 'dictionaryType':
			return [];
		case 'branching':
			return expression.args
				? [expression.args]
				: [];
		case 'functionCall':
			return [expression.prefixArgument, expression.arguments].filter(operand => operand !== undefined);
		case 'access': {
			// Nur der ganze Pfad ist ein Wert. Beginnt er mit einem Namen, hat er keine Zwischenwerte.
			let source: PositionedExpression = expression.source;
			while (source.type === 'access') {
				source = source.source;
			}
			return source.type === 'reference'
				? []
				: [source];
		}
		default: {
			const children: PositionedExpression[] = [];
			forEachChild(expression, child => {
				children.push(child);
				return undefined;
			});
			return children;
		}
	}
}

//#region Quelltext

/**
 * `f(a 1)`, auch für `a.f(1)`: der Name und die Argumente, gemerkte Werte als Id.
 */
function getCallLine(call: ParseFunctionCall, ids: ReadonlyMap<PositionedExpression, number>, sourceRows: readonly string[]): (string | number)[] {
	const args = call.arguments;
	const values: PositionedExpression[] = [
		...call.prefixArgument ? [call.prefixArgument] : [],
		...args?.values ?? [],
	];
	const functionText = call.functionExpression
		? getSourceText(call.functionExpression, sourceRows)
		: '';
	const parts: (string | number)[] = [`${functionText}(`];
	values.forEach((value, index) => {
		if (index) {
			parts.push(' ');
		}
		parts.push(...getSourceParts(value, ids, sourceRows));
	});
	parts.push(')');
	return joinTexts(parts);
}

/**
 * Der Quelltext eines Ausdrucks, gemerkte Werte darin als Id.
 */
function getSourceParts(expression: PositionedExpression, ids: ReadonlyMap<PositionedExpression, number>, sourceRows: readonly string[]): (string | number)[] {
	const parts: (string | number)[] = [];
	let rowIndex = expression.startRowIndex;
	let columnIndex = expression.startColumnIndex;
	const addText = (endRowIndex: number, endColumnIndex: number): void => {
		const text = getSourceText({ startRowIndex: rowIndex, startColumnIndex: columnIndex, endRowIndex: endRowIndex, endColumnIndex: endColumnIndex }, sourceRows);
		if (text) {
			parts.push(text);
		}
	};
	const visit = (current: PositionedExpression): void => {
		const id = ids.get(current);
		if (id === undefined) {
			getOperands(current).forEach(visit);
			return;
		}
		addText(current.startRowIndex, current.startColumnIndex);
		parts.push(id);
		rowIndex = current.endRowIndex;
		columnIndex = current.endColumnIndex;
	};
	visit(expression);
	addText(expression.endRowIndex, expression.endColumnIndex);
	return parts;
}

function joinTexts(parts: (string | number)[]): (string | number)[] {
	const joined: (string | number)[] = [];
	parts.forEach(part => {
		const previous = joined.at(-1);
		if (typeof part === 'string' && typeof previous === 'string') {
			joined[joined.length - 1] = previous + part;
			return;
		}
		joined.push(part);
	});
	return joined;
}

/**
 * Der Ausschnitt in einer Zeile und gekürzt: Umbrüche samt Einrückung werden zu einem Leerzeichen.
 */
function getSourceText(position: Positioned, sourceRows: readonly string[]): string {
	const rows = sourceRows.slice(position.startRowIndex, position.endRowIndex + 1);
	if (!rows.length) {
		// Der Quelltext ist kürzer als beim Parsen: Die Datei hat sich seit dem Laden geändert.
		return '';
	}
	// Das Ende zuerst: Anfang und Ende können in derselben Zeile liegen.
	rows[rows.length - 1] = rows.at(-1)?.slice(0, position.endColumnIndex) ?? '';
	rows[0] = rows[0]!.slice(position.startColumnIndex);
	const text = rows.reduce((previous, row) => {
		const start = previous.trimEnd();
		const end = row.trimStart();
		// An einer Klammer kein Leerzeichen: Aus f( a b ) über mehrere Zeilen wird f(a b).
		const separator = /[([]$/.test(start) || /^[)\]]/.test(end)
			? ''
			: ' ';
		return start + separator + end;
	});
	return _shortenViolationText(text);
}

//#endregion Quelltext
