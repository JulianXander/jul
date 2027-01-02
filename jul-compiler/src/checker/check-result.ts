import type { BranchCoverage } from './branch-coverage.js';
import { CompilerError } from '../compiler-errors.js';
import type { PositionedArgument } from '../parser/argument-binding.js';
import { recordProvisionalRead } from './result-cache.js';
import { CompileTimeAliasType, CompileTimeFunctionType, CompileTimeType, forEachChild, FunctionIdentity, getNodeSymbols, ParseArgumentList, ParsedFile, ParseExpressionBase, ParseFunctionCall, PositionedExpression, PositionedExpressionBase, SymbolDefinition, SymbolTable, TypeInfo, type NoUpperBoundView } from '../syntax-tree.js';

/**
 * Was ein Prüflauf über eine Datei herausfindet: Typen der Ausdrücke und Symbole, was an Aufrufen
 * aufgelöst wurde, und die Fehler. Typen, Aufrufe und Symbole werden nur über die Funktionen hier
 * gelesen und geschrieben (docs/backlog/immutable-syntax-tree.md).
 *
 * Die Tabellen sind über die Ids indiziert, die der Parser je Datei dicht ab 0 an Knoten und,
 * getrennt gezählt, an Symbole vergibt (setParentsAndIds, setFileSymbolIds). Sie gelten deshalb nur
 * für Knoten und Symbole der eigenen Datei: Einer aus einer anderen Datei liest still den Eintrag
 * eines fremden. Typen, die auf den Baum einer anderen Datei zeigen, tragen das Ergebnis ihrer Datei
 * mit (CompileTimeFunctionType.literalResult, TypeDeclaration.result,
 * CompileTimeAliasType.symbolResult).
 */
/**
 * Wie ein Name auf die Umgebung zugreift: selbst, oder bei einem importierten Modul (`x = import(…)`) über die
 * genannten Felder.
 */
export type EnvironmentAccess = 'self' | ReadonlyMap<string, EnvironmentAccess>;

export interface CheckResult {
	/**
	 * Laufende Nummer je Prüflauf, für Schlüssel wie das Interning von CompileTimeAliasType.
	 */
	readonly id: number;
	readonly filePath: string;
	readonly typeInfos: (TypeInfo | undefined)[];
	readonly expectedTypes: (CompileTimeType | undefined)[];
	/**
	 * Je Aufruf seine Signatur, bis zum ersten Lesen als Funktion, die sie bildet (getCalledFunctionType).
	 */
	readonly calledFunctionTypes: (CompileTimeFunctionType | (() => CompileTimeFunctionType) | undefined)[];
	readonly positionedArguments: (readonly PositionedArgument[] | undefined)[];
	/**
	 * Je Symbol der aus dem Wert inferierte Typ. undefined, solange das Symbol nicht geprüft ist:
	 * Eine Referenz darauf ist dann eine Selbst- oder Vorwärtsreferenz.
	 */
	readonly symbolTypeInfos: (TypeInfo | undefined)[];
	/**
	 * Je Symbol einer Funktion mit deklariertem Rückgabetyp, solange ihr Rumpf geprüft wird: die
	 * deklarierte Signatur. Eine Selbstreferenz im Rumpf bekommt sie statt Any.
	 */
	readonly declaredSignatures: (CompileTimeFunctionType | undefined)[];
	/**
	 * Je Parameter-Symbol die Identität der Funktion, zu der es gehört.
	 */
	readonly functionRefs: (FunctionIdentity | undefined)[];
	/**
	 * Je Symbol, ob eine Referenz außerhalb der eigenen Definition es gefunden hat, und ob nur in den
	 * Argumenten von assert.
	 */
	readonly symbolUses: SymbolUse[];
	/**
	 * Was vor diesem branch noch ankommen kann, gesetzt in case 'branching' vor dem Inferieren des
	 * branches. Die Verengung in seinem Rumpf liest es. Schlüssel ist die Knoten-Id des branches.
	 */
	readonly coverageBeforeBranch: Map<number, BranchCoverage>;
	/**
	 * Alle Fehler der Datei: die des Parsers (syntax.errors) und des Loaders (loadErrors), dann die
	 * des Checks, nach den #ignore-Kommentaren. checked.errors ist dasselbe Array.
	 */
	readonly errors: CompilerError[];
	/**
	 * Der erste Ausdruck auf oberster Ebene, der nicht beweisbar rein ist. Eine solche Datei darf niemand
	 * importieren. Gesetzt am Ende des Checks.
	 */
	loadEffect: PositionedExpression | undefined;
	/** Die Namen der Datei, deren Verwendung auf die Umgebung zugreift. Das darf nur der Einstieg. */
	readonly environmentSymbols: Map<SymbolDefinition, EnvironmentAccess>;
	/** Die erste Verwendung eines solchen Namens in dieser Datei. */
	entryOnlyUse: { reference: PositionedExpression; name: string; } | undefined;
	/**
	 * Nur mit verifyNodeOwnership: die obersten Ausdrücke der Datei, gegen die jeder Zugriff prüft.
	 */
	readonly roots: Set<PositionedExpression> | undefined;
	/**
	 * Nur mit verifyNodeOwnership: alle Symbole der Datei.
	 */
	readonly symbols: Set<SymbolDefinition> | undefined;
}

