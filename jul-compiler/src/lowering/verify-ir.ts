import type { IrExpression, IrFunction, IrListElement, IrModule, IrRuntimeParameter, IrStatement, IrVariable } from './ir.js';

/**
 * Prüft die Zwischendarstellung einer Datei ohne Fehler: Variablen sind definiert, bevor ihr Wert gebraucht wird, der
 * Rumpf einer Funktion endet mit ihrem einzigen return, jeder Name ohne Definition ist ein Builtin, jeder Wert hat
 * einen Typ, und es gibt keine Lücken. Läuft in den Tests und beim Vergleich der Emitter, nicht im Build.
 */
export function findIrProblems(module: IrModule, options: IrVerifyOptions): string[] {
	const problems: string[] = [];
	const scope = new VerifyScope(module.statements, []);
	const verifier: Verifier = { problems: problems, isBuiltin: options.isBuiltin, isOuterName: options.isOuterName ?? (() => false) };
	verifyStatements(module.statements, scope, verifier, false);
	if (module.value) {
		verifyExpression(module.value.expression, scope, verifier);
	}
	module.exports
		.filter(variable => !scope.isInitialized(variable))
		.forEach(variable => problems.push(`export ${variable.name} is not defined`));
	return problems;
}

export interface IrVerifyOptions {
	isBuiltin: (name: string) => boolean;
	/** Der Name einer Definition der Datei, wenn module nur ein Ausschnitt davon ist */
	isOuterName?: (name: string) => boolean;
}

interface Verifier {
	readonly problems: string[];
	readonly isBuiltin: (name: string) => boolean;
	readonly isOuterName: (name: string) => boolean;
}

/** Die Variablen eines Rumpfs. Definiert sind sie von Anfang an, einen Wert haben sie erst nach ihrer Anweisung. */
class VerifyScope {
	private readonly defined: ReadonlySet<IrVariable>;
	private readonly initialized: Set<IrVariable>;

	constructor(statements: readonly IrStatement[], initialized: readonly IrVariable[], private readonly parent?: VerifyScope) {
		this.defined = new Set([...initialized, ...statements.flatMap(getDefinedVariables)]);
		this.initialized = new Set(initialized);
	}

	/** false: Die Variable hatte schon einen Wert. */
	initialize(variable: IrVariable): boolean {
		const isFirst = !this.initialized.has(variable);
		this.initialized.add(variable);
		return isFirst;
	}

	isInitialized(variable: IrVariable): boolean {
		return this.initialized.has(variable)
			// Eine innere Funktion läuft erst, wenn die Definitionen außen herum ihren Wert haben.
			|| !!this.parent?.isDefined(variable);
	}

	isDefined(variable: IrVariable): boolean {
		return this.defined.has(variable)
			|| !!this.parent?.isDefined(variable);
	}
}

function getDefinedVariables(statement: IrStatement): IrVariable[] {
	switch (statement.kind) {
		case 'define':
			return [statement.variable];
		case 'destructure':
			return statement.fields.map(field => field.variable);
		default:
			return [];
	}
}

function verifyStatements(statements: readonly IrStatement[], scope: VerifyScope, verifier: Verifier, isFunctionBody: boolean): void {
	statements.forEach((statement, index) => {
		verifyExpression(statement.value, scope, verifier);
		getDefinedVariables(statement)
			.filter(variable => !scope.initialize(variable))
			.forEach(variable => verifier.problems.push(`variable ${variable.name} is defined twice`));
		if (statement.kind === 'return' && !(isFunctionBody && index === statements.length - 1)) {
			verifier.problems.push('return is not the last statement of a function');
		}
	});
	if (isFunctionBody && statements.at(-1)?.kind !== 'return') {
		verifier.problems.push('function does not end with return');
	}
}

function verifyExpression(expression: IrExpression, scope: VerifyScope, verifier: Verifier): void {
	if (expression.kind !== 'missing' && !expression.type) {
		verifier.problems.push(`${expression.kind} has no type`);
	}
	verifyUntypedExpression(expression, scope, verifier);
}

