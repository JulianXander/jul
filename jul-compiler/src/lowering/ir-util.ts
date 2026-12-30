import type { IrExpression } from './ir.js';

/** Die Teile, aus denen ein Ausdruck besteht, in Auswertungsreihenfolge. Der Rumpf einer Funktion gehört nicht dazu. */
export function getOperands(expression: IrExpression): readonly IrExpression[] {
	switch (expression.kind) {
		case 'constant':
		case 'fraction':
		case 'variable':
		case 'builtin':
		case 'function':
		case 'functionType':
		case 'listBuilder':
		case 'builtList':
		case 'import':
		case 'native':
		case 'missing':
			return [];
		case 'text':
			return expression.parts.filter(part => typeof part !== 'string');
		case 'regex':
			return expression.patterns;
		case 'call':
			return [expression.callee, ...expression.arguments.map(getValue)];
		case 'and':
		case 'or':
			return expression.operands;
		case 'conditional':
			return [expression.condition, expression.then, expression.else];
		case 'match':
			return [expression.arguments, ...expression.branches];
		case 'list':
			return expression.elements.map(getValue);
		case 'dictionary':
		case 'dictionaryType':
			return expression.fields.map(field => field.value);
		case 'combine':
			return expression.values;
		case 'field':
		case 'element':
			return [expression.source];
		case 'convert':
		case 'test':
		case 'unmatched':
		case 'lazyType':
		case 'record':
		case 'recordIndex':
		case 'measured':
			return [expression.value];
		case 'registerTest':
			return [expression.name, expression.callback];
		case 'registerProperty':
			return [expression.name, expression.callback, ...expression.settings ? [expression.settings] : []];
		case 'assert':
			return [expression.condition, expression.message];
	}
}

/** Der Wert selbst, ohne die Wechsel seines Typs */
export function withoutConversions(expression: IrExpression): Exclude<IrExpression, { kind: 'convert'; }> {
	return expression.kind === 'convert'
		? withoutConversions(expression.value)
		: expression;
}

/** Der Wert eines Elements, auch der eines Spreads */
function getValue(element: IrExpression | { readonly kind: 'spread'; readonly value: IrExpression; }): IrExpression {
	return element.kind === 'spread'
		? element.value
		: element;
}

/**
 * Lässt sich nicht merken, wann und ob der Ausdruck ausgewertet wird? Werte und Bindungen ändern sich in JUL nicht, nur ein
 * Aufruf kann etwas bewirken, und was für Tests und Messungen dazukommt.
 * isPureCall: Bei welchen Aufrufen feststeht, dass die Funktion nichts bewirkt
 */
export function hasNoEffect(expression: IrExpression, isPureCall: (call: Extract<IrExpression, { kind: 'call'; }>) => boolean = () => false): boolean {
	switch (expression.kind) {
		case 'call':
			return isPureCall(expression)
				&& getOperands(expression).every(operand => hasNoEffect(operand, isPureCall));
		case 'match':
		case 'registerTest':
		case 'registerProperty':
		case 'assert':
		case 'record':
		case 'recordIndex':
		case 'measured':
			return false;
		case 'lazyType':
			// Läuft hier noch nicht.
			return true;
		default:
			return getOperands(expression).every(operand => hasNoEffect(operand, isPureCall));
	}
}
