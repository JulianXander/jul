import type { IrExpression, IrFunction, IrListElement, IrModule, IrRuntimeParameter, IrStatement, IrVariable } from './ir.js';
import { getOperands } from './ir-util.js';

/**
 * Prüft die Zwischendarstellung einer Datei ohne Fehler: Variablen sind definiert, bevor ihr Wert gebraucht wird, jeder
 * Weg durch eine Funktion endet mit return oder restart, jeder Weg durch ein compute weist seine Variable zu, Sprünge
 * haben ein Ziel, jeder Name ohne Definition ist ein Builtin, jeder Wert hat einen Typ, und es gibt keine Lücken. Läuft in den Tests und beim Vergleich der Emitter, nicht im Build.
 */
export function findIrProblems(module: IrModule, options: IrVerifyOptions): string[] {
	const problems: string[] = [];
	const scope = new VerifyScope(module.statements.flatMap(getDefinedVariables), createFlow(undefined, []));
	const verifier: Verifier = { problems: problems, isBuiltin: options.isBuiltin, isOuterName: options.isOuterName ?? (() => false), unusedCounterIds: new Set(module.counterIds) };
	verifyStatements(module.statements, scope, verifier);
	if (module.value) {
		verifyExpression(module.value.expression, scope, verifier);
	}
	verifier.unusedCounterIds.forEach(id => problems.push(`counter ${id} is not used`));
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
	readonly unusedCounterIds: Set<number>;
	/** In der Bedingung eines assert die Ids, die sie sich noch nicht gemerkt hat */
	readonly unrecordedIds?: Set<number>;
}

/**
 * Die Variablen eines Rumpfs. Definiert sind sie von Anfang an, einen Wert haben sie erst nach ihrer Anweisung. Alle
 * Rümpfe innerhalb einer Funktion teilen sich den Ablauf (flow).
 */
class VerifyScope {
	private readonly defined: ReadonlySet<IrVariable>;

	constructor(
		variables: readonly IrVariable[],
		readonly flow: Flow,
		private readonly parent?: VerifyScope,
	) {
		this.defined = new Set(variables);
	}

	isInitialized(variable: IrVariable): boolean {
		return this.flow.initialized.has(variable)
			// Eine innere Funktion läuft erst, wenn die Definitionen außen herum ihren Wert haben.
			|| !!this.getOuterFunctionScope()?.isDefined(variable);
	}

	isDefined(variable: IrVariable): boolean {
		return this.defined.has(variable)
			|| !!this.parent?.isDefined(variable);
	}

	private getOuterFunctionScope(): VerifyScope | undefined {
		return this.parent?.flow === this.flow
			? this.parent.getOuterFunctionScope()
			: this.parent;
	}
}

/** Was beim Durchlaufen eines Funktionsrumpfs an der aktuellen Stelle gilt */
interface Flow {
	/** Variablen mit Wert */
	initialized: Set<IrVariable>;
	/** Variablen, die assign ändern darf */
	readonly assignable: Set<IrVariable>;
	readonly builders: Set<IrVariable>;
	/** Die umgebenden compute, je mit den Variablen, die an jedem leave bisher einen Wert hatten */
	readonly computes: Map<IrVariable, Set<IrVariable> | undefined>;
	loopDepth: number;
	/** undefined auf oberster Ebene der Datei */
	readonly irFunction: IrFunction | undefined;
	restartCount: number;
}

function createFlow(irFunction: IrFunction | undefined, initialized: readonly IrVariable[]): Flow {
	return {
		initialized: new Set(initialized),
		assignable: new Set(),
		builders: new Set(),
		computes: new Map(),
		loopDepth: 0,
		irFunction: irFunction,
		restartCount: 0,
	};
}

function getDefinedVariables(statement: IrStatement): IrVariable[] {
	switch (statement.kind) {
		case 'define':
		case 'declare':
		case 'compute':
			return [statement.variable];
		case 'destructure':
			return statement.fields.map(field => field.variable);
		default:
			return [];
	}
}

/** false: Der Ablauf verlässt die Anweisungen auf jedem Weg vor ihrem Ende. */
function verifyStatements(statements: readonly IrStatement[], scope: VerifyScope, verifier: Verifier): boolean {
	let isReachable = true;
	for (const statement of statements) {
		if (!isReachable) {
			verifier.problems.push(`${statement.kind} is unreachable`);
		}
		isReachable = verifyStatement(statement, scope, verifier);
	}
	return isReachable;
}

