import { expect } from 'chai';
import { readFileSync } from 'fs';
import { join } from 'path';

import { parseCode } from '../parser/parser.js';
import { forEachChild, getNodeSymbols, PositionedExpression } from '../syntax-tree.js';

/**
 * In der core-lib meldet der Checker keine Verwendung vor der Definition. Der Typ ist dort aber noch nicht bekannt,
 * die Stelle bekommt still Any, und Aufrufe mit falschen Argumenten bleiben ohne Fehler.
 *
 * Die Namen hier löst der Checker über coreBuiltInSymbolTypes auf, unabhängig von der Stelle der Definition. Weitere Namen
 * aus dieser Tabelle stehen nicht hier, weil ihre Definition schon vor jeder Verwendung steht.
 */
const independentOfOrder = ['Boolean', 'Type', 'native'];

/** Die Verwendungen eines Namens der obersten Ebene, die vor dessen Definition stehen. */
function getUsesBeforeDefinition(code: string): string[] {
	const parsed = parseCode(code, 'core-lib.jul');
	const definedNames = new Set<string>();
	const allNames = parsed.syntax.symbols;
	const uses: string[] = [];
	const visit = (expression: PositionedExpression, localNames: ReadonlySet<string>): undefined => {
		if (expression.type === 'reference') {
			const name = expression.name.name;
			if (name in allNames
				&& !localNames.has(name)
				&& !definedNames.has(name)
				&& !independentOfOrder.includes(name)) {
				uses.push(`${expression.startRowIndex + 1}: ${name}`);
			}
			return undefined;
		}
		const symbols = getNodeSymbols(expression);
		const innerNames = symbols
			? new Set([...localNames, ...Object.keys(symbols)])
			: localNames;
		forEachChild(expression, child => visit(child, innerNames));
		return undefined;
	};
	parsed.syntax.expressions!.forEach(expression => {
		// Der eigene Name gilt schon in der Definition, das ist die Rekursion.
		if (expression.type === 'definition') {
			definedNames.add(expression.name.name);
		}
		visit(expression, new Set());
	});
	return uses;
}

describe('Reihenfolge in core-lib.jul', () => {
	const coreLib = readFileSync(join(import.meta.dirname, 'core-lib.jul'), 'utf8');

	it('ein Name wird erst nach seiner Definition verwendet', () => {
		expect(getUsesBeforeDefinition(coreLib)).to.deep.equal([]);
	});
	it('meldet eine Verwendung vor der Definition', () => {
		expect(getUsesBeforeDefinition('getZone = native((clock: Clock) ~> Text)\nClock = [getZone: () ~> Text]\nText = native(Type)'))
			.to.deep.equal(['1: Clock', '1: Text', '2: Text']);
	});
	it('meldet keine Rekursion und keinen gleichnamigen Parameter', () => {
		expect(getUsesBeforeDefinition('Tree = Or([] [child: Tree])\nf = native((value: Tree g: Tree) ~> TypeOf(g))\ng = native(Tree)'))
			.to.deep.equal([]);
	});
});
