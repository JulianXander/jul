import { getIntegerHull, isProvenSubtype, type IntegerHull } from '../../checker/type-algebra.js';
import { extname } from '../../path-util.js';
import type {
	IrAssert,
	IrDestructuringField,
	IrExpression,
	IrFoldedFunction,
	IrForEach,
	IrFunction,
	IrListElement,
	IrModule,
	IrPosition,
	IrRuntimeParameter,
	IrRuntimeParameters,
	IrStatement,
	IrVariable,
} from '../../lowering/ir.js';
import * as runtime from '../../runtime/runtime.js';
import * as testRuntime from '../../runtime/test-runtime.js';
import { builtinFloat, builtinInteger, type CompileTimeType } from '../../syntax-tree.js';
import { escapeReservedJsVariableName, Extension } from '../../util.js';
import { branchTestToJs } from './js-branch-dispatch.js';
import {
	floatArithmeticOperators,
	getIntegerOperationBounds,
	integerArithmeticOperators,
	type IntegerHelper,
	isSafeIntegerHull,
	maxJsLength,
	mayProduceNegativeZero,
	primitiveType,
} from './js-operators.js';
import { block, commaSeparated, getFirstCharacter, indent, join, type Js, line, printJs, type SourceMapping } from './js-printer.js';
import { escapeStringForBacktickJs, fractionToJs, integerToJs, regexSourceToJs, stringToJs } from './js-text.js';
import { getTsConversionSpec } from './ts-conversion.js';

/**
 * Das JS-Backend der Zwischendarstellung (lowering/ir.ts). Hier fallen nur Entscheidungen, die für JS eigen sind:
 * Namen, Klammern, und welche Builtins mit welchen Operandentypen ein JS-Operator werden.
 */

/**
 * Wie das Modul im Bundle steht (Bundler): in einem eigenen Block, seine Namen bleiben darin lokal
 * und brauchen keine Umbenennung. Nach außen geht nur moduleJs, als var, die aus dem Block
 * hinausreicht: der Wert einer Datei mit Wert, sonst ein Objekt aller Definitionen. Statt import
 * stehen Bindungen an die Module, die im Bundle davor stehen, am Anfang des Blocks, wie ES-Module
 * ihre Importe vor dem übrigen Code auswerten. Die Runtime steht im Bundle außerhalb der Blöcke,
 * ihre Namen sind dort frei.
 */
export interface BundleEmitOptions {
	/**
	 * Die Bindung, unter der das Modul seinen Wert ablegt. Muss mit $$ beginnen, so heißt kein Name,
	 * den der Emitter erzeugt: Ein JUL-Name beginnt mit einem Buchstaben, ein Hilfsname mit _, eine
	 * anonyme Funktion auf oberster Ebene mit $ und einem Buchstaben (createFunctionName). Damit
	 * verdeckt kein Name im Block die Bindungen anderer Module.
	 */
	moduleJs: string;
	/**
	 * Zum Pfad wie im import: wie das Modul im Bundle erreichbar ist. Ein JUL-Modul über seine
	 * Bindung (das Objekt seiner Definitionen bzw. sein Wert), ein fremdes Modul über seine Exporte
	 * (foreign, der default-Export ist dann ein Feld, falls es einen hat). undefined, wenn die Datei
	 * nicht geladen wurde, der Import bindet dann undefined.
	 */
	getImportedModule: (importedPath: string) => ImportedModule | undefined;
	/** Die Implementierung zu einer Definition mit native. undefined, wenn es für das Ziel keine gibt (Fehler im Code). */
	getImplementation: (name: string) => Implementation | undefined;
}

export interface Implementation {
	js: string;
	/** Der Typ des Exports, nicht der Signatur: Er sagt, was die Funktion entgegennimmt. undefined bei .js. */
	typeScriptType: CompileTimeType | undefined;
}

export interface ImportedModule {
	js: string;
	foreign: boolean;
	/**
	 * ParsedFile.hasDefaultExport: Ein Wertimport aus fremdem Code bindet dann den default-Export.
	 */
	hasDefaultExport: boolean;
}

export interface EmittedModule {
	js: string;
	mappings: SourceMapping[];
	/** Die Namen, die das JS aus der Runtime bzw. Test-Runtime braucht */
	runtimeNames: string[];
	testRuntimeNames: string[];
}

export function irModuleToJs(module: IrModule, bundle: BundleEmitOptions): EmittedModule {
	const { moduleJs } = bundle;
	if (!moduleJs.startsWith('$$')) {
		throw new Error(`Bundle binding must start with $$: ${moduleJs}`);
	}
	const context = createModuleContext(module.filePath, bundle);
	const scope: FunctionScope = { module: context, assignedNames: [], parameterNamesJs: [] };
	const statements = module.statements.map(statement => statementToJs(statement, scope));
	const { value } = module;
	const bindingJs: Js = value
		? [{ kind: 'position', position: value.position }, 'var ', moduleJs, ' = ', operandToJs(expressionToJs(value.expression, scope), Precedence.assignment), ';']
		: ['var ', moduleJs, ' = ', exportsToJs(module.exports), ';'];
	const { counterIds } = module;
	const { js, mappings } = printJs(join([
		// Auch ohne Zähler: Dass das Array angelegt wurde, zeigt, dass die Datei geladen wurde.
		...counterIds
			? [`const _coverageCounts = ${useName('_coverageCounters', scope)}(${stringToJs(module.filePath)}, ${counterIds.reduce((max, id) => Math.max(max, id), -1) + 1});`]
			: [],
		...declareAssignedNames(scope),
		...statements,
		bindingJs,
	], line));
	return {
		js: js,
		mappings: mappings,
		runtimeNames: Object.keys(runtime).filter(name => context.usedNames.has(name)),
		testRuntimeNames: Object.keys(testRuntime).filter(name => context.usedNames.has(name)),
	};
}