/** Ein Rumpf in einer Anweisung, mit eigenen Variablen */
function verifyBlock(statements: readonly IrStatement[], loopVariables: readonly IrVariable[], scope: VerifyScope, verifier: Verifier): boolean {
	loopVariables.forEach(variable => scope.flow.initialized.add(variable));
	return verifyStatements(statements, new VerifyScope([...loopVariables, ...statements.flatMap(getDefinedVariables)], scope.flow, scope), verifier);
}

function verifyStatement(statement: IrStatement, scope: VerifyScope, verifier: Verifier): boolean {
	const { flow } = scope;
	const { problems } = verifier;
	const initialize = (variable: IrVariable): void => {
		if (flow.initialized.has(variable)) {
			problems.push(`variable ${variable.name} is defined twice`);
		}
		flow.initialized.add(variable);
	};
	switch (statement.kind) {
		case 'define':
			verifyExpression(statement.value, scope, verifier);
			initialize(statement.variable);
			if (statement.value.kind === 'listBuilder') {
				flow.builders.add(statement.variable);
			}
			return true;
		case 'declare':
			verifyExpression(statement.value, scope, verifier);
			initialize(statement.variable);
			flow.assignable.add(statement.variable);
			return true;
		case 'destructure':
			verifyExpression(statement.value, scope, verifier);
			statement.fields.forEach(({ variable }) => initialize(variable));
			return true;
		case 'evaluate':
			verifyExpression(statement.value, scope, verifier);
			return true;
		case 'assign':
			verifyExpression(statement.value, scope, verifier);
			if (!flow.assignable.has(statement.variable)) {
				problems.push(`variable ${statement.variable.name} cannot be assigned`);
			}
			flow.initialized.add(statement.variable);
			return true;
		case 'compute':
			return verifyCompute(statement.variable, statement.body, scope, verifier);
		case 'leave':
			if (!flow.computes.has(statement.variable)) {
				problems.push(`leave without compute of ${statement.variable.name}`);
				return false;
			}
			flow.computes.set(statement.variable, intersect(flow.computes.get(statement.variable), flow.initialized));
			return false;
		case 'if': {
			verifyExpression(statement.condition, scope, verifier);
			const before = new Set(flow.initialized);
			verifyBlock(statement.body, [], scope, verifier);
			flow.initialized = before;
			return true;
		}
		case 'forEach': {
			verifyVariable(statement.list, scope, verifier);
			const before = new Set(flow.initialized);
			flow.loopDepth++;
			verifyBlock(statement.body, [statement.element, statement.index], scope, verifier);
			flow.loopDepth--;
			flow.initialized = before;
			return true;
		}
		case 'next':
			if (!flow.loopDepth) {
				problems.push('next without forEach');
			}
			return false;
		case 'append':
			verifyExpression(statement.value, scope, verifier);
			verifyBuilder(statement.builder, scope, verifier);
			return true;
		case 'restart':
			statement.arguments.forEach(argument => verifyExpression(argument, scope, verifier));
			flow.restartCount++;
			if (statement.arguments.length !== flow.irFunction?.parameters.length || flow.irFunction.rest) {
				problems.push('restart does not match the parameters');
			}
			if (flow.loopDepth) {
				problems.push('restart in forEach');
			}
			return false;
		case 'return':
			verifyExpression(statement.value, scope, verifier);
			if (!flow.irFunction) {
				problems.push('return outside of a function');
			}
			return false;
		case 'count':
			verifyCounter(statement.counterId, verifier);
			return true;
	}
}

/** Zwei Funktionsliterale dürfen sich keinen Zähler teilen. */
function verifyCounter(counterId: number, { problems, unusedCounterIds }: Verifier): void {
	if (!unusedCounterIds.delete(counterId)) {
		problems.push(`counter ${counterId} is unknown or used twice`);
	}
}