function verifyUntypedExpression(expression: IrExpression, scope: VerifyScope, verifier: Verifier): void {
	const { problems } = verifier;
	const verify = (value: IrExpression): void => verifyExpression(value, scope, verifier);
	const verifyElements = (elements: readonly IrListElement[]): void =>
		elements.forEach(element => verify(element.kind === 'spread' ? element.value : element));
	switch (expression.kind) {
		case 'constant':
		case 'fraction':
		case 'functionType':
			return;
		case 'variable':
			if (scope.isInitialized(expression.variable)) {
				return;
			}
			if (scope.isDefined(expression.variable)) {
				problems.push(`variable ${expression.variable.name} is used before its definition`);
				return;
			}
			if (expression.variable.name === undefined || !verifier.isOuterName(expression.variable.name)) {
				problems.push(`variable ${expression.variable.name} is not defined`);
			}
			return;
		case 'builtin':
			if (!verifier.isBuiltin(expression.name)) {
				problems.push(`${expression.name} is not a builtin`);
			}
			return;
		case 'text':
			expression.parts.filter(part => typeof part !== 'string').forEach(verify);
			return;
		case 'regex':
			if (expression.sources.length !== expression.patterns.length + 1) {
				problems.push('regex needs one source more than patterns');
			}
			expression.patterns.forEach(verify);
			return;
		case 'call':
			verify(expression.callee);
			verifyElements(expression.arguments);
			return;
		case 'and':
		case 'or':
			if (!expression.operands.length) {
				problems.push(`${expression.kind} without operands`);
			}
			expression.operands.forEach(verify);
			return;
		case 'list':
			verifyElements(expression.elements);
			return;
		case 'dictionary':
			expression.fields.forEach(field => verify(field.value));
			return;
		case 'dictionaryType':
			expression.fields.forEach(field => verify(field.value));
			return;
		case 'combine':
			expression.values.forEach(verify);
			return;
		case 'field':
			verify(expression.source);
			return;
		case 'element':
			if (expression.index < 1) {
				problems.push(`element ${expression.index} is out of range`);
			}
			verify(expression.source);
			return;
		case 'function':
			verifyFunction(expression.function, scope, verifier);
			return;
		case 'lazyType':
			// Wird erst ausgewertet, wenn alles definiert ist.
			verifyExpression(expression.value, new VerifyScope([], [], scope), verifier);
			return;
		case 'missing':
			problems.push('missing value');
			return;
	}
}

function verifyFunction({ parameters, rest, body, runtimeParameters }: IrFunction, outerScope: VerifyScope, verifier: Verifier): void {
	const variables = rest
		? [...parameters, rest.variable]
		: parameters;
	if (new Set(variables).size < variables.length) {
		verifier.problems.push('parameter is defined twice');
	}
	verifyStatements(body, new VerifyScope(body, variables, outerScope), verifier, true);
	switch (runtimeParameters?.kind) {
		case undefined:
			return;
		case 'positions':
		case 'collection':
			verifyExpression(runtimeParameters.type, outerScope, verifier);
			return;
		case 'parameters':
			runtimeParameters.single.forEach(parameter => verifyRuntimeParameter(parameter, outerScope, verifier));
			if (runtimeParameters.rest) {
				verifyRuntimeParameter(runtimeParameters.rest, outerScope, verifier);
			}
			return;
	}
}

function verifyRuntimeParameter({ type, typeDependencies }: IrRuntimeParameter, outerScope: VerifyScope, verifier: Verifier): void {
	if (!type) {
		return;
	}
	const dependencies = typeDependencies.filter(variable => variable !== undefined);
	// Ein Typ, der von Argumenten abhängt, entsteht erst beim Aufruf.
	const scope = dependencies.length
		? new VerifyScope([], dependencies, outerScope)
		: outerScope;
	verifyExpression(type, scope, verifier);
}