/** Der Rumpf einer Funktion für new Function, die Laufzeit gehört dort zu den Parametern. Sie liefert die Funktion. */
export function foldedFunctionToJs({ variable, function: irFunction }: IrFoldedFunction): string {
	const scope: FunctionScope = { module: createModuleContext('', { getImportedModule: () => undefined, getImplementation: () => undefined }), assignedNames: [], parameterNamesJs: [] };
	const nameJs = getNameJs(variable, scope);
	const functionJs = functionToJs(irFunction, scope);
	const parametersJs = runtimeParametersToJs(irFunction.runtimeParameters!, scope);
	return printJs(join([
		...declareAssignedNames(scope),
		['let ', nameJs, ' = ', functionJs, ';'],
		// Das _createFunction beim Falten liefert eine neue Funktion, auch die Selbstaufrufe müssen durch sie laufen.
		[nameJs, ' = ', callJs('_createFunction', [nameJs, parametersJs]).js, ';'],
		`return ${nameJs};`,
	], line)).js;
}

function exportsToJs(variables: readonly IrVariable[]): Js {
	return variables.length
		? ['{ ', join(variables.map(variable => {
			const name = variable.name!;
			const nameJs = escapeReservedJsVariableName(name);
			return nameJs === name
				? name
				: `${name}: ${nameJs}`;
		}), ', '), ' }']
		: '{}';
}

//#region Zustand

interface ModuleContext {
	readonly filePath: string;
	readonly getImportedModule: BundleEmitOptions['getImportedModule'];
	readonly getImplementation: BundleEmitOptions['getImplementation'];
	/** Namen, die das JS nicht selbst definiert */
	readonly usedNames: Set<string>;
	/** Vergebene Namen anonymer Funktionen je Präfix */
	readonly functionCounts: Map<string, number>;
	/** Wie die Variablen des Compilers im JS heißen. Element und Index einer Schleife stehen für einen Ausdruck. */
	readonly generatedVariables: Map<IrVariable, JsExpression>;
	generatedNameCount: number;
}

function createModuleContext(filePath: string, { getImportedModule, getImplementation }: Pick<BundleEmitOptions, 'getImportedModule' | 'getImplementation'>): ModuleContext {
	return {
		filePath: filePath,
		getImportedModule: getImportedModule,
		getImplementation: getImplementation,
		usedNames: new Set(),
		functionCounts: new Map(),
		generatedVariables: new Map(),
		generatedNameCount: 0,
	};
}

/** Eine erzeugte JS-Funktion, deren Rumpf gerade entsteht, oder das Modul */
interface FunctionScope {
	readonly module: ModuleContext;
	/** Hilfsnamen, die in diesem Rumpf zugewiesen werden, er deklariert sie am Anfang */
	readonly assignedNames: string[];
	/** Die Namen der Parameter, für restart */
	readonly parameterNamesJs: readonly string[];
	/** Die Definition, nach der anonyme Funktionen heißen */
	readonly definition?: EnclosingDefinition;
}

/** Die innerste umgebende Definition einer Funktion, sonst die äußerste Definition */
interface EnclosingDefinition {
	readonly nameJs: string;
	readonly isFunction: boolean;
}

/** Ein Name aus der Runtime */
function useName(name: string, { module }: FunctionScope): string {
	module.usedNames.add(name);
	return name;
}

function declareAssignedNames({ assignedNames }: FunctionScope): Js[] {
	return assignedNames.length
		? [`let ${assignedNames.join(', ')};`]
		: [];
}

//#endregion Zustand

//#region Vorrang

/** Bindet stärker, je größer */
const enum Precedence {
	assignment,
	conditional,
	or,
	and,
	equality,
	additive,
	multiplicative,
	unary,
	/** Zugriff und Aufruf */
	member,
	primary,
}

interface JsExpression {
	readonly js: Js;
	readonly precedence: Precedence;
}

/** Mit Klammern, wenn der Ausdruck schwächer bindet als verlangt */
function operandToJs({ js, precedence }: JsExpression, minimum: Precedence): Js {
	return precedence < minimum
		? ['(', js, ')']
		: js;
}

/** Ein { am Anfang einer Anweisung oder eines Arrow-Rumpfs ist in JS ein Block. */
function withoutLeadingBrace(js: Js): Js {
	return getFirstCharacter(js) === '{'
		? ['(', js, ')']
		: js;
}

function primary(js: Js): JsExpression {
	return { js: js, precedence: Precedence.primary };
}

function callJs(calleeJs: Js, args: readonly Js[]): JsExpression {
	return { js: [calleeJs, '(', commaSeparated(args), ')'], precedence: Precedence.member };
}