function verifyCompute(variable: IrVariable, body: readonly IrStatement[], scope: VerifyScope, verifier: Verifier): boolean {
	const { flow } = scope;
	if (flow.initialized.has(variable)) {
		verifier.problems.push(`variable ${variable.name} is defined twice`);
	}
	const before = new Set(flow.initialized);
	flow.assignable.add(variable);
	flow.computes.set(variable, undefined);
	const isEndReachable = verifyBlock(body, [], scope, verifier);
	const initializedAtLeave = flow.computes.get(variable);
	const initializedAfter = isEndReachable
		? intersect(initializedAtLeave, flow.initialized)
		: initializedAtLeave;
	if (initializedAfter && !initializedAfter.has(variable)) {
		verifier.problems.push(`compute does not always assign ${variable.name}`);
	}
	flow.computes.delete(variable);
	flow.assignable.delete(variable);
	flow.initialized = before.add(variable);
	return !!initializedAfter;
}

/** first undefined: noch nichts bekannt */
function intersect(first: ReadonlySet<IrVariable> | undefined, second: ReadonlySet<IrVariable>): Set<IrVariable> {
	return new Set([...second].filter(variable => !first || first.has(variable)));
}

function verifyBuilder(builder: IrVariable, scope: VerifyScope, verifier: Verifier): void {
	verifyVariable(builder, scope, verifier);
	if (!scope.flow.builders.has(builder)) {
		verifier.problems.push(`variable ${builder.name} is not a listBuilder`);
	}
}

function verifyVariable(variable: IrVariable, scope: VerifyScope, { problems, isOuterName }: Verifier): void {
	if (scope.isInitialized(variable)) {
		return;
	}
	if (scope.isDefined(variable)) {
		problems.push(`variable ${variable.name} is used before its definition`);
		return;
	}
	if (variable.name === undefined || variable.isGenerated || !isOuterName(variable.name)) {
		problems.push(`variable ${variable.name} is not defined`);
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
			verifyVariable(expression.variable, scope, verifier);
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
		case 'conditional':
		case 'match':
		case 'unmatched':
			getOperands(expression).forEach(verify);
			return;
		case 'test':
			if (!isRepeatable(expression.value)) {
				problems.push(`test of ${expression.value.kind}`);
			}
			verify(expression.value);
			return;
		case 'listBuilder':
			return;
		case 'builtList':
			verifyBuilder(expression.builder, scope, verifier);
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
			verifyExpression(expression.value, new VerifyScope([], createFlow(undefined, []), scope), verifier);
			return;
		case 'import':
			if (scope.flow.irFunction) {
				problems.push('import in a function');
			}
			return;
		case 'registerTest':
		case 'measured':
			getOperands(expression).forEach(verify);
			return;
		case 'assert': {
			const unrecordedIds = new Set(Array.from({ length: expression.recordedCount }, (_, id) => id));
			verifyExpression(expression.condition, scope, { ...verifier, unrecordedIds: unrecordedIds });
			unrecordedIds.forEach(id => problems.push(`value ${id} is not recorded`));
			verifyExpression(expression.message, scope, { ...verifier, unrecordedIds: undefined });
			return;
		}
		case 'record':
		case 'recordIndex':
			if (!verifier.unrecordedIds?.delete(expression.id)) {
				problems.push(`value ${expression.id} is unknown or recorded twice`);
			}
			verify(expression.value);
			return;
		case 'missing':
			problems.push('missing value');
			return;
	}
}

function verifyFunction(irFunction: IrFunction, outerScope: VerifyScope, verifier: Verifier): void {
	const { parameters, rest, body, runtimeParameters, isRepeated } = irFunction;
	const variables = rest
		? [...parameters, rest.variable]
		: parameters;
	if (new Set(variables).size < variables.length) {
		verifier.problems.push('parameter is defined twice');
	}
	if (irFunction.counterId !== undefined) {
		verifyCounter(irFunction.counterId, verifier);
	}
	const flow = createFlow(irFunction, variables);
	if (verifyStatements(body, new VerifyScope([...variables, ...body.flatMap(getDefinedVariables)], flow, outerScope), verifier)) {
		verifier.problems.push('function does not end with return');
	}
	if (isRepeated !== flow.restartCount > 0) {
		verifier.problems.push('isRepeated does not match the body');
	}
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
		? new VerifyScope(dependencies, createFlow(undefined, dependencies), outerScope)
		: outerScope;
	verifyExpression(type, scope, verifier);
}

/** Ein Test nennt seinen Wert womöglich mehrmals. */
function isRepeatable({ kind }: IrExpression): boolean {
	return kind === 'variable'
		|| kind === 'builtin'
		|| kind === 'constant';
}
