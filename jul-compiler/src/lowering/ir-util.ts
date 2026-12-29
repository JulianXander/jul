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
		case 'test':
		case 'unmatched':
		case 'lazyType':
			return [expression.value];
	}
}

/** Der Wert eines Elements, auch der eines Spreads */
function getValue(element: IrExpression | { readonly kind: 'spread'; readonly value: IrExpression; }): IrExpression {
	return element.kind === 'spread'
		? element.value
		: element;
}

/**
 * Lässt sich nicht merken, wann und ob der Ausdruck ausgewertet wird? Werte und Bindungen ändern sich in JUL nicht, nur ein
 * Aufruf kann etwas bewirken.
 */
export function hasNoEffect(expression: IrExpression): boolean {
	switch (expression.kind) {
		case 'call':
		case 'match':
			return false;
		case 'lazyType':
			// Läuft hier noch nicht.
			return true;
		default:
			return getOperands(expression).every(hasNoEffect);
	}
}