/** Alle Operatoren hier sind linksassoziativ. */
function binaryJs(left: JsExpression, operatorJs: string, right: JsExpression, precedence: Precedence): JsExpression {
	return {
		js: [operandToJs(left, precedence), ` ${operatorJs} `, operandToJs(right, precedence + 1)],
		precedence: precedence,
	};
}

//#endregion Vorrang

//#region Anweisungen

function statementToJs(statement: IrStatement, scope: FunctionScope): Js {
	return [{ kind: 'position', position: statement.position }, unpositionedStatementToJs(statement, scope)];
}

function unpositionedStatementToJs(statement: IrStatement, scope: FunctionScope): Js {
	switch (statement.kind) {
		case 'define':
			return definitionToJs(statement.variable, statement.value, scope);
		case 'destructure':
			return destructuringToJs(statement.value, statement.fields, scope);
		case 'declare':
			return ['let ', getNameJs(statement.variable, scope), ' = ', expressionToJs(statement.value, scope).js, ';'];
		case 'assign':
			return assignmentToJs(getNameJs(statement.variable, scope), statement.value, scope);
		case 'compute': {
			const nameJs = getNameJs(statement.variable, scope);
			// Die Marke für leave heißt wie die Variable.
			return [`let ${nameJs};`, line, nameJs, ': ', blockToJs(statement.body, enterDefinition(statement.variable, false, scope))];
		}
		case 'leave':
			return `break ${getNameJs(statement.variable, scope)};`;
		case 'if':
			return ['if (', expressionToJs(statement.condition, scope).js, ') ', blockToJs(statement.body, scope)];
		case 'forEach':
			return forEachToJs(statement, scope);
		case 'next':
			return 'continue;';
		case 'append':
			return [getNameJs(statement.builder, scope), '.push(', expressionToJs(statement.value, scope).js, ');'];
		case 'restart':
			return restartToJs(statement.arguments, scope);
		case 'evaluate':
			return [withoutLeadingBrace(expressionToJs(statement.value, scope).js), ';'];
		case 'return':
			return ['return ', expressionToJs(statement.value, scope).js, ';'];
		case 'count':
			return countToJs(statement.counterId);
	}
}

function countToJs(counterId: number): string {
	return `_coverageCounts[${counterId}]++;`;
}

function assignmentToJs(nameJs: string, value: IrExpression, scope: FunctionScope): Js {
	return [nameJs, ' = ', expressionToJs(value, scope).js, ';'];
}

function blockToJs(statements: readonly IrStatement[], scope: FunctionScope): Js {
	return block(statements.map(statement => statementToJs(statement, scope)));
}

/** Eine Zählschleife: for…of ist in V8 langsamer und kennt den Index nicht. */
function forEachToJs({ list, element, index, body }: IrForEach, scope: FunctionScope): Js {
	const { generatedVariables } = scope.module;
	const listJs = getNameJs(list, scope);
	const counterJs = createGeneratedName('index', scope);
	generatedVariables.set(element, { js: `${listJs}[${counterJs}]`, precedence: Precedence.member });
	generatedVariables.set(index, binaryJs(primary(counterJs), '+', primary('1'), Precedence.additive));
	return [`for (let ${counterJs} = 0; ${counterJs} < ${listJs}.length; ${counterJs}++) `, blockToJs(body, scope)];
}

/** Alle Argumente werden ausgewertet, bevor sich der erste Parameter ändert. */
function restartToJs(args: readonly IrExpression[], scope: FunctionScope): Js {
	const parameterNamesJs = scope.parameterNamesJs;
	const [first, ...others] = args;
	return [
		others.length
			? [`[${parameterNamesJs.join(', ')}] = [`, join(args.map(argument => expressionToJs(argument, scope).js), ', '), '];']
			: assignmentToJs(parameterNamesJs[0]!, first!, scope),
		line,
		'continue;',
	];
}

/** Anonyme Funktionen heißen nach der innersten Definition einer Funktion, sonst nach der äußersten Definition. */
function enterDefinition(variable: IrVariable, isFunction: boolean, scope: FunctionScope): FunctionScope {
	return !variable.isGenerated && (isFunction || !scope.definition)
		? { ...scope, definition: { nameJs: getNameJs(variable, scope), isFunction: isFunction } }
		: scope;
}

function definitionToJs(variable: IrVariable, value: IrExpression, scope: FunctionScope): Js {
	const nameJs = getNameJs(variable, scope);
	const isFunction = value.kind === 'function';
	const ownScope = enterDefinition(variable, isFunction, scope);
	if (!isFunction) {
		return ['const ', nameJs, ' = ', expressionToJs(value, ownScope).js, ';'];
	}
	const { runtimeParameters } = value.function;
	const parametersJs = runtimeParameters && runtimeParametersToJs(runtimeParameters, ownScope);
	const functionJs: Js = ['const ', nameJs, ' = ', functionToJs(value.function, ownScope), ';'];
	return parametersJs
		// Nach der Definition statt darum herum: So bekommt die Funktion ihren Namen von der Variable.
		? [functionJs, line, callJs(useName('_createFunction', scope), [nameJs, parametersJs]).js, ';']
		: functionJs;
}