/**
 * Für die Tests: Jeder Zugriff prüft, ob der Knoten oder das Symbol zur Datei des Ergebnisses gehört
 * (Knoten über die parent-Kette). Kostet eine Schleife je Zugriff, deshalb nur mit
 * JUL_VERIFY_NODE_OWNERSHIP=1 (test-setup.mjs).
 */
const verifyNodeOwnership = typeof process !== 'undefined'
	&& process.env.JUL_VERIFY_NODE_OWNERSHIP === '1';

let nextCheckResultId = 1;

/**
 * Ein leeres Ergebnis für die Datei, die Tabellen schon auf die Zahl ihrer Knoten bzw. Symbole
 * angelegt: In beliebiger Reihenfolge geschrieben, bleibt ein vorab angelegtes Array dicht, ein
 * wachsendes würde bei Lücken zum Wörterbuch.
 */
export function createCheckResult(file: ParsedFile): CheckResult {
	const { nodeCount, symbolCount } = file;
	return {
		id: nextCheckResultId++,
		filePath: file.filePath,
		typeInfos: createTable(nodeCount, undefined),
		expectedTypes: createTable(nodeCount, undefined),
		calledFunctionTypes: createTable(nodeCount, undefined),
		positionedArguments: createTable(nodeCount, undefined),
		symbolTypeInfos: createTable(symbolCount, undefined),
		declaredSignatures: createTable(symbolCount, undefined),
		functionRefs: createTable(symbolCount, undefined),
		symbolUses: createTable<SymbolUse>(symbolCount, 'none'),
		coverageBeforeBranch: new Map(),
		loadEffect: undefined,
		environmentSymbols: new Map(),
		entryOnlyUse: undefined,
		errors: [...file.syntax.errors, ...file.loadErrors ?? []],
		roots: verifyNodeOwnership
			? new Set<PositionedExpression>(file.syntax.expressions)
			: undefined,
		symbols: verifyNodeOwnership
			? collectSymbols(file)
			: undefined,
	};
}

/**
 * Per push statt new Array(length).fill: So ist das Array gepackt, ohne Prüfung auf Lücken beim
 * Lesen. new Array mit großer Länge legt V8 zudem gleich als Wörterbuch an.
 */
function createTable<T>(length: number, initial: T): T[] {
	const table: T[] = [];
	for (let index = 0; index < length; index++) {
		table.push(initial);
	}
	return table;
}

/**
 * Dieselben Symboltabellen wie setParentsAndIds und setFileSymbolIds.
 */
function collectSymbols(file: ParsedFile): Set<SymbolDefinition> {
	const symbols = new Set<SymbolDefinition>();
	const add = (table: SymbolTable): void => {
		for (const name in table) {
			symbols.add(table[name]!);
		}
	};
	const visit = (expression: PositionedExpression): undefined => {
		const nodeSymbols = getNodeSymbols(expression);
		if (nodeSymbols) {
			add(nodeSymbols);
		}
		forEachChild(expression, visit);
		return undefined;
	};
	add(file.syntax.symbols);
	file.syntax.expressions?.forEach(visit);
	return symbols;
}

