import { getErasedType, typeToString, upperBoundsFit } from '../checker/type-algebra.js';
import { builtinEmpty, type CompileTimeType, createBooleanLiteral, createFloatLiteral, createIntegerLiteral } from '../syntax-tree.js';
import type { ConvertedIrModule, IrDestructuringField, IrExpression, IrForEach, IrFunction, IrListElement, IrRuntimeParameter, IrStatement, IrVariable } from './ir.js';
import { getOperands, withoutConversions } from './ir-util.js';
import {
	anyValueType,
	getArgumentTypes,
	getBuiltListType,
	getCommonElementType,
	getElementAccessType,
	getFieldAccessType,
	getFieldTypes,
	getKnownCallee,
	getListElementTypes,
	getResultType,
	isSameValueType,
	positionType,
} from './value-types.js';

/**
 * Prüft die Zwischendarstellung einer Datei ohne Fehler: Variablen sind definiert, bevor ihr Wert gebraucht wird, jeder
 * Weg durch eine Funktion endet mit return oder restart, jeder Weg durch ein compute weist seine Variable zu, Sprünge
 * haben ein Ziel, jeder Name ohne Definition ist ein Builtin, jeder Wert hat einen Typ, und zwar den, den seine Stelle
 * verlangt (value-types.ts), und es gibt keine Lücken. Läuft in den Tests und im Fuzzer, nicht im Build.
 */
export function findIrProblems(module: ConvertedIrModule, options: IrVerifyOptions): string[] {
	const problems: string[] = [];
	const scope = new VerifyScope(module.statements.flatMap(getDefinedVariables), createFlow(undefined, []));
	const verifier: Verifier = { problems: problems, isBuiltin: options.isBuiltin, unusedCounterIds: new Set(module.counterIds) };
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
}

interface Verifier {
	readonly problems: string[];
	readonly isBuiltin: (name: string) => boolean;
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
	/** Verlangt jedes return */
	readonly returnType: CompileTimeType | undefined;
	restartCount: number;
}