/** Ob der Wert eine Liste oder ein Dictionary ist, entscheidet sich zur Laufzeit. */
function destructuringToJs(value: IrExpression, fields: readonly IrDestructuringField[], scope: FunctionScope): Js {
	return join([
		...fields.map(({ variable }) => `let ${getNameJs(variable, scope)};`),
		block([
			['const _temp = ', expressionToJs(value, scope).js, ';'],
			'const _isArray = Array.isArray(_temp);',
			...fields.map(({ variable, index, key }) =>
				`${getNameJs(variable, scope)} = _isArray ? _temp[${index}] : _temp?.${key};`),
		]),
	], line);
}

//#endregion Anweisungen

//#region Ausdrücke

function variableToJs(variable: IrVariable, scope: FunctionScope): JsExpression {
	const { name, isGenerated } = variable;
	if (name === undefined) {
		throw new Error('variable without name is used');
	}
	if (!isGenerated) {
		return primary(escapeReservedJsVariableName(name));
	}
	const { generatedVariables } = scope.module;
	const knownJs = generatedVariables.get(variable);
	if (knownJs) {
		return knownJs;
	}
	const createdJs = primary(createGeneratedName(name, scope));
	generatedVariables.set(variable, createdJs);
	return createdJs;
}

/** Eindeutig in der Datei. Ein JUL-Name beginnt nie mit _. */
function createGeneratedName(purpose: string, { module }: FunctionScope): string {
	return `_${purpose}$${module.generatedNameCount++}`;
}

/** Für eine Variable, die definiert oder zugewiesen wird, nicht für Element und Index einer Schleife */
function getNameJs(variable: IrVariable, scope: FunctionScope): string {
	const { js } = variableToJs(variable, scope);
	if (typeof js !== 'string') {
		throw new Error(`${variable.name} is not a name`);
	}
	return js;
}

function expressionToJs(expression: IrExpression, scope: FunctionScope): JsExpression {
	switch (expression.kind) {
		case 'constant':
			return constantToJs(expression.value);
		case 'fraction':
			useName('_Fraction', scope);
			return primary(fractionToJs(expression.numerator, expression.denominator));
		case 'text':
			return primary(['`', ...expression.parts.map(part => typeof part === 'string'
				? escapeStringForBacktickJs(part)
				: ['${', expressionToJs(part, scope).js, '}']), '`']);
		case 'regex': {
			const { sources, patterns } = expression;
			if (!patterns.length) {
				return primary(regexSourceToJs(sources[0]!));
			}
			// Bei unbekannten Gruppen setzt die Runtime das Pattern zusammen, ohne zu werfen.
			const helperJs = useName(expression.type?.julType === 'regex' ? '_createRegex' : '_tryCreateRegex', scope);
			const patternsJs = patterns.map(pattern => operandToJs(expressionToJs(pattern, scope), Precedence.assignment));
			return { js: [helperJs, '([', sources.map(stringToJs).join(', '), '], [', join(patternsJs, ', '), '])'], precedence: Precedence.member };
		}
		case 'variable':
			return variableToJs(expression.variable, scope);
		case 'convert':
			// In JS trägt der Wert seinen Typ selbst.
			return expressionToJs(expression.value, scope);
		case 'builtin':
			return primary(useName(escapeReservedJsVariableName(expression.name), scope));
		case 'call':
			return callToJs(expression, scope);
		case 'and':
		case 'or': {
			const [first, ...rest] = expression.operands.map(operand => expressionToJs(operand, scope));
			const [operatorJs, precedence] = expression.kind === 'and'
				? ['&&', Precedence.and] as const
				: ['||', Precedence.or] as const;
			return rest.reduce((left, right) => binaryJs(left, operatorJs, right, precedence), first!);
		}
		case 'conditional':
			return {
				js: [
					operandToJs(expressionToJs(expression.condition, scope), Precedence.or),
					indent([line, '? ', expressionToJs(expression.then, scope).js]),
					indent([line, ': ', expressionToJs(expression.else, scope).js]),
				],
				precedence: Precedence.conditional,
			};
		case 'test': {
			const valueJs = printJs(expressionToJs(expression.value, scope).js).js;
			return { js: branchTestToJs(expression.test, valueJs, name => useName(name, scope)), precedence: Precedence.or };
		}
		case 'match':
			return callJs(useName('_branch', scope), [expression.arguments, ...expression.branches].map(value => expressionToJs(value, scope).js));
		case 'unmatched':
			return callJs(useName('_noBranchMatched', scope), [expressionToJs(expression.value, scope).js]);
		case 'listBuilder':
			return primary('[]');
		case 'builtList': {
			const nameJs = getNameJs(expression.builder, scope);
			return { js: `${nameJs}.length ? ${nameJs} : undefined`, precedence: Precedence.conditional };
		}
		case 'list':
			return primary(['[', commaSeparated(listElementsToJs(expression.elements, scope)), ']']);
		case 'dictionary':
			return dictionaryToJs(expression.fields.map(field => field.kind === 'spread'
				? ['...', expressionToJs(field.value, scope).js]
				: fieldToJs(stringToJs(field.key), expressionToJs(field.value, scope).js)));
		case 'combine':
			return callJs(useName('_combineObject', scope), expression.values.map(value => expressionToJs(value, scope).js));
		case 'field':
			return accessToJs(expression.source, stringToJs(expression.key), scope);
		case 'element':
			return accessToJs(expression.source, `${expression.index} - 1`, scope);
		case 'function':
			return anonymousFunctionToJs(expression.function, scope);
		case 'dictionaryType':
			return dictionaryToJs([
				fieldToJs(`[${useName('_julTypeSymbol', scope)}]`, '\'dictionaryLiteral\''),
				fieldToJs('Fields', dictionaryToJs(expression.fields.map(field => {
					const value = expressionToJs(field.value, scope);
					if (field.kind === 'spread') {
						// Der Wert ist selbst ein Typobjekt.
						return ['...', operandToJs(value, Precedence.member), '.Fields'];
					}
					return fieldToJs(stringToJs(field.key), field.optional
						? callJs(useName('_optionalField', scope), [value.js]).js
						: value.js);
				})).js),
			]);
		case 'functionType':
			return primary(useName('_Function', scope));
		case 'lazyType':
			return {
				js: [useName('_lazyType', scope), '(', stringToJs(expression.name), ', ', expressionArrowToJs('', expression.value, scope), ')'],
				precedence: Precedence.member,
			};
		case 'import':
			return importToJs(expression, scope);
		case 'native':
			return implementationToJs(expression.name, scope);
		case 'registerTest':
			return callJs(useName('test', scope), [
				expressionToJs(expression.name, scope).js,
				expressionToJs(expression.callback, scope).js,
				testLocationToJs(expression.position, scope),
			]);
		case 'registerProperty':
			return callJs(useName('testProperty', scope), [
				expressionToJs(expression.name, scope).js,
				expressionToJs(expression.callback, scope).js,
				expression.settings
					? expressionToJs(expression.settings, scope).js
					: 'undefined',
				testLocationToJs(expression.position, scope),
			]);
		case 'assert':
			return assertToJs(expression, scope);
		case 'record':
			return callJs('_v', [[`${expression.id}, `, expressionToJs(expression.value, scope).js]]);
		case 'recordIndex':
			return callJs(useName('_recordIndex', scope), [[`_v, ${expression.id}, `, expressionToJs(expression.value, scope).js]]);
		case 'measured':
			return measuredToJs(expression, scope);
		case 'missing':
			return undefinedJs;
	}
}