/**
 * Das Ergebnis des letzten Checks der Datei. Für eine nie geprüfte Datei ein leeres: Die Zugriffe
 * liefern dann undefined.
 */
export function getFileCheckResult(file: ParsedFile): CheckResult {
	return file.checkResult ?? createCheckResult(file);
}

function getId(result: CheckResult, expression: PositionedExpressionBase): number {
	const id = expression.id;
	if (id === undefined) {
		throw new Error(`Expression at ${expression.startRowIndex}:${expression.startColumnIndex} without id, not created by parseFile.`);
	}
	// Die Modulkonstante statt result.roots: Ohne Prüfung kostet der Zugriff so keinen Ladebefehl.
	if (verifyNodeOwnership) {
		checkOwnership(result, expression);
	}
	return id;
}

function checkOwnership(result: CheckResult, expression: PositionedExpressionBase): void {
	let root: PositionedExpressionBase = expression;
	while (root.parent) {
		root = root.parent;
	}
	if (!result.roots!.has(root as PositionedExpression)) {
		throw new Error(`Expression at ${expression.startRowIndex}:${expression.startColumnIndex} does not belong to the check result of ${result.filePath}.`);
	}
}

function getSymbolId(result: CheckResult, symbol: SymbolDefinition): number {
	const id = symbol.id;
	if (id === undefined) {
		throw new Error(`Symbol at ${symbol.startRowIndex}:${symbol.startColumnIndex} without id, not created by parseFile.`);
	}
	if (verifyNodeOwnership
		&& !result.symbols!.has(symbol)) {
		throw new Error(`Symbol at ${symbol.startRowIndex}:${symbol.startColumnIndex} does not belong to the check result of ${result.filePath}.`);
	}
	return id;
}

//#region Ausdrücke

/**
 * Der Typ mit intakten Platzhaltern, siehe TypeInfo. undefined, solange der Ausdruck nicht
 * geprüft ist.
 */
export function getTypeInfo(result: CheckResult, expression: ParseExpressionBase | undefined): TypeInfo | undefined {
	return expression && result.typeInfos[getId(result, expression)];
}

export function setTypeInfo(result: CheckResult, expression: ParseExpressionBase, typeInfo: TypeInfo): void {
	result.typeInfos[getId(result, expression)] = typeInfo;
}

/**
 * Der Typ, den die Stelle verlangt, an der der Ausdruck steht (Typguard, Parameter, Rückgabetyp,
 * Feld oder Element eines solchen). Mit den Argumenten des Aufrufs instanziiert, aber nicht über
 * Deklarationen aufgelöst. undefined, wenn die Stelle nichts verlangt. Eigene Tabelle statt Teil von
 * TypeInfo, weil TypeInfo-Objekte zwischen Ausdrücken und Symbolen geteilt werden.
 */
export function getExpectedType(result: CheckResult, expression: ParseExpressionBase | undefined): CompileTimeType | undefined {
	return expression && result.expectedTypes[getId(result, expression)];
}

export function setExpectedType(result: CheckResult, expression: ParseExpressionBase, expectedType: NoUpperBoundView): void {
	result.expectedTypes[getId(result, expression)] = expectedType;
}

/**
 * Der Typ der aufgerufenen Funktion, verengt auf diesen Aufruf, für Hover und Signaturhilfe.
 * Parametertypen, die auf ein vorhandenes Argument verweisen (`TypeOf(stream$)/ValueType`), sind
 * gegen die Argumente aufgelöst, ebenso der Rückgabetyp. Die TypeInfo der functionExpression bleibt
 * dagegen der Typ des Werts: dieselbe Funktion, unabhängig vom Aufruf.
 * Erst beim ersten Lesen gebildet: Der Checker selbst liest sie nie, und das Einsetzen kostete sonst
 * bei jedem Aufruf.
 */
export function getCalledFunctionType(result: CheckResult, call: ParseFunctionCall | undefined): CompileTimeFunctionType | undefined {
	if (!call) {
		return undefined;
	}
	const id = getId(result, call);
	const entry = result.calledFunctionTypes[id];
	if (typeof entry !== 'function') {
		return entry;
	}
	const functionType = entry();
	result.calledFunctionTypes[id] = functionType;
	return functionType;
}