function createFlow(irFunction: IrFunction | undefined, initialized: readonly IrVariable[], returnType?: CompileTimeType): Flow {
	return {
		initialized: new Set(initialized),
		assignable: new Set(),
		builders: new Set(),
		computes: new Map(),
		loopDepth: 0,
		irFunction: irFunction,
		returnType: returnType,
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
			verifyVariableValue(statement.value, statement.variable, scope, verifier);
			initialize(statement.variable);
			if (statement.value.kind === 'listBuilder') {
				flow.builders.add(statement.variable);
			}
			return true;
		case 'declare':
			verifyVariableValue(statement.value, statement.variable, scope, verifier);
			initialize(statement.variable);
			flow.assignable.add(statement.variable);
			return true;
		case 'destructure':
			verifyExpression(statement.value, scope, verifier);
			statement.fields.forEach(field => {
				verifyDestructuredType(field, verifier);
				initialize(field.variable);
			});
			return true;
		case 'evaluate':
			verifyExpression(statement.value, scope, verifier);
			return true;
		case 'assign':
			verifyVariableValue(statement.value, statement.variable, scope, verifier);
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
			verifyLoopVariables(statement, verifier);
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
			verifyPlace(statement.value, statement.builder.type && getCommonElementType(statement.builder.type), 'append', verifier);
			return true;
		case 'restart':
			statement.arguments.forEach((argument, index) => {
				verifyExpression(argument, scope, verifier);
				verifyPlace(argument, flow.irFunction?.parameters[index]?.type, 'restart', verifier);
			});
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
			verifyPlace(statement.value, flow.returnType, 'return', verifier);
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

function verifyVariable(variable: IrVariable, scope: VerifyScope, { problems }: Verifier): void {
	if (scope.isInitialized(variable)) {
		return;
	}
	problems.push(scope.isDefined(variable)
		? `variable ${variable.name} is used before its definition`
		: `variable ${variable.name} is not defined`);
}

//#region Typen

/** Steht der Wert an einer Stelle, die einen Typ verlangt, hat er genau diesen. undefined: Sie verlangt keinen. */
function verifyPlace(value: IrExpression, type: CompileTimeType | undefined, place: string, verifier: Verifier): void {
	if (value.kind !== 'missing') {
		verifyType(value.type, type, place, verifier);
	}
}

/** Einen Wert vom Typ Never gibt es nicht, er passt überall. */
function verifyType(actual: CompileTimeType | undefined, expected: CompileTimeType | undefined, place: string, { problems }: Verifier): void {
	if (!actual || !expected
		|| actual.julType === 'never'
		|| isSameValueType(actual, expected)) {
		return;
	}
	problems.push(`${place} needs ${typeToString(expected, 0, 1)}, but gets ${typeToString(actual, 0, 1)}`);
}

function verifyVariableValue(value: IrExpression, variable: IrVariable, scope: VerifyScope, verifier: Verifier): void {
	verifyExpression(value, scope, verifier);
	if (!variable.type) {
		verifier.problems.push(`variable ${variable.name} has no type`);
	}
	verifyPlace(value, variable.type, `variable ${variable.name}`, verifier);
}

function verifyDestructuredType({ variable }: IrDestructuringField, { problems }: Verifier): void {
	if (!variable.type) {
		problems.push(`variable ${variable.name} has no type`);
	}
}

function verifyLoopVariables({ list, element, index }: IrForEach, verifier: Verifier): void {
	verifyType(element.type ?? anyValueType, (list.type && getCommonElementType(list.type)) ?? anyValueType, `variable ${element.name}`, verifier);
	verifyType(index.type, positionType, `variable ${index.name}`, verifier);
}

function getConstantType(value: undefined | boolean | bigint | number): CompileTimeType {
	switch (typeof value) {
		case 'undefined':
			return builtinEmpty;
		case 'boolean':
			return createBooleanLiteral(value);
		case 'bigint':
			return createIntegerLiteral(value);
		case 'number':
			return createFloatLiteral(value);
	}
}

/** Ob ein Ausdruck den Typ hat, der aus seinen Teilen folgt, und ob diese den Typ haben, den er verlangt */
function verifyTypes(expression: IrExpression, verifier: Verifier): void {
	const { type } = expression;
	const verifyOwnType = (expected: CompileTimeType | undefined): void => verifyType(type, expected, expression.kind, verifier);
	const verifyElements = (elements: readonly IrListElement[], types: readonly (CompileTimeType | undefined)[], place: string): void =>
		elements.forEach((element, index) => {
			if (element.kind !== 'spread') {
				verifyPlace(element, types[index], place, verifier);
			}
		});
	switch (expression.kind) {
		case 'constant': {
			const { value } = expression;
			if (type && !upperBoundsFit(getConstantType(value), getErasedType(type))) {
				verifier.problems.push(`constant ${value} is not of type ${typeToString(type, 0, 1)}`);
			}
			return;
		}
		case 'variable':
			verifyOwnType(expression.variable.type);
			return;
		case 'convert': {
			const { value } = expression;
			if (value.kind === 'convert') {
				verifier.problems.push('convert inside convert');
			}
			if (type && value.type && isSameValueType(type, value.type)) {
				verifier.problems.push(`convert does not change ${typeToString(type, 0, 1)}`);
			}
			return;
		}
		case 'call': {
			const { callee, arguments: args } = expression;
			if (callee.kind === 'builtin' || !callee.type) {
				return;
			}
			if (getKnownCallee(callee) !== callee) {
				verifier.problems.push('callee is converted although its function is known');
			}
			verifyOwnType(getResultType(callee.type));
			verifyElements(args, getArgumentTypes(callee.type, args), 'argument');
			return;
		}
		case 'conditional':
			verifyPlace(expression.then, type, 'conditional', verifier);
			verifyPlace(expression.else, type, 'conditional', verifier);
			return;
		case 'match':
			verifyOwnType(anyValueType);
			return;
		case 'builtList':
			verifyOwnType(expression.builder.type && getBuiltListType(expression.builder.type));
			return;
		case 'list':
			verifyElements(expression.elements, type ? getListElementTypes(type, expression.elements) : [], 'list element');
			return;
		case 'dictionary': {
			const types = type
				? getFieldTypes(type, expression.fields)
				: [];
			expression.fields.forEach(({ value }, index) => verifyPlace(value, types[index], 'field', verifier));
			return;
		}
		case 'field':
			verifyOwnType(expression.source.type && getFieldAccessType(expression.source.type, expression.key));
			return;
		case 'element':
			verifyOwnType(expression.source.type && getElementAccessType(expression.source.type, expression.index));
			return;
		case 'function': {
			const { parameters } = expression.function;
			if (!type) {
				return;
			}
			const parameterTypes = getArgumentTypes(type, parameters.map(() => expression));
			parameters.forEach((parameter, index) =>
				verifyType(parameter.type, parameterTypes[index], `parameter ${parameter.name}`, verifier));
			return;
		}
		case 'record':
		case 'recordIndex':
		case 'measured':
			verifyOwnType(expression.value.type);
			return;
		default:
			return;
	}
}

//#endregion Typen

function verifyExpression(expression: IrExpression, scope: VerifyScope, verifier: Verifier): void {
	if (expression.kind !== 'missing' && !expression.type) {
		verifier.problems.push(`${expression.kind} has no type`);
	}
	verifyTypes(expression, verifier);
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
		case 'convert':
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
			verifyFunction(expression.function, expression.type, scope, verifier);
			return;
		case 'lazyType':
			// Wird erst ausgewertet, wenn alles definiert ist.
			verifyExpression(expression.value, new VerifyScope([], createFlow(undefined, []), scope), verifier);
			return;
		case 'import':
		case 'native':
			if (scope.flow.irFunction) {
				problems.push(`${expression.kind} in a function`);
			}
			return;
		case 'registerTest':
		case 'registerProperty':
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

function verifyFunction(irFunction: IrFunction, type: CompileTimeType | undefined, outerScope: VerifyScope, verifier: Verifier): void {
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
	const flow = createFlow(irFunction, variables, type && getResultType(type));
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
function isRepeatable(expression: IrExpression): boolean {
	const { kind } = withoutConversions(expression);
	return kind === 'variable'
		|| kind === 'builtin'
		|| kind === 'constant';
}