/** Die Test-Runtime meldet damit, wo der Test steht (TestLocation). */
function testLocationToJs(position: IrPosition, scope: FunctionScope): string {
	return `{ ${getLocation(position, scope).map(([name, valueJs]) => `${name}: ${valueJs}`).join(', ')} }`;
}

type IrImport = Extract<IrExpression, { kind: 'import'; }>;

/** undefined, wenn die Datei nicht geladen wurde. Werte aus TypeScript werden laut ihrem Typ umgewandelt. */
function importToJs({ type, path, exportName }: IrImport, scope: FunctionScope): JsExpression {
	const imported = scope.module.getImportedModule(path);
	if (!imported) {
		return undefinedJs;
	}
	const memberJs = exportName ?? (imported.foreign && imported.hasDefaultExport ? 'default' : undefined);
	const js = memberJs === undefined
		? imported.js
		: `${imported.js}.${memberJs}`;
	return extname(path) === Extension.ts
		? fromTypeScriptToJs(js, type, scope)
		: { js: js, precedence: Precedence.member };
}

/** undefined, wenn es für das Ziel keine Implementierung gibt. */
function implementationToJs(name: string, scope: FunctionScope): JsExpression {
	const implementation = scope.module.getImplementation(name);
	return implementation
		? fromTypeScriptToJs(implementation.js, implementation.typeScriptType, scope)
		: undefinedJs;
}

/** type: wie TypeScript den Wert deklariert. Ein Integer kommt dort als bigint an. */
function fromTypeScriptToJs(js: string, type: CompileTimeType | undefined, scope: FunctionScope): JsExpression {
	const spec = getTsConversionSpec(type);
	return spec
		? { js: [useName('_fromTs', scope), '(', js, ', ', JSON.stringify(spec), ')'], precedence: Precedence.member }
		: { js: js, precedence: Precedence.member };
}

/** 1-basiert, wie Meldungen sie nennen */
function getLocation({ startRowIndex, startColumnIndex }: IrPosition, { module }: FunctionScope): [name: string, valueJs: string][] {
	return [
		['file', stringToJs(module.filePath)],
		['row', `${startRowIndex + 1}`],
		['column', `${startColumnIndex + 1}`],
	];
}

/** Die Bedingung bekommt als _v die Funktion, die einen Wert unter seiner Id merkt. Die Meldung entsteht erst bei Bedarf. */
function assertToJs({ position, condition, recordedCount, message, description }: IrAssert, scope: FunctionScope): JsExpression {
	const messageScope: FunctionScope = { ...scope, assignedNames: [] };
	const conditionJs = expressionArrowToJs(recordedCount ? '_v' : '', condition, scope);
	const messageJs = expressionToJs(message, messageScope).js;
	const describeJs: Js = ['({ ', join([
		['message: ', messageJs],
		...Object.entries(description)
			.filter(([, value]) => value !== undefined)
			.map(([name, value]) => [`${name}: `, descriptionToJs(value)]),
	], ', '), ' })'];
	return callJs(useName('_assert', scope), [
		conditionJs,
		arrowToJs('', describeJs, messageScope),
		...getLocation(position, scope).map(([, valueJs]) => valueJs),
	]);
}

type DescriptionValue = string | number | boolean | readonly DescriptionValue[];