export function setCalledFunctionType(result: CheckResult, call: ParseFunctionCall, createFunctionType: () => CompileTimeFunctionType): void {
	result.calledFunctionTypes[getId(result, call)] = createFunctionType;
}

/**
 * Die Argumente an ihren Positionen, ohne Empfänger und ohne Namen, siehe argument-binding.ts. Das Ergebnis der
 * Zuordnung durch den Checker, wer Argumente liest, rechnet danach nur mit Positionen.
 */
export function getPositionedArguments(result: CheckResult, args: ParseArgumentList | undefined): readonly PositionedArgument[] {
	if (!args) {
		return [];
	}
	return result.positionedArguments[getId(result, args)]
		// Ohne Zuordnung stehen die Argumente der Reihe nach: Meist sind es Werte ohne Namen.
		?? args.values.map(value => value.type === 'namedArgument' ? value.value : value);
}

/** Nur nötig, wenn ein Argument einen Namen hat. */
export function setPositionedArguments(result: CheckResult, args: ParseArgumentList, positionedArguments: readonly PositionedArgument[]): void {
	result.positionedArguments[getId(result, args)] = positionedArguments;
}

//#endregion Ausdrücke

//#region Symbole

/**
 * Der aus dem Wert inferierte Typ des Symbols. undefined, solange es nicht geprüft ist.
 */
export function getSymbolTypeInfo(result: CheckResult, symbol: SymbolDefinition | undefined): TypeInfo | undefined {
	return symbol && result.symbolTypeInfos[getSymbolId(result, symbol)];
}

export function setSymbolTypeInfo(result: CheckResult, symbol: SymbolDefinition, typeInfo: TypeInfo): void {
	result.symbolTypeInfos[getSymbolId(result, symbol)] = typeInfo;
}

/**
 * Der Typ des Symbols hinter dem Alias, aus dem Ergebnis der Datei des Symbols. undefined, solange das
 * Symbol noch geprüft wird: Danach steht dort der fertige Typ, was daraus folgt, ist also vorläufig.
 */
export function getAliasSymbolType(alias: CompileTimeAliasType): CompileTimeType | undefined {
	const symbolType = getSymbolTypeInfo(alias.symbolResult, alias.symbol)?.type;
	if (!symbolType) {
		recordProvisionalRead();
	}
	return symbolType;
}

export function getDeclaredSignature(result: CheckResult, symbol: SymbolDefinition): CompileTimeFunctionType | undefined {
	return result.declaredSignatures[getSymbolId(result, symbol)];
}

export function setDeclaredSignature(result: CheckResult, symbol: SymbolDefinition, signature: CompileTimeFunctionType): void {
	result.declaredSignatures[getSymbolId(result, symbol)] = signature;
}

export function getFunctionRef(result: CheckResult, symbol: SymbolDefinition): FunctionIdentity | undefined {
	return result.functionRefs[getSymbolId(result, symbol)];
}

export function setFunctionRef(result: CheckResult, symbol: SymbolDefinition, functionRef: FunctionIdentity): void {
	result.functionRefs[getSymbolId(result, symbol)] = functionRef;
}

/**
 * Wie ein Symbol referenziert wird: gar nicht, nur in den Argumenten von assert (die ohne
 * checkAssertions wegfallen) oder auch an anderer Stelle.
 */
export type SymbolUse = 'none' | 'onlyInAssert' | 'used';

export function getSymbolUse(result: CheckResult, symbol: SymbolDefinition): SymbolUse {
	return result.symbolUses[getSymbolId(result, symbol)]!;
}

/**
 * Eine Referenz in den Argumenten von assert stuft eine andere Verwendung nicht zurück.
 */
export function markSymbolUsed(result: CheckResult, symbol: SymbolDefinition, onlyInAssert: boolean): void {
	const id = getSymbolId(result, symbol);
	if (onlyInAssert
		&& result.symbolUses[id] === 'used') {
		return;
	}
	result.symbolUses[id] = onlyInAssert
		? 'onlyInAssert'
		: 'used';
}

//#endregion Symbole
