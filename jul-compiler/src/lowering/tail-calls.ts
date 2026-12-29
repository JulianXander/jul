import type { IrExpression, IrFunction, IrStatement, IrVariable } from './ir.js';
import { getOperands } from './ir-util.js';

/**
 * Endrekursion ohne Stack: Gibt die Funktion das Ergebnis eines Aufrufs von sich selbst zurück, beginnt stattdessen ihr
 * Rumpf mit neuen Parametern von vorn (restart).
 *
 * Nicht, wenn im Rumpf eine Funktion entsteht. Sie sähe sonst die Parameter des nächsten Durchlaufs. Und nur bei genau so
 * vielen Argumenten wie Parametern.
 */
export function replaceTailCalls(irFunction: IrFunction, self: IrVariable): IrFunction {
	const { parameters, rest, body } = irFunction;
	if (rest
		|| !parameters.length
		|| !body.some(statement => containsTailCall(statement, self, parameters.length))
		|| body.some(createsFunction)) {
		return irFunction;
	}
	return { ...irFunction, body: body.map(statement => replaceInStatement(statement, self, parameters.length)), isRepeated: true };
}

/** Die Argumente, wenn die Anweisung die Funktion selbst aufruft und deren Ergebnis zurückgibt */
function getTailCallArguments(statement: IrStatement, self: IrVariable, parameterCount: number): readonly IrExpression[] | undefined {
	if (statement.kind !== 'return'
		|| statement.value.kind !== 'call') {
		return undefined;
	}
	const { callee, arguments: args } = statement.value;
	const values = args.filter(argument => argument.kind !== 'spread');
	return callee.kind === 'variable'
		&& callee.variable === self
		&& values.length === args.length
		&& values.length === parameterCount
		? values
		: undefined;
}

function containsTailCall(statement: IrStatement, self: IrVariable, parameterCount: number): boolean {
	return !!getTailCallArguments(statement, self, parameterCount)
		// Nur ein if kann ein return enthalten, das nicht in einer Schleife steht.
		|| (statement.kind === 'if' && statement.body.some(inner => containsTailCall(inner, self, parameterCount)));
}

function replaceInStatement(statement: IrStatement, self: IrVariable, parameterCount: number): IrStatement {
	const args = getTailCallArguments(statement, self, parameterCount);
	if (args) {
		return { kind: 'restart', position: statement.position, arguments: args };
	}
	return statement.kind === 'if'
		? { ...statement, body: statement.body.map(inner => replaceInStatement(inner, self, parameterCount)) }
		: statement;
}

function createsFunction(statement: IrStatement): boolean {
	switch (statement.kind) {
		case 'compute':
		case 'forEach':
			return statement.body.some(createsFunction);
		case 'if':
			return containsFunction(statement.condition)
				|| statement.body.some(createsFunction);
		case 'restart':
			return statement.arguments.some(containsFunction);
		case 'leave':
		case 'next':
		case 'count':
			return false;
		default:
			return containsFunction(statement.value);
	}
}

/** Ein lazyType wird später ausgewertet, liest die Variablen also auch dann erst. */
function containsFunction(expression: IrExpression): boolean {
	return expression.kind === 'function'
		|| expression.kind === 'lazyType'
		|| getOperands(expression).some(containsFunction);
}