function descriptionToJs(value: DescriptionValue): string {
	switch (typeof value) {
		case 'string':
			return stringToJs(value);
		case 'object':
			return `[${value.map(descriptionToJs).join(', ')}]`;
		default:
			return `${value}`;
	}
}

/** Die Zähler legt ein Skript an, bevor das Programm läuft (scripts/bench/count-copies.mjs, scripts/bench/count-comparisons.mjs). */
function measuredToJs({ measurement, site, value }: Extract<IrExpression, { kind: 'measured'; }>, scope: FunctionScope): JsExpression {
	if (measurement === 'copy') {
		return callJs('globalThis._julCountCopy', [[stringToJs(site), ', ', expressionToJs(value, scope).js]]);
	}
	const operands = value.kind === 'call'
		? getOperands(value)
		: undefined;
	if (operands?.length !== 2
		|| isStrictlyComparable(operands)) {
		return expressionToJs(value, scope);
	}
	const operandsJs = operands.map(operand => expressionToJs(operand, scope).js);
	return callJs(useName('equal', scope), [['...globalThis._julCountComparison(', join([stringToJs(site), ...operandsJs], ', '), ')']]);
}

function constantToJs(value: undefined | boolean | bigint | number): JsExpression {
	const js = typeof value === 'bigint'
		? integerToJs(value)
		: `${value}`;
	return {
		js: js,
		precedence: js.startsWith('-')
			? Precedence.unary
			: Precedence.primary,
	};
}

function listElementsToJs(elements: readonly IrListElement[], scope: FunctionScope): Js[] {
	return elements.map(element => element.kind === 'spread'
		// ?? lässt sich nicht mit && und || mischen.
		? ['...', operandToJs(expressionToJs(element.value, scope), Precedence.equality), ' ?? []']
		: expressionToJs(element, scope).js);
}

function dictionaryToJs(fields: readonly Js[]): JsExpression {
	return primary(['{', commaSeparated(fields), '}']);
}

function fieldToJs(keyJs: string, valueJs: Js): Js {
	return [keyJs, ': ', valueJs];
}

/** Von Empty ist jedes Feld Empty. */
function accessToJs(source: IrExpression, keyJs: string, scope: FunctionScope): JsExpression {
	return {
		js: [operandToJs(expressionToJs(source, scope), Precedence.member), '?.[', keyJs, ']'],
		precedence: Precedence.member,
	};
}

//#endregion Ausdrücke

//#region Aufrufe

type IrCall = Extract<IrExpression, { kind: 'call'; }>;

function callToJs(call: IrCall, scope: FunctionScope): JsExpression {
	const { callee } = call;
	// Builtins lassen sich nicht überdecken, der Name genügt.
	const operatorJs = callee.kind === 'builtin'
		? operatorCallToJs(callee.name, call, scope)
		: undefined;
	return operatorJs
		?? callJs(operandToJs(expressionToJs(callee, scope), Precedence.member), listElementsToJs(call.arguments, scope));
}

/** Ein Builtin, das mit diesen Operanden ein JS-Operator wird. undefined: Es bleibt beim Aufruf. */
function operatorCallToJs(name: string, call: IrCall, scope: FunctionScope): JsExpression | undefined {
	const operands = getOperands(call);
	if (!operands) {
		return undefined;
	}
	switch (name) {
		case 'equal':
			return equalToJs(operands, false, scope);
		case 'not':
			return notToJs(operands, scope);
		default:
			return integerArithmeticToJs(name, operands, scope)
				?? floatArithmeticToJs(name, operands, call.type, scope);
	}
}

/** undefined mit Spread: Dann steht die Zahl der Operanden nicht fest. */
function getOperands(call: IrCall): IrExpression[] | undefined {
	const operands = call.arguments.filter(argument => argument.kind !== 'spread');
	return operands.length === call.arguments.length
		? operands
		: undefined;
}

const undefinedJs = primary('undefined');

/**
 * Ist eine Seite sicher kein Objekt, genügt ===. Lassen die Typen Objekte zu und darf man die Operanden wiederholen,
 * entscheidet vor dem Aufruf meist schon === bzw. typeof: V8 baut den Aufruf in großen Funktionen nicht ein, das
 * kostete in yugioh 5 % der Suchzeit (docs/entscheidungen.md). undefined, wenn es beim Aufruf bleibt.
 */
function equalToJs(operands: readonly IrExpression[], negated: boolean, scope: FunctionScope): JsExpression | undefined {
	if (operands.length > 2) {
		return undefined;
	}
	const isStrict = isStrictlyComparable(operands);
	// Ohne Typen läuft das Falten: Dort entscheidet equal selbst, ob das Ergebnis feststeht.
	if (!isStrict
		&& !operands.every(operand => operand.type && isRepeatable(operand))) {
		return undefined;
	}
	// Ein weggelassenes Argument ist Empty.
	const [left = undefinedJs, right = undefinedJs] = operands.map(operand => expressionToJs(operand, scope));
	if (isStrict) {
		return binaryJs(left, negated ? '!==' : '===', right, Precedence.equality);
	}
	const typeofJs: JsExpression = { js: ['typeof ', operandToJs(left, Precedence.unary)], precedence: Precedence.unary };
	const guarded = binaryJs(
		binaryJs(left, '===', right, Precedence.equality),
		'||',
		binaryJs(
			binaryJs(typeofJs, '===', primary('\'object\''), Precedence.equality),
			'&&',
			{ js: [useName('equal', scope), '(', left.js, ', ', right.js, ')'], precedence: Precedence.member },
			Precedence.and),
		Precedence.or);
	return negated
		? negate(guarded)
		: guarded;
}

function isStrictlyComparable(operands: readonly IrExpression[]): boolean {
	return operands.length < 2
		|| operands.some(operand => isProven(operand, primitiveType));
}

/** Ein Name oder ein Zugriff darauf: billig, und zweimal ausgewertet ändert er nichts */
function isRepeatable(expression: IrExpression): boolean {
	switch (expression.kind) {
		case 'variable':
		case 'builtin':
			return true;
		case 'field':
		case 'element':
			return isRepeatable(expression.source);
		default:
			return false;
	}
}

function notToJs(operands: readonly IrExpression[], scope: FunctionScope): JsExpression | undefined {
	const [operand] = operands;
	if (operands.length > 1) {
		return undefined;
	}
	if (!operand) {
		return negate(undefinedJs);
	}
	const comparedOperands = operand.kind === 'call'
		&& operand.callee.kind === 'builtin'
		&& operand.callee.name === 'equal'
		? getOperands(operand)
		: undefined;
	return (comparedOperands && equalToJs(comparedOperands, true, scope))
		?? negate(expressionToJs(operand, scope));
}

function negate(operand: JsExpression): JsExpression {
	return { js: ['!', operandToJs(operand, Precedence.unary)], precedence: Precedence.unary };
}

/**
 * add, subtract und multiply rechnen in der Runtime mit Integer und Fraction. Sind alle Operanden Integer, genügt der
 * Helfer für Integer, und bleibt laut Typen alles im sicheren Bereich, der JS-Operator (docs/integer-darstellung.md).
 */
function integerArithmeticToJs(name: string, operands: readonly IrExpression[], scope: FunctionScope): JsExpression | undefined {
	const operator = integerArithmeticOperators[name];
	if (!operator
		|| operands.length < operator.minOperands
		|| operands.length > operator.maxOperands
		|| !operands.every(operand => isProven(operand, builtinInteger))) {
		return undefined;
	}
	return operands
		.map((operand): IntegerOperand => ({ ...expressionToJs(operand, scope), bounds: getIntegerHull(operand.type!, maxJsLength) }))
		.reduce((left, right) => integerOperationToJs(operator.helperJs, left, right, scope));
}

interface IntegerOperand extends JsExpression {
	readonly bounds: IntegerHull;
}

function integerOperationToJs(helperJs: IntegerHelper, left: IntegerOperand, right: IntegerOperand, scope: FunctionScope): IntegerOperand {
	const bounds = getIntegerOperationBounds(helperJs, left.bounds, right.bounds);
	if (![left.bounds, right.bounds, bounds].every(isSafeIntegerHull)) {
		return {
			js: [useName(helperJs, scope), '(', left.js, ', ', right.js, ')'],
			precedence: Precedence.member,
			bounds: bounds,
		};
	}
	switch (helperJs) {
		case '_addInteger':
			return { ...binaryJs(left, '+', right, Precedence.additive), bounds: bounds };
		case '_subtractInteger':
			return { ...binaryJs(left, '-', right, Precedence.additive), bounds: bounds };
		case '_multiplyInteger': {
			const product = binaryJs(left, '*', right, Precedence.multiplicative);
			return {
				// 0 * -5 ergibt in JS -0, + 0 macht daraus 0.
				...mayProduceNegativeZero(left.bounds, right.bounds)
					? binaryJs(product, '+', primary('0'), Precedence.additive)
					: product,
				bounds: bounds,
			};
		}
	}
}

/** Geprüft wird nur, wenn die Rechnung laut ihrem Typ überlaufen kann, und auch bei mehreren Operanden nur das Ende. */
function floatArithmeticToJs(
	name: string,
	operands: readonly IrExpression[],
	type: CompileTimeType | undefined,
	scope: FunctionScope,
): JsExpression | undefined {
	const operator = floatArithmeticOperators[name];
	if (!operator
		|| operands.length < 2
		|| operands.length > operator.maxOperands
		|| !operands.every(operand => isProven(operand, builtinFloat))) {
		return undefined;
	}
	const { operatorJs } = operator;
	const precedence = operatorJs === '+' || operatorJs === '-'
		? Precedence.additive
		: Precedence.multiplicative;
	const operation = operands
		.map(operand => expressionToJs(operand, scope))
		.reduce((left, right) => binaryJs(left, operatorJs, right, precedence));
	return type && isProvenSubtype(type, builtinFloat)
		? operation
		: callJs(useName('_checkFloat', scope), [operation.js]);
}

function isProven({ type }: IrExpression, target: CompileTimeType): boolean {
	return !!type && isProvenSubtype(type, target);
}

//#endregion Aufrufe

//#region Funktionen

/**
 * Eine Funktion ohne eigene Definition bekommt einen Namen, damit CPU-Profile, Stacktraces und Heap-Snapshots sie
 * zuordnen: `<Definition>$<Empfänger><n>`, etwa updatePendingTriggers$filter2. n zählt in Quellreihenfolge.
 * Ein JUL-Name enthält $ höchstens am Ende, der Name sieht also nie wie ein geschriebener aus.
 *
 * Die Zuweisung im Ausdruck (`name = () => {…}`) gibt ihr den Namen, ohne sie zu einem function-Ausdruck zu machen
 * (docs/entscheidungen.md). Die Variable liest niemand.
 */
function anonymousFunctionToJs(irFunction: IrFunction, scope: FunctionScope): JsExpression {
	const nameJs = createFunctionName(irFunction.receiverName ?? 'fn', scope);
	const { runtimeParameters } = irFunction;
	const parametersJs = runtimeParameters && runtimeParametersToJs(runtimeParameters, scope);
	const assignmentJs = [nameJs, ' = ', functionToJs(irFunction, scope)];
	scope.assignedNames.push(nameJs);
	return parametersJs
		? callJs(useName('_createFunction', scope), [assignmentJs, parametersJs])
		: { js: assignmentJs, precedence: Precedence.assignment };
}

function createFunctionName(receiverName: string, { module, definition }: FunctionScope): string {
	const prefix = `${definition?.nameJs ?? ''}$${receiverName}`;
	const count = (module.functionCounts.get(prefix) ?? 0) + 1;
	module.functionCounts.set(prefix, count);
	// Sonst hießen test, elfter Aufruf, und test1, erster Aufruf, beide test11.
	return /\d$/.test(prefix)
		? `${prefix}$$${count}`
		: `${prefix}${count}`;
}

function functionToJs({ parameters, rest, body, isRepeated, counterId }: IrFunction, outerScope: FunctionScope): Js {
	const parameterNamesJs = parameters.map((parameter, index) => getParameterNameJs(parameter, index, outerScope));
	const restNameJs = rest && getParameterNameJs(rest.variable, parameters.length, outerScope);
	const scope: FunctionScope = { ...outerScope, assignedNames: [], parameterNamesJs: parameterNamesJs };
	const statements = body.map(statement => statementToJs(statement, scope));
	return [
		'(',
		[...parameterNamesJs, ...restNameJs === undefined ? [] : [`...${restNameJs}`]].join(', '),
		') => ',
		block([
			...declareAssignedNames(scope),
			// JS gibt dem Rest ohne übrige Argumente ein leeres Array.
			...rest?.mayBeEmpty
				? [`if (!${restNameJs}.length) { ${restNameJs} = undefined; }`]
				: [],
			...counterId === undefined
				? []
				: [countToJs(counterId)],
			...isRepeated
				? [['while (true) ', block(statements)]]
				: statements,
		]),
	];
}

/** Mehrere gleichnamige Parameter sind in JS ein Fehler, einer ohne Namen heißt deshalb nach seiner Position. */
function getParameterNameJs(variable: IrVariable, index: number, scope: FunctionScope): string {
	return variable.name === undefined
		? `_${index}`
		: getNameJs(variable, scope);
}

function expressionArrowToJs(parametersJs: string, value: IrExpression, outerScope: FunctionScope): Js {
	const scope: FunctionScope = { ...outerScope, assignedNames: [] };
	return arrowToJs(parametersJs, expressionToJs(value, scope).js, scope);
}

/** scope ist der Rumpf, zu dem js gehört. */
function arrowToJs(parametersJs: string, js: Js, scope: FunctionScope): Js {
	const declarations = declareAssignedNames(scope);
	return [`(${parametersJs}) => `, declarations.length
		? block([...declarations, ['return ', js, ';']])
		: withoutLeadingBrace(js)];
}

function runtimeParametersToJs(parameters: IrRuntimeParameters, scope: FunctionScope): Js {
	switch (parameters.kind) {
		case 'positions':
			return dictionaryToJs([fieldToJs('head', expressionToJs(parameters.type, scope).js)]).js;
		case 'collection':
			return dictionaryToJs([fieldToJs('type', expressionToJs(parameters.type, scope).js)]).js;
		case 'parameters': {
			const { single, rest } = parameters;
			return dictionaryToJs([
				...single.length
					? [fieldToJs('singleNames', ['[', commaSeparated(single.map(parameter => runtimeParameterToJs(parameter, scope))), ']'])]
					: [],
				...rest
					? [fieldToJs('rest', runtimeParameterToJs(rest, scope))]
					: [],
			]).js;
		}
	}
}

/**
 * Der Typ steht neben der Funktion und wird mit ihr angelegt. Nennt er frühere Parameter, haben die dort noch keinen
 * Wert, dann wird er eine Funktion der früheren Argumente: `getType: ([m]) => GreaterInteger(m)`
 */
function runtimeParameterToJs({ name, source, type, typeDependencies }: IrRuntimeParameter, scope: FunctionScope): Js {
	const lastDependencyIndex = typeDependencies.findLastIndex(variable => variable);
	const dependenciesJs = typeDependencies
		.slice(0, lastDependencyIndex + 1)
		.map(variable => variable ? getNameJs(variable, scope) : '')
		.join(', ');
	return dictionaryToJs([
		fieldToJs('name', stringToJs(name)),
		...source === undefined
			? []
			: [fieldToJs('source', stringToJs(source))],
		...type
			? [dependenciesJs
				? fieldToJs('getType', expressionArrowToJs(`[${dependenciesJs}]`, type, scope))
				: fieldToJs('type', expressionToJs(type, scope).js)]
			: [],
	]).js;
}

//#endregion Funktionen
