import { basename, extname } from '../path-util.js';
import { constantValueToType, FunctionLiteralToJs, getFoldingRuntimeExport, resetFoldBudget, setFunctionLiteralToJs, typeToConstantValue, tryBuildCallable } from './constant-folding.js';
import {
	FloatOperation,
	floatOperations,
	CompileTimeDictionary,
	CompileTimeDictionaryLiteralType,
	CompileTimeFields,
	CompileTimeFunctionType,
	CompileTimeType,
	ResolvedType,
	createCompileTimeConcatType,
	createCompileTimeComplementType,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeDictionaryType,
	createCompileTimeFunctionType,
	createCompileTimeBoundType,
	createCompileTimeListType,
	getPathLengthTerm,
	createCompileTimeIndexRangeType,
	createCompileTimeStreamType,
	createCompileTimeTupleType,
	createCompileTimeAccessType,
	createCompileTimeIntersectionType,
	createCompileTimeTypeOfType,
	createCompileTimeValueAsType,
	ConditionalTypeBranch,
	createParameterReference,
	createParametersType,
	ParsedExpressions2,
	ParsedFile,
	ImportedDependency,
	ParseDictionaryField,
	ParseExpression,
	ParseDictionaryLiteral,
	ParseDestructuringField,
	ParseDictionaryTypeField,
	ParseFunctionCall,
	ParseFunctionLiteral,
	ParseFunctionTypeLiteral,
	ParseArgument,
	ParseArgumentList,
	ParseNamedArgument,
	ParseParameterField,
	ParseParameterFields,
	ParseTextLiteral,
	ParseValueExpression,
	ParseBranching,
	ParseReference,
	ParseSingleDefinition,
	PredicateContract,
	PredicateFacts,
	Purity,
	SimpleExpression,
	SymbolDefinition,
	DefinitionExpression,
	SymbolTable,
	Name,
	TextToken,
	TypedExpression,
	TypeInfo,
	PositionedExpression,
	CompileTimeAliasType,
	createCompileTimeAliasType,
	forEachChild,
	forEachChildType,
	CompileTimeAccessType,
	builtinAny,
	builtinInvalid,
	discardName,
	builtinBlob,
	builtinEmpty,
	builtinBoolean,
	builtinInteger,
	builtinNever,
	builtinText,
	builtinFloat,
	builtinDate,
	builtinError,
	builtinFraction,
	builtinDecimal,
	builtinRegex,
	createRegexType,
	builtinType,
	createBooleanLiteral,
	createIntegerLiteral,
	createFloatLiteral,
	createFractionLiteral,
	createTextLiteral,
	FunctionIdentity,
	type Parameter,
	type ParameterReference,
	type TypePurity,
	createFunctionIdentity,
	createUnsealedFunctionIdentity,
	sealFunctionIdentity,
	getFunctionTypeFacts,
	getOwnField,
	getOwnLiteralField,
	toRequiredFields,
} from '../syntax-tree.js';
import { Extension, NonEmptyArray, comparePositions, elementsEqual, escapeReservedJsVariableName, forEach, isDefined, isForeignExtension, isNonEmpty, isTestFilePath, last, mapDictionary } from '../util.js';
import { coreLibFileName, getPathFromImport, isCoreLibPath, isImportFunctionCall, isNativeDefinition, isTopLevelImport, parseCode } from '../parser/parser.js';
import { CompilerError, ErrorCode, errorInfos, Positioned } from '../compiler-errors.js';
import { getCheckedEscapableName, getAssertCallArguments, getExportedSymbols, getJunction, getTestCallArguments, getNameFromValue, getTestFunctionName, getTestName, isInsideFunctionLiteral } from '../parser/parser-utils.js';
import type { TestFunctionName } from '../parser/parser-utils.js';
import { ArgumentBinder, findUnnamedLiterals, getArgumentValue, hasArgumentNames, type ArgumentNameProblem, type ParameterNames, type PositionedArgument, type UnnamedLiteral } from '../parser/argument-binding.js';
import { getUngeneratableReason } from './generatable-type.js';
import { FieldSymbolLocation, getFieldSymbolsFromDictionaryType, ReferenceIndex, ReferenceLocation, resolveCanonicalSymbol, resolveImportBinding } from './reference-index.js';
import { collectCompletedStreams, collectCompletedStreamsByBody, reportStreamsWithoutEnd, StreamPathsByName } from './stream-lifetime.js';
import { reportDiscardedResults } from './discarded-result.js';
import { applyIgnoreComments } from '../parser/comment-directives.js';
import { checkerStats } from './checker-stats.js';
import { analyzeRegex, InvalidInterpolationReason, RegexPart } from './regex-analysis.js';
import {
	CheckResult, createCheckResult, type EnvironmentAccess, getAliasSymbolType, getDeclaredSignature, getExpectedType, getFunctionRef, getPositionedArguments, getSymbolTypeInfo, getSymbolUse, getTypeInfo, markSymbolUsed, setCalledFunctionType, setDeclaredSignature, setExpectedType, setFunctionRef, setPositionedArguments, setSymbolTypeInfo, setTypeInfo } from './check-result.js';
import {
	applyBranchHead,
	createBranchCoverage,
	findUncheckedHeadPart,
	getBranchHead,
	getBranchHeadOfFunction,
	isCoverageExhausted,
	mayNarrowAt,
	narrowArgumentType,
} from './branch-coverage.js';
import { getBranchDispatchOrFallback } from './branch-dispatch.js';
import {
	getResolvedUpperBound,
	addFromTypes,
	subtractFromTypes,
	floatResultFromTypes,
	concatFromTypes,
	createArgumentsType,
	createConditionalType,
	createNormalizedIntersectionType,
	createNormalizedUnionType,
	dereferenceArgumentTypesNested,
	closeOverGivenArguments,
	dereferenceGivenArgumentTypes,
	containsPlaceholder,
	dereferenceIndexFromObject,
	describeCollectionByAccesses,
	dereferenceNameFromObject,
	dereferenceNestedKeyFromObject,
	getParameterUpperBound,
	getAllArgTypes,
	getElementTypeAtIndex,
	getLengthFromType,
	getKeyOfFromType,
	withValueTerm,
	eraseValueTerms,
	getNamedAccess,
	asDictionaryLiteralType,
	asParametersType,
	getWrittenParameters,
	isDictionaryLiteralType,
	isDictionaryType,
	isFunctionType,
	createUnnamedParametersType,
	isParametersType,
	fitsNoCaller,
	subtypeRelation,
	isUnnamedParameters,
	openWithBounds,
	isTupleType,
	checkAssignability,
	checkPredicateFunction,
	checkAssignabilityUnderCondition,
	joinTypeAssignabilities,
	isTypePropertyOfValue,
	isUnionType,
	getLookupType,
	awaitsCallSite,
	getCalledFunctionTypeOfOpen,
	canTakeValueTerm,
	mapElementsFromTypes,
	resolveAlias,
	getUpperBoundChoices,
	upperBoundsFit,
	upperBoundToString,
	isUntyped,
	getRegexGroups,
	getBooleanLiteralValue,
	isSpreadableAsList,
	canHaveFieldsBesideEmpty,
	isSingletonValue,
	isLengthTermOf,
	isDefinitelyNotCollectionType,
	getIndexAbsence,
	getFieldAbsence,
	resolveValueTerms,
	setInstanceFieldsType,
	splitReceiver,
	spreadDictionaryTypes,
	typeEquals,
	typeErrorToString,
	typePropertyAccess,
	typeToString,
	valueFieldAccess,
	readValueAsType,
	readAsType,
	withElementAtFromTypes,
	withFiniteStream,
	type TypeAssignability,
	createClosedFunctionType,
	openWithVariables,
	getStreamness,
} from './type-algebra.js';

export type ParsedDocuments = { [filePath: string]: ParsedFile; };

/**
 * Trägt einen Feldnamen als Referenz auf die Felddeklaration(en) seines Quelltyps ein.
 * Zeigt der Quelltyp auf keine Deklaration (z.B. Any oder ein rein berechneter Typ), gibt es nichts
 * einzutragen - der Feldname bleibt dann ohne Identität, statt über den blossen Namen zu raten.
 */
function recordFieldReference(
	nestedKey: Name | ParseTextLiteral,
	sourceType: CompileTimeType | undefined,
	referenceIndex: ReferenceIndex,
	filePath: string,
): void {
	const fieldName = getCheckedEscapableName(nestedKey);
	if (fieldName === undefined || !sourceType) {
		return;
	}
	getDeclaredFieldSymbols(sourceType, fieldName).forEach(fieldSymbol => {
		referenceIndex.recordReference(fieldSymbol.symbol, fieldSymbol.filePath, toReferenceLocation(nestedKey, filePath));
	});
}

/**
 * Die Felddeklarationen, auf die ein Feldname in sourceType zeigt, ohne builtins. Bei einem Parameter
 * stehen sie in seiner Schranke, gelesen werden daraus nur die Fundstellen.
 */
function getDeclaredFieldSymbols(sourceType: CompileTimeType, fieldName: string): FieldSymbolLocation[] {
	const fieldSymbols = getFieldSymbolsFromDictionaryType(sourceType, fieldName);
	if (!fieldSymbols.length) {
		getUpperBoundChoices(sourceType).forEach(choice => {
			getFieldSymbolsFromDictionaryType(choice, fieldName, fieldSymbols);
		});
	}
	return fieldSymbols.filter(fieldSymbol => fieldSymbol.filePath !== '');
}

function toReferenceLocation(position: Positioned, filePath: string): ReferenceLocation {
	return {
		filePath: filePath,
		startRowIndex: position.startRowIndex,
		startColumnIndex: position.startColumnIndex,
		endRowIndex: position.endRowIndex,
		endColumnIndex: position.endColumnIndex,
	};
}

/**
 * Destructuring eines Dictionary-Werts: Das Feld-Token (source beim Alias, sonst name) ist eine
 * Referenz auf das Feld des Werttyps. Ohne Alias ist der lokale Name das Feld selbst, wie beim
 * Import. Er wird deshalb mit den Typfeldern verknüpft, damit seine Verwendungen zu ihnen gehören.
 * Ist das Feld des Werttyps selbst ein Literalfeld mit erwartetem Typ (a: MyType = [...]), sind
 * dessen Typfelder gemeint.
 */
function recordDestructuringFieldReferences(
	field: ParseDestructuringField,
	valueType: CompileTimeType,
	localSymbol: SymbolDefinition | undefined,
	referenceIndex: ReferenceIndex,
	filePath: string,
): void {
	const fieldToken = field.source ?? field.name;
	getDeclaredFieldSymbols(valueType, fieldToken.name).forEach(valueField => {
		referenceIndex.recordReference(valueField.symbol, valueField.filePath, toReferenceLocation(fieldToken, filePath));
		if (field.source || !localSymbol) {
			return;
		}
		const typeFields = referenceIndex.getRelatedTypeFields(valueField.symbol, valueField.filePath);
		(typeFields.length ? typeFields : [valueField]).forEach(typeField => {
			referenceIndex.recordRelatedSymbol(typeField, { symbol: localSymbol, filePath: filePath });
		});
	});
}

/**
 * Trägt die Feldnamen eines Dictionary-Literals als Referenzen auf die Felder seines erwarteten
 * Typs ein und verknüpft die Feldsymbole des Literals mit ihnen. Über die Verknüpfung findet sich
 * auch ein späterer Zugriff auf das Literalfeld (a/name). Bei einer Union zählen die Zweige, die
 * nach dem Aussortieren übrig bleiben, und zwar alle davon.
 */
function recordContextualFieldReferences(
	checkResult: CheckResult,
	dictionary: ParseDictionaryLiteral,
	fieldTypes: CompileTimeDictionary,
	referenceIndex: ReferenceIndex,
	filePath: string,
): void {
	const expectedType = narrowExpectedTypeByFields(getExpectedType(checkResult, dictionary), fieldTypes, getWrittenFieldNames(dictionary));
	if (!expectedType) {
		return;
	}
	dictionary.fields.forEach(field => {
		if (field.type !== 'singleDictionaryField') {
			return;
		}
		const fieldName = getCheckedEscapableName(field.name);
		const literalFieldSymbol = fieldName === undefined
			? undefined
			: dictionary.symbols[fieldName];
		if (fieldName === undefined || !literalFieldSymbol) {
			return;
		}
		getDeclaredFieldSymbols(expectedType, fieldName).forEach(typeField => {
			referenceIndex.recordReference(typeField.symbol, typeField.filePath, toReferenceLocation(field.name, filePath));
			referenceIndex.recordRelatedSymbol(typeField, { symbol: literalFieldSymbol, filePath: filePath });
		});
	});
}

/**
 * Die Verweise auf Parameter je Funktion (getParameterProjections), einmal gesammelt statt je Aufruf.
 * Muss vor der core-lib Initialisierung stehen, die den Checker bereits benutzt.
 */
const parameterProjectionsCache = new WeakMap<CompileTimeFunctionType, ParameterProjection[]>();

/**
 * Schutz gegen Zyklen über Aliase und verschachtelte Typen in classifyTypeness. Echte Typen sind
 * nie annähernd so tief.
 */
const maxTypenessDepth = 50;

/**
 * Kombinieren auf derselben Ebene, statt eine Datenebene hinzuzufügen - siehe
 * findUnproductiveSelfReference.
 */
const typeCombinatorNames = ['Or', 'And', 'Not', 'TypeOf', 'Greater'];
/**
 * Typfunktionen, deren Ergebnis ungültig ist, wenn einer ihrer Operanden schon als Fehler gemeldet
 * ist. And, Or, Not und TypeOf folgen dem über die Normalisierung bzw. ihren eigenen Zweig.
 */
const invalidAbsorbingTypeFunctionNames = ['ElementAt', 'LengthOf', 'KeyOf', 'WithElementAt', 'IndexRange', 'MapElements', 'Concat', 'Add', 'Subtract', 'FloatResult', 'GreaterInteger', 'LessInteger', 'GreaterFloat', 'LessFloat'];
/**
 * Builtins, die wie ein Keyword nur direkt aufgerufen werden dürfen, mit dem Fehlercode für eine
 * andere Verwendung. import ist noch enger begrenzt, siehe checkImportPosition.
 * Auch für die Semantic Tokens des Language Servers.
 */
export const directCallOnlyBuiltins = new Map<string, ErrorCode>([
	['test', ErrorCode.testNotCalled],
	['testProperty', ErrorCode.testNotCalled],
	['assert', ErrorCode.assertNotCalled],
]);
/**
 * Typfunktionen ohne Implementierung in der Runtime: Der Checker rechnet sie, ausgewertet werfen sie. Is ist
 * noch enger begrenzt, siehe isOutsideNativeSignature.
 */
const checkerOnlyTypeFunctions: ReadonlySet<string> = new Set(['Add', 'Concat', 'FloatResult', 'MapElements', 'Subtract']);

/**
 * Stream(ValueType) und FiniteStream(ValueType): dieselbe Typfunktion, nur das Merkmal finite
 * unterscheidet sie.
 */
function createStreamTypeFunction(finite: boolean): CompileTimeFunctionType {
	return createTypeFunction([{ name: 'ValueType', type: builtinType }], 'pure', valueType =>
		createCompileTimeTypeOfType(createCompileTimeStreamType(createCompileTimeValueAsType(valueType), finite)));
}

/**
 * Eine Typfunktion der core-lib: getReturnType bekommt die Referenz auf den ersten Parameter, die
 * Signatur wird danach geschlossen.
 */
function createTypeFunction(
	parameters: Parameter[],
	purity: TypePurity,
	getReturnType: (firstParameter: ParameterReference) => CompileTimeType,
): CompileTimeFunctionType {
	const paramsType = createParametersType(parameters);
	const identity = createFunctionIdentity(paramsType);
	const firstParameter = createParameterReference(parameters[0]!.name, 0, identity);
	return createClosedFunctionType(identity, paramsType, getReturnType(firstParameter), purity);
}

const coreBuiltInSymbolTypes: { [key: string]: CompileTimeType; } = Object.assign(Object.create(null), {
	true: createBooleanLiteral(true),
	false: createBooleanLiteral(false),
	Any: createCompileTimeTypeOfType(builtinAny),
	Type: createCompileTimeTypeOfType(builtinType),
	Empty: createCompileTimeTypeOfType(builtinEmpty),
	Never: createCompileTimeTypeOfType(builtinNever),
	Boolean: createCompileTimeTypeOfType(builtinBoolean),
	Integer: createCompileTimeTypeOfType(builtinInteger),
	Float: createCompileTimeTypeOfType(builtinFloat),
	Fraction: createCompileTimeTypeOfType(builtinFraction),
	Decimal: createCompileTimeTypeOfType(builtinDecimal),
	Text: createCompileTimeTypeOfType(builtinText),
	Date: createCompileTimeTypeOfType(builtinDate),
	Blob: createCompileTimeTypeOfType(builtinBlob),
	Error: createCompileTimeTypeOfType(builtinError),
	Regex: createCompileTimeTypeOfType(builtinRegex),
	// Das Argument ist ein Typwert, gemeint ist der Typ, den er beschreibt.
	List: createTypeFunction([{ name: 'ElementType', type: builtinType }], 'pure', elementType =>
		createCompileTimeTypeOfType(createCompileTimeListType(createCompileTimeValueAsType(elementType)))),
	Dictionary: createTypeFunction([{ name: 'ElementType', type: builtinType }], 'pure', elementType =>
		createCompileTimeTypeOfType(createCompileTimeDictionaryType(createCompileTimeValueAsType(elementType)))),
	Stream: createStreamTypeFunction(false),
	FiniteStream: createStreamTypeFunction(true),
	native: createTypeFunction(
		[
			{
				name: 'ValueType',
				type: builtinType,
			},
			{
				name: 'Fields',
				type: createNormalizedUnionType([builtinEmpty, builtinType]),
			},
			{
				name: 'isEnvironment',
				type: createNormalizedUnionType([builtinEmpty, builtinBoolean]),
			},
		],
		'impure',
		createCompileTimeValueAsType),
});

/**
 * Je Rumpf die Streams, auf die dort irgendwo complete aufgerufen wird. Vor dem Rumpf gesammelt,
 * damit ein so beendeter Stream schon an seiner Definition ein FiniteStream ist.
 */
const completedStreamsByScope = new WeakMap<SymbolTable, StreamPathsByName>();

/** Die Streams aus einem Durchlauf je Datei (collectCompletedStreamsByBody), je Rumpf. */
const completedStreamsByBody = new WeakMap<readonly PositionedExpression[], StreamPathsByName>();

//#region core-lib

// Die core-lib gehört zum Compiler, nicht zum Projekt, ändert sich während eines Laufs nicht und
// wird deshalb einmal je Prozess geprüft statt je Host. Den Text liefert der Einstieg: unter Node
// node-host.ts beim Laden, im Browser browser.ts.
export let coreLibCheckResult: CheckResult;
export let builtInSymbols: SymbolTable;
/** Die Symbole aus builtInSymbols, die jede andere Datei in ihren Scopes sieht. */
let coreLibSymbols: Set<SymbolDefinition>;

export function isCoreLibInitialized(): boolean {
	return builtInSymbols !== undefined;
}

/**
 * Parst und prüft die core-lib. Nur der erste Aufruf wirkt, alle Dateien eines Prozesses teilen
 * sich deren Symbole.
 * @param functionLiteralToJs für constant folding von Nutzerfunktionen, functionLiteralToEvaluableJs
 * aus dem Emitter. Schon die Prüfung der core-lib faltet.
 * @param filePath unter Node der Pfad der Datei, für Fehlermeldungen in der core-lib
 */
export function initCoreLib(code: string, functionLiteralToJs: FunctionLiteralToJs, filePath = coreLibFileName): void {
	if (isCoreLibInitialized()) {
		return;
	}
	setFunctionLiteralToJs(functionLiteralToJs);
	const parsedCoreLib = parseCode(code, filePath);
	const syntax = parsedCoreLib.syntax;
	const checkResult = createCheckResult(parsedCoreLib);
	parsedCoreLib.checkResult = checkResult;
	parsedCoreLib.checked = {
		...syntax,
		errors: checkResult.errors,
	};
	coreLibCheckResult = checkResult;
	inferFileTypes([], {
		documents: {},
		implementations: [],
		file: parsedCoreLib.checked,
		result: checkResult,
		filePath: '',
		referenceIndex: undefined,
		onProgress: undefined,
		requiresProof: false,
		reportBranchingFallback: false,
	});
	builtInSymbols = syntax.symbols;
	coreLibSymbols = new Set(Object.values(builtInSymbols));
	setInstanceFieldsType('error', getNativeFieldsType(checkResult, builtInSymbols, 'Error'));
	setInstanceFieldsType('fraction', getNativeFieldsType(checkResult, builtInSymbols, 'Fraction'));
	Object.values(builtInSymbols).forEach(symbol => {
		if (isEnvironmentDefinition(checkResult, symbol)) {
			checkResult.environmentSymbols.set(symbol, 'self');
		}
	});
}

/**
 * Die Felder der Instanzen eines eingebauten Typs, das zweite Argument von `native` in seiner
 * Definition in der core-lib. Wirft, wenn dort kein Record-Typ-Literal steht.
 */
export function getNativeFieldsType(
	coreLibResult: CheckResult,
	symbols: SymbolTable,
	name: string,
): CompileTimeDictionaryLiteralType {
	const definition = symbols[name]?.definition;
	const value = definition?.type === 'definition'
		? definition.value
		: undefined;
	const fieldsArgument = value?.type === 'functionCall'
		&& value.functionExpression?.type === 'reference'
		&& value.functionExpression.name.name === 'native'
		&& value.arguments
		? getArgumentExpressions(coreLibResult, value.arguments)[1]
		: undefined;
	const fieldsType = asDictionaryLiteralType(fieldsArgument && readAsType(getTypeInfo(coreLibResult, fieldsArgument)?.type));
	if (!fieldsType
		|| !fieldsType.declaration) {
		throw new Error(`${name} in der core-lib braucht ein Record-Typ-Literal als Fields von native.`);
	}
	return fieldsType;
}

/** Ob die core-lib die Definition mit native(… isEnvironment = true) als Zugriff auf die Umgebung kennzeichnet. */
function isEnvironmentDefinition(coreLibResult: CheckResult, symbol: SymbolDefinition): boolean {
	const definition = symbol.definition;
	const value = definition?.type === 'definition'
		? definition.value
		: undefined;
	if (value?.type !== 'functionCall'
		|| value.functionExpression?.type !== 'reference'
		|| value.functionExpression.name.name !== 'native'
		|| !value.arguments) {
		return false;
	}
	const marker = getArgumentExpressions(coreLibResult, value.arguments)[2];
	const markerType = marker && getTypeInfo(coreLibResult, marker)?.type;
	return !!markerType && getBooleanLiteralValue(markerType) === true;
}

//#endregion core-lib

//#region Zugriff auf die Umgebung

/** Ob ein Wert des Typs eine unreine Funktion ist, enthält oder liefert. */
function containsImpureFunction(rawType: CompileTimeType, visited = new Set<CompileTimeType>()): boolean {
	const type = resolveAlias(rawType);
	if (visited.has(type)) {
		return false;
	}
	visited.add(type);
	const containsImpure = (part: CompileTimeType) => containsImpureFunction(part, visited);
	if (isFunctionType(type)) {
		return type.purity === 'impure' || containsImpure(type.ReturnType);
	}
	switch (type.julType) {
		case 'dictionaryLiteral':
			return Object.values(type.Fields).some(field => containsImpure(field.type));
		case 'tuple':
			return type.ElementTypes.some(containsImpure);
		case 'or':
			return type.ChoiceTypes.some(containsImpure);
		default:
			return false;
	}
}

function getImportedDocument(importCall: ParseFunctionCall, checkContext: CheckContext): ParsedFile | undefined {
	const { path } = getPathFromImport(importCall);
	const fullPath = path === undefined
		? undefined
		: checkContext.importedFilePaths?.get(path);
	return fullPath === undefined
		? undefined
		: checkContext.documents[fullPath];
}

/**
 * Ob die Definition einen Namen für den Zugriff auf die Umgebung einführt: ein unreines native oder eine
 * TypeScript Funktion ohne @pure, ihr Inhalt ist nicht prüfbar. Ein importiertes Modul greift über seine
 * Felder zu. Die core-lib kennzeichnet ihre selbst (isEnvironment).
 */
function getDefinedEnvironmentAccess(
	definition: ParseSingleDefinition,
	type: CompileTimeType,
	checkContext: CheckContext,
): EnvironmentAccess | undefined {
	if (definition.value && isImportFunctionCall(definition.value)) {
		const importedDocument = getImportedDocument(definition.value, checkContext);
		const importedResult = importedDocument?.checkResult;
		const fields = new Map(Object.entries(importedDocument?.checked?.symbols ?? {}).flatMap(([name, symbol]) => {
			const access = importedResult?.environmentSymbols.get(symbol);
			return access
				? [[name, access] as const]
				: [];
		}));
		return fields.size
			? fields
			: undefined;
	}
	// Die core-lib hat beim eigenen Check keinen Pfad.
	return checkContext.result !== coreLibCheckResult
		&& !isCoreLibPath(checkContext.filePath)
		&& (isNativeDefinition(definition) || isTypeScriptFile(checkContext.filePath))
		&& containsImpureFunction(type)
		? 'self'
		: undefined;
}

/**
 * Der Ausdruck, mit dem die Referenz auf die Umgebung zugreift, und sein Name. Bei einem Modul ist das der
 * Zugriff auf eines der Felder oder das Weiterreichen des Ganzen.
 */
function findEnvironmentUse(
	reference: ParseReference,
	symbolAccess: EnvironmentAccess,
): { expression: PositionedExpression; name: string; } | undefined {
	let expression: PositionedExpression = reference;
	let name = reference.name.name;
	let access = symbolAccess;
	while (access !== 'self') {
		const parent: PositionedExpression | undefined = expression.parent as PositionedExpression | undefined;
		if (parent?.type !== 'access'
			|| parent.source !== expression
			|| parent.key?.type !== 'name') {
			break;
		}
		const fieldAccess = access.get(parent.key.name);
		if (!fieldAccess) {
			return undefined;
		}
		name = `${name}/${parent.key.name}`;
		expression = parent;
		access = fieldAccess;
	}
	return { expression: expression, name: name };
}

//#endregion Zugriff auf die Umgebung

/**
 * Das Ergebnis, in dem Typ und Verwendung eines Symbols aus den Scopes einer Datei stehen: für ein
 * Symbol aus builtInSymbols das der core-lib, sonst das der Datei.
 */
export function getSymbolResult(fileResult: CheckResult, symbol: SymbolDefinition): CheckResult {
	return coreLibSymbols.has(symbol)
		? coreLibCheckResult
		: fileResult;
}

/**
 * Der Typ eines Symbols aus den Scopes einer Datei, siehe getSymbolResult.
 */
export function getScopeSymbolTypeInfo(fileResult: CheckResult, symbol: SymbolDefinition | undefined): TypeInfo | undefined {
	return symbol && getSymbolTypeInfo(getSymbolResult(fileResult, symbol), symbol);
}

//#region dereference

/**
 * JUL-Konvention: Typdefinitionen beginnen mit einem Grossbuchstaben, Werte mit einem
 * Kleinbuchstaben. Während eine Definition selbst gecheckt wird, ist ihr typeInfo noch leer -
 * der Name ist dann das Einzige, woran eine Selbstreferenz die beiden unterscheiden kann.
 */
function isTypeName(name: string): boolean {
	return /^\p{Lu}/u.test(name);
}

/**
 * Steht die Referenz innerhalb der Definition dieses Namens?
 * Ein leeres typeInfo heißt nur "Symbol noch nicht gecheckt" und trifft auch auf eine
 * Vorwärtsreferenz zu - die ist aber bereits als JUL3202 gemeldet und darf keinen Folgefehler
 * bekommen. Nur die Selbstreferenz beschreibt einen rekursiven Typ.
 * Verglichen wird der Name, nicht die Objektidentität: die parent-Kette endet an einem anderen
 * Definition-Objekt als dem in der Symboltabelle (siehe TODO, Parser-Backtracking). Eine
 * Namensüberdeckung wäre ohnehin bereits JUL3203.
 */
/**
 * Ruft sich eine Typfunktion im eigenen Rumpf auf (`Tree(T)` in `Tree = (T: Type) => ...`)? Ihr
 * Symbol hat dann noch keinen Typ, und die Referenz steht für den Alias (siehe dereferenceType).
 */
function getSelfAppliedTypeFunction(checkResult: CheckResult, functionExpression: SimpleExpression): CompileTimeAliasType | undefined {
	if (functionExpression.type !== 'reference') {
		return undefined;
	}
	const type = getTypeInfo(checkResult, functionExpression)?.type;
	if (type?.julType !== 'typeOf'
		|| type.value.julType !== 'alias'
		|| type.value.args) {
		return undefined;
	}
	const alias = type.value;
	if (getAliasSymbolType(alias)) {
		return undefined;
	}
	const definition = alias.symbol.definition;
	return definition?.type === 'definition'
		&& definition.value?.type === 'functionLiteral'
		? alias
		: undefined;
}

function isSelfReference(reference: ParseReference, name: string): boolean {
	let current: PositionedExpression | undefined = reference.parent;
	while (current) {
		if (current.type === 'definition'
			&& current.name.name === name) {
			return true;
		}
		current = current.parent;
	}
	return false;
}

function dereferenceType(checkResult: CheckResult, reference: ParseReference, scopes: SymbolTable[]): {
	type: CompileTimeType;
	found: boolean;
	/**
	 * Undefined, wenn symbol in coreBuiltInSymbolTypes gefunden.
	 */
	foundSymbol?: SymbolDefinition;
	isBuiltIn: boolean;
} {
	const name = reference.name.name;
	const coreType = coreBuiltInSymbolTypes[name];
	if (coreType !== undefined) {
		return {
			type: coreType,
			found: true,
			isBuiltIn: true,
		};
	}
	const findResult = findSymbolInScopes(name, scopes);
	if (!findResult) {
		return {
			type: builtinInvalid,
			found: false,
			isBuiltIn: false,
		};
	}
	const foundSymbol = findResult.symbol;
	// Der oberste Scope ist builtInSymbols.
	// Beim Checken der core-lib selbst ist der oberste Scope ihre eigene Symboltabelle
	// (sie wird ohne builtInSymbols gecheckt). Auch dann ist isBuiltIn korrekt:
	// innerhalb der core-lib sind Vorwärtsreferenzen erlaubt (kein usedBeforeDefined).
	const isBuiltIn = findResult.scopeIndex === 0;
	// Aus den Scopes kommt ein Symbol aus der geprüften Datei oder aus der core-lib, die initCoreLib
	// geprüft hat. Verglichen wird die Tabelle, nicht der Index: Prüft ein Test die core-lib erneut,
	// steht an Index 0 ihre eigene, neu geparste Tabelle. Während initCoreLib ist builtInSymbols noch
	// leer, die geprüfte Datei ist dann die core-lib selbst.
	const symbolResult = scopes[findResult.scopeIndex] === builtInSymbols
		? coreLibCheckResult
		: checkResult;
	if (foundSymbol.functionParameterIndex !== undefined) {
		// TODO ParameterReference nur liefern, wenn Symbol im untersten Scope gefunden,
		// da ParameterReference auf höhere Funktionen problematisch ist?
		const parameterReference = createParameterReference(reference.name.name, foundSymbol.functionParameterIndex, getFunctionRef(symbolResult, foundSymbol));
		return {
			type: parameterReference,
			found: true,
			foundSymbol: foundSymbol,
			isBuiltIn: isBuiltIn,
		};
	}
	const referencedType = getSymbolTypeInfo(symbolResult, foundSymbol);
	if (!referencedType) {
		// Das Symbol wird gerade selbst gecheckt: eine Selbstreferenz. Ein Typ bekommt den
		// Alias-Knoten, der den Namen hält und erst auflöst, wenn das Symbol fertig ist -
		// unproduktive Zyklen sind hier bereits als JUL5170 gemeldet. Eine rekursive Funktion
		// bekommt ihre deklarierte Signatur, ohne Rückgabetyp bleibt sie bei Any, sonst stünde
		// ihr Name fälschlich für einen Typ.
		const isSelf = isSelfReference(reference, name);
		return {
			type: isTypeName(name) && isSelf
				? createCompileTimeTypeOfType(createCompileTimeAliasType(name, foundSymbol, symbolResult))
				: (isSelf && getDeclaredSignature(symbolResult, foundSymbol)) || builtinAny,
			found: true,
			foundSymbol: foundSymbol,
			isBuiltIn: isBuiltIn,
		};
	}
	// Jede Referenz auf eine Typdefinition trägt ihren Namen mit: nur so erscheint er an der
	// Schreibstelle statt des ausgeschriebenen Typs. Der Name gilt pro Schreibstelle, PositiveInteger
	// wird also nirgends zu GameCardId, nur weil GameCardId darauf zeigt.
	return {
		type: isTypeName(name) && referencedType.type.julType === 'typeOf'
			? createCompileTimeTypeOfType(createCompileTimeAliasType(name, foundSymbol, symbolResult))
			: referencedType.type,
		found: true,
		foundSymbol: foundSymbol,
		isBuiltIn: isBuiltIn,
	};
}

export function findSymbolInScopesWithBuiltIns(name: string, scopes: SymbolTable[]): {
	isBuiltIn: boolean;
	symbol: SymbolDefinition;
} | undefined {
	const builtInSymbol = builtInSymbols[name];
	if (builtInSymbol) {
		return {
			isBuiltIn: true,
			symbol: builtInSymbol,
		};
	}
	const ownSymbol = findSymbolInScopes(name, scopes);
	return ownSymbol && {
		isBuiltIn: false,
		symbol: ownSymbol.symbol,
	};
}

function findSymbolInScopes(name: string, scopes: SymbolTable[]): {
	symbol: SymbolDefinition,
	scopeIndex: number,
} | undefined {
	// beim untersten scope beginnen, damit ggf narrowed symbol gefunden wird
	for (let index = scopes.length - 1; index >= 0; index--) {
		const scope = scopes[index]!;
		const symbol = scope[name];
		if (symbol) {
			return {
				symbol: symbol,
				scopeIndex: index,
			};
		}
	}
	return undefined;
}

function findParameterSymbol(
	expression: ParseParameterField,
	scopes: NonEmptyArray<SymbolTable>,
): SymbolDefinition {
	const currentScope = last(scopes);
	const parameterName = expression.name.name;
	const parameterSymbol = currentScope[parameterName];
	if (!parameterSymbol) {
		throw new Error(`parameterSymbol ${parameterName} not found`);
	}
	return parameterSymbol;
}

//#region Signatur am Aufruf

/**
 * Ein Verweis wie `TypeOf(stream$)/ValueType` oder `TypeOf(values)/ElementType` in der Signatur einer
 * Funktion: der Parameter, auf den er zeigt, spielt die Rolle eines Typparameters.
 */
interface ParameterProjection {
	index: number;
	/** Die Funktionstypen zwischen der Signatur und dem Verweis, etwa 1 in einem Callback-Typ. */
	binders: number;
	/** Von außen nach innen, bei `TypeOf(x)/ElementType/ValueType` also ElementType, ValueType. */
	path: ProjectionStep[];
	/**
	 * Der Verweis selbst, er wird gegen die Argumente aufgelöst. Als Typ gelesen (valueAsType) samt
	 * dieser Hülle, sonst käme der Typwert heraus statt des Typs, den er beschreibt.
	 */
	reference: CompileTimeType;
}

/**
 * Ein Schlüssel im Pfad. Hinter TypeOf ist er eine Eigenschaft des Typs (`TypeOf(values)/ElementType`),
 * sonst ein Feld des Werts (`point/x`) - wie beim Lesen, siehe dereferenceNameFromObject.
 */
interface ProjectionStep {
	name: string;
	ofType: boolean;
}

function getParameterProjections(functionType: CompileTimeFunctionType): ParameterProjection[] {
	const cached = parameterProjectionsCache.get(functionType);
	if (cached) {
		return cached;
	}
	const projections: ParameterProjection[] = [];
	// binders: die Funktionstypen zwischen der Signatur und der Stelle, etwa ein Callback-Typ. Ein
	// gebundener Verweis auf einen Parameter von functionType hat genau diese Tiefe.
	const visit = (type: CompileTimeType, binders: number): void => {
		const reference = type.julType === 'valueAsType'
			? type.Source
			: type;
		if (reference.julType === 'access') {
			const projection = getParameterProjection(reference, binders);
			if (projection) {
				projections.push({ ...projection, reference: type });
				return;
			}
		}
		const childBinders = type.julType === 'function'
			? binders + 1
			: binders;
		forEachChildType(type, child => visit(child, childBinders));
	};
	visit(functionType.ParamsType, 0);
	visit(functionType.ReturnType, 0);
	parameterProjectionsCache.set(functionType, projections);
	return projections;
}

function getParameterProjection(
	reference: CompileTimeAccessType,
	binders: number,
): ParameterProjection | undefined {
	const path: ProjectionStep[] = [];
	let source: CompileTimeType = reference;
	while (source.julType === 'access') {
		if (typeof source.key !== 'string') {
			return undefined;
		}
		path.unshift({ name: source.key, ofType: source.source.julType === 'typeOf' });
		source = source.source;
	}
	if (source.julType === 'typeOf') {
		source = source.value;
	}
	if (source.julType !== 'parameterReference') {
		return undefined;
	}
	if (source.depth !== binders) {
		return undefined;
	}
	return { index: source.index, binders: binders, path: path, reference: reference };
}

//#region Rückgabe je Arm

/**
 * Der Rumpf gegen den deklarierten Rückgabetyp, rigid: Er muss für jeden Aufrufer passen. Endet der
 * Rumpf mit einer Verzweigung, liefert er den Wert eines ihrer Arme, und zwar nur, wenn die Operanden
 * dessen Kopf treffen und keinen davor. Passt der Rumpf als Ganzes nicht sicher, wird deshalb jeder Arm
 * für sich unter dieser Bedingung geprüft: `x ? [TypeOf(b)] => §b§ [Any] => false` gegen
 * `TypeOf(x) :? [TypeOf(b)] => Text () => Boolean` prüft §b§ gegen Text und false gegen Boolean. Als
 * Ganzes ginge die Beziehung zwischen Arm und Operand verloren (`Or(§b§ false)`). Die Arme können nur
 * zusätzlich beweisen: Ein Ja der Arme gilt, ein Nein auch, sagt das Ganze ebenfalls Nein, nennt dessen
 * Meldung den ganzen Rumpf. Bleiben die Arme unbewiesen, gilt das Ganze.
 */
function getReturnAssignability(
	checkResult: CheckResult,
	returnedExpression: ParseExpression | undefined,
	returnedType: CompileTimeType,
	declaredType: CompileTimeType,
): TypeAssignability {
	const assignability = checkAssignability(returnedType, declaredType);
	if (assignability.assignable === 'yes'
		|| returnedExpression?.type !== 'branching') {
		return assignability;
	}
	const armsAssignability = getArmsAssignability(checkResult, returnedExpression, declaredType);
	if (armsAssignability?.assignable === 'yes'
		|| (armsAssignability?.assignable === 'no' && assignability.assignable !== 'no')) {
		return armsAssignability;
	}
	return assignability;
}

/**
 * Jeder Arm einer Verzweigung gegen target, unter der Bedingung, dass er trifft. undefined, wenn ein
 * Arm keine Funktion ist. Trifft kein Arm, liefert die Verzweigung Error (siehe inferType).
 */
function getArmsAssignability(
	checkResult: CheckResult,
	branching: ParseBranching,
	target: CompileTimeType,
): TypeAssignability | undefined {
	const args = branching.args;
	const argsType = getTypeInfo(checkResult, args)?.type;
	if (!args || !argsType) {
		return undefined;
	}
	const operands = getArgumentExpressions(checkResult, args).map(arg => getTypeInfo(checkResult, arg)?.type ?? builtinAny);
	const previousHeads: CompileTimeType[] = [];
	const assignabilities: TypeAssignability[] = [];
	for (const branch of branching.branches) {
		const functionType = getCalledFunctionType(getTypeInfo(checkResult, branch)?.type);
		if (!functionType) {
			return undefined;
		}
		const head = openWithVariables(functionType, functionType.ParamsType);
		const armReturnType = dereferenceArgumentTypesNested(functionType, argsType, functionType.ReturnType);
		assignabilities.push(checkAssignabilityUnderCondition(armReturnType, target, {
			operands: operands,
			head: head,
			previousHeads: [...previousHeads],
		}));
		previousHeads.push(head);
	}
	const lastBranch = branching.branches.at(-1);
	const coverageBeforeLast = lastBranch && checkResult.coverageBeforeBranch.get(lastBranch.id!);
	const isExhaustive = !!coverageBeforeLast
		&& isCoverageExhausted(applyBranchHead(coverageBeforeLast, getBranchHeadOfFunction(getTypeInfo(checkResult, lastBranch)?.type)).coverage);
	if (!isExhaustive) {
		assignabilities.push(checkAssignabilityUnderCondition(builtinError, target, {
			operands: operands,
			head: builtinAny,
			previousHeads: previousHeads,
		}));
	}
	return joinTypeAssignabilities(assignabilities);
}

//#endregion Rückgabe je Arm

/**
 * Die Signatur eines Aufrufs für Hover und Signaturhilfe. Eingesetzt sind nur die Argumente, die
 * dastehen, der Parameter eines fehlenden bleibt stehen: Beim Tippen fehlen die hinteren noch, und ihr
 * Empty ergäbe Typen wie LessInteger(Empty). Der Aliasname entfällt, er stünde sonst in der Anzeige
 * statt der verengten Typen.
 */
function createCallSiteSignature(
	functionType: CompileTimeFunctionType,
	/** Der Funktionstyp, zu dem die Platzhalter in Parametern und Rückgabetyp gehören. */
	calledFunction: CompileTimeFunctionType | undefined,
	paramsType: CompileTimeType,
	callArgsType: CompileTimeType,
	returnType: CompileTimeType,
	isConditionallyPure: boolean,
): CompileTimeFunctionType {
	const withPurity = (type: CompileTimeType) => isConditionallyPure
		? withConditionalPurity(type)
		: type;
	const facts = getFunctionTypeFacts(functionType);
	if (!calledFunction) {
		return createCompileTimeFunctionType(paramsType, withPurity(returnType), functionType.purity, undefined, facts);
	}
	const givenParamsType = resolveAlias(dereferenceGivenArgumentTypes(calledFunction, callArgsType, paramsType));
	return closeOverGivenArguments(
		calledFunction,
		substituteParameterProjections(functionType, callArgsType, givenParamsType),
		withPurity(dereferenceGivenArgumentTypes(calledFunction, callArgsType, returnType)),
		functionType.purity,
		facts);
}

/**
 * Der Rückgabetyp eines native-Aufrufs mit :> an der äußersten Signatur: Die Funktion ist rein, wenn
 * ihre Funktionsargumente es sind.
 */
function withConditionalPurity(returnType: CompileTimeType): CompileTimeType {
	const resolvedReturnType = resolveAlias(returnType);
	return isFunctionType(resolvedReturnType)
		? createCompileTimeFunctionType(
			resolvedReturnType.ParamsType,
			resolvedReturnType.ReturnType,
			'pureIfArgsPure',
			resolvedReturnType.aliasName,
			getFunctionTypeFacts(resolvedReturnType))
		: returnType;
}

/**
 * Setzt in die Parameter, auf die ein Verweis zeigt, den projizierten Argumenttyp ein - in die
 * deklarierte Form, nicht den ganzen Argumenttyp: aus `stream$: Stream(Any)` wird am Aufruf
 * `Stream(Or([] PlayerInput))`, wie ein Typparameter in TypeScript. So bleibt jede Zeile eine
 * Anforderung. Lässt sich der Verweis nicht auflösen (falsches Argument), bleibt der Parameter
 * deklariert.
 */
function substituteParameterProjections(
	calledFunction: CompileTimeFunctionType,
	argsType: CompileTimeType,
	paramsType: ResolvedType,
): CompileTimeType {
	if (!isParametersType(paramsType)) {
		return paramsType;
	}
	const projections = getParameterProjections(calledFunction);
	if (!projections.length) {
		return paramsType;
	}
	let changed = false;
	const substitutedSingleNames = paramsType.singleNames.map((parameter, index) => {
		const parameterType = parameter.type;
		if (!parameterType) {
			return parameter;
		}
		const substituted = projections.reduce<CompileTimeType>(
			(currentType, projection) => {
				if (projection.index !== index) {
					return currentType;
				}
				const projected = dereferenceArgumentTypesNested(calledFunction, argsType, projection.reference, projection.binders);
				const resolvedProjected = resolveAlias(projected);
				// Empty und Never sagen nichts über die Form: aus einem leeren Argument würde sonst
				// List(Empty).
				if (resolvedProjected.awaitsCallSite
					|| resolvedProjected.julType === 'any'
					|| resolvedProjected.julType === 'empty'
					|| resolvedProjected.julType === 'never') {
					return currentType;
				}
				return substituteProjection(currentType, projection.path, projected);
			},
			parameterType);
		if (substituted === parameterType) {
			return parameter;
		}
		changed = true;
		return { name: parameter.name, type: substituted };
	});
	if (!changed) {
		return paramsType;
	}
	return createParametersType(substitutedSingleNames, paramsType.rest);
}

/**
 * Schreibt projected an die Stelle, die path in declared bezeichnet, über dieselben Tabellen, über
 * die auch gelesen wird. Or wird durchgereicht, damit `Or([] List(Any))` das Empty behält. Eine
 * Form ohne diese Eigenschaft bleibt, wie sie ist.
 */
function substituteProjection(
	declared: CompileTimeType,
	path: ProjectionStep[],
	projected: CompileTimeType,
): CompileTimeType {
	const [step, ...restPath] = path;
	if (step === undefined) {
		return projected;
	}
	const resolved = resolveAlias(declared);
	if (resolved.julType === 'or') {
		const choices = resolved.ChoiceTypes;
		const substitutedChoices = choices.map(choice => substituteProjection(choice, path, projected));
		return elementsEqual(choices, substitutedChoices)
			? declared
			: createNormalizedUnionType(substitutedChoices);
	}
	const access = getNamedAccess(step.ofType ? typePropertyAccess : valueFieldAccess, resolved);
	const current = access?.get(resolved, step.name);
	if (!access || !current) {
		return declared;
	}
	// Gelesen ergibt eine Typeigenschaft einen Typwert, in die Form gehört aber der Typ selbst:
	// aus Stream(Any) wird Stream(Integer), nicht Stream(TypeOf(Integer)).
	const leaf = !restPath.length
		&& projected.julType === 'typeOf'
		&& (step.ofType || isTypePropertyOfValue(resolved.julType, step.name))
		? projected.value
		: projected;
	const substituted = substituteProjection(current, restPath, leaf);
	return access.set(resolved, step.name, substituted) ?? declared;
}

//#endregion Signatur am Aufruf

/**
 * Stellt den Empfänger von a.f(b) als erstes Argument in die Argumentkollektion, danach ist er nur
 * noch ein Argument. Tuple und leere Argumente werden zu einem Tuple mit dem Empfänger vorn, so
 * hängt ihn auch die Laufzeit an. Sonst Concat([Empfänger] args): Vor einer List ginge beim Falten verloren, dass der Empfänger an erster Stelle steht.
 */
export function joinReceiver(
	receiverType: CompileTimeType | undefined,
	rawArgsType: CompileTimeType,
): CompileTimeType {
	if (!receiverType) {
		return rawArgsType;
	}
	const receiverTuple = createCompileTimeTupleType([receiverType]);
	const argsType = resolveAlias(rawArgsType);
	// Ohne möglichen Wert für den Empfänger oder ein Argument gibt es keine Argumentkollektion.
	if (receiverTuple.julType === 'never'
		|| argsType.julType === 'never') {
		return builtinNever;
	}
	switch (argsType.julType) {
		case 'empty':
			return receiverTuple;
		case 'tuple':
			return createCompileTimeTupleType([receiverType, ...argsType.ElementTypes]);
		default:
			return createCompileTimeConcatType([receiverTuple, rawArgsType]);
	}
}

//#endregion dereference

export interface CheckOptions {
	/**
	 * Wird während des Checklaufs mit den aufgelösten Referenzen der Datei befüllt (vorher
	 * geleert). Nur der Language Server hält einen Index über die Lebensdauer mehrerer Checkläufe
	 * hinweg; CLI und Tests lassen ihn weg und zahlen keine Buchführungskosten.
	 */
	readonly referenceIndex?: ReferenceIndex;
	/**
	 * Wird während des Checklaufs regelmäßig aufgerufen, damit der Aufrufer aus der synchronen
	 * Arbeit heraus etwas tun kann, wofür sein Event-Loop nicht drankommt (CLI: Fortschritt
	 * zeichnen). Der Abstand ist eine Anzahl inferierter Ausdrücke, keine Zeit.
	 */
	readonly onProgress?: () => void;
	/**
	 * Ob ein branching, das zur Laufzeit beim vollen Typcheck bleibt, als Hinweis branchingFallback
	 * gemeldet wird. Gesetzt vom Language Server und von der CLI mit --hints: Ohne Ausgabe der
	 * Hinweise zahlen Build und Tests so nichts dafür.
	 */
	readonly reportBranchingFallback?: boolean;
}

/**
 * infer types of expressions, normalize typeGuards
 * fills errors
 * Die Typen der Ausdrücke und die Fehler landen in einem neuen CheckResult (document.checkResult),
 * checked teilt Ausdrücke und Symbole mit syntax und hat nur die Fehler des Ergebnisses. Der Baum
 * bleibt unverändert, ein erneuter Check desselben Baums gibt ein neues Ergebnis (project-loader:
 * recheckFile, docs/backlog/immutable-syntax-tree.md).
 */
export function checkTypes(
	document: ParsedFile,
	documents: ParsedDocuments,
	options: CheckOptions = {},
): void {
	const { referenceIndex, onProgress } = options;
	referenceIndex?.clearReferencesFromFile(document.filePath);
	resetFoldBudget();
	const result = createCheckResult(document);
	document.checkResult = result;
	const checked: ParsedExpressions2 = {
		...document.syntax,
		errors: result.errors,
	};
	document.checked = checked;
	// Große Datendateien liefern dem Importeur Any, ihr Typ wird nie gelesen. Der Emitter
	// braucht für Daten keine typeInfo.
	if (document.untyped
		&& isDataFilePath(document.filePath)) {
		return;
	}
	// Die core-lib definiert die builtInSymbols selbst. Bekäme sie sie zusätzlich als oberen
	// Scope, stünde ihre Symboltabelle zweimal im Stack und jede Definition wäre
	// alreadyDefinedInUpperScope. Daher ohne Scopes checken, genau wie beim initialen Laden.
	const scopes = isCoreLibPath(document.filePath)
		? []
		: [builtInSymbols];
	const reportBranchingFallback = !!options.reportBranchingFallback
		&& extname(document.filePath) === Extension.jul
		&& !isCoreLibPath(document.filePath);
	inferFileTypes(scopes, {
		documents: documents,
		file: checked,
		result: result,
		importedFilePaths: document.importedFilePaths,
		filePath: document.filePath,
		failedImports: document.failedImports,
		implementations: document.dependencies?.filter(dependency => dependency.platforms) ?? [],
		referenceIndex: referenceIndex,
		onProgress: onProgress,
		requiresProof: !isCoreLibPath(document.filePath)
			&& !isTypeScriptFile(document.filePath),
		reportBranchingFallback: reportBranchingFallback,
	});
	if (extname(document.filePath) === Extension.jul
		&& !isCoreLibPath(document.filePath)) {
		reportUnusedDefinitions(result, checked, isTestFilePath(document.filePath));
		reportStreamsWithoutEnd(result, checked.expressions, checked.errors);
		reportDiscardedResults(result, checked);
		result.loadEffect = findLoadEffect(result, checked.expressions ?? []);
	}
	if (isTestFilePath(document.filePath)) {
		reportDuplicateTestNames(checked);
	}
	// Zuletzt, erst dann stehen alle Warnungen und Hinweise der Datei fest.
	applyIgnoreComments(checked, reportBranchingFallback ? [] : [ErrorCode.branchingFallback]);
}

/**
 * Der erste Ausdruck auf oberster Ebene, dessen Auswertung nicht beweisbar rein ist. Was eine TypeScript
 * Datei beim Laden tut, prüft niemand.
 */
function findLoadEffect(result: CheckResult, expressions: PositionedExpression[]): PositionedExpression | undefined {
	const moduleIdentity = createFunctionIdentity(builtinEmpty);
	return expressions.find(expression => {
		// import ist unrein deklariert, die importierte Datei wird aber für sich geprüft. native nennt nur einen Typ.
		if (isNativeDefinition(expression)
			|| ((expression.type === 'definition' || expression.type === 'destructuring')
				&& !!expression.value
				&& isImportFunctionCall(expression.value))) {
			return false;
		}
		return inferBodyPurity(result, [expression as ParseExpression], moduleIdentity).purity !== 'pure';
	});
}

//#region ungenutzte Definitionen

/**
 * Meldet lokale Bindungen, die keine Referenz gefunden hat oder nur in den Argumenten von assert
 * (getSymbolUse).
 * Ausgenommen ist, was außerhalb des Scopes noch ankommt: Top-Level-Definitionen sind exportiert,
 * die letzte Definition eines Funktionsrumpfs ist sein Rückgabewert, Parameter werden vom Aufrufer
 * belegt. Destructuring auf oberster Ebene wird nicht exportiert und daher geprüft.
 * In einer Testdatei gilt die Nutzung in assert als Nutzung: Unter jul test fällt kein assert weg.
 */
function reportUnusedDefinitions(result: CheckResult, file: ParsedExpressions2, isTestFile: boolean): void {
	const { errors } = file;
	forEach(file.symbols, (symbol, name) => {
		if (symbol.definition?.type === 'destructuringField') {
			reportIfUnused(result, symbol, name, errors, isTestFile);
		}
	});
	file.expressions?.forEach(expression => {
		reportUnusedInFunctionBodies(result, expression, errors, isTestFile);
	});
}

function reportUnusedInFunctionBodies(
	result: CheckResult,
	expression: PositionedExpression,
	errors: CompilerError[],
	isTestFile: boolean,
): void {
	if (expression.type === 'functionLiteral') {
		const returnedDefinition = last(expression.body);
		forEach(expression.symbols, (symbol, name) => {
			const definition = symbol.definition;
			if ((definition?.type === 'definition' && definition !== returnedDefinition)
				|| definition?.type === 'destructuringField') {
				reportIfUnused(result, symbol, name, errors, isTestFile);
			}
		});
	}
	forEachChild(expression, child => {
		reportUnusedInFunctionBodies(result, child, errors, isTestFile);
	});
}

function reportIfUnused(
	result: CheckResult,
	symbol: SymbolDefinition,
	name: string,
	errors: CompilerError[],
	isTestFile: boolean,
): void {
	const use = getSymbolUse(result, symbol);
	if (use === 'used') {
		return;
	}
	if (use === 'onlyInAssert') {
		// Ohne assert wird hier nichts umsonst berechnet: In einer Testdatei bleibt jedes assert,
		// und ein Import bindet nur einen Namen.
		if (isTestFile
			|| isImportedName(symbol)) {
			return;
		}
		errors.push({
			code: ErrorCode.usedOnlyInAssert,
			message: `'${name}' is only used in assert, but is computed even when assert is removed. Move the computation into a function called in the condition.`,
			startRowIndex: symbol.startRowIndex,
			startColumnIndex: symbol.startColumnIndex,
			endRowIndex: symbol.endRowIndex,
			endColumnIndex: symbol.endColumnIndex,
		});
		return;
	}
	errors.push({
		code: ErrorCode.unusedDefinition,
		message: `'${name}' is defined but never used.`,
		startRowIndex: symbol.startRowIndex,
		startColumnIndex: symbol.startColumnIndex,
		endRowIndex: symbol.endRowIndex,
		endColumnIndex: symbol.endColumnIndex,
	});
}

/** Feld eines Destructurings, dessen Wert ein import(…) ist. */
function isImportedName(symbol: SymbolDefinition): boolean {
	const definition = symbol.definition;
	if (definition?.type !== 'destructuringField') {
		return false;
	}
	const destructuring = definition.parent?.parent;
	return destructuring?.type === 'destructuring'
		&& !!destructuring.value
		&& isImportFunctionCall(destructuring.value);
}

/**
 * Liegt der Ausdruck in einem Argument eines assert-Aufrufs, auch verschachtelt? Wie bei `test`
 * entscheidet der Name, `assert` zu überschatten ist JUL3203.
 */
function isInsideAssertArgument(expression: PositionedExpression): boolean {
	for (let current = expression; current.parent; current = current.parent) {
		const parent = current.parent;
		if (parent.type === 'functionCall'
			&& current !== parent.functionExpression
			&& parent.functionExpression?.type === 'reference'
			&& parent.functionExpression.name.name === 'assert') {
			return true;
		}
	}
	return false;
}

/**
 * Liegt der Ausdruck innerhalb von ancestor (oder ist er es selbst)?
 */
function isInside(expression: PositionedExpression, ancestor: PositionedExpression | undefined): boolean {
	if (!ancestor) {
		return false;
	}
	for (let current: PositionedExpression | undefined = expression; current; current = current.parent) {
		if (current === ancestor) {
			return true;
		}
	}
	return false;
}

//#endregion ungenutzte Definitionen

/**
 * Ein Name gilt erst nach seinem eigenen Typ: Weder eine Stelle davor noch der Typ selbst (`x: List(x)`)
 * darf ihn verwenden. Im Wert darf er stehen, das ist die Rekursion.
 */
function isBeforeDefinition(reference: ParseReference, symbol: SymbolDefinition): boolean {
	if (comparePositions(
		reference.startRowIndex, reference.startColumnIndex,
		symbol.startRowIndex, symbol.startColumnIndex) < 0) {
		return true;
	}
	const definition = symbol.definition;
	return !!definition
		&& 'typeGuard' in definition
		&& isInside(reference, definition.typeGuard);
}

function inferFileTypes(
	scopes: SymbolTable[],
	checkContext: CheckContext,
): void {
	const { file } = checkContext;
	const fileScopes = [
		...scopes,
		file.symbols,
	] as any as NonEmptyArray<SymbolTable>;
	const fileExpressions = file.expressions ?? [];
	collectCompletedStreamsByBody(fileExpressions).forEach((completed, body) => {
		completedStreamsByBody.set(body, completed);
	});
	registerCompletedStreams(file.symbols, fileExpressions);
	file.expressions?.forEach(expression => {
		setInferredType(expression, { scopes: fileScopes, narrowedTypes: undefined }, undefined, checkContext);
	});
}

function registerCompletedStreams(scope: SymbolTable, body: readonly PositionedExpression[]): void {
	if (!completedStreamsByScope.has(scope)) {
		completedStreamsByScope.set(scope, completedStreamsByBody.get(body) ?? collectCompletedStreams(body));
	}
}

/**
 * Ein Stream, auf den im Rumpf seiner Definition complete steht, endet: nach außen wie im Rumpf
 * ein FiniteStream, auch als Feld eines Records (state/value$). Andere Typen bleiben unverändert.
 */
function withCompletedStream(typeInfo: TypeInfo, scope: SymbolTable, name: string): TypeInfo {
	const paths = completedStreamsByScope.get(scope)?.get(name);
	return paths
		? { ...typeInfo, type: paths.reduce(withFiniteStream, typeInfo.type) }
		: typeInfo;
}

/**
 * Was für einen ganzen checkTypes-Lauf gilt, im Unterschied zu TypeContext, das sich je Stelle im
 * Baum ändert. Eine neue Angabe für den Lauf wird hier ein Feld, statt durch alle gegenseitig
 * rekursiven inferType/setInferredType-Aufrufe als eigener Parameter zu wandern.
 */
interface CheckContext {
	readonly documents: ParsedDocuments;
	readonly file: ParsedExpressions2;
	/** Wohin dieser Prüflauf seine Ergebnisse schreibt, siehe check-result.ts. */
	readonly result: CheckResult;
	/**
	 * Leerstring, wenn builtin.
	 */
	readonly filePath: string;
	/** Siehe ParsedFile. */
	readonly importedFilePaths?: ReadonlyMap<string, string>;
	/** Siehe ParsedFile. */
	readonly failedImports?: ReadonlySet<string>;
	/** Die Dateien, die die Definitionen mit native implementieren, siehe ImportedDependency.platforms */
	readonly implementations: readonly ImportedDependency[];
	/** Siehe CheckOptions. */
	readonly referenceIndex: ReferenceIndex | undefined;
	/** Siehe CheckOptions. */
	readonly onProgress: (() => void) | undefined;
	/**
	 * Ob ein unknown an einer meldenden Stelle (Definition mit Typ, Argument, Rückgabewert) ein Fehler ist: nur für .jul-Dateien des
	 * Projekts, nicht für die core-lib und nicht für TS/JS, deren Rumpf nur ein Artefakt des Parsers ist.
	 */
	readonly requiresProof: boolean;
	/** Siehe CheckOptions, nur für .jul-Dateien des Projekts. */
	readonly reportBranchingFallback: boolean;
}

/**
 * Unter welchem Kontext ein Ausdruck typisiert wird: was hier sichtbar ist und was zusätzlich
 * über Pfade bekannt ist. Beides ändert sich nur gemeinsam, beim Eintritt in einen Funktionsrumpf.
 */
interface TypeContext {
	scopes: NonEmptyArray<SymbolTable>;
	/** Verengte Typen des umgebenden branch-Rumpfs. Undefined außerhalb jedes branchings. */
	narrowedTypes: NarrowedTypes | undefined;
}

//#region branch narrowing

/**
 * Verengte Typen je Zugriffspfad, gültig im Rumpf eines branches.
 * Die Wurzel ist die Identität des Symbols, nicht sein Name: Ein Nachschlag für einen nicht
 * verengten Ausdruck kostet damit einen Zugriff, unabhängig von der Schachtelungstiefe - und
 * praktisch jeder Nachschlag ist ein Fehlschlag.
 */
type NarrowedTypes = Map<SymbolDefinition, NarrowedPath[]>;

interface NarrowedPath {
	/** Feldnamen und Indizes ab der Wurzel. Leer = die Wurzel selbst. */
	keys: (string | number)[];
	/**
	 * Erst beim ersten Nachschlag berechnet: Die Schnitte über große Typen sind teuer, und die
	 * meisten Verengungen liest der Rumpf nie.
	 */
	getType: () => CompileTimeType;
}

function createLazyType(compute: () => CompileTimeType): () => CompileTimeType {
	let computed: CompileTimeType | undefined;
	return () => computed ??= compute();
}

interface AccessPath {
	symbol: SymbolDefinition;
	keys: (string | number)[];
}

/**
 * Der Zugriffspfad, den dieser Ausdruck bezeichnet.
 * undefined, sobald ein Glied kein Name und kein literaler Schlüssel ist - ein Aufruf als Quelle
 * (getStep(flag)/type) bezeichnet keinen Pfad, denn zwei Aufrufe sind zwei Werte.
 * Ein Name, der für einen Feldzugriff steht (record = holder/state), hat keinen eigenen Pfad, er
 * bezeichnet den seiner Herkunft. So treffen record/flag und holder/state/flag denselben Eintrag.
 */
function getAccessPath(
	expression: ParseValueExpression,
	scopes: SymbolTable[],
): AccessPath | undefined {
	switch (expression.type) {
		case 'reference': {
			const symbol = findSymbolInScopesWithBuiltIns(expression.name.name, scopes)?.symbol;
			return symbol && getSymbolAccessPath(symbol, scopes);
		}
		case 'access': {
			const nestedKey = expression.key;
			if (!nestedKey) {
				return undefined;
			}
			const sourcePath = getAccessPath(expression.source, scopes);
			if (!sourcePath) {
				return undefined;
			}
			const key = nestedKey.type === 'index'
				? nestedKey.name
				: getCheckedEscapableName(nestedKey);
			if (key === undefined) {
				return undefined;
			}
			return {
				symbol: sourcePath.symbol,
				keys: [...sourcePath.keys, key],
			};
		}
		default:
			return undefined;
	}
}

/**
 * Der Zugriffspfad, den dieses Symbol bezeichnet: der seiner Herkunft, falls es für einen
 * Feldzugriff steht, sonst das Symbol selbst.
 * Die Herkunft wird in den aktuellen Scopes aufgelöst. Das trifft dasselbe Symbol wie am Ort der
 * Definition, denn die liegt im selben oder einem äußeren Scope, und Überdeckung gibt es nicht (JUL3203).
 */
function getSymbolAccessPath(
	symbol: SymbolDefinition,
	scopes: SymbolTable[],
): AccessPath {
	const originExpression = getOriginExpression(symbol);
	// Die Herkunft eines Namens kann ihn selbst nennen (a = a/b), das ist bereits ein Fehler.
	// Ohne diese Prüfung liefe die Auflösung endlos.
	const originPath = originExpression && !refersToSymbol(originExpression, symbol, scopes)
		? getAccessPath(originExpression, scopes)
		: undefined;
	return originPath ?? {
		symbol: symbol,
		keys: [],
	};
}

/**
 * Ob die Wurzel dieses Feldzugriffs über Namen, die für Feldzugriffe stehen, auf das Symbol
 * zurückführt.
 */
function refersToSymbol(
	expression: ParseValueExpression,
	symbol: SymbolDefinition,
	scopes: SymbolTable[],
): boolean {
	const visited = new Set<SymbolDefinition>();
	let current: ParseValueExpression | undefined = expression;
	while (current) {
		if (current.type === 'access') {
			current = current.source;
			continue;
		}
		if (current.type !== 'reference') {
			return false;
		}
		const root = findSymbolInScopesWithBuiltIns(current.name.name, scopes)?.symbol;
		if (!root) {
			return false;
		}
		if (root === symbol
			|| visited.has(root)) {
			return true;
		}
		visited.add(root);
		current = getOriginExpression(root);
	}
	return false;
}

/**
 * Ein Feld oder eine Position auf dem rohen Typ der Quelle. Gespeichert wird so der Zugriff, nicht die
 * Schranke: Nach einer Verengung ist die Quelle ein And über einen Parameter (And(TypeOf(d) [a: Integer])),
 * und d/a ist das a des Arguments, nicht irgendein Integer. Ob es den Schlüssel gibt, sagt aber erst der
 * Nachschlagetyp (lookupSource, sonst getLookupType der Quelle), auf dem And liefert der Zugriff immer
 * einen aufgeschobenen Knoten.
 * undefined, wenn der Schlüssel fehlt. lookupType ist der Nachschlagetyp für einen weiteren Schlüssel.
 */
function dereferenceKeyFromRawSource(
	key: string | number,
	rawSource: CompileTimeType,
	lookupSource: CompileTimeType = rawSource,
): { type: CompileTimeType; lookupType: CompileTimeType; } | undefined {
	const dereference = (source: CompileTimeType): CompileTimeType | undefined => typeof key === 'number'
		? dereferenceIndexFromObject(key, source)
		: dereferenceNameFromObject(key, source);
	const lookupType = getLookupType(lookupSource);
	const lookupDereferenced = dereference(lookupType);
	if (!lookupDereferenced) {
		return undefined;
	}
	const type = lookupType === rawSource
		? lookupDereferenced
		: dereference(rawSource);
	return type && { type, lookupType: lookupDereferenced };
}

/**
 * Liest dieser Zugriff aus einem Wert, über den nichts bekannt ist (Any)? Wie typeNotProven nur, wo ein
 * Beweis verlangt ist. Das Ergebnis eines solchen Zugriffs ist selbst unbekannt oder aufgeschoben, nur
 * dann lohnt die Schranke der Quelle.
 */
function isReadFromUntyped(
	dereferencedType: CompileTimeType | undefined,
	rawSource: CompileTimeType,
	checkContext: CheckContext,
): boolean {
	return checkContext.requiresProof
		&& (!dereferencedType
			|| dereferencedType.julType === 'any'
			|| awaitsCallSite(dereferencedType))
		&& isUntyped(rawSource);
}

/** Der Name hat schon einen Fehler, seine Verwendung soll keinen weiteren melden. */
function setInvalidSymbolType(checkResult: CheckResult, symbol: SymbolDefinition | undefined): void {
	if (symbol) {
		setSymbolTypeInfo(checkResult, symbol, { type: builtinInvalid });
	}
}

function reportAccessOfAny(message: string, position: Positioned, errors: CompilerError[]): void {
	errors.push({
		code: ErrorCode.accessOfAny,
		message: message,
		startRowIndex: position.startRowIndex,
		startColumnIndex: position.startColumnIndex,
		endRowIndex: position.endRowIndex,
		endColumnIndex: position.endColumnIndex,
	});
}

/** Der Eintrag für genau diesen Pfad, ohne den Umweg über einen Eintrag für seine Quelle. */
function getExactlyNarrowedType(
	narrowedTypes: NarrowedTypes | undefined,
	symbol: SymbolDefinition,
	keys: (string | number)[],
): CompileTimeType | undefined {
	return narrowedTypes?.get(symbol)?.find(path =>
		path.keys.length === keys.length
		&& path.keys.every((key, index) => key === keys[index]))?.getType();
}

/**
 * Der verengte Typ für diesen Pfad, falls einer bekannt ist.
 * Trifft kein Eintrag genau, wird vom längsten passenden Präfix aus dereferenziert - so wirkt ein
 * Eintrag für die Quelle auch auf alle Felder darunter.
 */
function getNarrowedType(
	narrowedTypes: NarrowedTypes | undefined,
	symbol: SymbolDefinition,
	keys: (string | number)[],
): CompileTimeType | undefined {
	const paths = narrowedTypes?.get(symbol);
	if (!paths) {
		return undefined;
	}
	let longestMatch: NarrowedPath | undefined = undefined;
	for (const path of paths) {
		if (path.keys.length > keys.length
			|| (longestMatch && path.keys.length <= longestMatch.keys.length)) {
			continue;
		}
		if (path.keys.every((key, index) => key === keys[index])) {
			longestMatch = path;
		}
	}
	if (!longestMatch) {
		return undefined;
	}
	let type = longestMatch.getType();
	let lookupType = type;
	for (const key of keys.slice(longestMatch.keys.length)) {
		// Dieselben Funktionen wie die Prüfung des Zugriffs (case 'access'): sie liefern undefined für ein
		// fehlendes Feld, der Aufrufer nimmt dann den Typ des Ausdrucks. dereferenceNestedKeyFromObject
		// liefert dafür Empty bzw. Or(Empty X), und das ginge hier still als verengter Typ durch.
		const dereferenced = dereferenceKeyFromRawSource(key, type, lookupType);
		if (!dereferenced) {
			return undefined;
		}
		type = dereferenced.type;
		lookupType = dereferenced.lookupType;
	}
	return type;
}

/**
 * Eine neue Umgebung mit diesem Eintrag. Ein vorhandener Eintrag für denselben Pfad wird ersetzt,
 * nicht ergänzt - der neue Typ entsteht als Schnitt mit dem alten und ist damit der engere.
 */
function withNarrowedType(
	narrowedTypes: NarrowedTypes | undefined,
	symbol: SymbolDefinition,
	keys: (string | number)[],
	getType: () => CompileTimeType,
): NarrowedTypes {
	const result: NarrowedTypes = new Map(narrowedTypes);
	const paths = result.get(symbol) ?? [];
	const withoutPath = paths.filter(path =>
		path.keys.length !== keys.length
		|| !path.keys.every((key, index) => key === keys[index]));
	result.set(symbol, [
		...withoutPath,
		{
			keys: keys,
			getType: getType,
		},
	]);
	return result;
}

/**
 * Eine neue Umgebung, in der dieser Ausdruck den Typ hat - und mit ihm jede Quelle darüber:
 * dass step/type ein Text ist, beweist, dass step nicht empty ist, denn Empty hat kein Feld.
 * Index-Pfade tragen diesen Schluss noch nicht.
 */
function withNarrowedPath(
	checkResult: CheckResult,
	narrowedTypes: NarrowedTypes | undefined,
	expression: ParseValueExpression,
	getType: () => CompileTimeType,
	scopes: SymbolTable[],
): NarrowedTypes | undefined {
	const path = getAccessPath(expression, scopes);
	if (!path) {
		return narrowedTypes;
	}
	let result = withNarrowedType(narrowedTypes, path.symbol, path.keys, getType);
	let narrowedExpression = followOrigin(expression, path, scopes);
	let getNarrowedSourceType = getType;
	while (narrowedExpression.type === 'access') {
		const source = narrowedExpression.source;
		const nestedKey = narrowedExpression.key;
		const key = nestedKey && nestedKey.type !== 'index'
			? getCheckedEscapableName(nestedKey)
			: undefined;
		const sourcePath = key !== undefined
			? getAccessPath(source, scopes)
			: undefined;
		if (key === undefined
			|| !sourcePath) {
			break;
		}
		const resultBefore = result;
		const getFieldType = getNarrowedSourceType;
		getNarrowedSourceType = createLazyType(() => {
			const sourceType = getNarrowedType(resultBefore, sourcePath.symbol, sourcePath.keys)
				?? getTypeInfo(checkResult, source)?.type
				?? builtinAny;
			return createNormalizedIntersectionType([
				sourceType,
				getSourceTypeOfFieldType(key, getFieldType()),
			]);
		});
		result = withNarrowedType(result, sourcePath.symbol, sourcePath.keys, getNarrowedSourceType);
		narrowedExpression = followOrigin(source, sourcePath, scopes);
	}
	return result;
}

/**
 * Alle Quellen, deren Feld key den Typ fieldType hat. Schließt fieldType Empty aus, ist das ein
 * Dictionary mit diesem Feld oder ein Wert mit festen Feldern (Error, Fraction). Sonst passt auch eine leere Quelle und eine ohne das Feld, denn der
 * Zugriff liefert für beide Empty. Ist nicht entscheidbar, ob fieldType Empty enthält, gilt das
 * Weitere: Dann wird höchstens zu wenig verengt.
 */
function getSourceTypeOfFieldType(key: string, fieldType: CompileTimeType): CompileTimeType {
	// Gegen die Schranke: Ein Parameter steht hier noch als Platzhalter (TypeOf(pair)/inner), über den
	// die Typalgebra die Zuweisung rigid nicht entscheidet.
	const excludesEmpty = fitsNoCaller(builtinEmpty, fieldType);
	// complete: false, denn der branch beweist nur diesen einen Fakt - über andere Felder der Quelle
	// ist damit nichts gesagt.
	const dictionaryType = createCompileTimeDictionaryLiteralType({ [key]: { type: fieldType, optional: !excludesEmpty } }, false);
	const instanceTypes = [builtinError, builtinFraction].filter(instanceType => {
		const instanceFieldType = dereferenceNameFromObject(key, instanceType);
		return instanceFieldType
			&& createNormalizedIntersectionType([instanceFieldType, fieldType]) !== builtinNever;
	});
	return createNormalizedUnionType([
		...excludesEmpty
			? []
			: [builtinEmpty],
		dictionaryType,
		...instanceTypes,
	]);
}

/**
 * Steht der Ausdruck als Name für einen Feldzugriff (record = holder/state), dessen Herkunft,
 * sonst er selbst. Sein Pfad ist bereits der der Herkunft, withNarrowedPath geht von dort aus weiter
 * zu den Quellen darüber: Auch holder ist damit nicht empty.
 */
function followOrigin(
	expression: ParseValueExpression,
	path: AccessPath,
	scopes: SymbolTable[],
): ParseValueExpression {
	// Ein Name mit Schlüsseln im Pfad hat eine Herkunft, die nicht auf ihn selbst zurückführt.
	if (expression.type !== 'reference'
		|| !path.keys.length) {
		return expression;
	}
	const symbol = findSymbolInScopesWithBuiltIns(expression.name.name, scopes)?.symbol;
	return (symbol && getOriginExpression(symbol)) ?? expression;
}

/**
 * Der Ausdruck, aus dem der Wert dieses Symbols stammt - falls das ein Feldzugriff war.
 * Ein Name bezeichnet in JUL genau einen Wert, was über ihn gilt, gilt also auch über seine
 * Herkunft. Nur für Feldzugriffe, denn zwei Aufrufe sind zwei Werte.
 */
function getOriginExpression(symbol: SymbolDefinition): ParseValueExpression | undefined {
	const definition = symbol.definition;
	if (definition?.type !== 'definition') {
		return undefined;
	}
	const value = definition.value;
	return value?.type === 'access'
		? value
		: undefined;
}

/**
 * Eine neue Umgebung mit allem, was daraus folgt, dass diese Bedingung im branch den Typ
 * getConditionType hat. Stammt sie aus einem Prädikataufruf, bekommt dessen Subjekt ifTrue, wenn sie
 * true ist, und verliert excludedIfFalse, wenn sie false ist. Ist das Subjekt selbst eine solche
 * Bedingung (x.equal([]).not()), geht es dort weiter. Bei and bzw. or folgt aus true bzw. false
 * dasselbe für jeden Operanden. Ist der Wert nicht entschieden, bleibt jeder Typ, wie er ist.
 */
function withNarrowedCondition(
	checkResult: CheckResult,
	narrowedTypes: NarrowedTypes | undefined,
	condition: ParseValueExpression,
	getConditionType: () => CompileTimeType,
	scopes: SymbolTable[],
): NarrowedTypes | undefined {
	const call = getConditionCall(condition, scopes);
	if (!call) {
		return narrowedTypes;
	}
	const junction = getJunction(call);
	if (junction) {
		const sharedResultType = junction.sharedResult
			? coreBuiltInSymbolTypes.true!
			: coreBuiltInSymbolTypes.false!;
		const getOperandType = createLazyType(() =>
			subtypeRelation(getConditionType(), sharedResultType) === 'yes'
				? sharedResultType
				: builtinBoolean);
		let result = narrowedTypes;
		for (const operand of junction.operands) {
			result = withNarrowedCondition(checkResult, result, operand, getOperandType, scopes);
		}
		return result;
	}
	const predicateCall = getPredicateCall(checkResult, call);
	if (!predicateCall) {
		return narrowedTypes;
	}
	const subject = predicateCall.subject;
	const subjectPath = getAccessPath(subject, scopes);
	const facts = predicateCall.facts;
	const getSubjectNarrowedType = createLazyType(() => {
		// Roh: Verengt bleibt das Subjekt genau dieser Wert, nur mit dem Wissen aus dem Prädikat.
		const currentType = (subjectPath && getNarrowedType(narrowedTypes, subjectPath.symbol, subjectPath.keys))
			?? getTypeInfo(checkResult, subject)?.type
			?? builtinAny;
		const conditionType = getConditionType();
		if (subtypeRelation(conditionType, coreBuiltInSymbolTypes.true!) === 'yes') {
			return createNormalizedIntersectionType([currentType, facts.ifTrue]);
		}
		if (facts.excludedIfFalse
			&& subtypeRelation(conditionType, coreBuiltInSymbolTypes.false!) === 'yes') {
			return createNormalizedIntersectionType([
				currentType,
				createCompileTimeComplementType(facts.excludedIfFalse),
			]);
		}
		return currentType;
	});
	const result = subjectPath
		? withNarrowedPath(checkResult, narrowedTypes, subject, getSubjectNarrowedType, scopes)
		: narrowedTypes;
	return withNarrowedCondition(checkResult, result, subject, getSubjectNarrowedType, scopes);
}

/**
 * Die geschriebenen Argumente, Position für Position.
 * undefined, wenn sich nicht jeder Position ein Ausdruck zuordnen lässt - dann wird weder verengt noch gemeldet.
 */
function getWrittenArguments(checkResult: CheckResult, args: ParseArgumentList | undefined): ParseValueExpression[] | undefined {
	const values = getPositionedArguments(checkResult, args);
	// Ein Spread verschiebt alle folgenden Indizes unbekannt weit, damit ist keinem Element
	// mehr ein Ausdruck zuzuordnen.
	return values.every((value): value is ParseValueExpression => !!value && value.type !== 'spread')
		? values as ParseValueExpression[]
		: undefined;
}

/**
 * Der Typ, den Argument argumentIndex in diesem branch erfüllen muss.
 * undefined = der branch sagt nichts über dieses Argument aus, es wird also nicht verengt.
 */
function getBranchArgumentType(
	paramsType: ResolvedType,
	argumentIndex: number,
): CompileTimeType | undefined {
	const rawArgumentType = getRawBranchArgumentType(paramsType, argumentIndex);
	// Ein Funktionswert im Kopf ist hier schon ein Prädikat (readAsType), mit dem geschnitten und
	// das abgezogen werden kann wie jeder andere Typ.
	return rawArgumentType && resolveAlias(rawArgumentType);
}

/**
 * Der Parametertyp aus dem geprüften params-Ausdruck. Ein Listenliteral als Kopf wird zur
 * Parameterliste ohne Namen (siehe createUnnamedParametersType).
 */
function getHeadParamsType(checkResult: CheckResult, params: ParseFunctionLiteral['params']): CompileTimeType {
	const paramsType = readValueAsType(getTypeInfo(checkResult, params)!.type);
	return params.type === 'list'
		? createUnnamedParametersType(paramsType)
		: paramsType;
}

function getRawBranchArgumentType(
	paramsType: ResolvedType,
	argumentIndex: number,
): CompileTimeType | undefined {
	if (!isParametersType(paramsType)) {
		// Typ-Kopf: beschreibt die Argumentkollektion, das Argument ist deren Element
		return getElementTypeAtIndex(paramsType, argumentIndex);
	}
	const singleNames = paramsType.singleNames;
	const rest = paramsType.rest;
	if (!singleNames.length
		&& !rest) {
		// catchAll () => ...: matcht jede Kollektion und bindet nichts
		return undefined;
	}
	const singleName = singleNames[argumentIndex];
	if (singleName) {
		return singleName.type;
	}
	return rest
		? getElementTypeAtIndex(rest.type, argumentIndex - singleNames.length)
		: undefined;
}

//#region erwarteter Typ

/**
 * Any verlangt nichts und zählt deshalb wie kein erwarteter Typ. Das spart die Arbeit in allen
 * Teilbäumen unter Any-Parametern.
 */
function toExpectedType(type: CompileTimeType | undefined): CompileTimeType | undefined {
	return type && resolveAlias(type).julType !== 'any'
		? type
		: undefined;
}

/**
 * Wendet getChildType auf jeden Zweig einer Union an. Zweige ohne Ergebnis fallen weg, sie können
 * das Literal nicht aufnehmen (z.B. Empty bei Or([] List(X))).
 */
function getExpectedChildTypeOfUnion(
	choiceTypes: CompileTimeType[],
	getChildType: (choiceType: CompileTimeType) => CompileTimeType | undefined,
): CompileTimeType | undefined {
	const childTypes: CompileTimeType[] = [];
	for (const choiceType of choiceTypes) {
		const childType = getChildType(choiceType);
		if (childType) {
			childTypes.push(childType);
		}
	}
	switch (childTypes.length) {
		case 0:
			return undefined;
		case 1:
			return childTypes[0];
		default:
			return createNormalizedUnionType(childTypes);
	}
}

/**
 * Der erwartete Typ des Elements an Position index eines Listen-Literals bzw. des Arguments an
 * Position index einer Argumentliste.
 */
function getExpectedElementType(
	expectedType: CompileTimeType | undefined,
	index: number,
): CompileTimeType | undefined {
	if (!expectedType) {
		return undefined;
	}
	const type = resolveAlias(expectedType);
	switch (type.julType) {
		case 'list':
			return toExpectedType(type.ElementType);
		case 'tuple':
			return toExpectedType(type.ElementTypes[index]);
		case 'parameters':
			return toExpectedType(getRawBranchArgumentType(type, index));
		case 'or':
			return getExpectedChildTypeOfUnion(type.ChoiceTypes, choiceType =>
				getExpectedElementType(choiceType, index));
		default:
			return undefined;
	}
}

/**
 * Der erwartete Typ eines Elements hinter einem Spread, dessen Position damit unbekannt ist. Das
 * geht nur, wo jede in Frage kommende Position dasselbe verlangt: bei List(X) und beim
 * Rest-Parameter, sofern der erste Spread nicht vor ihm beginnt.
 */
function getExpectedElementTypeAfterSpread(
	expectedType: CompileTimeType | undefined,
	/**
	 * Position des ersten Spreads, samt Präfix-Argument.
	 */
	firstSpreadIndex: number,
): CompileTimeType | undefined {
	if (!expectedType) {
		return undefined;
	}
	const type = resolveAlias(expectedType);
	switch (type.julType) {
		case 'list':
			return toExpectedType(type.ElementType);
		case 'parameters':
			if (!type.rest || firstSpreadIndex < type.singleNames.length) {
				return undefined;
			}
			return getExpectedElementTypeAfterSpread(type.rest.type, firstSpreadIndex - type.singleNames.length);
		case 'or':
			return getExpectedChildTypeOfUnion(type.ChoiceTypes, choiceType =>
				getExpectedElementTypeAfterSpread(choiceType, firstSpreadIndex));
		default:
			return undefined;
	}
}

/** Der erwartete Typ des Felds fieldName eines Dictionary-Literals */
function getExpectedFieldType(
	expectedType: CompileTimeType | undefined,
	fieldName: string,
): CompileTimeType | undefined {
	if (!expectedType) {
		return undefined;
	}
	const type = resolveAlias(expectedType);
	switch (type.julType) {
		case 'dictionaryLiteral':
			return toExpectedType(getOwnField(type.FieldTypes, fieldName));
		case 'dictionary':
			return toExpectedType(type.ElementType);
		case 'or':
			return getExpectedChildTypeOfUnion(type.ChoiceTypes, choiceType =>
				getExpectedFieldType(choiceType, fieldName));
		default:
			return undefined;
	}
}

/**
 * Der Funktionstyp, den ein Funktionsliteral erfüllen muss. Aus einer Union zählen nur die
 * Zweige, die ein Funktionsliteral aufnehmen können. Bleiben mehrere, ist nicht entscheidbar,
 * welcher gemeint ist - dann gibt es keinen.
 */
function getExpectedFunctionType(expectedType: CompileTimeType | undefined): CompileTimeFunctionType | undefined {
	if (!expectedType) {
		return undefined;
	}
	const type = resolveAlias(expectedType);
	if (isFunctionType(type)) {
		return type;
	}
	if (!isUnionType(type)) {
		return undefined;
	}
	const functionTypes = type.ChoiceTypes
		.map(choiceType => resolveAlias(choiceType))
		.filter(isFunctionType);
	return functionTypes.length === 1
		? functionTypes[0]
		: undefined;
}

/**
 * Die ausgeschriebenen Feldnamen eines Dictionary-Literals.
 * undefined bei einem Spread, dessen Felder sind nicht ausgeschrieben.
 */
function getWrittenFieldNames(dictionary: ParseDictionaryLiteral): Set<string> | undefined {
	const fieldNames = new Set<string>();
	for (const field of dictionary.fields) {
		if (field.type === 'spread') {
			return undefined;
		}
		const fieldName = getCheckedEscapableName(field.name);
		if (fieldName !== undefined) {
			fieldNames.add(fieldName);
		}
	}
	return fieldNames;
}

/**
 * Sortiert aus einer Union die Zweige aus, die ein Dictionary-Literal nicht aufnehmen können:
 * - ein schon inferiertes Feld widerspricht dem Feldtyp des Zweigs (diskriminierte Union:
 *   kind = §a§ passt nicht zu [kind: §b§ ...])
 * - der Zweig verlangt ein Feld, das im Literal nicht ausgeschrieben ist. Nur ein Feld mit ?
 *   darf fehlen.
 * Ein Zweig fällt nur bei einem nachgewiesenen Widerspruch weg.
 */
function narrowExpectedTypeByFields(
	expectedType: CompileTimeType | undefined,
	fieldTypes: CompileTimeDictionary,
	/**
	 * Alle ausgeschriebenen Feldnamen des Literals, auch die noch nicht inferierten.
	 * undefined bei einem Spread im Literal: dessen Felder sind nicht bekannt, es wird dann nicht
	 * auf fehlende Felder geprüft.
	 */
	writtenFieldNames: Set<string> | undefined,
): CompileTimeType | undefined {
	if (!expectedType) {
		return undefined;
	}
	const type = resolveAlias(expectedType);
	if (!isUnionType(type)) {
		return expectedType;
	}
	const matchingChoiceTypes = type.ChoiceTypes.filter(choiceType => {
		const resolvedChoiceType = resolveAlias(choiceType);
		if (isDictionaryType(resolvedChoiceType)) {
			return true;
		}
		if (!isDictionaryLiteralType(resolvedChoiceType)) {
			return false;
		}
		for (const fieldName in fieldTypes) {
			const choiceFieldType = getOwnField(resolvedChoiceType.FieldTypes, fieldName);
			if (choiceFieldType
				&& fitsNoCaller(fieldTypes[fieldName]!, choiceFieldType)) {
				return false;
			}
			// Ein geschlossener Zweig nennt alle seine Felder: ein weiteres Feld darf er nur
			// aufnehmen, wenn es Empty sein kann.
			if (!choiceFieldType
				&& resolvedChoiceType.complete
				&& fitsNoCaller(fieldTypes[fieldName]!, builtinEmpty)) {
				return false;
			}
		}
		if (writtenFieldNames) {
			// Ein Pflichtfeld muss im Literal stehen, auch wenn sein Typ Empty zulässt. Nur ein Feld mit ?
			// darf fehlen.
			for (const fieldName in resolvedChoiceType.Fields) {
				if (!writtenFieldNames.has(fieldName)
					&& !resolvedChoiceType.Fields[fieldName]!.optional) {
					return false;
				}
			}
		}
		return true;
	});
	switch (matchingChoiceTypes.length) {
		case 0:
			return undefined;
		case 1:
			return matchingChoiceTypes[0];
		default:
			return matchingChoiceTypes.length === type.ChoiceTypes.length
				? expectedType
				: createNormalizedUnionType(matchingChoiceTypes);
	}
}

/**
 * Der erwartete Typ eines Arguments, instanziiert mit den bisher bekannten Argumenten des Aufrufs:
 * bei einem Callback dessen Parametertypen, sonst der Parametertyp selbst (value: TypeOf(stream$)/ValueType
 * wird zu value: Integer).
 */
function instantiateExpectedArgument(
	calledFunction: CompileTimeFunctionType,
	argsType: CompileTimeType,
	expectedType: CompileTimeType | undefined,
	argument: ParseValueExpression,
): CompileTimeType | undefined {
	if (argument.type === 'functionLiteral') {
		return instantiateExpectedCallback(calledFunction, argsType, expectedType);
	}
	return expectedType && dereferenceArgumentTypesNested(calledFunction, argsType, expectedType);
}

/**
 * Die Zweige einer aufgerufenen Union von Funktionen (mode ? [§and§] => all [§or§] => exists).
 * undefined, wenn der Typ keine Union ist oder ein Zweig keine Funktion.
 */
function getUnionFunctionChoices(calledType: CompileTimeType): CompileTimeFunctionType[] | undefined {
	const type = resolveAlias(calledType);
	if (!isUnionType(type)) {
		return undefined;
	}
	const choices = type.ChoiceTypes.map(resolveAlias);
	return choices.every(isFunctionType)
		? choices as CompileTimeFunctionType[]
		: undefined;
}

/**
 * Fasst die erwarteten Typen eines Arguments aus den Zweigen einer aufgerufenen Union von Funktionen
 * zusammen. Ein Funktionsliteral braucht einen eindeutigen Callback-Parametertyp: stimmen die
 * Parameter der Zweige überein, gilt der des ersten, sonst gibt es keine Erwartung.
 */
function mergeExpectedArgumentTypes(
	expectedTypes: (CompileTimeType | undefined)[],
	argument: ParseValueExpression,
): CompileTimeType | undefined {
	const definedTypes = expectedTypes.filter(isDefined);
	if (definedTypes.length !== expectedTypes.length) {
		return undefined;
	}
	if (argument.type !== 'functionLiteral') {
		return createNormalizedUnionType(definedTypes);
	}
	const [first, ...others] = definedTypes.map(getExpectedFunctionType);
	return first && others.every(other => other && typeEquals(other.ParamsType, first.ParamsType))
		? first
		: undefined;
}

/**
 * Instanziiert die Signatur eines erwarteten Callbacks mit den Argumenten des Aufrufs, so dass
 * (value: TypeOf(values)/ElementType) zu (value: Integer) wird, ebenso ein Rückgabetyp, der auf den
 * Aufgerufenen verweist. Die eigenen Parameter des Callbacks sind gebunden und bleiben stehen.
 * Was sich nicht instanziieren lässt, bleibt roh.
 */
function instantiateExpectedCallback(
	calledFunction: CompileTimeFunctionType,
	argsType: CompileTimeType,
	expectedType: CompileTimeType | undefined,
): CompileTimeType | undefined {
	const expectedFunctionType = getExpectedFunctionType(expectedType);
	if (!expectedFunctionType) {
		return expectedType;
	}
	return dereferenceArgumentTypesNested(calledFunction, argsType, expectedFunctionType);
}

//#endregion erwarteter Typ

/**
 * Was aus dem Ergebnis dieses Funktionsliterals als Prädikat folgt, je Richtung getrennt.
 * Erkannt werden bewusst nur die einfachsten Formen: ein Parameter, Rumpf genau ein branching über
 * eben diesen Parameter oder genau ein Aufruf, der ihn einem Prädikat übergibt. undefined ("keine
 * Aussage") ist überall erlaubt, zu klein bzw. zu groß wäre der Fehler, der verengt, wo nichts folgt.
 */
function getPredicateFacts(
	checkResult: CheckResult,
	expression: ParseFunctionLiteral,
	returnType: CompileTimeType,
): PredicateFacts | undefined {
	const params = expression.params;
	if (params.type !== 'parameters'
		|| params.singleFields.length !== 1
		|| params.rest) {
		return undefined;
	}
	const body = expression.body.length === 1
		? expression.body[0]
		: undefined;
	const parameterName = params.singleFields[0]!.name.name;
	if (body?.type === 'functionCall') {
		return getPredicateFactsFromCall(checkResult, body, parameterName, returnType);
	}
	if (body?.type !== 'branching') {
		return undefined;
	}
	const branching = body;
	// Die Aussage gilt dem Parameter, also muss genau er gebrancht werden.
	const branchedValues = getWrittenArguments(checkResult, branching.args);
	const branchedValue = branchedValues?.length === 1
		? branchedValues[0]
		: undefined;
	if (branchedValue?.type !== 'reference'
		|| branchedValue.name.name !== parameterName) {
		return undefined;
	}
	// Die Laufzeit matcht ein Prädikat in Typ-Position mit einer Wahrheitsprüfung. Damit würde
	// auch der Error eines nicht erschöpfenden branchings matchen, für einen Wert, den kein
	// branch nennt - ifTrue wäre dann zu klein. Steht hinter den Formprüfungen, weil es die
	// einzige teure Bedingung ist.
	if (subtypeRelation(returnType, builtinBoolean) !== 'yes') {
		return undefined;
	}
	const ifTrueTypes: CompileTimeType[] = [];
	const definitelyTrueTypes: CompileTimeType[] = [];
	const caughtTypes: CompileTimeType[] = [];
	let caughtUnknown = false;
	for (const branch of branching.branches) {
		const branchReturnType = resolveAlias(getReturnTypeFromFunctionType(getTypeInfo(checkResult, branch)));
		const isLiteral = branchReturnType.julType === 'booleanLiteral';
		const isAlwaysFalse = isLiteral && !branchReturnType.value;
		// Roh: Ein Kopf [TypeOf(b)] fängt nur den Wert von b, nicht seine Schranke. Die Fakten werden
		// gespeichert und beim Aufrufer abgezogen.
		const branchValueType = getBranchArgumentType(
			getParamsType(getTypeInfo(checkResult, branch)?.type),
			0);
		if (!branchValueType) {
			if (!isAlwaysFalse) {
				// Ein branch, der alles matcht und true liefern kann (der Rest hinter einem Wächter):
				// Er bekommt genau das, was die vorherigen branches nicht abfangen. Steht das nicht
				// fest, kann der Wert alles sein.
				if (caughtUnknown
					|| !caughtTypes.length) {
					return undefined;
				}
				const restType = createCompileTimeComplementType(createNormalizedUnionType(caughtTypes));
				ifTrueTypes.push(restType);
				if (isLiteral) {
					definitelyTrueTypes.push(restType);
				}
				caughtUnknown = true;
				continue;
			}
			// Was dieser branch abfängt, steht nicht fest - danach ist kein branch mehr
			// nachweislich erreichbar.
			caughtUnknown = true;
			continue;
		}
		if (!isAlwaysFalse) {
			// Alles, was nicht nachweislich false ist, zählt mit: das macht ifTrue höchstens
			// größer, und zu groß ist beim Schneiden harmlos.
			ifTrueTypes.push(branchValueType);
		}
		if (isLiteral
			&& branchReturnType.value
			&& !caughtUnknown) {
			// Nachweislich true - aber nur für Werte, die keiner der vorherigen branches
			// abfängt, denn _branch nimmt den ersten Treffer.
			definitelyTrueTypes.push(caughtTypes.length
				? createNormalizedIntersectionType([
					branchValueType,
					createCompileTimeComplementType(createNormalizedUnionType(caughtTypes)),
				])
				: branchValueType);
		}
		caughtTypes.push(branchValueType);
	}
	if (!ifTrueTypes.length) {
		return undefined;
	}
	return {
		ifTrue: createNormalizedUnionType(ifTrueTypes),
		excludedIfFalse: definitelyTrueTypes.length
			? createNormalizedUnionType(definitelyTrueTypes)
			: undefined,
	};
}

/**
 * Rumpf ist genau ein Aufruf, der den Parameter an die Stelle übergibt, über die das gerufene
 * Prädikat etwas aussagt, direkt oder über weitere Prädikate (value.equal([]).not()).
 */
function getPredicateFactsFromCall(
	checkResult: CheckResult,
	call: ParseFunctionCall,
	parameterName: string,
	returnType: CompileTimeType,
): PredicateFacts | undefined {
	const facts = getParameterFactsOfCall(checkResult, call, parameterName);
	if (!facts
		|| subtypeRelation(returnType, builtinBoolean) !== 'yes') {
		return undefined;
	}
	return facts;
}

/**
 * Was das Ergebnis dieses Aufrufs über den Parameter aussagt: Ist das Subjekt des Prädikats selbst
 * ein Aufruf, gilt, was dessen Ergebnis über den Parameter aussagt, gesehen durch dieses Prädikat.
 */
function getParameterFactsOfCall(
	checkResult: CheckResult,
	call: ParseFunctionCall,
	parameterName: string,
): PredicateFacts | undefined {
	const predicateCall = getPredicateCall(checkResult, call);
	const subject = predicateCall?.subject;
	if (subject?.type === 'reference') {
		return subject.name.name === parameterName
			? predicateCall!.facts
			: undefined;
	}
	if (subject?.type !== 'functionCall') {
		return undefined;
	}
	const subjectFacts = getParameterFactsOfCall(checkResult, subject, parameterName);
	return subjectFacts && chainPredicateFacts(predicateCall!.facts, subjectFacts);
}

/**
 * Die Aussagen eines inneren Prädikats über seinen Wert, gesehen durch ein äußeres Prädikat über das
 * Boolean des inneren. Es gilt nur, was das äußere über das innere Ergebnis entscheidet:
 * not(value.equal([])) ist true genau dann, wenn value.equal([]) false ist.
 */
function chainPredicateFacts(outer: PredicateFacts, inner: PredicateFacts): PredicateFacts | undefined {
	const trueType = coreBuiltInSymbolTypes.true!;
	const falseType = coreBuiltInSymbolTypes.false!;
	// Ist das äußere true, liegt das innere Ergebnis in outer.ifTrue.
	const ifTrue = subtypeRelation(outer.ifTrue, trueType) === 'yes'
		? inner.ifTrue
		: subtypeRelation(outer.ifTrue, falseType) === 'yes' && inner.excludedIfFalse
			? createCompileTimeComplementType(inner.excludedIfFalse)
			: undefined;
	// Ist das äußere false, liegt das innere Ergebnis nicht in outer.excludedIfFalse.
	const outerExcluded = outer.excludedIfFalse;
	const excludedIfFalse = !outerExcluded
		? undefined
		: subtypeRelation(trueType, outerExcluded) === 'yes'
			? inner.excludedIfFalse
			: subtypeRelation(falseType, outerExcluded) === 'yes'
				? createCompileTimeComplementType(inner.ifTrue)
				: undefined;
	if (!ifTrue
		&& !excludedIfFalse) {
		return undefined;
	}
	return {
		// Any als Obermenge sagt nichts aus, ist aber nie falsch.
		ifTrue: ifTrue ?? builtinAny,
		excludedIfFalse: excludedIfFalse,
	};
}

interface PredicateCall {
	/** Das Argument, über das das gerufene Prädikat etwas aussagt */
	readonly subject: ParseValueExpression;
	readonly facts: PredicateFacts;
}

/**
 * Was ein Aufruf eines Prädikats über eines seiner Argumente aussagt: Fakten einer JUL-Funktion
 * gelten unverändert (Argument 0), die Zusicherung eines Builtins (Is) wird mit den Argumenten des
 * Aufrufs instanziiert. Die billigen Formprüfungen stehen vorn, denn sie laufen für jedes
 * Funktionsliteral mit einem Aufruf als Rumpf und für jeden Aufruf, über den gebrancht wird.
 */
function getPredicateCall(checkResult: CheckResult, call: ParseFunctionCall): PredicateCall | undefined {
	const calleeType = getTypeInfo(checkResult, call.functionExpression) && resolveAlias(getTypeInfo(checkResult, call.functionExpression)!.type);
	if (!calleeType
		|| !isFunctionType(calleeType)
		|| (!calleeType.contract && !calleeType.predicate)) {
		return undefined;
	}
	const writtenArgs = getWrittenArguments(checkResult, call.arguments);
	if (!writtenArgs) {
		return undefined;
	}
	const args = call.prefixArgument
		? [call.prefixArgument, ...writtenArgs]
		: writtenArgs;
	const contract = calleeType.contract;
	const argumentIndex = contract?.argumentIndex ?? 0;
	const subject = args[argumentIndex];
	if (!subject) {
		return undefined;
	}
	if (!contract) {
		const predicate = calleeType.predicate;
		if (!predicate) {
			return undefined;
		}
		// Fakten, die auf die eigenen Parameter verweisen, bekommen die Argumente dieses Aufrufs.
		if (!containsPlaceholder(predicate.ifTrue)
			&& (!predicate.excludedIfFalse || !containsPlaceholder(predicate.excludedIfFalse))) {
			return { subject: subject, facts: predicate };
		}
		const predicateArgsType = joinReceiver(getTypeInfo(checkResult, call.prefixArgument)?.type, getTypeInfo(checkResult, call.arguments)?.type ?? builtinAny);
		return {
			subject: subject,
			facts: {
				ifTrue: dereferenceArgumentTypesNested(calleeType, predicateArgsType, predicate.ifTrue),
				excludedIfFalse: predicate.excludedIfFalse && dereferenceArgumentTypesNested(calleeType, predicateArgsType, predicate.excludedIfFalse),
			},
		};
	}
	// Die Zusicherung ist exakt (true und false sagen beide etwas), solange die übrigen Argumente
	// feststehen. x.equal(n) mit n: Integer hieße sonst bei false "x ist kein Integer".
	const hasOnlySingletonOthers = args.every((otherArgument, index) =>
		index === argumentIndex
		|| (getTypeInfo(checkResult, otherArgument) !== undefined
			&& isSingletonValue(getTypeInfo(checkResult, otherArgument)!.type)));
	if (!hasOnlySingletonOthers) {
		return undefined;
	}
	const argsType = joinReceiver(getTypeInfo(checkResult, call.prefixArgument)?.type, getTypeInfo(checkResult, call.arguments)?.type ?? builtinAny);
	const rawContractType = dereferenceArgumentTypesNested(calleeType, argsType, contract.type);
	// Die Länge eines Parameters steht im Rumpf noch als Platzhalter (LengthOf(TypeOf(values))) und
	// bekommt ihren Längen-Term erst beim Ausrechnen. Ebenso die Schlüssel eines Parameters
	// (KeyOf(dictionary) bei hasField). Gebraucht wird der Term, nicht die Schranke: Die Sicht wäre
	// eine Obermenge und schlösse im false-Zweig zu viel aus. Ein anderer Platzhalter bleibt stehen,
	// die Zusicherung entfällt dann. Nur dann ausrechnen, das kostet sonst bei jedem Prädikataufruf.
	const contractType = hasUndecidableBound(rawContractType)
		|| (rawContractType.julType === 'keyOf' && rawContractType.awaitsCallSite)
		? resolveValueTerms(rawContractType)
		: rawContractType;
	if (awaitsCallSite(contractType)
		|| hasUndecidableBound(contractType)) {
		return undefined;
	}
	return {
		subject: subject,
		facts: {
			ifTrue: contractType,
			excludedIfFalse: contractType,
		},
	};
}

/**
 * Der Aufruf, aus dem der Wert einer Bedingung stammt: der Aufruf selbst oder die Definition, auf
 * die sie verweist. Ein Name bezeichnet in JUL genau einen Wert, das Ergebnis des Aufrufs gilt also
 * auch im branching über den Namen.
 */
function getConditionCall(
	condition: ParseValueExpression,
	scopes: SymbolTable[],
): ParseFunctionCall | undefined {
	if (condition.type === 'functionCall') {
		return condition;
	}
	if (condition.type !== 'reference') {
		return undefined;
	}
	// Ein Builtin ist in der core-lib definiert, deren Knoten nicht im Ergebnis dieser Datei stehen.
	const found = findSymbolInScopesWithBuiltIns(condition.name.name, scopes);
	const definition = found && !found.isBuiltIn
		? found.symbol.definition
		: undefined;
	return definition?.type === 'definition'
		&& definition.value?.type === 'functionCall'
		? definition.value
		: undefined;
}

/**
 * Eine Grenze, deren Wert kein Literal ihrer Familie ist (GreaterInteger(1.5)), kann die Typalgebra
 * nicht entscheiden: Die Verengung damit wäre nicht falsch, aber unbrauchbar. Eine Integer-Grenze über
 * einen Längen-Term entscheidet sie dagegen, sobald der Index dieselbe Länge trifft.
 */
function hasUndecidableBound(type: CompileTimeType): boolean {
	switch (type.julType) {
		case 'bound':
			if (type.Family === 'integer'
				&& type.Value.julType === 'lengthOf') {
				return !isLengthTermOf(type.Value);
			}
			return type.Value.julType !== (type.Family === 'integer' ? 'integerLiteral' : 'floatLiteral');
		case 'or':
		case 'and':
			return type.ChoiceTypes.some(hasUndecidableBound);
		case 'not':
			return hasUndecidableBound(type.SourceType);
		default:
			return false;
	}
}

/**
 * Die native-Signatur, deren Rückgabetyp isCall ist. undefined, wenn Is anderswo steht.
 */
function getContractSignature(checkResult: CheckResult, isCall: ParseFunctionCall): ParseFunctionTypeLiteral | undefined {
	const signature = isCall.parent;
	if (signature?.type !== 'functionTypeLiteral'
		|| signature.returnType !== isCall) {
		return undefined;
	}
	const nativeCall = signature.parent?.parent;
	if (nativeCall?.type !== 'functionCall'
		|| nativeCall.functionExpression?.type !== 'reference'
		|| nativeCall.functionExpression.name.name !== 'native'
		|| !nativeCall.arguments
		|| getArgumentExpressions(checkResult, nativeCall.arguments)[0] !== signature) {
		return undefined;
	}
	return signature;
}

/**
 * Is(parameter Typ) oder Is(rest/1 Typ) als Rückgabetyp einer native-Signatur. Der Typ darf Platzhalter auf die
 * übrigen Parameter enthalten, eingesetzt wird erst in getPredicateFactsFromCall.
 */
function getPredicateContract(checkResult: CheckResult, signature: ParseFunctionTypeLiteral): PredicateContract | undefined {
	const isCall = signature.returnType;
	if (isCall.type !== 'functionCall'
		|| isCall.functionExpression?.type !== 'reference'
		|| isCall.functionExpression.name.name !== 'Is'
		|| signature.params.type !== 'parameters'
		|| !getContractSignature(checkResult, isCall)) {
		return undefined;
	}
	const [valueArgument, typeArgument] = getWrittenArguments(checkResult, isCall.arguments) ?? [];
	const argumentIndex = valueArgument && getArgumentIndex(signature.params, valueArgument);
	const typeInfo = getTypeInfo(checkResult, typeArgument);
	return argumentIndex === undefined || !typeInfo
		? undefined
		: {
			argumentIndex: argumentIndex,
			type: readValueAsType(typeInfo.type),
		};
}

/** Welches Argument (0-basiert) bezeichnet expression? Ein Parameter oder eine Position des Rest-Parameters (values/1) */
function getArgumentIndex({ singleFields, rest }: ParseParameterFields, expression: ParseValueExpression): number | undefined {
	switch (expression.type) {
		case 'reference': {
			const index = singleFields.findIndex(field => field.name.name === expression.name.name);
			return index === -1
				? undefined
				: index;
		}
		case 'access': {
			const { source, key } = expression;
			return rest
				&& source.type === 'reference'
				&& source.name.name === rest.name.name
				&& key?.type === 'index'
				&& key.name >= 1
				? singleFields.length + key.name - 1
				: undefined;
		}
		default:
			return undefined;
	}
}

//#endregion branch narrowing

function setInferredType(
	expression: TypedExpression,
	typeContext: TypeContext,
	/**
	 * Was die Stelle verlangt, an der der Ausdruck steht. Pflicht, damit jede Aufrufstelle
	 * ausdrücklich entscheidet, was sie weitergibt.
	 */
	expectedType: CompileTimeType | undefined,
	checkContext: CheckContext,
): void {
	if (getTypeInfo(checkContext.result, expression)) {
		return;
	}
	const checkedExpectedType = toExpectedType(expectedType);
	if (checkedExpectedType) {
		setExpectedType(checkContext.result, expression, checkedExpectedType);
	}
	setTypeInfo(checkContext.result, expression, withExpressionValueTerm(expression, inferType(expression, typeContext, checkContext), typeContext, checkContext));
}

/**
 * Gibt einer Liste oder einem Dictionary, das ein Pfad (values, a/past) liefert, den Term genau
 * dieses Werts: die Länge (docs/backlog/laengen-terme.md), die Schlüssel (KeyOf).
 * Andere Ausdrücke bekommen keinen: Ohne Term beweist ein lengthOf oder keyOf nichts. Nur
 * Wert-Ausdrücke: Ein Parameter- oder Feldtyp darf keinen Term bekommen, sonst passte nur noch genau
 * dieser Wert darauf.
 */
function withExpressionValueTerm(
	expression: TypedExpression,
	typeInfo: TypeInfo,
	typeContext: TypeContext,
	checkContext: CheckContext,
): TypeInfo {
	const type = typeInfo.type;
	if (!canTakeValueTerm(type)) {
		return typeInfo;
	}
	let lengthType: CompileTimeType;
	switch (expression.type) {
		case 'reference':
		case 'access': {
			const path = getAccessPath(expression, typeContext.scopes);
			if (!path) {
				return typeInfo;
			}
			const origin = getTermOrigin(path.symbol, checkContext);
			const name = [origin.name, ...path.keys].join('/');
			lengthType = withValueTerm(type, getPathLengthTerm(origin.key, path.keys, name, origin.global), true);
			break;
		}
		case 'functionCall':
			// Das Ergebnis ist ein eigener Wert mit eigenem Term, derselbe bei jeder Auswertung dieses
			// Ausdrucks, damit erwarteter und erschlossener Typ im selben Aufruf zusammenpassen
			// (mapDictionary). Ein Term aus der Signatur wird ersetzt: Die Signatur kann eine Länge des
			// Arguments durchreichen, ohne dass der Rückgabewert dieselbe Liste ist.
			lengthType = withValueTerm(type, getPathLengthTerm(expression, [], ''), true);
			break;
		default:
			return typeInfo;
	}
	return lengthType === type
		? typeInfo
		: { ...typeInfo, type: lengthType };
}

/**
 * Woran der Term eines Pfads hängt. Eine Top-Level-Bindung über Datei und Name, nicht über das
 * Symbol-Objekt: Dieselbe Datei kann mehrfach geparst sein (jul test mit mehreren Wurzeln, Recheck im
 * Language Server), KeyOf(allCardData) muss trotzdem derselbe Typ bleiben. Ein importierter Name steht
 * für die Definition in seiner Datei, sonst wäre KeyOf(allCardData) in jeder importierenden Datei ein
 * anderer Typ. global: Der Pfad beginnt an einer Top-Level-Bindung, siehe LengthTerm.global.
 */
function getTermOrigin(
	symbol: SymbolDefinition,
	checkContext: CheckContext,
): TermOrigin {
	// Je Symbol nur einmal: Jede Referenz auf eine Liste fragt, und das Auflösen eines Imports rechnet
	// Pfade. Der Eintrag veraltet nicht: Datei und Name ändern sich nur mit dem Import selbst, und der
	// ist dann ein neues Symbol.
	const cached = termOrigins.get(symbol);
	if (cached) {
		return cached;
	}
	const definition = symbol.definition;
	const imported = definition?.type === 'destructuringField'
		? resolveImportBinding(definition, checkContext.filePath, checkContext.documents)
		: undefined;
	const origin = getTermOriginUncached(symbol, definition, imported?.filePath, checkContext.filePath);
	termOrigins.set(symbol, origin);
	return origin;
}

function getTermOriginUncached(
	symbol: SymbolDefinition,
	definition: DefinitionExpression | undefined,
	importedFilePath: string | undefined,
	filePath: string,
): TermOrigin {
	if (importedFilePath
		&& definition?.type === 'destructuringField') {
		const name = definition.source?.name ?? definition.name.name;
		return { key: `${importedFilePath}#${name}`, name: name, global: true };
	}
	const name = getSymbolName(symbol);
	return isTopLevelDefinition(definition)
		? { key: `${filePath}#${name}`, name: name, global: true }
		: { key: symbol, name: name, global: false };
}

interface TermOrigin {
	/** Datei und Name einer Top-Level-Bindung, sonst das Symbol. */
	key: object | string;
	/** Nur zur Anzeige (KeyOf(allCardData)). */
	name: string;
	global: boolean;
}

const termOrigins = new WeakMap<SymbolDefinition, TermOrigin>();

/** Steht die Definition auf oberster Ebene einer Datei, auch als Feld eines Destructurings? */
function isTopLevelDefinition(definition: DefinitionExpression | undefined): boolean {
	if (!definition) {
		return false;
	}
	const node: { parent?: unknown; } | undefined = definition.type === 'destructuringField'
		? definition.parent?.parent
		: definition;
	return node !== undefined
		&& !node.parent;
}

/** Nur für die Anzeige eines Terms (KeyOf(allCardData)). */
function getSymbolName(symbol: SymbolDefinition): string {
	const definition = symbol.definition;
	return definition && 'name' in definition && definition.name && typeof definition.name === 'object' && 'name' in definition.name
		? String(definition.name.name)
		: 'value';
}

// TODO flatten nested or/and
// TODO distribute and>or nesting chain
// TODO merge dictionaries bei and, spread
// TODO resolve dereferences
/**
 * Füllt errors
 */
function inferType(
	expression: TypedExpression,
	typeContext: TypeContext,
	checkContext: CheckContext,
): TypeInfo {
	checkerStats.inferType++;
	// Jeder 256. Ausdruck: selten genug, dass der Aufruf nicht ins Gewicht fällt, oft genug, dass
	// auch bei einer großen Datei mehrmals je Frame-Takt nachgefragt wird.
	if ((checkerStats.inferType & 0xff) === 0) {
		checkContext.onProgress?.();
	}
	const { scopes, narrowedTypes } = typeContext;
	const { documents: parsedDocuments, filePath, referenceIndex } = checkContext;
	const errors = checkContext.file.errors;
	switch (expression.type) {
		case 'arguments': {
			// Bei einem Aufruf sind die Werte schon mit dem Typ ihres Parameters inferiert.
			expression.values.forEach(argument => {
				const value = getArgumentValue(argument);
				if (value) {
					setInferredType(value, typeContext, undefined, checkContext);
				}
			});
			const isCall = expression.parent?.type === 'functionCall';
			const areSpreadsValid = isCall
				// Dort gilt die strengere Regel von checkSpreadArgument.
				|| expression.values
					.map(argument => argument.type !== 'spread' || checkSpreadSource(argument.value, 'List', checkContext))
					.every(isValid => isValid);
			if (!areSpreadsValid) {
				return { type: builtinInvalid };
			}
			const positionedArguments = getPositionedArguments(checkContext.result, expression);
			if (!positionedArguments.length) {
				return { type: builtinEmpty };
			}
			const getArgumentType = (argument: PositionedArgument): CompileTimeType =>
				argument
					? getTypeInfo(checkContext.result, argument.type === 'spread' ? argument.value : argument)!.type
					// Ein übersprungener Parameter
					: builtinEmpty;
			if (!positionedArguments.some(argument => argument?.type === 'spread')) {
				return { type: createCompileTimeTupleType(positionedArguments.map(getArgumentType)) };
			}
			const partTypes = positionedArguments.map(argument => argument?.type === 'spread'
				? getArgumentType(argument)
				: createCompileTimeTupleType([getArgumentType(argument)]));
			return {
				type: isCall
					? createArgumentsType(partTypes)
					: concatFromTypes(partTypes),
			};
		}
		case 'binding':
		case 'data':
			// Der Parser konnte die Klammer nicht zu einer Kollektion auflösen und hat es gemeldet.
			return { type: builtinInvalid };
		case 'branching': {
			// union branch return types
			// TODO conditional type?
			const args = expression.args;
			if (args) {
				setInferredType(args, typeContext, undefined, checkContext);
			}
			const branches = expression.branches;
			// Der Rest vor jedem branch, siehe branch-coverage.ts. Die Verengung im Rumpf liest ihn.
			let coverage = createBranchCoverage(getTypeInfo(checkContext.result, args)?.type);
			branches.forEach(branch => {
				checkContext.result.coverageBeforeBranch.set(branch.id!, coverage);
				setInferredType(branch, typeContext, undefined, checkContext);
				checkIsFunction(checkContext.result, branch, ErrorCode.branchIsNotFunction, 'Expected branch to be a function.', errors);
				// Roh wie in der Verengung des Rumpfs: Die Grenzen eines offenen Kopfs bildet branch-coverage.
				const head = getBranchHeadOfFunction(getTypeInfo(checkContext.result, branch)?.type);
				// Der Rest eines Rumpfs ist ein catchAll ohne Kopf, unerreichbar wie jeder andere.
				const isRestOfBlock = branch.type === 'functionLiteral' && !!branch.isRestOfBlock;
				const uncheckedPart = findUncheckedHeadPart(coverage, head);
				if (uncheckedPart) {
					const position = branch.type === 'functionLiteral'
						? branch.params
						: branch;
					const { kind, headType, valueType } = uncheckedPart;
					errors.push({
						code: ErrorCode.branchHeadNotCheckable,
						message: `This branch can not check for ${upperBoundToString(headType, 0, 1)}: at runtime every ${kind} matches, and the value can also be ${upperBoundToString(valueType, 0, 1)}.`,
						startRowIndex: position.startRowIndex,
						startColumnIndex: position.startColumnIndex,
						endRowIndex: position.endRowIndex,
						endColumnIndex: position.endColumnIndex,
					});
				}
				const step = applyBranchHead(coverage, head);
				coverage = step.coverage;
				// Zur Laufzeit trifft ein solcher Kopf, auch wenn die Typen sich ausschließen.
				if (step.unreachable
					&& !uncheckedPart
					&& !hasInvalidArgument(checkContext.result, args)) {
					errors.push({
						code: ErrorCode.unreachableBranch,
						message: isRestOfBlock
							? 'Unreachable code detected. The branches above already cover every value.'
							: 'Unreachable branch detected.',
						startRowIndex: branch.startRowIndex,
						startColumnIndex: branch.startColumnIndex,
						endRowIndex: branch.endRowIndex,
						endColumnIndex: branch.endColumnIndex,
					});
				}
			});
			if (checkContext.reportBranchingFallback) {
				checkBranchingFallback(checkContext.result, expression, errors);
			}
			// Jeder branch wird mit args aufgerufen: Sein Rückgabetyp bekommt sie wie bei einem Aufruf,
			// ein Verweis auf seine Parameter (`(a: Integer) => a`) wird so zum Typ des Arguments.
			const branchArgsType = getTypeInfo(checkContext.result, args)?.type ?? builtinAny;
			const branchReturnTypes = expression.branches.map(branch => {
				const branchType = getTypeInfo(checkContext.result, branch);
				const functionType = getCalledFunctionType(branchType?.type);
				return functionType
					? dereferenceArgumentTypesNested(functionType, branchArgsType, functionType.ReturnType)
					: getReturnTypeFromFunctionType(branchType);
			});
			// _branch (runtime.ts) gibt Error zurück, wenn kein branch matcht. Das gehört nur
			// dann nicht in den Typ, wenn beweisbar kein Wert von args durchrutschen kann.
			// Nicht entscheidbar zählt als nicht exhaustiv - lieber Error zu viel im Typ als ein
			// unsound weggelassenes Error (Prinzip Korrektheit).
			const isExhaustive = isCoverageExhausted(coverage);
			const rawType = createNormalizedUnionType(
				isExhaustive
					? branchReturnTypes
					: [...branchReturnTypes, builtinError]);
			return { type: rawType };
		}
		case 'typeBranching': {
			// Nur als Rückgabetyp erlaubt: dort wird es nie emittiert, anderswo bräuchte es eine
			// Runtime-Implementierung.
			const parent = expression.parent;
			const isReturnType = (parent?.type === 'functionLiteral' || parent?.type === 'functionTypeLiteral')
				&& parent.returnType === expression;
			if (!isReturnType) {
				errors.push({
					code: ErrorCode.typeBranchingOutsideReturnType,
					message: 'Type branching (:?) is only allowed as return type.',
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.startRowIndex,
					endColumnIndex: expression.startColumnIndex + 2,
				});
			}
			const args = expression.args;
			if (args) {
				setInferredType(args, typeContext, undefined, checkContext);
			}
			// Operanden, Köpfe und Ergebnisse werden gelesen wie der Ausdruck hinter ->: als
			// Wertemenge, nicht als Typwert.
			const operands = args
				? getArgumentExpressions(checkContext.result, args).map(arg => readAsType(getTypeInfo(checkContext.result, arg)?.type))
				: [];
			const conditionalBranches: ConditionalTypeBranch[] = [];
			expression.branches.forEach(branch => {
				setInferredType(branch, typeContext, undefined, checkContext);
				if (!checkIsFunction(checkContext.result, branch, ErrorCode.branchIsNotFunction, 'Expected branch to be a function.', errors)) {
					return;
				}
				const branchType = resolveAlias(getTypeInfo(checkContext.result, branch)!.type);
				if (!isFunctionType(branchType)) {
					return;
				}
				const paramsType = branchType.ParamsType;
				const writtenParameters = getWrittenParameters(paramsType);
				let head: CompileTimeType;
				if (writtenParameters && isUnnamedParameters(writtenParameters)) {
					// Ein Kopf ohne Namen bindet nichts: [Integer] => Integer. Er bleibt eine Parameterliste
					// und lässt weitere Operanden zu, wie ein Branch-Kopf (createConditionalType).
					head = writtenParameters;
				}
				else if (writtenParameters) {
					// () ist der catchAll. Eine Bindung im Kopf bleibt für ihre Bedeutung auf
					// Typebene frei. Als Kopf gelten dann die Typen der Parameter, damit auf den
					// Fehler keine Folgefehler kommen.
					if (writtenParameters.singleNames.length || writtenParameters.rest) {
						head = writtenParameters.singleNames.length && !writtenParameters.rest
							? createCompileTimeTupleType(writtenParameters.singleNames.map(parameter => parameter.type ?? builtinAny))
							: builtinAny;
						errors.push({
							code: ErrorCode.typeBranchHeadBinding,
							message: 'A branch of :? must not bind a name in its head. Use a type as head, e.g. [Integer] => Integer.',
							startRowIndex: branch.startRowIndex,
							startColumnIndex: branch.startColumnIndex,
							endRowIndex: branch.endRowIndex,
							endColumnIndex: branch.endColumnIndex,
						});
					}
					else {
						head = builtinAny;
					}
				}
				else {
					head = readAsType(paramsType);
				}
				conditionalBranches.push({
					Head: head,
					Result: readAsType(branchType.ReturnType),
				});
			});
			return { type: createCompileTimeTypeOfType(createConditionalType(operands, conditionalBranches)) };
		}
		case 'definition': {
			const value = expression.value;
			const name = expression.name.name;
			// Der Typguard vor dem Wert: er legt fest, was der Wert erfüllen muss.
			const typeGuard = expression.typeGuard;
			if (typeGuard) {
				setInferredType(typeGuard, typeContext, undefined, checkContext);
				checkTypeGuardIsType(checkContext.result, typeGuard, errors);
			}
			if (value) {
				const expectedValueType = getTypeInfo(checkContext.result, typeGuard) && readValueAsType(getTypeInfo(checkContext.result, typeGuard)!.type);
				setInferredType(value, typeContext, expectedValueType, checkContext);
			}
			const circularReference = value && findUnproductiveSelfReferenceInDefinition(value, name);
			if (circularReference) {
				errors.push({
					code: ErrorCode.circularTypeDefinition,
					message: `Circular type definition '${name}'. A type can only refer to itself through a field, list, tuple, stream or function.`,
					startRowIndex: circularReference.startRowIndex,
					startColumnIndex: circularReference.startColumnIndex,
					endRowIndex: circularReference.endRowIndex,
					endColumnIndex: circularReference.endColumnIndex,
				});
			}
			let typeInfo: TypeInfo;
			if (name in coreBuiltInSymbolTypes) {
				const rawType = coreBuiltInSymbolTypes[name]!;
				typeInfo = { type: rawType };
			}
			else if (circularReference) {
				// Der Typ enthielte sich selbst ohne Datenebene, sein Auflösen endete nie.
				typeInfo = { type: builtinInvalid };
			}
			else {
				if (getTypeInfo(checkContext.result, value)) {
					typeInfo = getTypeInfo(checkContext.result, value)!;
				}
				else {
					// Ohne Wert hat der Parser die Definition schon gemeldet (assignedValue missing).
					typeInfo = { type: builtinInvalid };
				}
			}
			if (isNativeDefinition(expression)) {
				checkImplementations(expression, typeInfo.type, checkContext);
			}
			// Ein hingeschriebener TypeGuard ist der Typ des Namens und des Ausdrucks, auch wenn der Wert
			// nicht passt (der Fehler gehört an die Definition, nicht an jede Verwendung). Der Wert wird
			// nur dagegen geprüft, sein inferierter Typ verlässt die Definition nicht - wie beim
			// deklarierten Rückgabetyp. Ohne TypeGuard gilt der inferierte Typ.
			// Siehe docs/design-principles.md, Signatur statt Rumpf.
			const typeGuardInfo = getTypeInfo(checkContext.result, typeGuard);
			let resultTypeInfo: TypeInfo = typeGuardInfo && !(name in coreBuiltInSymbolTypes)
				? { type: readValueAsType(typeGuardInfo.type) }
				: typeInfo;
			// _ bindet nichts: kein Symbol, keine Namensprüfung, nur der Wert gegen den TypeGuard.
			if (name !== discardName) {
				checkNameDefinedInUpperScope(expression, scopes, checkContext, name);
				const currentScope = last(scopes);
				const symbol = currentScope[name];
				if (!symbol) {
					throw new Error(`Definition Symbol ${name} not found`);
				}
				// Der beendete Stream gilt für die Prüfung des Werts und für den Typ des Namens.
				typeInfo = withCompletedStream(typeInfo, currentScope, name);
				resultTypeInfo = withCompletedStream(resultTypeInfo, currentScope, name);
				setSymbolTypeInfo(checkContext.result, symbol, resultTypeInfo);
				checkNamingCase(expression.name, resultTypeInfo.type, errors);
				checkStreamSuffix(name, expression.name, resultTypeInfo.type, checkContext);
				const environmentAccess = getDefinedEnvironmentAccess(expression, resultTypeInfo.type, checkContext);
				if (environmentAccess) {
					checkContext.result.environmentSymbols.set(symbol, environmentAccess);
				}
			}
			if (typeGuard) {
				const typeGuardType = getTypeInfo(checkContext.result, typeGuard);
				// Rigid wie der Rückgabetyp: Eine Annotation mit offenem Typ nennt den Typ des Arguments.
				const targetType = typeGuardType && readValueAsType(typeGuardType.type);
				const assignability = targetType && checkAssignability(typeInfo.type, targetType);
				if (assignability && assignability.assignable === 'no') {
					const assignmentError = typeErrorToString(assignability.error);
					// Position wandert beim Abstieg durch verschachtelte Dictionary-Literale auf
					// die innerste noch vorhandene, tatsächlich falsche Stelle (TypeScript/
					// Rust/Elm-Vorbild: eine Diagnose, eine möglichst genaue Position, statt
					// einer zweiten Diagnose mit demselben Text an einer weniger genauen Stelle).
					const innerPosition = targetType && findInnermostErrorPosition(checkContext.result, value);
					const position = innerPosition ?? expression;

					// Ob die umhüllende "Can not assign X to Y."-Zeile fehlt, entscheidet
					// checkAssignability bereits an der Quelle (case 'dictionaryLiteral') - hier nur
					// noch die fertige Meldung übernehmen, kein nachträgliches Textschneiden mehr.
					const message = `Definition type mismatch.\n${assignmentError}`;

					errors.push({
						code: ErrorCode.definitionTypeMismatch,
						message,
						startRowIndex: position.startRowIndex,
						startColumnIndex: position.startColumnIndex,
						endRowIndex: position.endRowIndex,
						endColumnIndex: position.endColumnIndex,
					});
				}
				else if (assignability && targetType) {
					reportUnknown(assignability, checkContext, 'Definition', typeInfo.type, targetType, expression);
				}
			}
			return resultTypeInfo;
		}
		case 'destructuring': {
			const value = expression.value;
			if (value) {
				setInferredType(value, typeContext, undefined, checkContext);
			}
			const currentScope = last(scopes);
			let allFieldsResolved = true;
			let accessOfAnyReported = false;
			expression.fields.fields.forEach((field, index) => {
				// TODO spread
				const fieldName = field.name.name;
				if (!fieldName) {
					allFieldsResolved = false;
					return;
				}
				// _ überspringt die Position, gelesen wird nichts.
				if (fieldName === discardName
					&& !field.source) {
					return;
				}
				checkNameDefinedInUpperScope(expression, scopes, checkContext, fieldName);
				const referenceName = field.source?.name ?? fieldName;
				const importedBinding = resolveImportBinding(field, filePath, parsedDocuments);
				const importedAccess = importedBinding
					&& parsedDocuments[importedBinding.filePath]?.checkResult?.environmentSymbols.get(importedBinding.symbol);
				const boundSymbol = currentScope[fieldName];
				if (importedAccess && boundSymbol) {
					checkContext.result.environmentSymbols.set(boundSymbol, importedAccess);
				}
				if (referenceIndex) {
					const localSymbol = currentScope[fieldName];
					if (localSymbol) {
						if (field.source) {
							// Alias: source zeigt auf den Ursprung, name ist eine eigene, unabhängige
							// lokale Identität (siehe resolveCanonicalSymbol in reference-index.ts).
							const imported = resolveImportBinding(field, filePath, parsedDocuments);
							if (imported) {
								referenceIndex.recordReference(imported.symbol, imported.filePath, {
									filePath,
									startRowIndex: field.source.startRowIndex,
									startColumnIndex: field.source.startColumnIndex,
									endRowIndex: field.source.endRowIndex,
									endColumnIndex: field.source.endColumnIndex,
								});
							}
						} else {
							// Kein Alias: der lokale Name ist der geteilte Name, folgt der Importkette.
							const canonical = resolveCanonicalSymbol(localSymbol, filePath, parsedDocuments);
							referenceIndex.recordReference(canonical.symbol, canonical.filePath, {
								filePath,
								startRowIndex: field.name.startRowIndex,
								startColumnIndex: field.name.startColumnIndex,
								endRowIndex: field.name.endRowIndex,
								endColumnIndex: field.name.endColumnIndex,
							});
						}
					}
					if (value && getTypeInfo(checkContext.result, value) && !isImportFunctionCall(value)) {
						recordDestructuringFieldReferences(field, getTypeInfo(checkContext.result, value)!.type, localSymbol, referenceIndex, filePath);
					}
				}
				const valueType: CompileTimeType = getTypeInfo(checkContext.result, value)
					? getTypeInfo(checkContext.result, value)!.type
					: builtinAny;
				// Die Laufzeit greift bei einem Array über die Position zu, sonst über den Namen
				// (_isArray ? _temp[index] : _temp.name) - der Checker prüft deshalb beides.
				// Bei einer offenen Quelle legt sich dereferenceNameFromObject aber auf den Namen
				// fest (a/x), und die Position ginge verloren. Schließt der Typ der Quelle benannte
				// Felder aus, ist jedes Argument ein Array, gelesen wird also über die Position.
				const readsByPosition = awaitsCallSite(valueType)
					&& !canHaveFieldsBesideEmpty(valueType);
				const fieldType = (readsByPosition
					? dereferenceKeyFromRawSource(index + 1, valueType)
					: dereferenceKeyFromRawSource(referenceName, valueType)
					?? dereferenceKeyFromRawSource(index + 1, valueType))?.type;
				if (value
					&& !isImportFunctionCall(value)
					&& isReadFromUntyped(fieldType, valueType, checkContext)) {
					// Die Ursache ist der Wert, nicht das einzelne Feld.
					if (!accessOfAnyReported) {
						accessOfAnyReported = true;
						reportAccessOfAny('Destructuring a value of type Any is unsafe: its fields are not known. Branch on its type first.', value, errors);
					}
					setInvalidSymbolType(checkContext.result, currentScope[fieldName]);
					return;
				}
				if (!fieldType) {
					allFieldsResolved = false;
					setInvalidSymbolType(checkContext.result, currentScope[fieldName]);
					errors.push({
						code: ErrorCode.dereferenceFailed,
						message: `Failed to dereference '${referenceName}' in type ${upperBoundToString(valueType, 0, 0)}`,
						startRowIndex: field.startRowIndex,
						startColumnIndex: field.startColumnIndex,
						endRowIndex: field.endRowIndex,
						endColumnIndex: field.endColumnIndex,
					});
					return;
				}
				const symbol = currentScope[fieldName]!;
				const fieldTypeInfo = withCompletedStream({ type: fieldType }, currentScope, fieldName);
				setSymbolTypeInfo(checkContext.result, symbol, fieldTypeInfo);
				// Wie bei einer Definition steht er auch am Ausdruck.
				setTypeInfo(checkContext.result, field, fieldTypeInfo);
				checkNamingCase(field.name, fieldType, errors);
				// Heißt der Name wie das gelesene Feld, ist er an dessen Definition geprüft.
				if (field.source
					|| !dereferenceKeyFromRawSource(fieldName, valueType)) {
					checkStreamSuffix(fieldName, field.name, fieldType, checkContext);
				}
				const typeGuard = field.typeGuard;
				if (typeGuard) {
					setInferredType(typeGuard, typeContext, undefined, checkContext);
					checkTypeGuardIsType(checkContext.result, typeGuard, errors);
					// TODO check value?
					const assignability = getTypeInfo(checkContext.result, typeGuard) && checkAssignability(fieldType, readValueAsType(getTypeInfo(checkContext.result, typeGuard)!.type));
					if (assignability && assignability.assignable === 'no') {
						errors.push({
							code: ErrorCode.destructuringFieldTypeMismatch,
							message: typeErrorToString(assignability.error),
							startRowIndex: field.startRowIndex,
							startColumnIndex: field.startColumnIndex,
							endRowIndex: field.endRowIndex,
							endColumnIndex: field.endColumnIndex,
						});
					}
				}
			});
			// Erst wenn jeder gewünschte Name im Wert steht, heißt ein übriges Feld "niemand
			// bindet es". Sonst ist der gemeldete Name die Ursache und diese Warnung nur ihre Folge.
			if (allFieldsResolved) {
				checkDiscardedDestructuringFields(value, expression.fields.fields, errors);
			}
			return { type: builtinAny };
		}
		case 'dictionary': {
			const aliasName = getNameFromValue(expression);
			const createDictionary = (fields: CompileTimeFields, complete = true) => createCompileTimeDictionaryLiteralType(
				fields,
				complete,
				{ expression: expression, filePath: filePath, result: checkContext.result },
				aliasName);
			// Das Literal entsteht von links nach rechts: jeder Spread wird auf das bisherige Ergebnis
			// gemergt. undefined heißt, der Typ ist nicht mehr entscheidbar.
			let literalType: CompileTimeType | undefined = createDictionary({});
			// Aufeinanderfolgende Felder werden gesammelt und erst vor dem nächsten Spread bzw. am
			// Ende gemergt. Ein Merge je Feld kopiert jedes Mal alle Felder und normalisiert eine
			// Union jedes Mal neu, das hat parse+check von yugioh mehr als verdreifacht.
			let pendingFields: CompileTimeFields = {};
			const mergePendingFields = () => {
				if (Object.keys(pendingFields).length) {
					literalType = literalType
						&& spreadDictionaryTypes(literalType, createDictionary(pendingFields), createDictionary);
					pendingFields = {};
				}
			};
			// Die schon inferierten und alle ausgeschriebenen Felder, für das Aussortieren einer
			// erwarteten Union.
			const writtenFieldTypes: CompileTimeDictionary = {};
			const writtenFieldNames = getWrittenFieldNames(expression);
			expression.fields.forEach(field => {
				const value = field.value;
				if (value) {
					const fieldName = field.type === 'singleDictionaryField'
						? getCheckedEscapableName(field.name)
						: undefined;
					let expectedFieldType: CompileTimeType | undefined;
					if (fieldName !== undefined) {
						// Aussortieren braucht checkAssignability, deshalb nur, wo ein Kind einen eindeutigen
						// Zweig verlangen kann.
						const needsUniqueChoice = value.type === 'functionLiteral'
							|| value.type === 'dictionary'
							|| value.type === 'list';
						const expectedDictionaryType = needsUniqueChoice
							? narrowExpectedTypeByFields(getExpectedType(checkContext.result, expression), writtenFieldTypes, writtenFieldNames)
							: getExpectedType(checkContext.result, expression);
						expectedFieldType = getExpectedFieldType(expectedDictionaryType, fieldName);
					}
					setInferredType(value, typeContext, expectedFieldType, checkContext);
					if (fieldName !== undefined && getTypeInfo(checkContext.result, value)) {
						writtenFieldTypes[fieldName] = getTypeInfo(checkContext.result, value)!.type;
					}
				}
				switch (field.type) {
					case 'singleDictionaryField': {
						const fieldName = getCheckedEscapableName(field.name);
						if (fieldName === undefined) {
							return;
						}
						const fieldType = getTypeInfo(checkContext.result, field.value)?.type ?? builtinAny;
						pendingFields[fieldName] = { type: fieldType, optional: false };
						// Verlangt ein erwarteter Typ das Feld, ist der Name dort festgelegt.
						if (!getExpectedFieldType(getExpectedType(checkContext.result, expression), fieldName)) {
							checkStreamSuffix(fieldName, field.name, fieldType, checkContext);
						}
						const fieldSymbol = expression.symbols[fieldName];
						if (!fieldSymbol) {
							throw new Error(`fieldSymbol ${fieldName} not found`);
						}
						setSymbolTypeInfo(checkContext.result, fieldSymbol, { type: fieldType });
						return;
					}
					case 'spread':
						// Eine Quelle ohne Platzhalter-Marke (ein Dictionary-Literal, auch mit Platzhaltern in
						// den Feldern) wird roh gemergt. Eine mit Marke (ein Parameter) wird über ihre Felder
						// als Zugriffe beschrieben, sonst fiele der Literal-Typ still auf Any.
						const rawValueType = getTypeInfo(checkContext.result, value)?.type;
						const valueType = rawValueType && (awaitsCallSite(rawValueType)
							? describeCollectionByAccesses(rawValueType)
							: rawValueType);
						mergePendingFields();
						if (value && !checkSpreadSource(value, 'Dictionary', checkContext)) {
							literalType = builtinInvalid;
							return;
						}
						literalType = literalType
							&& valueType
							&& spreadDictionaryTypes(literalType, valueType, createDictionary);
						return;
					default: {
						const assertNever: never = field;
						throw new Error('Unexpected Dictionary field type ' + (assertNever as ParseDictionaryField).type);
					}
				}
			});
			mergePendingFields();
			if (referenceIndex) {
				recordContextualFieldReferences(checkContext.result, expression, writtenFieldTypes, referenceIndex, filePath);
			}
			return { type: literalType ?? builtinAny };
		}
		case 'dictionaryType': {
			const fields: CompileTimeFields = {};
			expression.fields.forEach(field => {
				switch (field.type) {
					case 'singleDictionaryTypeField': {
						const typeGuard = field.typeGuard;
						if (!typeGuard) {
							return;
						}
						setInferredType(typeGuard, typeContext, undefined, checkContext);
						checkTypeGuardIsType(checkContext.result, typeGuard, errors);
						const fieldName = getCheckedEscapableName(field.name);
						if (fieldName === undefined) {
							return;
						}
						const fieldType = readValueAsType(getTypeInfo(checkContext.result, typeGuard)?.type);
						fields[fieldName] = { type: fieldType, optional: field.optional ?? false };
						checkStreamSuffix(fieldName, field.name, fieldType, checkContext);
						const fieldSymbol = expression.symbols[fieldName];
						if (!fieldSymbol) {
							throw new Error(`fieldSymbol ${fieldName} not found`);
						}
						setSymbolTypeInfo(checkContext.result, fieldSymbol, { type: fieldType });
						return;
					}
					case 'spread': {
						setInferredType(field.value, typeContext, undefined, checkContext);
						// readAsType nötig: die Quelle steht als Typausdruck (TypeOf(dictionaryLiteral))
						// da, nicht als Wert. Mit Platzhalter sind ihre Felder Zugriffe auf genau diesen
						// Wert: [...TypeOf(x)] hat das Feld TypeOf(x)/a, nicht das der Schranke von x.
						const rawSpreadType = getTypeInfo(checkContext.result, field.value)
							&& readAsType(getTypeInfo(checkContext.result, field.value)!.type);
						const spreadType = rawSpreadType && resolveAlias(containsPlaceholder(rawSpreadType)
							? describeCollectionByAccesses(rawSpreadType)
							: rawSpreadType);
						if (isDictionaryLiteralType(spreadType)) {
							for (const key in spreadType.Fields) {
								fields[key] = getOwnLiteralField(spreadType.Fields, key)!;
							}
						}
						else if (spreadType
							&& !spreadType.awaitsCallSite
							&& spreadType.julType !== 'invalid') {
							// Ein Record-Typ ist geschlossen und nennt alle seine Felder. Was kein Record
							// ist, trüge keine Felder bei und würde sonst still ignoriert.
							errors.push({
								code: ErrorCode.dictionaryTypeSpreadNotRecord,
								message: 'Only a record type can be spread into a record type.',
								startRowIndex: field.value.startRowIndex,
								startColumnIndex: field.value.startColumnIndex,
								endRowIndex: field.value.endRowIndex,
								endColumnIndex: field.value.endColumnIndex,
							});
						}
						return;
					}
					default: {
						const assertNever: never = field;
						throw new Error('Unexpected DictionaryType field type ' + (assertNever as ParseDictionaryTypeField).type);
					}
				}
			});
			const aliasName = getNameFromValue(expression);
			const rawType = createCompileTimeTypeOfType(createCompileTimeDictionaryLiteralType(
				fields,
				true,
				{ expression: expression, filePath: filePath, result: checkContext.result },
				aliasName));
			return { type: rawType };
		}
		case 'empty':
			return { type: builtinEmpty };
		case 'field':
			// TODO?
			return { type: builtinEmpty };
		case 'float': {
			const rawType = createFloatLiteral(expression.value);
			return { type: rawType };
		}
		case 'fraction': {
			return { type: createFractionLiteral(expression.numerator, expression.denominator) };
		}
		case 'functionCall': {
			// TODO provide args types for conditional/generic/derived type?
			// TODO infer last body expression type for returnType
			const prefixArgument = expression.prefixArgument;
			const functionExpression = expression.functionExpression;
			if (!functionExpression) {
				// Beim Tippen von `a.` fehlt die Funktion noch, das Präfix-Argument braucht die
				// Completion trotzdem inferiert.
				if (prefixArgument) {
					setInferredType(prefixArgument, typeContext, undefined, checkContext);
				}
				return { type: builtinInvalid };
			}
			// Die Funktion vor dem Präfix-Argument: es erwartet ihren ersten Parameter.
			setInferredType(functionExpression, typeContext, undefined, checkContext);
			const selfApplied = !prefixArgument && getSelfAppliedTypeFunction(checkContext.result, functionExpression);
			if (selfApplied) {
				// Die Typfunktion wird selbst noch geprüft, ihr Rückgabetyp steht noch nicht fest:
				// der Aufruf bleibt als Knoten stehen und wird erst beim Zugriff aufgelöst.
				const selfArgs = expression.arguments;
				if (selfArgs) {
					setInferredType(selfArgs, typeContext, undefined, checkContext);
				}
				const selfArgsType = getTypeInfo(checkContext.result, selfArgs)?.type ?? builtinEmpty;
				return {
					type: createCompileTimeTypeOfType(createCompileTimeAliasType(selfApplied.name, selfApplied.symbol, selfApplied.symbolResult, selfArgsType)),
				};
			}
			const isFunction = checkIsFunction(checkContext.result, functionExpression, ErrorCode.valueIsNotFunction, 'Expected a function to call.', errors);
			// Wie typeNotProven nur, wo ein Beweis verlangt ist. Ein rekursiver Aufruf sieht den eigenen Typ erst nach
			// dem Rumpf: bis dahin ist er Any, aber nicht unsicher.
			if (checkContext.requiresProof
				&& isUntyped(getTypeInfo(checkContext.result, functionExpression)!.type)
				&& !(functionExpression.type === 'reference'
					&& isSelfReference(functionExpression, functionExpression.name.name))) {
				errors.push({
					code: ErrorCode.callOfAny,
					message: 'Calling a value of type Any is unsafe: it is not known to be a function.',
					startRowIndex: functionExpression.startRowIndex,
					startColumnIndex: functionExpression.startColumnIndex,
					endRowIndex: functionExpression.endRowIndex,
					endColumnIndex: functionExpression.endColumnIndex,
				});
			}
			const functionType = getTypeInfo(checkContext.result, functionExpression)!.type;
			// Die Platzhalter in Parametern und Rückgabetyp gehören zu diesem Funktionstyp, nicht zu
			// einem Alias oder Parameter, der für ihn steht.
			const calledFunctionType = getCalledFunctionType(functionType);
			const paramsType = getParamsType(functionType);
			if (prefixArgument) {
				setInferredType(prefixArgument, typeContext, getExpectedElementType(paramsType, 0), checkContext);
			}
			const args = expression.arguments;
			if (!args) {
				return { type: builtinAny };
			}
			//#region erwartete Typen der Argumente
			// Jedes Argument erwartet seinen Parametertyp. Dafür werden die Argumente hier einzeln und
			// in Reihenfolge inferiert, die Argumentliste setzt sie danach nur noch zusammen.
			// Ein rekursiver Aufruf sieht den eigenen Typ erst nach dem Rumpf: Seine Parameternamen stehen
			// dann nur am Funktionsliteral.
			const parameterNames = getKnownParameterNames(paramsType)
				?? getSelfReferenceParameterNames(functionExpression);
			const binder = new ArgumentBinder(parameterNames, prefixArgument ? 1 : 0);
			/** Je Argument ohne Spread seine Position, undefined, wenn sie nicht feststeht */
			const argumentPositions = new Map<ParseArgument, number | undefined>();
			/** false: Ein Argument ist schon gemeldet, weil es keinem Parameter gehört. Was dadurch fehlt, wäre eine Folgemeldung. */
			let areArgumentsBound = true;
			// Der Empfänger roh wie die übrigen Argumente: Im Rumpf einer generischen Funktion ist der
			// Callback-Parameter dann TypeOf(a)/ElementType, nicht die Schranke.
			const prefixArgumentType = getTypeInfo(checkContext.result, prefixArgument)?.type;
			// Bei einer aufgerufenen Union von Funktionen wird pro Zweig erwartet und instanziiert,
			// die Ergebnisse fasst mergeExpectedArgumentTypes zusammen.
			const unionFunctionChoices = getUnionFunctionChoices(functionType);
			const getExpectedArgumentType = (
				getRawType: (paramsType: CompileTimeType) => CompileTimeType | undefined,
				getProvisionalArgsType: () => CompileTimeType,
				value: ParseValueExpression,
			): CompileTimeType | undefined => {
				const expectedTypes = (unionFunctionChoices ?? [calledFunctionType]).map(calledFunction => {
					const rawType = getRawType(unionFunctionChoices
						? getParamsType(calledFunction)
						: paramsType);
					return calledFunction && rawType && containsPlaceholder(rawType)
						? instantiateExpectedArgument(
							calledFunction, joinReceiver(prefixArgumentType, getProvisionalArgsType()), rawType, value)
						: rawType;
				});
				return unionFunctionChoices
					? mergeExpectedArgumentTypes(expectedTypes, value)
					: expectedTypes[0];
			};
			args.values.forEach((argument, index) => {
				const value = getArgumentValue(argument);
				if (argument.type === 'spread') {
					setInferredType(argument.value, typeContext, undefined, checkContext);
					binder.addSpread(argument, getKnownLength(getTypeInfo(checkContext.result, argument.value)!.type));
					return;
				}
				let position: number | undefined;
				if (argument.type === 'namedArgument') {
					const bound = binder.addNamed(argument);
					position = bound.position;
					// Was über die Funktion nicht bekannt ist, ist an ihr schon gemeldet.
					if (bound.problem
						&& (bound.problem !== 'unknownParameters' || isKnownFunction(functionType))) {
						errors.push(createArgumentNameError(argument, bound.problem, parameterNames, binder.argumentCount));
					}
					argumentPositions.set(argument, position);
					if (bound.problem && position === undefined) {
						areArgumentsBound = false;
						if (value) {
							setInferredType(value, typeContext, undefined, checkContext);
						}
						return;
					}
				}
				else {
					position = binder.addValue(argument);
					argumentPositions.set(argument, position);
				}
				if (!value) {
					return;
				}
				const expectedArgumentType = getExpectedArgumentType(
					calledParamsType => position === undefined
						? getExpectedElementTypeAfterSpread(calledParamsType, binder.openSpreadPosition!)
						: getExpectedElementType(calledParamsType, position),
					// Vorläufige Argumente: die vorherigen sind schon inferiert, dieses und die folgenden Any.
					() => createCompileTimeTupleType([
						...binder.getArguments().flatMap(otherArgument =>
							getProvisionalArgumentTypes(checkContext.result, otherArgument)),
						...args.values.slice(index + 1).map(() => builtinAny),
					]),
					value);
				setInferredType(value, typeContext, expectedArgumentType, checkContext);
			});
			if (hasArgumentNames(args)) {
				setPositionedArguments(checkContext.result, args, binder.getArguments());
				args.values.forEach(argument => {
					const parameter = checkContext.referenceIndex && argument.type === 'namedArgument'
						? getParameterOfArgument(checkContext.result, argument)
						: undefined;
					if (parameter) {
						checkContext.referenceIndex!.recordReference(parameter.symbol, parameter.filePath, toReferenceLocation((argument as ParseNamedArgument).name, checkContext.filePath));
					}
				});
			}
			//#endregion erwartete Typen der Argumente
			setInferredType(args, typeContext, undefined, checkContext);
			if (!isFunction) {
				// Die Argumente sind inferiert, ihre eigenen Fehler also gemeldet.
				// Alles weitere setzt eine Funktion voraus und wäre wirkungslos.
				return { type: builtinInvalid };
			}
			const argsType = getTypeInfo(checkContext.result, args)!.type;
			// Die Signaturen der Callback-Parameter werden gegen die konkreten Argumente
			// instanziiert, bevor geprüft wird: ein generischer Parametertyp darin
			// (TypeOf(values)/ElementType) bliebe sonst ein Platzhalter, und die Prüfung liefe als
			// unknown durch - die Kontravarianzprüfung des Callbacks liefe ins Leere.
			// Ab hier ist der Empfänger das erste Argument (wie bei Uniform Function Call Syntax).
			const callArgsType = joinReceiver(prefixArgumentType, argsType);
			const dereferencedParamsType = calledFunctionType
				? resolveAlias(dereferenceArgumentTypesNested(calledFunctionType, callArgsType, paramsType))
				: paramsType;
			areArgumentsBound = checkSpreadArgument(checkContext.result, args, errors) && areArgumentsBound;
			const argsAssignability = checkAssignability(callArgsType, dereferencedParamsType);
			const hasArgsError = !areArgumentsBound || argsAssignability.assignable === 'no';
			if (argsAssignability.assignable === 'no') {
				if (areArgumentsBound) {
					const position = (prefixArgument && findErrorPositionInChild(checkContext.result, prefixArgument))
						?? findInnermostErrorPosition(checkContext.result, args)
						?? expression;
					errors.push({
						code: ErrorCode.argumentTypeMismatch,
						message: `Argument type mismatch.\n${typeErrorToString(argsAssignability.error)}`,
						startRowIndex: position.startRowIndex,
						startColumnIndex: position.startColumnIndex,
						endRowIndex: position.endRowIndex,
						endColumnIndex: position.endColumnIndex,
					});
				}
			}
			else if (areArgumentsBound) {
				reportUnknown(argsAssignability, checkContext, 'Argument', callArgsType, dereferencedParamsType, expression);
			}
			checkDiscardedArguments(argumentPositions, paramsType, binder, errors);
			checkUnnamedLiterals(checkContext.result, expression, errors);
			// isEnvironment kennzeichnet nur Werte der core-lib. Ein unreines native eines Programms braucht keine Angabe.
			if (functionExpression.type === 'reference'
				&& functionExpression.name.name === 'native'
				&& checkContext.result !== coreLibCheckResult
				&& !isCoreLibPath(checkContext.filePath)
				&& expression.arguments
				&& getArgumentExpressions(checkContext.result, expression.arguments)[2]) {
				errors.push({
					code: ErrorCode.environmentMarkerOutsideCoreLib,
					message: `'isEnvironment' is only allowed in the core library.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			const testFunctionName = getTestFunctionName(expression);
			if (testFunctionName) {
				checkTestCall(expression, testFunctionName, checkContext.filePath, errors);
			}
			if (testFunctionName === 'testProperty'
				&& !hasArgsError) {
				checkPropertyCallback(expression, checkContext);
			}
			// Wie `test`: Name statt Symbol.
			if (functionExpression.type === 'reference'
				&& functionExpression.name.name === 'assert'
				&& !hasArgsError) {
				checkConstantAssert(checkContext.result, expression, callArgsType, checkContext.filePath, errors);
			}
			const returnType = getReturnTypeFromFunctionCall(expression, functionExpression, callArgsType, checkContext);
			// evaluate generic ReturnType
			const outermostFunctionTypeArg = getArgumentExpressions(checkContext.result, args)[0];
			// :> an der äußersten Signatur eines native-Aufrufs ist eine bedingte
			// Zusicherung (Purity folgt den übergebenen Funktionsargumenten), keine unbestimmte -
			// verschachtelte :> an Callback-Parametern derselben Signatur bleiben unknown.
			const isConditionallyPureSignature = functionExpression.type === 'reference'
				&& functionExpression.name.name === 'native'
				&& outermostFunctionTypeArg?.type === 'functionTypeLiteral'
				&& outermostFunctionTypeArg.arrow === 'unknown';
			const unadjustedReturnType = calledFunctionType
				? dereferenceArgumentTypesNested(calledFunctionType, callArgsType, returnType)
				: returnType;
			const boundReturnType = isConditionallyPureSignature
				? withConditionalPurity(unadjustedReturnType)
				: unadjustedReturnType;
			const dereferencedReturnType = calledFunctionType && isOpenCallee(functionType)
				? withArgumentReturnType(boundReturnType, functionType)
				: boundReturnType;
			// Für Hover und Signaturhilfe, erst gebildet, wenn sie gelesen wird.
			const resolvedFunctionType = resolveAlias(functionType);
			if (isFunctionType(resolvedFunctionType)) {
				setCalledFunctionType(checkContext.result, expression, () => createCallSiteSignature(
					resolvedFunctionType,
					calledFunctionType,
					paramsType,
					callArgsType,
					returnType,
					isConditionallyPureSignature));
			}
			const foldedType = tryFoldCall(
				functionExpression, functionType, callArgsType, hasArgsError);
			const closureReturnType = !foldedType && !hasArgsError
				? captureArguments(functionExpression, functionType, callArgsType, dereferencedReturnType)
				: undefined;
			return { type: foldedType ?? closureReturnType ?? dereferencedReturnType };
		}
		case 'functionLiteral': {
			const ownSymbols = expression.symbols;
			registerCompletedStreams(ownSymbols, expression.body);
			const functionScopes: NonEmptyArray<SymbolTable> = [...scopes, ownSymbols];
			const params = expression.params;
			// Der Funktionstyp entsteht erst nach dem Rumpf. Bis dahin zeigen Parameter und
			// parameterReference auf die Identität, die nur ParamsType trägt.
			const identity = createUnsealedFunctionIdentity(builtinEmpty);
			if (params.type === 'parameters') {
				setFunctionRefForParams(checkContext.result, params, identity, functionScopes);
			}
			// Die Params sagen die Verengung erst aus, sie sehen sie also noch nicht.
			const functionTypeContext: TypeContext = {
				scopes: functionScopes,
				narrowedTypes: narrowedTypes,
			};
			// Untypisierte Parameter bekommen ihren Typ aus dem erwarteten Funktionstyp.
			const expectedFunctionType = getExpectedFunctionType(getExpectedType(checkContext.result, expression));
			setInferredType(params, functionTypeContext, expectedFunctionType?.ParamsType, checkContext);
			const paramsTypeValue = getHeadParamsType(checkContext.result, params);
			checkParamsTypeIsCollection(checkContext.result, params, errors);
			checkTypeHeadPredicates(checkContext.result, params, errors);
			sealFunctionIdentity(identity, paramsTypeValue);
			//#region verengte Typen für branching
			let branchNarrowedTypes = narrowedTypes;
			const branching = expression.parent;
			if (branching?.type === 'branching') {
				// Fehlt der Rest (der branch wird außerhalb der Reihenfolge inferiert), verengt nur der Kopf.
				const coverage = checkContext.result.coverageBeforeBranch.get(expression.id!)
					?? createBranchCoverage(getTypeInfo(checkContext.result, branching.args)?.type);
				const head = getBranchHead(paramsTypeValue);
				getWrittenArguments(checkContext.result, branching.args)?.forEach((argument, argumentIndex) => {
					// Der Parameter an dieser Stelle ist das Argument, er bekommt im Rumpf denselben Typ:
					// seinen Kopf, geschnitten mit dem, was die Arme davor übrig lassen.
					const parameter = params.type === 'parameters'
						? params.singleFields[argumentIndex]
						: undefined;
					if (parameter
						&& parameter.name.name !== discardName) {
						const getParameterNarrowedType = createLazyType(() => {
							const argumentPath = getAccessPath(argument, functionScopes);
							const currentType = (argumentPath && getNarrowedType(narrowedTypes, argumentPath.symbol, argumentPath.keys))
								?? getTypeInfo(checkContext.result, argument)?.type
								?? builtinAny;
							return narrowArgumentType(coverage, head, argumentIndex, currentType);
						});
						branchNarrowedTypes = withNarrowedType(branchNarrowedTypes, findParameterSymbol(parameter, functionScopes), [], getParameterNarrowedType);
					}
					if (!mayNarrowAt(coverage, head, argumentIndex)) {
						return;
					}
					branchNarrowedTypes = withNarrowedCondition(
						checkContext.result,
						branchNarrowedTypes,
						argument,
						() => narrowArgumentType(coverage, head, argumentIndex, getTypeInfo(checkContext.result, argument)?.type ?? builtinBoolean),
						functionScopes);
					const path = getAccessPath(argument, functionScopes);
					if (!path) {
						return;
					}
					// branching.args wird in case 'branching' vor den branches inferiert
					const outerNarrowedTypes = branchNarrowedTypes;
					// verengen heißt schneiden, nicht ersetzen: sonst würde z.B. Any => ... verbreitern
					const getBranchNarrowedType = createLazyType(() => {
						const currentType = getNarrowedType(outerNarrowedTypes, path.symbol, path.keys)
							?? getTypeInfo(checkContext.result, argument)?.type
							?? builtinAny;
						return narrowArgumentType(coverage, head, argumentIndex, currentType);
					});
					branchNarrowedTypes = withNarrowedPath(checkContext.result, branchNarrowedTypes, argument, getBranchNarrowedType, functionScopes);
				});
			}
			//#endregion verengte Typen für branching
			const branchTypeContext: TypeContext = {
				scopes: functionScopes,
				narrowedTypes: branchNarrowedTypes,
			};
			// Der deklarierte Rückgabetyp vor dem Rumpf: er legt fest, was der Rumpf liefern muss.
			// Er darf die Parameter nennen (TypeOf(a)), die sind hier schon inferiert.
			const declaredReturnType = expression.returnType;
			if (declaredReturnType) {
				setInferredType(declaredReturnType, branchTypeContext, undefined, checkContext);
				setDeclaredSignatureOfDefinition(expression, scopes, paramsTypeValue, identity, checkContext.result);
			}
			// Der letzte Ausdruck ist der Rückgabewert: er erwartet den deklarierten Rückgabetyp, sonst
			// den des erwarteten Funktionstyps, sonst als branch, was das branching erwartet. Ein branch
			// bekommt keinen erwarteten Funktionstyp, seine Parameter kommen aus den Argumenten.
			const expectedReturnType = getTypeInfo(checkContext.result, declaredReturnType)
				? readAsType(getTypeInfo(checkContext.result, declaredReturnType)!.type)
				: expectedFunctionType?.ReturnType
				?? (branching?.type === 'branching'
					? getExpectedType(checkContext.result, branching)
					: undefined);
			const lastBodyExpression = last(expression.body);
			expression.body.forEach(bodyExpression => {
				const expectedBodyType = bodyExpression === lastBodyExpression
					? expectedReturnType
					: undefined;
				setInferredType(bodyExpression, branchTypeContext, expectedBodyType, checkContext);
			});
			let purity: CompileTimeFunctionType['purity'] = expression.arrow ?? 'unknown';
			//#region Purity-Inferenz (docs/pure-inference-umsetzung.md Schritt 3)
			// E6: der Dummy-Rumpf importierter TS-Funktionen ist keine Aussage über das JS dahinter -
			// für sie gilt der Pfeil, den der typescript-parser aus dem JSDoc ableitet. @pure heißt
			// dort nur "ruft nichts Unreines außer den übergebenen Funktionen auf".
			if (isTypeScriptFile(filePath)) {
				if (expression.arrow === 'pure'
					&& !canNotHoldFunction(paramsTypeValue)) {
					purity = 'pureIfArgsPure';
				}
			}
			else {
				const bodyPurity = inferBodyPurity(checkContext.result, expression.body, identity);
				// Ein Rumpf, der nur deshalb unentscheidbar ist, weil er eigene funktionswertige
				// Parameter aufruft, ist nicht grundsätzlich unentscheidbar, sondern bedingt rein.
				const conditionallyPure = bodyPurity.purity === 'unknown' && bodyPurity.unknownOnlyFromOwnParameterCalls;
				switch (expression.arrow) {
					case undefined:
					case 'unknown':
						purity = conditionallyPure ? 'pureIfArgsPure' : bodyPurity.purity;
						break;
					case 'impure':
						break;
					case 'pure':
						if (conditionallyPure) {
							// Still herabgesetzt, keine Diagnose: das Ergebnis ist strikt
							// präziser als die geschriebene Zusicherung und erhält das bisherige
							// konservative Verhalten an der Aufrufstelle.
							purity = 'pureIfArgsPure';
						}
						else if (bodyPurity.purity === 'impure') {
							purity = 'impure';
							// expression.returnType ist gesetzt: ein Pfeil bedingt einen Rückgabetyp
							// (functionTypeBodyParser), siehe "Geprüfte Voraussetzungen".
							const declaredReturnType = expression.returnType!;
							const impureExpression = bodyPurity.impureExpression ?? expression;
							errors.push({
								code: ErrorCode.purityMismatch,
								message: 'Purity mismatch.\nThe function is declared pure, but this call is not.',
								startRowIndex: impureExpression.startRowIndex,
								startColumnIndex: impureExpression.startColumnIndex,
								endRowIndex: impureExpression.endRowIndex,
								endColumnIndex: impureExpression.endColumnIndex,
								relatedInformation: {
									message: 'Declared as pure here.',
									startRowIndex: declaredReturnType.startRowIndex,
									startColumnIndex: declaredReturnType.startColumnIndex,
									endRowIndex: declaredReturnType.endRowIndex,
									endColumnIndex: declaredReturnType.endColumnIndex,
								},
							});
						}
						break;
				}
			}
			//#endregion Purity-Inferenz
			// Ein leerer body ist ungültig, nicht leer (Empty). Invalid als Ergebnis, damit sich der
			// Fehler nicht kaskadierend fortsetzt - beim Tippen ist der Zustand der Normalfall.
			const inferredReturnType: CompileTimeType = getTypeInfo(checkContext.result, last(expression.body))?.type ?? builtinInvalid;
			// Ein deklarierter Rückgabetyp ist der Typ jedes Aufrufs, der Rumpf wird nur dagegen
			// geprüft: Der Aufrufer liest die Signatur, nicht den Rumpf. Ohne Deklaration gilt der
			// Rumpftyp, ohne Längen-Terme: Sie bezeichnen Werte dieses einen Aufrufs
			// (docs/backlog/laengen-terme.md). Nicht bei einem Zweig: Er läuft im Aufruf der
			// umgebenden Funktion, ihre Terme gelten in ihm weiter (Early Exit mit hasField auf einem
			// Parameter). Verlassen sie die Funktion, entfernt sie deren eigener Rückgabetyp.
			let returnType = expression.parent?.type === 'branching'
				? inferredReturnType
				: eraseValueTerms(inferredReturnType);
			if (declaredReturnType) {
				// Roh: Ein Platzhalter (z.B. TypeOf(values)/ElementType) wird je Aufruf aufgelöst,
				// nicht hier mit dem an der Deklaration sichtbaren Parametertyp fest verdrahtet.
				const rawDeclaredReturnType = readAsType(getTypeInfo(checkContext.result, declaredReturnType)!.type);
				// Rigid: Der Rumpf muss für jeden Aufrufer passen, ein offener Rückgabetyp steht für das
				// Argument, nicht für seine Schranke.
				const returnAssignability = getReturnAssignability(checkContext.result, last(expression.body), inferredReturnType, rawDeclaredReturnType);
				reportUnknown(returnAssignability, checkContext, 'Return', inferredReturnType, rawDeclaredReturnType, last(expression.body) ?? expression);
				if (returnAssignability.assignable === 'no') {
					// Markiert wird nur der zurückgegebene Ausdruck (last(body)), nicht die
					// ganze Funktion - sonst ummantelt die mehrzeilige Klammerung (formatErrors)
					// den kompletten Funktionsrumpf statt der tatsächlich betroffenen Stelle.
					const returnedExpression = last(expression.body) ?? expression;
					errors.push({
						code: ErrorCode.returnTypeMismatch,
						message: `Return type mismatch.\n${typeErrorToString(returnAssignability.error)}`,
						startRowIndex: returnedExpression.startRowIndex,
						startColumnIndex: returnedExpression.startColumnIndex,
						endRowIndex: returnedExpression.endRowIndex,
						endColumnIndex: returnedExpression.endColumnIndex,
						// Verweist auf die Deklaration, damit sichtbar wird, WARUM der Zieltyp
						// gilt - besonders bei langen Funktionsrümpfen, wo die Signatur beim
						// Lesen der Rückgabe längst nicht mehr im Bild ist.
						relatedInformation: {
							message: `Declared as ${typeToString(rawDeclaredReturnType, 0, 1)} here.`,
							startRowIndex: declaredReturnType.startRowIndex,
							startColumnIndex: declaredReturnType.startColumnIndex,
							endRowIndex: declaredReturnType.endRowIndex,
							endColumnIndex: declaredReturnType.endColumnIndex,
						},
					});
				}
				// Auch bei einem Fehler: Er gehört an die Rückgabe, nicht zusätzlich an jeden Aufrufer.
				returnType = rawDeclaredReturnType;
			}
			//#region Faltbarkeit
			// Ein Funktionsliteral ist faltbar, wenn sein Rumpf kein native-
			// Literal enthält (containsNativeLiteral, die Sicherheitsgrenze) und es nicht aus einer
			// .ts/.js-Datei stammt (deren Rumpf ist ein Emitter-Artefakt, keine Aussage über das
			// tatsächliche JS dahinter). Beides wird hier beim Prüfen des Literals berechnet, nicht
			// erst beim Falten: eine Aufrufstelle in einer anderen Datei kennt filePath nicht mehr.
			// Die dritte Bedingung - jede freie Referenz des Rumpfs lässt sich auflösen - hängt von
			// der Umgebung an der jeweiligen Aufrufstelle ab und wird deshalb nicht hier, sondern
			// im Auswerter geprüft (constant-folding.ts, buildEnvironment).
			// Mit einem Fehler darin liefe Code, dessen Annahmen nicht gelten: Er lieferte Werte, die der
			// Rückgabetyp ausschließt, oder hinge (Division durch 0). Darum steht das hinter allen
			// Prüfungen des Literals.
			// Ein leerer Rumpf ist ungültig und wertet zu Empty aus: gefaltet verdeckte das den Fehler.
			const foldable = !isTypeScriptFile(filePath)
				&& expression.body.length > 0
				&& !expression.body.some(containsNativeLiteral)
				&& !hasErrorInside(errors, expression);
			//#endregion Faltbarkeit
			const functionType = createClosedFunctionType(identity, paramsTypeValue, returnType, purity, {
				literal: expression,
				literalResult: checkContext.result,
				foldable: foldable,
				predicate: getPredicateFacts(checkContext.result, expression, returnType),
			});
			return { type: functionType };
		}
		case 'functionTypeLiteral': {
			const functionScopes: NonEmptyArray<SymbolTable> = [...scopes, expression.symbols];
			const params = expression.params;
			const identity = createUnsealedFunctionIdentity(builtinEmpty);
			if (params.type === 'parameters') {
				setFunctionRefForParams(checkContext.result, params, identity, functionScopes);
			}
			const functionTypeContext: TypeContext = {
				scopes: functionScopes,
				narrowedTypes: narrowedTypes,
			};
			setInferredType(params, functionTypeContext, undefined, checkContext);
			const paramsType = getHeadParamsType(checkContext.result, params);
			sealFunctionIdentity(identity, paramsType);
			checkParamsTypeIsCollection(checkContext.result, params, errors);
			// TODO check returnType muss pure sein
			setInferredType(expression.returnType, functionTypeContext, undefined, checkContext);
			const inferredReturnType = getTypeInfo(checkContext.result, expression.returnType)!.type;
			const functionType = createClosedFunctionType(
				identity,
				paramsType,
				readAsType(inferredReturnType),
				expression.arrow ?? 'unknown',
				{ contract: getPredicateContract(checkContext.result, expression) },
			);
			const rawType = createCompileTimeTypeOfType(functionType);
			return { type: rawType };
		}
		case 'integer': {
			const rawType = createIntegerLiteral(expression.value);
			return { type: rawType };
		}
		case 'list': {
			// Ein Spread verschiebt alle folgenden Positionen unbekannt weit.
			let firstSpreadIndex: number | undefined;
			expression.values.forEach((element, index) => {
				if (element.type === 'spread') {
					firstSpreadIndex ??= index;
					setInferredType(element.value, typeContext, undefined, checkContext);
					return;
				}
				const expectedElementType = firstSpreadIndex === undefined
					? getExpectedElementType(getExpectedType(checkContext.result, expression), index)
					: getExpectedElementTypeAfterSpread(getExpectedType(checkContext.result, expression), firstSpreadIndex);
				setInferredType(element, typeContext, expectedElementType, checkContext);
			});

			if (firstSpreadIndex === undefined) {
				return { type: createCompileTimeTupleType(expression.values.map(element => getTypeInfo(checkContext.result, element)!.type)) };
			}
			const areSpreadsValid = expression.values
				.map(element => element.type !== 'spread' || checkSpreadSource(element.value, 'List', checkContext))
				.every(isValid => isValid);
			// Bleibt eine Quelle bis zum Aufruf offen (z.B. ein eigener Parameter), bleibt es die Aneinanderreihung
			// ebenso, statt auf den deklarierten Parametertyp zurückzufallen.
			return {
				type: areSpreadsValid
					? concatFromTypes(expression.values.map(element => element.type === 'spread'
						? getTypeInfo(checkContext.result, element.value)!.type
						: createCompileTimeTupleType([getTypeInfo(checkContext.result, element)!.type])))
					: builtinInvalid,
			};
		}
		case 'access': {
			const source = expression.source;
			setInferredType(source, typeContext, undefined, checkContext);
			const nestedKey = expression.key;
			if (!nestedKey) {
				return { type: builtinInvalid };
			}
			// Vor der Verengung, die weiter unten früh zurückkehrt: der Feldzugriff ist unabhängig
			// vom verengten Ergebnis eine Referenz auf die Felddeklaration.
			if (referenceIndex && nestedKey.type !== 'index') {
				recordFieldReference(nestedKey, getTypeInfo(checkContext.result, source)?.type, referenceIndex, filePath);
			}
			if (narrowedTypes) {
				const path = getAccessPath(expression, scopes);
				// Ein Eintrag für die Quelle steckt schon in ihrem Typ. Der Zugriff darauf wird unten wie jeder
				// andere geprüft, sonst bliebe ein fehlendes Feld ohne Meldung.
				const narrowedType = path && getExactlyNarrowedType(narrowedTypes, path.symbol, path.keys);
				if (narrowedType) {
					return { type: narrowedType };
				}
			}
			switch (nestedKey.type) {
				case 'index': {
					// Ein ungültiger Index kann nichts dereferenzieren. Der Parser hat ihn schon
					// gemeldet, hier also gar nicht erst nachsehen.
					if (nestedKey.name < 1) {
						return { type: builtinInvalid };
					}
					const rawSourceType = getTypeInfo(checkContext.result, source)!.type;
					const dereferencedType = dereferenceKeyFromRawSource(nestedKey.name, rawSourceType)?.type;
					if (isReadFromUntyped(dereferencedType, rawSourceType, checkContext)) {
						reportAccessOfAny(`Reading index ${nestedKey.name} of a value of type Any is unsafe: it is not known to be a List. Branch on its type first, for example with [List(Any)].`, nestedKey, errors);
						return { type: builtinInvalid };
					}
					// Wie bei einem Feld: Ein aufgeschobener Zugriff auf einen Parameter verschleiert eine Position,
					// die es nach dessen Typ nachweislich nicht gibt.
					if (!dereferencedType
						|| awaitsCallSite(dereferencedType)) {
						// Zwei verschiedene Aussagen: die Art passt nicht zur Quelle (beweisbar
						// falsch, unabhängig von der Länge) oder der Index liegt daneben (nur
						// beweisbar, wenn die Länge feststeht).
						const absence = getIndexAbsence(rawSourceType, nestedKey.name);
						if (absence) {
							const baseMessage = `Failed to dereference index ${nestedKey.name} in type ${upperBoundToString(rawSourceType, 0, 0)}`;
							errors.push({
								code: ErrorCode.dereferenceFailed,
								message: absence === 'number'
									? `${baseMessage}. An index needs a List. Use divide to divide numbers.`
									: absence === 'notList'
										? `${baseMessage}. An index needs a List.`
										: baseMessage,
								startRowIndex: nestedKey.startRowIndex,
								startColumnIndex: nestedKey.startColumnIndex,
								endRowIndex: nestedKey.endRowIndex,
								endColumnIndex: nestedKey.endColumnIndex,
							});
							// Invalid als Ergebnis, damit sich der Fehler nicht kaskadierend fortsetzt
							return { type: builtinInvalid };
						}
						if (!dereferencedType) {
							// Weder roh noch aufgelöst entscheidbar: abwarten.
							return { type: builtinAny };
						}
					}
					return { type: dereferencedType };
				}
				case 'name':
				case 'text': {
					const fieldName = getCheckedEscapableName(nestedKey);
					if (fieldName === undefined) {
						return { type: builtinAny };
					}
					// Gespeichert wird der Zugriff auf den rohen Typ.
					const rawSourceType = getTypeInfo(checkContext.result, source)!.type;
					const dereferencedType = dereferenceKeyFromRawSource(fieldName, rawSourceType)?.type;
					if (isReadFromUntyped(dereferencedType, rawSourceType, checkContext)) {
						reportAccessOfAny(`Reading field '${fieldName}' of a value of type Any is unsafe: it is not known to be a Dictionary. Branch on its type first, for example with [Dictionary(Any)].`, nestedKey, errors);
						return { type: builtinInvalid };
					}
					// Ein Zugriff über einen offenen Verweis liefert immer einen aufgeschobenen Knoten, nie
					// undefined. Das ist richtig, solange das Feld da sein kann, würde ein nachweislich
					// fehlendes Feld aber verschleiern (die Quelle ist ein Parameter mit vollständig
					// bekanntem Typ). Gemeldet wird nur, was nachweislich fehlt, sonst würde aus „weiß ich
					// nicht“ ein „gibt es nicht“.
					if (!dereferencedType
						|| awaitsCallSite(dereferencedType)) {
						const absence = getFieldAbsence(rawSourceType, fieldName);
						if (absence) {
							const baseMessage = `Failed to dereference field '${fieldName}' in type ${upperBoundToString(rawSourceType, 0, 0)}`;
							errors.push({
								code: ErrorCode.dereferenceFailed,
								message: absence === 'notDictionary'
									? `${baseMessage}. A field name needs a Dictionary.`
									: absence === 'typeProperty'
										? `${baseMessage}. ${fieldName} is a property of the type: TypeOf(…)/${fieldName}.`
										: baseMessage,
								startRowIndex: nestedKey.startRowIndex,
								startColumnIndex: nestedKey.startColumnIndex,
								endRowIndex: nestedKey.endRowIndex,
								endColumnIndex: nestedKey.endColumnIndex,
							});
							// Invalid als Ergebnis, damit sich der Fehler nicht kaskadierend fortsetzt
							return { type: builtinInvalid };
						}
						if (!dereferencedType) {
							// Weder roh noch aufgelöst entscheidbar: abwarten.
							return { type: builtinAny };
						}
					}
					return { type: dereferencedType };
				}
				default: {
					const assertNever: never = nestedKey;
					throw new Error(`Unexpected nestedKey.type ${(assertNever as TypedExpression).type}`);
				}
			}
		}
		case 'object': {
			expression.values.forEach(element => {
				setInferredType(element.value, typeContext, undefined, checkContext);
			});
			// Nur Spreads (siehe ParseUnknownObjectLiteral): Die Quellen sind entweder Listen oder Dictionaries, die
			// erste entscheidet.
			const isDictionary = expression.values.some(element =>
				subtypeRelation(getTypeInfo(checkContext.result, element.value)!.type, spreadTargets.List) === 'no'
				&& subtypeRelation(getTypeInfo(checkContext.result, element.value)!.type, spreadTargets.Dictionary) !== 'no');
			const areSpreadsValid = expression.values
				.map(element => checkSpreadSource(element.value, isDictionary ? 'Dictionary' : 'List', checkContext))
				.every(isValid => isValid);
			return {
				type: areSpreadsValid
					? concatFromTypes(expression.values.map(element => getTypeInfo(checkContext.result, element.value)!.type))
					: builtinInvalid,
			};
		}
		case 'parameter': {
			const typeGuard = expression.typeGuard;
			if (typeGuard) {
				setInferredType(typeGuard, typeContext, undefined, checkContext);
				checkTypeGuardIsType(checkContext.result, typeGuard, errors);
			}
			if (expression.name.name !== discardName) {
				checkNameDefinedInUpperScope(expression, scopes, checkContext, expression.name.name);
			}
			const typeGuardType = getTypeInfo(checkContext.result, typeGuard)?.type;
			// Ein hingeschriebener TypeGuard gilt, auch wenn der Aufrufkontext etwas anderes
			// zusichert - sonst wäre er stillschweigend wirkungslos und die Kontravarianzprüfung
			// vergliche den erwarteten Typ mit sich selbst. Der Kontext füllt nur untypisierte
			// Parameter (`values.map((item) => ...)`). Die Fallunterscheidung muss am TypeGuard
			// selbst hängen, nicht an readAsType: readAsType(undefined) liefert Any, nicht undefined.
			const inferredType = typeGuardType
				? readValueAsType(typeGuardType)
				: getExpectedType(checkContext.result, expression) ?? builtinAny;
			// TODO check array type bei spread
			const typeInfo: TypeInfo = { type: inferredType };
			if (expression.name.name === discardName) {
				return typeInfo;
			}
			const parameterSymbol = findParameterSymbol(expression, scopes);
			setSymbolTypeInfo(checkContext.result, parameterSymbol, typeInfo);
			checkNamingCase(expression.name, inferredType, errors);
			checkStreamSuffix(expression.name.name, expression.name, inferredType, checkContext);
			return typeInfo;
		}
		case 'parameters': {
			expression.singleFields.forEach((field, index) => {
				const expectedParameterType = getExpectedElementType(getExpectedType(checkContext.result, expression), index);
				setInferredType(field, typeContext, expectedParameterType, checkContext);
				publishParamsTypeSoFar(checkContext.result, expression.singleFields, index, scopes);
			});
			const rest = expression.rest;
			if (rest) {
				setInferredType(rest, typeContext, undefined, checkContext);
				// TODO check rest type is list type
			}
			const rawType = createParametersType(
				getNamedParameters(checkContext.result, expression.singleFields),
				rest && {
					name: rest.name.name,
					type: getTypeInfo(checkContext.result, rest)?.type
				},
			);
			return { type: rawType };
		}
		case 'reference': {
			const name = expression.name.name;
			if (name === discardName) {
				errors.push({
					code: ErrorCode.discardRead,
					message: `'${discardName}' discards a value and can not be read.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
				return { type: builtinInvalid };
			}
			const {
				found,
				foundSymbol,
				type,
				isBuiltIn,
			} = dereferenceType(checkContext.result, expression, scopes);
			// Name statt Symbol wie bei den übrigen Builtins: `test` und `assert` zu überschatten ist JUL3203.
			if (name === 'import'
				&& isBuiltIn) {
				checkImportPosition(expression, errors);
			}
			// Eine .ts-Datei bekommt native vom Parser als Platzhalter für ihre Rümpfe.
			if (name === 'native'
				&& isBuiltIn
				&& extname(checkContext.filePath) === Extension.jul
				&& !isCalledByNativeDefinition(expression)) {
				errors.push({
					code: ErrorCode.unsupportedNativePosition,
					message: `'native' is only supported as the direct value of a top-level definition.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			const environmentAccess = foundSymbol
				&& (isBuiltIn ? coreLibCheckResult! : checkContext.result).environmentSymbols.get(foundSymbol);
			if (environmentAccess) {
				const use = findEnvironmentUse(expression, environmentAccess);
				if (use) {
					checkEntryOnlyUse(checkContext.result, use.expression, use.name, checkContext.filePath, errors);
				}
			}
			const notCalledCode = directCallOnlyBuiltins.get(name);
			if (notCalledCode !== undefined
				&& isBuiltIn
				&& !isCalledFunction(expression)) {
				errors.push({
					code: notCalledCode,
					message: `'${name}' can only be called directly.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			if (isBuiltIn
				&& checkerOnlyTypeFunctions.has(name)
				&& !isInErasedType(expression)) {
				errors.push({
					code: ErrorCode.typeFunctionEvaluated,
					message: `'${name}' is computed by the checker only. It is allowed in a return type and in the type of a definition.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			if (!found) {
				errors.push({
					code: ErrorCode.notDefined,
					message: `'${name}' is not defined.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			// wenn kein foundSymbol: symbol ist in core-lib definiert, dann ist alles erlaubt
			const isUsedBeforeDefined = !!foundSymbol
				&& !isBuiltIn
				&& isBeforeDefinition(expression, foundSymbol);
			if (isUsedBeforeDefined) {
				errors.push({
					code: ErrorCode.usedBeforeDefined,
					message: `'${name}' is used before it is defined.`,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			if (foundSymbol
				&& !isBuiltIn
				&& getSymbolUse(checkContext.result, foundSymbol) !== 'used'
				&& !isInside(expression, foundSymbol.definition)) {
				markSymbolUsed(checkContext.result, foundSymbol, isInsideAssertArgument(expression));
			}
			if (referenceIndex && foundSymbol && !isBuiltIn) {
				const canonical = resolveCanonicalSymbol(foundSymbol, filePath, parsedDocuments);
				referenceIndex.recordReference(canonical.symbol, canonical.filePath, {
					filePath,
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			}
			// Gemeldet ist schon, mit dem Typ darf nicht weitergerechnet werden: Die Schranke eines Parameters,
			// der in seinem eigenen Typ steht, hinge an sich selbst.
			if (isUsedBeforeDefined) {
				return { type: builtinInvalid };
			}
			const foundPath = foundSymbol && narrowedTypes && getSymbolAccessPath(foundSymbol, scopes);
			const narrowedType = foundPath && getNarrowedType(narrowedTypes, foundPath.symbol, foundPath.keys);
			return { type: narrowedType ?? type };
		}
		case 'text': {
			if (expression.language === 'regex') {
				return { type: inferRegexLiteralType(expression, typeContext, checkContext) };
			}
			// TODO string template type?
			if (expression.values.every((part): part is TextToken => part.type === 'textToken')) {
				// string literal type
				// TODO sollte hier überhaupt mehrelementiger string möglich sein?
				const rawType = createTextLiteral(
					expression.values.map(part => part.value).join(''));
				return { type: rawType };
			}
			expression.values.forEach(part => {
				if (part.type !== 'textToken') {
					setInferredType(part, typeContext, undefined, checkContext);
				}
			});
			return { type: builtinText };
		}
		default: {
			const assertNever: never = expression;
			throw new Error(`Unexpected valueExpression.type: ${(assertNever as TypedExpression).type}`);
		}
	}
}

/**
 * Ein `regex§`-Literal ist ein Regex mit den Gruppen seines Patterns. Interpolierbar ist nur ein
 * Regex. Mit einem interpolierten allgemeinen Regex sind die Gruppen unbekannt, und erst die Laufzeit
 * stellt doppelte Namen fest: Or(Regex Error). Ein ungültiges Pattern ist gemeldet und ergibt den
 * allgemeinen Regex, damit an den Aufrufstellen keine Folgefehler entstehen.
 */
function inferRegexLiteralType(
	expression: ParseTextLiteral,
	typeContext: TypeContext,
	checkContext: CheckContext,
): CompileTimeType {
	const errors = checkContext.file.errors;
	const parts: RegexPart[] = [];
	const interpolations: ParseValueExpression[] = [];
	expression.values.forEach(part => {
		if (part.type === 'textToken') {
			const previous = parts.at(-1);
			if (typeof previous === 'string') {
				parts[parts.length - 1] = previous + part.value;
			}
			else {
				parts.push(part.value);
			}
			return;
		}
		setInferredType(part, typeContext, undefined, checkContext);
		const partType = getTypeInfo(checkContext.result, part)!.type;
		interpolations.push(part);
		if (checkAssignability(partType, builtinRegex).assignable !== 'yes') {
			errors.push({
				code: ErrorCode.regexInterpolationNotRegex,
				message: `Only a Regex can be interpolated in a regex literal, got ${typeToString(partType, 0, 0)}. Use escapeRegex for a Text.`,
				startRowIndex: part.startRowIndex,
				startColumnIndex: part.startColumnIndex,
				endRowIndex: part.endRowIndex,
				endColumnIndex: part.endColumnIndex,
			});
			// Ohne Gruppen weiter, das Literal bleibt sonst bis auf diese Stelle prüfbar.
			parts.push({ groups: [] });
			return;
		}
		parts.push({ groups: getRegexGroups(partType) });
	});
	const analysis = analyzeRegex(parts);
	const reportAtLiteral = (code: ErrorCode, message: string) => {
		errors.push({
			code: code,
			message: message,
			startRowIndex: expression.startRowIndex,
			startColumnIndex: expression.startColumnIndex,
			endRowIndex: expression.endRowIndex,
			endColumnIndex: expression.endColumnIndex,
		});
	};
	analysis.invalidInterpolations.forEach(invalid => {
		const part = interpolations[invalid.index]!;
		errors.push({
			code: ErrorCode.invalidRegexInterpolationPosition,
			message: `A pattern can not be interpolated ${regexPositionDescriptions[invalid.reason]}.`,
			startRowIndex: part.startRowIndex,
			startColumnIndex: part.startColumnIndex,
			endRowIndex: part.endRowIndex,
			endColumnIndex: part.endColumnIndex,
		});
	});
	analysis.duplicateNames.forEach(name => {
		reportAtLiteral(ErrorCode.duplicateRegexGroupName, `Duplicate group name ${name}.`);
	});
	if (analysis.syntaxError !== undefined) {
		reportAtLiteral(ErrorCode.invalidRegex, analysis.syntaxError);
		return builtinRegex;
	}
	return analysis.isDynamic
		? createNormalizedUnionType([builtinRegex, builtinError])
		: createRegexType(analysis.groups);
}

const regexPositionDescriptions: { [Reason in InvalidInterpolationReason]: string; } = {
	escape: 'after \\',
	characterClass: 'in a character class',
	quantifier: 'in a quantifier',
	groupHead: 'in a group head',
};

function isTypeCombinatorCall(functionCall: ParseFunctionCall): boolean {
	const functionExpression = functionCall.functionExpression;
	return functionExpression?.type === 'reference'
		&& typeCombinatorNames.includes(functionExpression.name.name);
}

/**
 * Die Selbstreferenz einer Definition, die durch keinen datentragenden Konstruktor läuft.
 * Eine solche Gleichung (Bad = Or(Integer Bad)) hat keine eindeutige Lösung - sie wird von jeder
 * Obermenge von Integer erfüllt - und beim Prüfen eines Werts wird nichts kleiner. Genau daran
 * würde auch die Auflösung nicht terminieren.
 * Konservativ: was hier nicht als Kombinator erkannt wird, gilt als produktiv und wird nicht
 * gemeldet. Eine Falschmeldung wäre teurer als eine ausgelassene.
 */
function findUnproductiveSelfReferenceInDefinition(
	value: ParseValueExpression,
	definitionName: string,
): ParseReference | undefined {
	if (value.type === 'functionLiteral') {
		// Eine Typfunktion, die sich ohne Datenebene selbst aufruft (Loop = (T: Type) => Loop(T)),
		// liefe beim Auflösen und beim Prüfen zur Laufzeit ebenso endlos. Maßgeblich ist, was sie
		// liefert, also der letzte Ausdruck des Rumpfs.
		const result = last(value.body);
		return isTypeName(definitionName) && result
			? findUnproductiveSelfReference(result, definitionName, true)
			: undefined;
	}
	return findUnproductiveSelfReference(value, definitionName, false);
}

function findUnproductiveSelfReference(
	expression: PositionedExpression,
	definitionName: string,
	/**
	 * Im Rumpf einer Typfunktion steht ihr Aufruf für den Typ selbst. Außerhalb nicht: dort ruft
	 * sich etwa native = native(...) auf, ohne einen Typ zu beschreiben.
	 */
	isTypeFunctionBody: boolean,
): ParseReference | undefined {
	switch (expression.type) {
		case 'reference':
			return expression.name.name === definitionName
				? expression
				: undefined;
		case 'dictionary':
		case 'dictionaryType':
		case 'list':
		case 'object':
		case 'functionLiteral':
		case 'functionTypeLiteral':
			return undefined;
		case 'functionCall': {
			const functionExpression = expression.functionExpression;
			if (isTypeFunctionBody
				&& functionExpression?.type === 'reference'
				&& functionExpression.name.name === definitionName) {
				return functionExpression;
			}
			if (!isTypeCombinatorCall(expression)) {
				return undefined;
			}
			// Nur in die Argumente absteigen: die Argumentliste fügt keine Datenebene hinzu.
			const args = expression.arguments;
			return args
				&& forEachChild(args, child =>
					findUnproductiveSelfReference(child, definitionName, isTypeFunctionBody));
		}
		default:
			return forEachChild(expression, child =>
				findUnproductiveSelfReference(child, definitionName, isTypeFunctionBody));
	}
}

//#region get Type from FunctionCall

/**
 * Warnung ineffectiveNot für jedes Not(X) in And(…), dessen X keinen Wert mit den übrigen Choices
 * gemeinsam hat: Das Not nimmt dann nichts heraus (And(Float Not(0.5)), 0.5 ist eine Fraction).
 * Nicht beurteilt wird, was erst am Aufrufort feststeht, und ein And aus lauter Not-Choices.
 */
function reportIneffectiveNots(
	checkResult: CheckResult,
	functionCall: ParseFunctionCall,
	choiceTypes: CompileTimeType[],
	errors: CompilerError[],
): void {
	if (choiceTypes.some(choiceType => awaitsCallSite(choiceType))) {
		return;
	}
	const argumentExpressions = getWrittenArgumentExpressions(checkResult, functionCall);
	choiceTypes.forEach((choiceType, index) => {
		const resolved = resolveAlias(choiceType);
		if (resolved.julType !== 'not') {
			return;
		}
		const otherTypes = choiceTypes.filter((_otherType, otherIndex) => otherIndex !== index);
		if (!otherTypes.some(otherType => resolveAlias(otherType).julType !== 'not')) {
			return;
		}
		const overlap = createNormalizedIntersectionType([...otherTypes, resolved.SourceType]);
		if (resolveAlias(overlap).julType !== 'never') {
			return;
		}
		const position: Positioned = argumentExpressions?.[index] ?? functionCall;
		errors.push({
			code: ErrorCode.ineffectiveNot,
			message: `Not excludes nothing: ${typeToString(resolved.SourceType, 0, 1)} has no value in common with the other types of And.`,
			startRowIndex: position.startRowIndex,
			startColumnIndex: position.startColumnIndex,
			endRowIndex: position.endRowIndex,
			endColumnIndex: position.endColumnIndex,
		});
	});
}

/** Die Argumente eines Aufrufs in Reihenfolge (Empfänger zuerst), undefined bei Spread oder übersprungenem Parameter. */
function getWrittenArgumentExpressions(checkResult: CheckResult, functionCall: ParseFunctionCall): Positioned[] | undefined {
	const values = getWrittenArguments(checkResult, functionCall.arguments);
	if (!values) {
		return undefined;
	}
	return functionCall.prefixArgument
		? [functionCall.prefixArgument, ...values]
		: values;
}

function getReturnTypeFromFunctionCall(
	functionCall: ParseFunctionCall,
	functionExpression: SimpleExpression,
	callArgsType: CompileTimeType,
	checkContext: CheckContext,
): CompileTimeType {
	const { documents: parsedDocuments } = checkContext;
	const errors = checkContext.file.errors;
	// TODO statt functionname functionref value/inferred type prüfen?
	if (functionExpression.type === 'reference') {
		const functionName = functionExpression.name.name;
		if (invalidAbsorbingTypeFunctionNames.includes(functionName)) {
			const argTypes = getAllArgTypes(callArgsType);
			// Der Wert von WithElementAt ist ein Element, kein Operand des Containers: ein Fehler dort
			// macht den Container nicht ungültig.
			const operandTypes = functionName === 'WithElementAt'
				? argTypes?.slice(0, 2)
				: argTypes;
			if (operandTypes?.some(argType => resolveAlias(readAsType(argType)).julType === 'invalid')) {
				return createCompileTimeTypeOfType(builtinInvalid);
			}
		}
		switch (functionName) {
			case 'import': {
				// Schon gemeldet, siehe checkImportPosition.
				if (!isTopLevelImport(functionCall)) {
					return builtinInvalid;
				}
				// Einen Fehler im Pfad hat der Parser schon gemeldet (getImports).
				const { path, error } = getPathFromImport(functionCall);
				if (!path) {
					// Der Pfad ist nicht bestimmbar, der Fehler ist schon gemeldet.
					return error
						? builtinInvalid
						: builtinAny;
				}
				const importedPath = checkContext.importedFilePaths?.get(path);
				// Der Loader hat den Import schon gemeldet. Ohne importedFilePaths lief er nicht (Tests).
				const importFailed = importedPath === undefined
					? !!checkContext.importedFilePaths
					: !!checkContext.failedImports?.has(importedPath);
				const importedDocument = importedPath === undefined
					? undefined
					: parsedDocuments[importedPath];
				reportImportOfLoadEffect(functionCall, importedDocument, errors);
				const declaredType = getImportTypeArgument(callArgsType);
				if (!declaredType) {
					// In einem Zyklus kann die Datei trotzdem geprüft sein, dann gilt ihr Typ.
					if (importFailed
						&& !importedDocument?.checked) {
						return builtinInvalid;
					}
					return importedDocument?.untyped
						? builtinAny
						: getImportedType(importedDocument);
				}
				checkImportType(functionCall, importedDocument, declaredType, errors);
				return declaredType;
			}
			case 'And': {
				const argTypes = getAllArgTypes(callArgsType);
				if (!argTypes) {
					// TODO unknown?
					return builtinAny;
				}
				const choiceTypes = argTypes.map(readValueAsType);
				reportIneffectiveNots(checkContext.result, functionCall, choiceTypes, errors);
				return createCompileTimeTypeOfType(createNormalizedIntersectionType(choiceTypes));
			}
			case 'ElementAt': {
				const argTypes = getAllArgTypes(callArgsType);
				const sourceType = argTypes?.[0];
				const indexType = argTypes?.[1];
				if (!sourceType
					|| !indexType) {
					return builtinAny;
				}
				const elementType = dereferenceNestedKeyFromObject(readAsType(indexType), readAsType(sourceType));
				return createCompileTimeTypeOfType(elementType ?? builtinAny);
			}
			case 'LengthOf': {
				const argTypes = getAllArgTypes(callArgsType);
				const sourceType = argTypes?.[0];
				if (!sourceType) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(getLengthFromType(readAsType(sourceType)));
			}
			case 'KeyOf': {
				// Das Argument ist ein Wert wie bei TypeOf, kein Typ: Sein Typ trägt den Term, über den
				// KeyOf genau diesen Wert bezeichnet.
				const argTypes = getAllArgTypes(callArgsType);
				const sourceType = argTypes?.[0];
				if (!sourceType) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(getKeyOfFromType(sourceType));
			}
			case 'WithElementAt': {
				const argTypes = getAllArgTypes(callArgsType);
				const sourceType = argTypes?.[0];
				const indexType = argTypes?.[1];
				const valueType = argTypes?.[2];
				if (!sourceType
					|| !indexType
					|| !valueType) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(
					withElementAtFromTypes(readAsType(sourceType), readAsType(indexType), readAsType(valueType)));
			}
			case 'IndexRange': {
				const argTypes = getAllArgTypes(callArgsType);
				const startType = argTypes?.[0];
				if (!startType) {
					return builtinAny;
				}
				const endType = argTypes?.[1] ?? builtinEmpty as CompileTimeType;
				return createCompileTimeTypeOfType(
					createCompileTimeIndexRangeType(readAsType(startType), readAsType(endType)));
			}
			case 'MapElements': {
				const argTypes = getAllArgTypes(callArgsType);
				const sourceType = argTypes?.[0];
				const callbackType = argTypes?.[1];
				if (!sourceType
					|| !callbackType) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(
					mapElementsFromTypes(readAsType(sourceType), readAsType(callbackType)));
			}
			case 'Concat': {
				const argTypes = getAllArgTypes(callArgsType);
				if (!argTypes) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(
					concatFromTypes(argTypes.map(readAsType)));
			}
			case 'Add': {
				const argTypes = getAllArgTypes(callArgsType);
				const argType = argTypes?.[0];
				if (!argType) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(addFromTypes(readAsType(argType)));
			}
			case 'Subtract': {
				const argTypes = getAllArgTypes(callArgsType);
				const minuendType = argTypes?.[0];
				const subtrahendType = argTypes?.[1];
				if (!minuendType
					|| !subtrahendType) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(subtractFromTypes(readAsType(minuendType), readAsType(subtrahendType)));
			}
			case 'FloatResult': {
				const argTypes = getAllArgTypes(callArgsType);
				const operation = argTypes?.[0] && getFloatOperation(argTypes[0]);
				if (!argTypes
					|| !operation) {
					return builtinAny;
				}
				return createCompileTimeTypeOfType(floatResultFromTypes(operation, argTypes.slice(1).map(readAsType)));
			}
			case 'Is': {
				// Die Zusicherung liest getPredicateContract aus der Signatur, als Typ steht hier nur Boolean.
				// Was die Runtime zusichert, prüfen die Tests des Compilers. Bei einer Implementierung aus dem Projekt
				// prüft es niemand.
				if (!getContractSignature(checkContext.result, functionCall)
					|| !isCoreLibPath(checkContext.filePath)) {
					errors.push({
						code: ErrorCode.isOutsideNativeSignature,
						message: 'Is is only allowed as return type of a native signature in the core library.',
						startRowIndex: functionCall.startRowIndex,
						startColumnIndex: functionCall.startColumnIndex,
						endRowIndex: functionCall.endRowIndex,
						endColumnIndex: functionCall.endColumnIndex,
					});
				}
				return createCompileTimeTypeOfType(builtinBoolean);
			}
			case 'Not': {
				const argTypes = getAllArgTypes(callArgsType);
				if (!argTypes) {
					// TODO unknown?
					return builtinAny;
				}
				if (!isNonEmpty(argTypes)) {
					// TODO unknown?
					return builtinAny;
				}
				const complementSource = readValueAsType(argTypes[0]);
				return createCompileTimeTypeOfType(resolveAlias(complementSource).julType === 'invalid'
					? builtinInvalid
					: createCompileTimeComplementType(complementSource));
			}
			case 'Or': {
				const argTypes = getAllArgTypes(callArgsType);
				if (!argTypes) {
					// TODO unknown?
					return builtinAny;
				}
				const choices = argTypes.map(readValueAsType);
				const unionType = createNormalizedUnionType(choices);
				return createCompileTimeTypeOfType(unionType);
			}
			case 'TypeOf': {
				const argTypes = getAllArgTypes(callArgsType);
				if (!argTypes) {
					// TODO unknown?
					return builtinAny;
				}
				if (!isNonEmpty(argTypes)) {
					// TODO unknown?
					return builtinAny;
				}
				return createCompileTimeTypeOfType(argTypes[0]);
			}
			case 'GreaterInteger':
			case 'LessInteger':
			case 'GreaterFloat':
			case 'LessFloat': {
				const argTypes = getAllArgTypes(callArgsType);
				if (!argTypes) {
					// TODO unknown?
					return builtinAny;
				}
				if (!isNonEmpty(argTypes)) {
					// TODO unknown?
					return builtinAny;
				}
				return createCompileTimeTypeOfType(createCompileTimeBoundType(
					functionName === 'LessInteger' || functionName === 'LessFloat' ? 'less' : 'greater',
					functionName === 'GreaterFloat' || functionName === 'LessFloat' ? 'float' : 'integer',
					readAsType(argTypes[0])));
			}
			default:
				break;
		}
	}
	const functionType = getTypeInfo(checkContext.result, functionExpression);
	return getReturnTypeFromFunctionType(functionType);
}

function getFloatOperation(rawType: CompileTimeType): FloatOperation | undefined {
	const type = resolveAlias(rawType);
	return type.julType === 'textLiteral'
		? floatOperations.find(operation => operation === type.value)
		: undefined;
}

//#endregion get Type from FunctionCall

//#region import

/**
 * Typ des importierten Werts, ohne angegebenen Typ. Any, wenn die Datei nicht geladen ist (der
 * Language Server überspringt große Dateien, fileNotFound ist schon gemeldet) oder ihr Wert keinen
 * Typ hat (.ts/.js mit default-Export).
 */
function getImportedType(importedDocument: ParsedFile | undefined): CompileTimeType {
	const importedFile = importedDocument?.checked;
	if (!importedFile) {
		return builtinAny;
	}
	// Dieselbe Entscheidung wie beim Emitter des Importeurs.
	if (!importedDocument.hasDefaultExport) {
		// definitions import
		// a dictionary containing all definitions is imported
		const exportedSymbols = getExportedSymbols(importedFile.symbols);
		if (!Object.keys(exportedSymbols).length) {
			return builtinAny;
		}
		const importedResult = importedDocument.checkResult;
		const importedTypes = mapDictionary(exportedSymbols, symbol => {
			const symbolType: CompileTimeType = (importedResult && getSymbolTypeInfo(importedResult, symbol)?.type)
				?? builtinAny;
			return symbolType;
		});
		// TODO exrepssion, filePath?
		return createCompileTimeDictionaryLiteralType(toRequiredFields(importedTypes), true);
	}
	// value import
	// the last expression is imported
	// Den default-Export einer .ts/.js übersetzt der TS-Parser nicht.
	if (isForeignExtension(importedDocument.extension)
		|| !importedFile.expressions) {
		return builtinAny;
	}
	// Der Ausdruck gehört zur importierten Datei, sein Typ steht in deren Ergebnis.
	return (importedDocument.checkResult && getTypeInfo(importedDocument.checkResult, last(importedFile.expressions))?.type)
		?? builtinAny;
}

/** Ob die Datei der Einstieg ist, weiß erst, wer sie importiert. In einer Testdatei steht der Fehler gleich fest. */
function checkEntryOnlyUse(
	result: CheckResult,
	reference: PositionedExpression,
	name: string,
	filePath: string,
	errors: CompilerError[],
): void {
	if (isTestFilePath(filePath)) {
		errors.push({
			code: ErrorCode.entryOnlyBuiltin,
			message: `'${name}' accesses the environment and can only be used in the entry file. A test passes its own implementation.`,
			startRowIndex: reference.startRowIndex,
			startColumnIndex: reference.startColumnIndex,
			endRowIndex: reference.endRowIndex,
			endColumnIndex: reference.endColumnIndex,
		});
		return;
	}
	const first = result.entryOnlyUse?.reference;
	if (!first
		|| comparePositions(reference.startRowIndex, reference.startColumnIndex, first.startRowIndex, first.startColumnIndex) < 0) {
		result.entryOnlyUse = { reference: reference, name: name };
	}
}

function reportImportOfLoadEffect(
	importCall: ParseFunctionCall,
	importedDocument: ParsedFile | undefined,
	errors: CompilerError[],
): void {
	const importedResult = importedDocument?.checkResult;
	// Eine Testdatei importiert nur eine andere Testdatei (JUL3150), deren Tests sind ihr Zweck.
	if (!importedResult
		|| isTestFilePath(importedDocument!.filePath)) {
		return;
	}
	const { entryOnlyUse, loadEffect } = importedResult;
	const blocker = entryOnlyUse
		? {
			code: ErrorCode.entryOnlyBuiltin,
			message: `line ${entryOnlyUse.reference.startRowIndex + 1} uses ${entryOnlyUse.name}, which only the entry file may use. Pass the service as a parameter.`,
		}
		: loadEffect && {
			code: ErrorCode.impureFileImported,
			message: `line ${loadEffect.startRowIndex + 1} does something impure when the file is loaded. Move it into a function.`,
		};
	if (!blocker) {
		return;
	}
	errors.push({
		code: blocker.code,
		message: `${basename(importedDocument!.filePath)} cannot be imported: ${blocker.message}`,
		startRowIndex: importCall.startRowIndex,
		startColumnIndex: importCall.startColumnIndex,
		endRowIndex: importCall.endRowIndex,
		endColumnIndex: importCall.endColumnIndex,
	});
}

/**
 * Der angegebene Typ eines Imports (`import(§./data.json§ Dictionary(CardData))`), positionell
 * oder als `ValueType = …`.
 */
function getImportTypeArgument(callArgsType: CompileTimeType): CompileTimeType | undefined {
	const typeArgument = getAllArgTypes(callArgsType)?.[1];
	if (!typeArgument
		|| resolveAlias(typeArgument).julType === 'empty') {
		return undefined;
	}
	return readAsType(typeArgument);
}

/**
 * Ein Import mit Typ hat beim Importeur den angegebenen Typ, der Wert der Datei muss ihn erfüllen.
 *
 * Unter maxTypedFileSize ist das der inferierte Typ der Datei. Darüber gibt es keinen Syntaxbaum,
 * der Typ einer Datendatei entsteht dann aus dem geparsten Wert: derselbe Literal-Typ, nur ohne
 * Inferenz, und dieselbe Prüfung. Ist die Datei nicht geladen (der Language Server überspringt
 * große Dateien), gilt der angegebene Typ ungeprüft, der Build prüft ihn.
 */
function checkImportType(
	importCall: ParseFunctionCall,
	importedDocument: ParsedFile | undefined,
	declaredType: CompileTimeType,
	errors: CompilerError[],
): void {
	if (!importedDocument?.checked) {
		return;
	}
	const importedType = importedDocument.untyped
		? getUntypedFileType(importedDocument)
		: getImportedType(importedDocument);
	const assignability = checkAssignability(importedType, declaredType);
	if (assignability.assignable === 'yes') {
		return;
	}
	const message = assignability.assignable === 'no'
		? `Import type mismatch.\n${shortenImportTypeError(typeErrorToString(assignability.error))}`
		: `The imported value can not be proven to be ${typeToString(declaredType, 0, 1)}.`;
	errors.push({
		code: ErrorCode.importTypeMismatch,
		message: message,
		startRowIndex: importCall.startRowIndex,
		startColumnIndex: importCall.startColumnIndex,
		endRowIndex: importCall.endRowIndex,
		endColumnIndex: importCall.endColumnIndex,
	});
}

const maxImportTypeErrorBlocks = 3;

/**
 * Eine Datendatei hat oft tausende gleichartige Einträge. Ist der Typ eines Eintrags falsch, nennt
 * der Typfehler jeden einzeln (bei card-data.json 780 kB), gezeigt werden nur die ersten.
 * Ein Block ist eine Zeile ohne Einrückung samt ihren eingerückten Folgezeilen.
 */
function shortenImportTypeError(text: string): string {
	const lines = text.split('\n');
	const blockStarts = lines.flatMap((line, index) => /^\s/.test(line) ? [] : [index]);
	const cutIndex = blockStarts[maxImportTypeErrorBlocks];
	if (cutIndex === undefined) {
		return text;
	}
	return [
		...lines.slice(0, cutIndex),
		`… ${blockStarts.length - maxImportTypeErrorBlocks} more`,
	].join('\n');
}

/**
 * Typ einer Datei über maxTypedFileSize aus ihrem geparsten Wert. Nur Datendateien haben einen,
 * sonst Any.
 */
function getUntypedFileType(importedDocument: ParsedFile): CompileTimeType {
	if (!importedDocument.data) {
		return builtinAny;
	}
	return constantValueToType(importedDocument.data.value, false, Infinity)
		?? builtinAny;
}

//#endregion import

//#region Implementierung zu native

/**
 * Jede geladene Implementierung von `name = native(Typ)` muss name mit einem Typ exportieren, der zur Signatur
 * passt. Der Rumpf bleibt ungeprüft wie bei jedem Import aus .ts/.js.
 */
function checkImplementations(
	definition: ParseSingleDefinition & { value: ParseFunctionCall; },
	signature: CompileTimeType,
	{ documents, implementations, file }: CheckContext,
): void {
	const name = definition.name.name;
	const { startRowIndex, startColumnIndex, endRowIndex, endColumnIndex } = definition.value;
	implementations.forEach(({ fullPath }) => {
		const implementation = documents[fullPath];
		// Eine fehlende Datei hat der Loader gemeldet, eine übersprungene prüft der Build.
		if (!implementation?.checkResult) {
			return;
		}
		const problem = getImplementationProblem(getExportedType(implementation, name), signature, name);
		if (problem) {
			file.errors.push({
				code: ErrorCode.implementationMismatch,
				message: `${basename(fullPath)} ${problem}`,
				startRowIndex: startRowIndex,
				startColumnIndex: startColumnIndex,
				endRowIndex: endRowIndex,
				endColumnIndex: endColumnIndex,
			});
		}
	});
}

function getImplementationProblem(
	implementationType: CompileTimeType | undefined,
	signature: CompileTimeType,
	name: string,
): string | undefined {
	if (!implementationType) {
		return `does not export '${name}'.`;
	}
	const assignability = checkAssignability(implementationType, signature);
	switch (assignability.assignable) {
		case 'no':
			return `does not match the type of '${name}'.\n${typeErrorToString(assignability.error)}`;
		case 'unknown':
			return `can not be proven to match the type of '${name}'. It has type ${typeToString(implementationType, 0, 0)}.`;
		case 'yes':
			return isAsPureAs(implementationType, signature)
				? undefined
				: `does not match the purity of '${name}'. Mark the function with @pure or declare it with ~>.`;
	}
}

/** Die Zuweisbarkeit sieht nicht auf die Reinheit. */
function isAsPureAs(rawType: CompileTimeType, rawRequiredType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	const requiredType = resolveAlias(rawRequiredType);
	return !isFunctionType(type)
		|| !isFunctionType(requiredType)
		|| type.purity === requiredType.purity
		|| type.purity === 'pure'
		|| requiredType.purity === 'impure';
}

/** undefined, wenn die Datei name nicht exportiert */
export function getExportedType({ checked, checkResult }: ParsedFile, name: string): CompileTimeType | undefined {
	const exportedSymbols = checked && getExportedSymbols(checked.symbols);
	const symbol = exportedSymbols && Object.hasOwn(exportedSymbols, name)
		? exportedSymbols[name]
		: undefined;
	return symbol && checkResult
		? getSymbolTypeInfo(checkResult, symbol)?.type ?? builtinAny
		: undefined;
}

//#endregion Implementierung zu native

//#region Sequenz Arithmetik

/** Was `...x` in einem Literal dieser Art sein darf. Empty trägt nichts bei. */
const spreadTargets = {
	List: createNormalizedUnionType([builtinEmpty, createCompileTimeListType(builtinAny)]),
	Dictionary: createNormalizedUnionType([builtinEmpty, createCompileTimeDictionaryType(builtinAny)]),
};

/**
 * Meldet einen Spread, dessen Quelle nicht zur Art des Literals passt. false: gemeldet, das Literal ist ungültig.
 * In der Argumentliste eines Aufrufs gilt stattdessen die strengere Regel von checkSpreadArgument.
 */
function checkSpreadSource(
	source: ParseValueExpression,
	literalKind: keyof typeof spreadTargets,
	checkContext: CheckContext,
): boolean {
	const sourceType = getTypeInfo(checkContext.result, source)!.type;
	const target = spreadTargets[literalKind];
	const assignability = checkAssignability(sourceType, target);
	if (assignability.assignable !== 'no') {
		reportUnknown(assignability, checkContext, 'Spread', sourceType, target, source);
		return true;
	}
	checkContext.file.errors.push({
		code: ErrorCode.spreadTypeMismatch,
		message: `Can not spread ${upperBoundToString(sourceType, 0, 0)} into a ${literalKind}.`,
		startRowIndex: source.startRowIndex,
		startColumnIndex: source.startColumnIndex,
		endRowIndex: source.endRowIndex,
		endColumnIndex: source.endColumnIndex,
	});
	return false;
}

//#endregion Sequenz Arithmetik

//#region Typ Arithmetik

/** pure < unknown < impure. Ein beweisbar unreiner Beitrag gewinnt, sonst ein unbekannter. */
function joinPurity(first: Purity, second: Purity): Purity {
	if (first === 'impure' || second === 'impure') {
		return 'impure';
	}
	if (first === 'unknown' || second === 'unknown') {
		return 'unknown';
	}
	return 'pure';
}

/**
 * Purity-Beitrag eines übergebenen Werts (Argument, Prefix-Argument oder ganze Argumentliste).
 * ownFunctionType ist gesetzt, wenn innerhalb eines Rumpfes inferiert wird (Schritt 2): dann zählt
 * die Weitergabe eines eigenen Parameters als rein (E1), aber nur solange die Referenz nicht aus
 * einer fremden Funktion stammt (E2). Ohne den Kontext - also bei der Faltung - zählt sie als
 * 'unknown'.
 */
function getArgumentPurity(rawArgType: CompileTimeType, ownFunctionType: FunctionIdentity | undefined): Purity {
	return getPurityOfPassedType(rawArgType, ownFunctionType, new Set());
}

/**
 * visited: die schon betrachteten Typen. Ein rekursiver Record (Tree mit einem Feld Or([] Tree)) enthält sich selbst,
 * die Wiederholung trägt nichts Neues bei und zählt deshalb als rein.
 */
function getPurityOfPassedType(
	rawArgType: CompileTimeType,
	ownFunctionType: FunctionIdentity | undefined,
	visited: Set<CompileTimeType>,
): Purity {
	const argType = resolveAlias(rawArgType);
	if (isFunctionType(argType)) {
		// Mit welchen Argumenten eine bedingt reine Funktion später gerufen wird, ist an der
		// Übergabestelle nicht bekannt - sie zählt hier wie 'unknown'.
		return argType.purity === 'pureIfArgsPure' ? 'unknown' : argType.purity;
	}
	if (argType.julType === 'parameterReference') {
		if (argType.functionRef === ownFunctionType) {
			return 'pure';
		}
		// Ein fremder (aus einer äußeren Funktion geschlossener) Parameter ist nicht pauschal
		// unentscheidbar, sondern nur so weit, wie sein deklarierter Typ überhaupt eine Funktion
		// sein kann - ein Integer ist nie aufrufbar und kann die Weitergabe nicht unrein machen.
		// Ein Funktionsparameter landet über den deklarierten Typ oben im Funktionstyp-Zweig und
		// trägt dort weiterhin seine eigene (bei `:>` unbekannte) Purity - für ihn ändert sich
		// nichts.
		const declaredType = getParameterUpperBound(argType);
		return declaredType && declaredType !== argType
			? getPurityOfPassedType(declaredType, ownFunctionType, visited)
			: 'unknown';
	}
	// Ein Schnitt ist höchstens so groß wie sein kleinster Teil: kann ein Teil keine Funktion
	// sein, kann es der ganze Schnitt nicht. Deshalb genügt hier ein reiner Teil - anders als bei
	// der Vereinigung unten, wo jeder Teil möglich ist und deshalb jeder rein sein muss.
	// Ohne diesen Abstieg fällt schon ein verengter Parameter durch (im branch steht statt `a`
	// der genarrowte Typ `And(a Not(0))`).
	// Jeder Teil bekommt seine eigene Kopie von visited: Was ein Teil schon gesehen hat, zählt sonst im
	// nächsten als rein, obwohl das Ergebnis des ersten hier verfallen kann.
	if (argType.julType === 'and') {
		return argType.ChoiceTypes.some(choiceType =>
			getPurityOfPassedType(choiceType, ownFunctionType, new Set(visited)) === 'pure')
			? 'pure'
			: 'unknown';
	}
	if (argType.julType === 'or') {
		return argType.ChoiceTypes.reduce<Purity>(
			(purity, choiceType) => joinPurity(purity, getPurityOfPassedType(choiceType, ownFunctionType, visited)),
			'pure');
	}
	if (isTupleType(argType)) {
		if (visited.has(argType)) {
			return 'pure';
		}
		visited.add(argType);
		return argType.ElementTypes.reduce<Purity>(
			(purity, elementType) => joinPurity(purity, getPurityOfPassedType(elementType, ownFunctionType, visited)),
			'pure');
	}
	// Eine Liste oder ein Dictionary enthält nur dann Funktionen, wenn es ihr Elementtyp zulässt.
	if (argType.julType === 'list' || argType.julType === 'dictionary') {
		if (visited.has(argType)) {
			return 'pure';
		}
		visited.add(argType);
		return getPurityOfPassedType(argType.ElementType, ownFunctionType, visited);
	}
	if (isDictionaryLiteralType(argType)) {
		if (visited.has(argType)) {
			return 'pure';
		}
		visited.add(argType);
		return Object.values(argType.FieldTypes).reduce<Purity>(
			(purity, fieldType) => joinPurity(purity, getPurityOfPassedType(fieldType, ownFunctionType, visited)),
			'pure');
	}
	switch (argType.julType) {
		case 'empty':
		case 'integer':
		case 'integerLiteral':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'text':
		case 'textLiteral':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'blob':
		case 'error':
		case 'regex':
		// Zahlenbereiche und Rechenergebnisse sind Zahlen.
		case 'bound':
		case 'lengthOf':
		// Schlüssel sind Text oder Index.
		case 'keyOf':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'never':
			return 'pure';
		// Ein Typ als Wert (Integer in aggregate(values Integer ...)) ist ein Beschreibungsobjekt und
		// nicht aufrufbar, die Weitergabe kann nichts Unreines auslösen.
		case 'typeOf':
			return 'pure';
		// Abgeleitete Typen (Feldzugriff, KeyOf, MapElements): Was sie sein können, sagt ihre Schranke.
		default: {
			const bound = getResolvedUpperBound(argType);
			if (bound === argType || visited.has(argType)) {
				return 'unknown';
			}
			visited.add(argType);
			return getPurityOfPassedType(bound, ownFunctionType, visited);
		}
	}
}

/**
 * Purity eines konkreten Aufrufs, dreiwertig (Argument-Regel aus docs/pure-functions.md, verschärft
 * in docs/pure-inference-umsetzung.md Schritt 1): die aufgerufene Funktion muss 'pure' sein, und
 * jeder übergebene Wert - Prefix-Argument eingeschlossen - muss seinerseits 'pure' sein, sonst
 * gewinnt der schwächste Beitrag (joinPurity). Kein Fixpunkt, kein neuer Zustand im Typ - das
 * Ergebnis gilt nur für diese eine Aufrufstelle.
 */
export function getCallPurityInfo(
	functionType: CompileTimeType,
	callArgsType: CompileTimeType,
	ownFunctionType?: FunctionIdentity,
): Purity {
	const { receiverType: prefixArgumentType, argsType } = splitReceiver(callArgsType);
	const resolvedFunctionType = resolveAlias(functionType);
	if (!isFunctionType(resolvedFunctionType)) {
		return 'unknown';
	}
	if (resolvedFunctionType.purity !== 'pureIfArgsPure') {
		return resolvedFunctionType.purity;
	}
	const prefixPurity = prefixArgumentType
		? getArgumentPurity(prefixArgumentType, ownFunctionType)
		: 'pure';
	const argsPurity = getArgumentPurity(argsType, ownFunctionType);
	return joinPurity(prefixPurity, argsPurity);
}

/** Zweiwertige Auskunft für die Faltung: nur ein Beweis genügt. */
export function getCallPurity(
	functionType: CompileTimeType,
	argsType: CompileTimeType,
): Purity {
	return getCallPurityInfo(functionType, argsType) === 'pure' ? 'pure' : 'impure';
}

function isDataFilePath(filePath: string): boolean {
	const extension = extname(filePath);
	return extension === Extension.json || extension === Extension.yaml;
}

/**
 * E6: der Dummy-Rumpf (`native`) importierter TS-Funktionen ist ein Artefakt des
 * typescript-parsers, keine Aussage über das JS dahinter - ihre Purity kommt aus dem JSDoc,
 * nicht aus der Inferenz.
 */
function isTypeScriptFile(filePath: string): boolean {
	return isForeignExtension(extname(filePath));
}

/**
 * Nimmt kein Parameter eine Funktion auf? Nach derselben Regel wie ein übergebener Wert
 * (getArgumentPurity): was sich nicht als funktionsfrei erweisen lässt, etwa Any oder eine
 * Liste, zählt als möglicher Callback.
 */
function canNotHoldFunction(rawParamsType: CompileTimeType): boolean {
	const paramsType = asParametersType(rawParamsType);
	if (!paramsType) {
		return false;
	}
	const parameters = paramsType.rest
		? [...paramsType.singleNames, paramsType.rest]
		: paramsType.singleNames;
	return parameters.every(parameter =>
		parameter.type !== undefined
		&& getArgumentPurity(parameter.type, undefined) === 'pure');
}

export interface BodyPurity {
	purity: Purity;
	/** Erste beweisbar unreine Stelle - für JUL5101, damit der Fehler dort steht, wo er entsteht. */
	impureExpression?: PositionedExpression;
	/**
	 * Nur relevant, wenn purity 'unknown' ist: true, wenn jeder unentscheidbare Beitrag aus dem
	 * Aufruf eines eigenen funktionswertigen Parameters stammt (E1) - dann ist der Rumpf nicht
	 * grundsätzlich unentscheidbar, sondern bedingt rein (pureIfArgsPure). Ein fremder, über eine
	 * äußere Funktion geschlossener Parameter (E2) oder jede andere Unknown-Quelle macht false.
	 */
	unknownOnlyFromOwnParameterCalls: boolean;
}

/**
 * Inferiert die Purity eines Funktionsrumpfs aus dem bereits geprüften Baum (jeder Knoten trägt
 * typeInfo). Keine eigene Typauflösung, nur Lesen - docs/pure-inference-umsetzung.md Schritt 2.
 * ownFunctionType ist der Typ der Funktion, deren Rumpf gerade untersucht wird - er entscheidet,
 * ob ein aufgerufener oder weitergegebener Parameter der eigene ist (E1) oder ein fremder,
 * geschlossen über eine äußere Funktion (E2).
 */
export function inferBodyPurity(
	checkResult: CheckResult,
	body: ParseExpression[],
	ownFunctionType: FunctionIdentity,
): BodyPurity {
	let purity: Purity = 'pure';
	let impureExpression: PositionedExpression | undefined;
	let unknownOnlyFromOwnParameterCalls = true;

	function contribute(contributedPurity: Purity, expression: PositionedExpression, fromOwnParameterCall = false): void {
		if (contributedPurity === 'impure' && !impureExpression) {
			impureExpression = expression;
		}
		if (contributedPurity === 'unknown' && !fromOwnParameterCall) {
			unknownOnlyFromOwnParameterCalls = false;
		}
		purity = joinPurity(purity, contributedPurity);
	}

	function walk(expression: PositionedExpression): undefined {
		switch (expression.type) {
			case 'functionLiteral':
				// Eine Funktion zu erzeugen ist rein; ihr Aufruf trägt bei, nicht ihre Erzeugung -
				// und ihre Purity steht bereits an ihrem Typ, weil sie vorher inferiert wurde.
				return undefined;
			case 'functionCall': {
				const functionExpression = expression.functionExpression;
				if (functionExpression?.type === 'reference'
					&& isSelfReference(functionExpression, functionExpression.name.name)) {
					// E5: der rekursive Aufruf wird optimistisch als rein angenommen.
					contribute('pure', expression);
				}
				else {
					const calleeType = getTypeInfo(checkResult, functionExpression) && resolveAlias(getTypeInfo(checkResult, functionExpression)!.type);
					if (calleeType?.julType === 'parameterReference') {
						// E1/E2: der eigene Parameter direkt aufzurufen ist bedingt rein - mit
						// welchen Argumenten er später gerufen wird, entscheidet sich erst an der
						// Aufrufstelle dieser Funktion (Schritt 4). Ein fremder (aus einer äußeren
						// Funktion geschlossener) Parameter bleibt uneingeschränkt unentscheidbar.
						const isOwnParameter = calleeType.functionRef === ownFunctionType;
						contribute('unknown', expression, isOwnParameter);
					}
					else {
						const argsType = joinReceiver(
							getTypeInfo(checkResult, expression.prefixArgument)?.type,
							getTypeInfo(checkResult, expression.arguments)?.type ?? builtinEmpty);
						contribute(
							getCallPurityInfo(
								getTypeInfo(checkResult, functionExpression)?.type ?? builtinAny,
								argsType,
								ownFunctionType),
							expression);
					}
				}
				// Weitere Aufrufe können in den Argumentausdrücken stehen.
				forEachChild(expression, walk);
				return undefined;
			}
			case 'branching': {
				// In die Zweig-Literale wird nicht abgestiegen - ihre Purity steht bereits an
				// ihrem Typ, genau wie bei jedem anderen aufgerufenen Wert. Ein Zweig muss kein
				// Literal sein, er kann auch eine Referenz auf eine Funktion sein.
				const branchesPurity = expression.branches.reduce<Purity>((accumulated, branch) => {
					const branchType = getTypeInfo(checkResult, branch) && resolveAlias(getTypeInfo(checkResult, branch)!.type);
					if (!branchType || !isFunctionType(branchType)) {
						return joinPurity(accumulated, 'unknown');
					}
					// Ein Zweig-Literal, das nur deshalb unentscheidbar ist, weil es Parameter der
					// umgebenden Funktion aufruft (an seinem eigenen Typ fremd, E2), ist für die
					// umgebende Funktion bedingt rein: sein Rumpf wird aus ihrer Sicht noch einmal
					// untersucht, dort sind diese Parameter die eigenen.
					if (branch.type === 'functionLiteral' && branchType.purity === 'unknown') {
						const branchBodyPurity = inferBodyPurity(checkResult, branch.body, ownFunctionType);
						contribute(
							branchBodyPurity.purity,
							branchBodyPurity.impureExpression ?? branch,
							branchBodyPurity.unknownOnlyFromOwnParameterCalls);
						return accumulated;
					}
					// Mit welchen Argumenten der getroffene Zweig gerufen wird, ist hier nicht
					// bekannt - eine bedingt reine Funktion zählt wie bei getArgumentPurity als 'unknown'.
					return joinPurity(accumulated, branchType.purity === 'pureIfArgsPure' ? 'unknown' : branchType.purity);
				}, 'pure');
				contribute(branchesPurity, expression);
				if (expression.args) {
					walk(expression.args);
				}
				return undefined;
			}
			case 'typeBranching':
				// Rechnet nur auf Typen, und die Zweige werden nie aufgerufen.
				return undefined;
			case 'reference':
				// Der bloße Zugriff ist rein, auch auf einen fremden Parameter (E2) - nur Aufruf
				// und Weitergabe zählen.
				return undefined;
			default:
				forEachChild(expression, walk);
				return undefined;
		}
	}

	body.forEach(walk);
	return { purity, impureExpression, unknownOnlyFromOwnParameterCalls };
}

/**
 * Die Sicherheitsgrenze für constant folding von Nutzerfunktionen: ein Funktionsliteral ist nur
 * faltbar, wenn sein Rumpf keinen Aufruf von native enthält - es ist
 * gewöhnliche core-lib-Builtins, über die Nutzercode beliebiges JS einbetten kann (siehe
 * tryBuildCallable). Die Menge der zur Prüfzeit ausgeführten Funktionen war bis zu dieser Stufe
 * kuratiert (nur runtime.ts); seither läuft erstmals emittierter Nutzercode zur Prüfzeit, und der
 * Language Server prüft beim Öffnen einer Datei ungefragt - eine Lücke hier bedeutet
 * Codeausführung beim bloßen Öffnen einer fremden .jul-Datei. Der Rumpf ist dabei beweisbar unrein
 * (native ist `~>`) und fällt deshalb meist schon am Purity-Gate in
 * tryFoldCall durch - dieser Walker ist trotzdem der unabhängige, strukturelle zweite Riegel:
 * Purity ruht auf dem geschriebenen `~>` in der core-lib, einer Deklaration, keinem Beweis.
 * Anders als inferBodyPurity steigt dieser Walker auch in verschachtelte Funktionsliterale ab -
 * sie werden als Teil desselben emittierten Slice mit ausgeführt, wenn die äußere Funktion
 * gefaltet wird, ihre eigene Purity ist dafür irrelevant.
 */
function containsNativeLiteral(expression: PositionedExpression): boolean {
	if (expression.type === 'functionCall') {
		const functionExpression = expression.functionExpression;
		if (functionExpression?.type === 'reference'
			&& functionExpression.name.name === 'native') {
			return true;
		}
	}
	return forEachChild(expression, child => containsNativeLiteral(child) ? true : undefined) ?? false;
}

/** Ob ein Fehler (keine Warnung) innerhalb des Ausdrucks gemeldet ist, auch ein Syntaxfehler. */
function hasErrorInside(errors: readonly CompilerError[], expression: PositionedExpression): boolean {
	return errors.some(error =>
		errorInfos[error.code].severity === 'error'
		&& comparePositions(error.startRowIndex, error.startColumnIndex, expression.startRowIndex, expression.startColumnIndex) >= 0
		&& comparePositions(error.endRowIndex, error.endColumnIndex, expression.endRowIndex, expression.endColumnIndex) <= 0);
}

/**
 * Versucht, einen Aufruf eines `->`-Builtins mit compile-time bekannten Argumenten auszuführen
 * und sein Ergebnis als präziseren Typ zurückzugeben - der emittierte Code bleibt unverändert,
 * gefaltet wird nur der Typ. `undefined` heißt "nicht gefaltet"; das ist kein Fehler und wird nie
 * gemeldet. Die Bedingungen (kein Argumentfehler, Aufruf über eine Referenz, beweisbar reiner
 * Aufruf, Konstante Argumente, Runtime-Export unter dem Namen bzw. baubarer Callable) werden unten
 * in dieser Reihenfolge geprüft.
 */
function tryFoldCall(
	functionExpression: SimpleExpression,
	functionType: CompileTimeType,
	callArgsType: CompileTimeType,
	hasArgsError: boolean,
): CompileTimeType | undefined {
	// Die Laufzeit bekommt den Empfänger wieder getrennt, das ist ihre Aufrufkonvention.
	const { receiverType: prefixArgumentType, argsType } = splitReceiver(callArgsType);
	if (hasArgsError) {
		return undefined;
	}
	if (functionExpression.type !== 'reference') {
		return undefined;
	}
	const resolvedFunctionType = resolveAlias(functionType);
	if (!isFunctionType(resolvedFunctionType) || getCallPurity(resolvedFunctionType, callArgsType) !== 'pure') {
		return undefined;
	}
	// Ein Typkonstruktor (List, Or, ...) liefert ein Typobjekt, das sich nicht in einen Typ
	// zurückübersetzen lässt (constantValueToType): der Aufruf liefe umsonst. Gefragt ist der
	// Rückgabetyp dieses Aufrufs: Ein offener Rückgabetyp kann je nach Argument einen Typ liefern
	// (TypeOf(xs)/ElementType) oder einen Wert (AccumulatorType mit Integer).
	const declaredReturnJulType = resolveAlias(
		dereferenceArgumentTypesNested(resolvedFunctionType, callArgsType, resolvedFunctionType.ReturnType)).julType;
	if (declaredReturnJulType === 'type'
		|| declaredReturnJulType === 'typeOf') {
		return undefined;
	}
	// Die Argumente zuerst: Sind sie nicht konstant, wäre der Callable (new Function mit der
	// ganzen Runtime als Bindungen) umsonst gebaut.
	const prefixValue = prefixArgumentType && typeToConstantValue(prefixArgumentType);
	if (prefixArgumentType && !prefixValue) {
		return undefined;
	}
	const argsValue = typeToConstantValue(argsType);
	if (!argsValue) {
		return undefined;
	}
	// Trägt der Typ ein literal, ist es eine Nutzerfunktion (case 'functionLiteral' setzt es) -
	// dafür der Auswerter (tryBuildCallable). Sonst ein Runtime-Export mit params unter diesem
	// Namen; params hängt nur an Builtins, die runtime.ts selbst per _createFunction(...)
	// registriert, ihre Namen sind über JUL3203 überdeckungsgeschützt. Eine per native
	// definierte Funktion (z.B. myFn = native(...)) trägt weder literal (sie entsteht aus
	// einer Signatur, nicht aus einem geprüften Rumpf) noch params (das hängt nur an runtime.ts-
	// Exporten) und faltet hier deshalb nicht - ihre `->`-Signatur ist eine ungeprüfte Zusicherung.
	const name = functionExpression.name.name;
	let callable: Function | undefined;
	if (resolvedFunctionType.literal) {
		callable = resolvedFunctionType.foldable ? tryBuildCallable(resolvedFunctionType) : undefined;
	}
	else {
		const runtimeFunction = getFoldingRuntimeExport(escapeReservedJsVariableName(name));
		callable = typeof runtimeFunction === 'function' && 'params' in runtimeFunction
			? runtimeFunction as Function
			: undefined;
	}
	if (!callable) {
		return undefined;
	}
	checkerStats.foldableCall++;
	try {
		const result = callWithConstantArguments(callable, prefixValue?.value, argsValue.value as readonly unknown[] | undefined);
		const declaredReturnType = dereferenceArgumentTypesNested(resolvedFunctionType, callArgsType, resolvedFunctionType.ReturnType);
		return constantValueToType(result, typeMayContainFloat(declaredReturnType));
	}
	catch {
		return undefined;
	}
}

/**
 * Kann ein Wert dieses Typs nachweislich einen Float enthalten? Dann bleibt eine
 * ganzzahlige number im Ergebnis ungefaltet (constantValueToType). Unbekanntes (Any, Rational, offene Rückgabetypen von
 * Nutzerfunktionen) zählt als nein: Eine ganzzahlige number ist dort ein Integer. Zur Laufzeit sind 2 und 2.0 ohnehin
 * nicht zu unterscheiden.
 */
function typeMayContainFloat(rawType: CompileTimeType, visited: Set<CompileTimeType> = new Set()): boolean {
	if (visited.has(rawType)) {
		return false;
	}
	visited.add(rawType);
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'float':
		case 'floatLiteral':
			return true;
		case 'bound':
			return type.Family === 'float';
		case 'never':
		case 'empty':
		case 'boolean':
		case 'booleanLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'text':
		case 'textLiteral':
		case 'date':
		case 'blob':
		case 'error':
		case 'regex':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
			return false;
		case 'list':
		case 'dictionary':
			return typeMayContainFloat(type.ElementType, visited);
		case 'tuple':
			return type.ElementTypes.some(elementType => typeMayContainFloat(elementType, visited));
		case 'dictionaryLiteral':
			return Object.values(type.FieldTypes).some(fieldType => typeMayContainFloat(fieldType, visited));
		case 'or':
		case 'and':
			return type.ChoiceTypes.some(choiceType => typeMayContainFloat(choiceType, visited));
		default:
			return false;
	}
}

/**
 * Ruft callable mit konstanten Argumenten auf, wie der Emitter es für denselben Aufruf schreibt:
 * der Reihe nach, der Empfänger vorn.
 */
function callWithConstantArguments(
	callable: Function,
	prefixValue: unknown,
	args: readonly unknown[] | undefined,
): unknown {
	const hasPrefix = prefixValue !== undefined;
	return callable(...(hasPrefix ? [prefixValue] : []), ...(args ?? []));
}

/**
 * Liefert der Aufruf eine Funktion, die im Rumpf der aufgerufenen steht, hält der Funktionstyp
 * fest, woran die Parameter gebunden sind - sonst teilen alle Aufrufe denselben deklarierten
 * Rückgabetyp, und divisibleBy(5) wäre weder faltbar noch von divisibleBy(3) zu unterscheiden.
 * Nur bei einem reinen Aufruf mit konstanten Argumenten, und nur wenn die aufgerufene Funktion
 * selbst nichts Ungebundenes aus einer umgebenden Funktion mitbringt. undefined heißt: bleibt
 * beim deklarierten Rückgabetyp.
 */
function captureArguments(
	functionExpression: SimpleExpression,
	functionType: CompileTimeType,
	callArgsType: CompileTimeType,
	returnType: CompileTimeType,
): CompileTimeFunctionType | undefined {
	const { receiverType: prefixArgumentType, argsType } = splitReceiver(callArgsType);
	if (functionExpression.type !== 'reference') {
		return undefined;
	}
	const callee = resolveAlias(functionType);
	const result = resolveAlias(returnType);
	if (!isFunctionType(callee)
		|| !isFunctionType(result)
		|| !result.literal
		|| callee.purity !== 'pure') {
		return undefined;
	}
	const calleeLiteral = callee.literal;
	if (!calleeLiteral
		|| calleeLiteral.params.type !== 'parameters'
		|| calleeLiteral.params.rest) {
		return undefined;
	}
	if (isInsideFunctionLiteral(calleeLiteral)
		&& !callee.capturedArguments) {
		return undefined;
	}
	if (!isInside(result.literal, calleeLiteral)) {
		return undefined;
	}
	const argsValue = typeToConstantValue(argsType);
	const prefixValue = prefixArgumentType && typeToConstantValue(prefixArgumentType);
	if (!argsValue
		|| (prefixArgumentType && !prefixValue)) {
		return undefined;
	}
	const positionalValues: unknown[] = [
		...(prefixValue ? [prefixValue.value] : []),
		...(Array.isArray(argsValue.value)
			? argsValue.value
			: argsValue.value === undefined
				? []
				: [argsValue.value]),
	];
	const parameterNames = calleeLiteral.params.singleFields.map(field => field.name.name);
	if (positionalValues.length > parameterNames.length) {
		return undefined;
	}
	const values: { [name: string]: unknown; } = { ...callee.capturedArguments?.values };
	parameterNames.forEach((parameterName, index) => {
		values[parameterName] = positionalValues[index];
	});
	const argumentsDisplay = getAllArgTypes(callArgsType)
		?.map(argType => typeToString(argType, 0, 1))
		.join(' ') ?? '';
	return createCompileTimeFunctionType(result.ParamsType, result.ReturnType, result.purity, result.aliasName, {
		...getFunctionTypeFacts(result),
		capturedArguments: {
			values: values,
			display: `${functionExpression.name.name}(${argumentsDisplay})`,
		},
	});
}

//#endregion Typ Arithmetik

//#region assert

/**
 * Eine Bedingung, die schon beim Kompilieren feststeht, ist sinnloser Code: true prüft nichts,
 * false schlägt bei jeder Ausführung fehl. Je Fall ein eigener Code, das Zweite ist eher ein Bug.
 * In *.test.jul ist true der Normalfall (ein Test über pure Funktionen mit festen Werten), false
 * ein fehlschlagender Test (JUL5200). Gefaltet wird dafür nichts Zusätzliches: Die Bedingung ist
 * beim Check des Aufrufs bereits gefaltet, ihr Typ ist dann das Literal.
 */
function checkConstantAssert(
	checkResult: CheckResult,
	call: ParseFunctionCall,
	callArgsType: CompileTimeType,
	filePath: string,
	errors: CompilerError[],
): void {
	const argTypes = getAllArgTypes(callArgsType);
	if (argTypes?.length !== 2) {
		return;
	}
	const condition = getBooleanLiteralValue(argTypes[1]!);
	if (condition === undefined) {
		return;
	}
	if (isTestFilePath(filePath)) {
		if (!condition) {
			errors.push(getTestFailsError(checkResult, call));
		}
		return;
	}
	errors.push(condition
		? {
			code: ErrorCode.assertConditionAlwaysTrue,
			message: 'The condition of assert is always true, the assert checks nothing.',
			startRowIndex: call.startRowIndex,
			startColumnIndex: call.startColumnIndex,
			endRowIndex: call.endRowIndex,
			endColumnIndex: call.endColumnIndex,
		}
		: {
			code: ErrorCode.assertConditionAlwaysFalse,
			message: 'The condition of assert is always false, the assert fails every time.',
			startRowIndex: call.startRowIndex,
			startColumnIndex: call.startColumnIndex,
			endRowIndex: call.endRowIndex,
			endColumnIndex: call.endColumnIndex,
		});
}

//#endregion assert

//#region test

/**
 * Ein assert in *.test.jul, dessen Bedingung statisch false ist: Der Test schlägt in jedem Lauf
 * fehl. Die Meldung nennt den äußersten Aufruf der Bedingung mit den gefalteten Argumenten.
 */
function getTestFailsError(checkResult: CheckResult, assertCall: ParseFunctionCall): CompilerError {
	const { condition } = getAssertCallArguments(assertCall);
	const callText = condition?.type === 'functionCall'
		? getFoldedCallText(checkResult, condition)
		: undefined;
	const position = callText
		? condition!
		: assertCall;
	return {
		code: ErrorCode.testFails,
		message: `Test fails.\n${callText ? `${callText} returns false.` : 'The condition is false.'}`,
		startRowIndex: position.startRowIndex,
		startColumnIndex: position.startColumnIndex,
		endRowIndex: position.endRowIndex,
		endColumnIndex: position.endColumnIndex,
	};
}

/**
 * Der Callback von testProperty. Zur Laufzeit entstehen aus seinen Parametertypen die Werte, deshalb muss jeder
 * erzeugbar sein.
 */
function checkPropertyCallback(call: ParseFunctionCall, checkContext: CheckContext): void {
	const { callback } = getTestCallArguments(call);
	const reportError = (code: ErrorCode, message: string, position: Positioned): void => {
		checkContext.file.errors.push({
			code: code,
			message: message,
			startRowIndex: position.startRowIndex,
			startColumnIndex: position.startColumnIndex,
			endRowIndex: position.endRowIndex,
			endColumnIndex: position.endColumnIndex,
		});
	};
	const callbackType = callback
		? getResolvedUpperBound(getTypeInfo(checkContext.result, callback)?.type ?? builtinInvalid)
		: undefined;
	// Schon gemeldet
	if (callbackType?.julType === 'invalid') {
		return;
	}
	if (!callback || !callbackType || !isFunctionType(callbackType)) {
		reportError(ErrorCode.propertyCallbackMismatch, `The callback of 'testProperty' must be a function.`, callback ?? call);
		return;
	}
	const returnType = openWithBounds(callbackType, callbackType.ReturnType);
	const returnAssignability = checkAssignability(returnType, builtinEmpty);
	if (returnAssignability.assignable === 'no') {
		reportError(
			ErrorCode.propertyCallbackMismatch,
			`The callback of 'testProperty' must return Empty.\n${typeErrorToString(returnAssignability.error)}`,
			callback);
	}
	else {
		reportUnknown(returnAssignability, checkContext, 'Return', returnType, builtinEmpty, callback);
	}
	const paramsType = resolveAlias(callbackType.ParamsType);
	const parameters = isParametersType(paramsType) && !isUnnamedParameters(paramsType)
		? [...paramsType.singleNames, ...paramsType.rest ? [paramsType.rest] : []]
		: [];
	if (!parameters.length) {
		reportError(
			ErrorCode.propertyWithoutParameters,
			`The callback of 'testProperty' must have at least one named parameter. Use 'test' to run it once.`,
			callback);
		return;
	}
	const literalParams = callback.type === 'functionLiteral' && callback.params.type === 'parameters'
		? [...callback.params.singleFields, ...callback.params.rest ? [callback.params.rest] : []]
		: undefined;
	parameters.forEach((parameter, index) => {
		const field = literalParams?.[index];
		const reason = !parameter.type || (field && !field.typeGuard)
			? 'It has no type.'
			: getUngeneratableReason(parameter.type);
		if (reason !== undefined) {
			reportError(
				ErrorCode.propertyParameterNotGeneratable,
				`Can not generate values for parameter '${parameter.name}': ${reason}`,
				field ?? callback);
		}
	});
}

/**
 * `test` und `testProperty` sind nur in *.test.jul erlaubt.
 */
function checkTestCall(
	call: ParseFunctionCall,
	functionName: TestFunctionName,
	filePath: string,
	errors: CompilerError[],
): void {
	if (!isTestFilePath(filePath)) {
		errors.push({
			code: ErrorCode.testOutsideTestFile,
			message: `'${functionName}' is only allowed in *.test.jul files.`,
			startRowIndex: call.startRowIndex,
			startColumnIndex: call.startColumnIndex,
			endRowIndex: call.endRowIndex,
			endColumnIndex: call.endColumnIndex,
		});
		return;
	}
	if (call.parent) {
		errors.push({
			code: ErrorCode.testNotTopLevel,
			message: `'${functionName}' is only allowed at the top level of a file.`,
			startRowIndex: call.startRowIndex,
			startColumnIndex: call.startColumnIndex,
			endRowIndex: call.endRowIndex,
			endColumnIndex: call.endColumnIndex,
		});
	}
	const { name } = getTestCallArguments(call);
	if (name && getTestName(call) === undefined) {
		errors.push({
			code: ErrorCode.testNameNotLiteral,
			message: 'The name of a test must be a text literal without interpolation.',
			startRowIndex: name.startRowIndex,
			startColumnIndex: name.startColumnIndex,
			endRowIndex: name.endRowIndex,
			endColumnIndex: name.endColumnIndex,
		});
	}
}

/**
 * Die Referenz ist selbst die aufgerufene Funktion eines Aufrufs, auch in der Präfixform.
 */
/**
 * Hat ein Argument des branchings einen schon gemeldeten Fehler? Zu welchem Zweig sein Wert gehört, lässt sich
 * dann nicht sagen.
 */
function hasInvalidArgument(result: CheckResult, args: ParseBranching['args']): boolean {
	return !!args?.values.some(argument => {
			const type = getTypeInfo(result, getArgumentValue(argument))?.type;
			return !!type && getResolvedUpperBound(type).julType === 'invalid';
		});
}

/**
 * Nur ein Import als direkter Wert auf oberster Ebene wird als Abhängigkeit geladen (getImportedPaths).
 * An jeder anderen Stelle gäbe es das Modul nicht.
 */
function checkImportPosition(reference: ParseReference, errors: CompilerError[]): void {
	const call = isCalledFunction(reference)
		? reference.parent as ParseFunctionCall
		: undefined;
	if (call && isTopLevelImport(call)) {
		return;
	}
	const position = call ?? reference;
	errors.push({
		code: ErrorCode.unsupportedImportPosition,
		message: 'import(...) is only supported as the direct value of a top-level definition or destructuring.',
		startRowIndex: position.startRowIndex,
		startColumnIndex: position.startColumnIndex,
		endRowIndex: position.endRowIndex,
		endColumnIndex: position.endColumnIndex,
	});
}

function isCalledByNativeDefinition(reference: ParseReference): boolean {
	const definition = reference.parent?.parent;
	return isCalledFunction(reference)
		&& !!definition
		&& isNativeDefinition(definition)
		&& definition.value === reference.parent;
}

function isCalledFunction(reference: ParseReference): boolean {
	const parent = reference.parent;
	return parent?.type === 'functionCall'
		&& parent.functionExpression === reference;
}

/**
 * Steht der Ausdruck in einem Typ, den der Emitter weglässt? Das sind der Rückgabetyp, der Typ einer Definition
 * und ein Funktionstyp, der im JS nur als „ist eine Funktion“ ankommt, dazu ein bedingter Typ (`:?`), den es
 * nur im Rückgabetyp gibt. Ein Parametertyp und ein Zweigkopf
 * werden dagegen zur Laufzeit ausgewertet.
 */
function isInErasedType(expression: ParseExpression): boolean {
	let child: unknown = expression;
	for (let parent = expression.parent; parent; child = parent, parent = parent.parent) {
		switch (parent.type) {
			case 'functionTypeLiteral':
			case 'typeBranching':
				return true;
			case 'functionLiteral':
				if (parent.returnType === child) {
					return true;
				}
				// Ein Zweig von :? ist auch ein Funktionsliteral, sein Rumpf ist ein Typ.
				if (parent.parent?.type !== 'typeBranching') {
					return false;
				}
				break;
			case 'definition':
			case 'destructuringField':
				return parent.typeGuard === child;
			default:
				break;
		}
	}
	return false;
}

/**
 * Jeder weitere Test gleichen Namens in der Datei. Nur auf oberster Ebene, ein test anderswo ist
 * schon JUL2702, und ohne literalen Namen JUL2701.
 */
function reportDuplicateTestNames(file: ParsedExpressions2): void {
	const names = new Set<string>();
	file.expressions?.forEach(expression => {
		if (expression.type !== 'functionCall' || !getTestFunctionName(expression)) {
			return;
		}
		const name = getTestName(expression);
		if (name === undefined) {
			return;
		}
		if (names.has(name)) {
			const nameExpression = getTestCallArguments(expression).name!;
			file.errors.push({
				code: ErrorCode.duplicateTestName,
				message: `Duplicate test name '${name}' in this file.`,
				startRowIndex: nameExpression.startRowIndex,
				startColumnIndex: nameExpression.startColumnIndex,
				endRowIndex: nameExpression.endRowIndex,
				endColumnIndex: nameExpression.endColumnIndex,
			});
		}
		names.add(name);
	});
}

/**
 * Aufruf mit seinen gefalteten Argumenten, z.B. `equal(600 400)`. Nur für eine Referenz als
 * Funktion und für Argumente, deren Typen sich als Liste lesen lassen.
 */
function getFoldedCallText(checkResult: CheckResult, call: ParseFunctionCall): string | undefined {
	const functionExpression = call.functionExpression;
	const argsType = getTypeInfo(checkResult, call.arguments)?.type;
	if (functionExpression?.type !== 'reference'
		|| !argsType) {
		return undefined;
	}
	const argTypes = getAllArgTypes(joinReceiver(getTypeInfo(checkResult, call.prefixArgument)?.type, argsType));
	if (!argTypes) {
		return undefined;
	}
	const argsText = argTypes.map(argType => upperBoundToString(argType, 0, 1)).join(' ');
	return `${functionExpression.name.name}(${argsText})`;
}

//#endregion test

//#region verworfene Werte

/**
 * Meldet Argumente, die im Quelltext stehen und nirgends ankommen, weil die Parameterliste sie
 * nicht aufnimmt. Dass mehr Argumente überhaupt zulässig sind, ist die Regel der Sprache und kein
 * Fehler: ein Typ nennt Anforderungen, kein vollständiges Bild. Gemeldet wird deshalb nur, was an
 * dieser Stelle geschrieben steht und gelöscht werden kann.
 *
 * Nur beim Aufruf: Er bindet ausschließlich die deklarierten Parameter, alles weitere
 * fällt weg. Eine Zuweisung verwirft dagegen nichts - der TypeGuard prüft, er formt nicht um,
 * und das Symbol behält den Typ des Werts samt aller Elemente und Felder.
 */
function checkDiscardedArguments(
	argumentPositions: ReadonlyMap<ParseArgument, number | undefined>,
	paramsType: ResolvedType,
	binder: ArgumentBinder,
	errors: CompilerError[],
): void {
	// Ein Spread unbekannter Länge verschiebt alle folgenden Positionen, damit steht nicht fest,
	// welches Argument überzählig wäre.
	if (binder.openSpreadPosition !== undefined) {
		return;
	}
	const arity = getKnownArity(paramsType);
	if (arity === undefined) {
		return;
	}
	const subject = arity === 1
		? 'argument'
		: 'arguments';
	argumentPositions.forEach((position, argument) => {
		if (position === undefined
			|| position < arity) {
			return;
		}
		errors.push({
			code: ErrorCode.discardedValue,
			message: `This value is discarded. Expected ${arity} ${subject}, got ${binder.argumentCount}.`,
			startRowIndex: argument.startRowIndex,
			startColumnIndex: argument.startColumnIndex,
			endRowIndex: argument.endRowIndex,
			endColumnIndex: argument.endColumnIndex,
		});
	});
}

function checkDiscardedFields(
	writtenDictionary: ParseDictionaryLiteral,
	knownNames: readonly string[],
	getMessage: (fieldName: string) => string,
	errors: CompilerError[],
): void {
	// Ein Spread bringt unbekannte Felder mit, damit steht nicht fest, welches überzählig wäre.
	if (writtenDictionary.fields.some(field => field.type === 'spread')) {
		return;
	}
	writtenDictionary.fields.forEach(field => {
		if (field.type !== 'singleDictionaryField') {
			return;
		}
		const fieldName = getCheckedEscapableName(field.name);
		if (fieldName === undefined) {
			return;
		}
		if (knownNames.includes(fieldName)) {
			return;
		}
		errors.push({
			code: ErrorCode.discardedValue,
			message: `This value is discarded. ${getMessage(fieldName)}`,
			startRowIndex: field.startRowIndex,
			startColumnIndex: field.startColumnIndex,
			endRowIndex: field.endRowIndex,
			endColumnIndex: field.endColumnIndex,
		});
	});
}

/**
 * Meldet Felder eines Literals, die beim Destructuring niemand bindet. Anders als bei einer
 * Definition hält hier keine Variable den ganzen Wert - gebunden werden nur die genannten Namen,
 * alles andere ist danach unerreichbar.
 */
function checkDiscardedDestructuringFields(
	writtenValue: ParseValueExpression | undefined,
	fields: ParseDestructuringField[],
	errors: CompilerError[],
): void {
	if (writtenValue?.type !== 'dictionary') {
		return;
	}
	const fieldNames = fields.map(field => field.source?.name ?? field.name.name);
	checkDiscardedFields(
		writtenValue,
		fieldNames,
		fieldName => `'${fieldName}' is not destructured.`,
		errors,
	);
}

/**
 * Wie viele Argumente die Parameterliste positionell aufnimmt.
 * undefined heißt "nicht entscheidbar" - ein rest nimmt beliebig viele, und bei List, Any, Or
 * oder einem Platzhalter ist die Stelligkeit unbekannt.
 */
function getKnownArity(paramsType: ResolvedType): number | undefined {
	if (isParametersType(paramsType)) {
		return paramsType.rest
			? undefined
			: paramsType.singleNames.length;
	}
	if (paramsType.julType === 'tuple') {
		return paramsType.ElementTypes.length;
	}
	return undefined;
}

/** undefined, wenn die Funktion keine Namen nennt: ein Typ als Kopf, Any oder eine Union von Funktionen. */
/** Die Literale des Aufrufs, vor die der Name ihres Parameters gehört. Erst nach dem Prüfen der Argumente. */
export function getUnnamedLiterals(checkResult: CheckResult, call: ParseFunctionCall): UnnamedLiteral[] {
	const { functionExpression, arguments: args, prefixArgument } = call;
	const parameterNames = functionExpression && getCalledParameterNames(checkResult, functionExpression);
	return args && parameterNames
		? findUnnamedLiterals(args, parameterNames, prefixArgument ? 1 : 0, spread => {
			const type = getTypeInfo(checkResult, spread.value)?.type;
			return type && getKnownLength(type);
		})
		: [];
}

function checkUnnamedLiterals(checkResult: CheckResult, call: ParseFunctionCall, errors: CompilerError[]): void {
	getUnnamedLiterals(checkResult, call).forEach(({ literal, parameterName }) => {
		const literalSource = literal.type === 'empty'
			? '[]'
			: typeToString(getTypeInfo(checkResult, literal)!.type, 0, 0);
		errors.push({
			code: ErrorCode.unnamedLiteralArgument,
			message: `This literal does not say what it is for. Write '${parameterName} = ${literalSource}'.`,
			startRowIndex: literal.startRowIndex,
			startColumnIndex: literal.startColumnIndex,
			endRowIndex: literal.endRowIndex,
			endColumnIndex: literal.endColumnIndex,
		});
	});
}

function getKnownParameterNames(paramsType: ResolvedType): ParameterNames | undefined {
	if (isParametersType(paramsType)) {
		return {
			singleNames: paramsType.singleNames.map(parameter => parameter.name),
			restName: paramsType.rest?.name,
		};
	}
	return undefined;
}

//#endregion verworfene Werte

//#region Zuordnung der Argumente

/**
 * Steht das Funktionsliteral direkt als Wert einer Definition und hat einen deklarierten
 * Rückgabetyp, gilt im eigenen Rumpf die deklarierte Signatur: Ein rekursiver Aufruf liefert den
 * deklarierten Rückgabetyp statt Any. Das ist sicher, weil der Rumpf gegen ihn geprüft wird. Der
 * Rückgabetyp bleibt roh, damit ein Verweis auf eigene Parameter je Aufruf eingesetzt wird. Die
 * Purity ist unbekannt, der rekursive Aufruf zählt in inferBodyPurity ohnehin als rein.
 */
function setDeclaredSignatureOfDefinition(
	functionLiteral: ParseFunctionLiteral,
	scopes: SymbolTable[],
	paramsType: CompileTimeType,
	identity: FunctionIdentity,
	checkResult: CheckResult,
): void {
	const definition = functionLiteral.parent;
	if (definition?.type !== 'definition'
		|| definition.value !== functionLiteral) {
		return;
	}
	const ownSymbol = findSymbolInScopes(definition.name.name, scopes)?.symbol;
	if (!ownSymbol
		|| getSymbolTypeInfo(checkResult, ownSymbol)) {
		return;
	}
	const returnType = readAsType(getTypeInfo(checkResult, functionLiteral.returnType)!.type);
	setDeclaredSignature(checkResult, ownSymbol, createClosedFunctionType(identity, paramsType, returnType, 'unknown'));
}

/**
 * Die Parameternamen (source ?? name) der Funktion, in deren eigener Definition der Aufruf steht,
 * wenn sie ein Literal mit einfacher Parameterliste ist. undefined sonst.
 */
function getSelfReferenceParameterNames(functionExpression: SimpleExpression): ParameterNames | undefined {
	const params = getSelfReferencedLiteral(functionExpression)?.params;
	return params?.type === 'parameters'
		? {
			singleNames: params.singleFields.map(field => field.source?.name ?? field.name.name),
			restName: params.rest?.name.name,
		}
		: undefined;
}

/** Das Funktionsliteral, in dessen eigener Definition der Aufruf steht */
function getSelfReferencedLiteral(functionExpression: SimpleExpression): ParseFunctionLiteral | undefined {
	if (functionExpression.type !== 'reference') {
		return undefined;
	}
	const name = functionExpression.name.name;
	let current: PositionedExpression | undefined = functionExpression.parent;
	while (current) {
		if (current.type === 'definition'
			&& current.name.name === name) {
			return current.value?.type === 'functionLiteral'
				? current.value
				: undefined;
		}
		current = current.parent;
	}
	return undefined;
}

/** Die Namen, unter denen die aufgerufene Funktion Argumente annimmt, auch beim rekursiven Aufruf */
export function getCalledParameterNames(checkResult: CheckResult, functionExpression: SimpleExpression): ParameterNames | undefined {
	const functionType = getTypeInfo(checkResult, functionExpression)?.type;
	return (functionType && getKnownParameterNames(getParamsType(functionType)))
		?? getSelfReferenceParameterNames(functionExpression);
}

/**
 * Der Parameter, den der Name eines Arguments meint. undefined, wenn die Funktion kein Literal im Quelltext hat oder
 * der Parameter im Rumpf anders heißt ((b = a) => …): Dann ist der Name im Aufruf nicht der des Symbols.
 */
export function getParameterOfArgument(checkResult: CheckResult, argument: ParseNamedArgument): FieldSymbolLocation | undefined {
	const call = argument.parent?.parent;
	const functionExpression = call?.type === 'functionCall'
		? call.functionExpression
		: undefined;
	const functionTypeInfo = getTypeInfo(checkResult, functionExpression);
	const name = getCheckedEscapableName(argument.name);
	if (!functionExpression || !functionTypeInfo || name === undefined) {
		return undefined;
	}
	const functionType = resolveAlias(functionTypeInfo.type);
	const typeLiteral = isFunctionType(functionType)
		? functionType.literal
		: undefined;
	const literal = typeLiteral ?? getSelfReferencedLiteral(functionExpression);
	if (literal?.params.type !== 'parameters'
		|| !literal.params.singleFields.some(field => field.name.name === name && !field.source)) {
		return undefined;
	}
	const symbol = literal.symbols[name];
	return symbol && {
		symbol: symbol,
		filePath: typeLiteral && isFunctionType(functionType)
			? functionType.literalResult!.filePath
			: checkResult.filePath,
	};
}

function createArgumentNameError(
	argument: ParseNamedArgument,
	problem: ArgumentNameProblem,
	parameterNames: ParameterNames | undefined,
	argumentCount: number,
): CompilerError {
	const name = getCheckedEscapableName(argument.name) ?? '';
	const singleNames = parameterNames?.singleNames ?? [];
	const position: Positioned = {
		startRowIndex: argument.startRowIndex,
		startColumnIndex: argument.startColumnIndex,
		endRowIndex: argument.endRowIndex,
		endColumnIndex: argument.endColumnIndex,
	};
	const createError = (message: string): CompilerError => ({
		code: ErrorCode.unboundArgumentName,
		message: message,
		...position,
	});
	switch (problem) {
		case 'unknown':
			return createError(singleNames.length
				? `There is no parameter named '${name}'. The parameters are: ${singleNames.join(', ')}.`
				: `There is no parameter named '${name}'.`);
		case 'rest':
			return createError(`'${name}' is a rest parameter and has no name in a call. Write the values one by one or '...list'.`);
		case 'boundByReceiver':
			return createError(`Parameter '${name}' is already bound by the prefix argument.`);
		case 'alreadyBound':
			return createError(`Parameter '${name}' is already bound by an argument before.`);
		case 'afterSpread':
			return createError(`An argument after a spread of unknown length can not have a name: the position of '${name}' is unknown.`);
		case 'unknownParameters':
			return createError(`The names of the parameters are unknown here. Write the argument without '${name} = '.`);
		case 'outOfOrder':
			return {
				code: ErrorCode.argumentsOutOfOrder,
				message: `Named arguments must follow the parameter order (${singleNames.join(', ')}). '${name}' comes after '${singleNames[Math.min(argumentCount, singleNames.length) - 1]}'.`,
				...position,
			};
		default: {
			const assertNever: never = problem;
			throw new Error(`Unexpected problem: ${assertNever}`);
		}
	}
}

/** Ist die Funktion selbst ungeprüft oder ungültig, gibt es dafür schon eine Meldung. */
function isKnownFunction(functionType: CompileTimeType): boolean {
	return !isUntyped(functionType)
		&& resolveAlias(functionType).julType !== 'invalid';
}

/** Die Zahl der Elemente eines Spreads, undefined, wenn sie nicht feststeht */
export function getKnownLength(rawType: CompileTimeType): number | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'empty':
			return 0;
		case 'tuple':
			return type.ElementTypes.length;
		default:
			return undefined;
	}
}

/** Die Typen eines Arguments, bevor alle Argumente inferiert sind */
function getProvisionalArgumentTypes(checkResult: CheckResult, argument: PositionedArgument): CompileTimeType[] {
	if (!argument) {
		return [builtinEmpty];
	}
	if (argument.type !== 'spread') {
		return [getTypeInfo(checkResult, argument)?.type ?? builtinAny];
	}
	const spreadType = resolveAlias(getTypeInfo(checkResult, argument.value)!.type);
	switch (spreadType.julType) {
		case 'empty':
			return [];
		case 'tuple':
			return spreadType.ElementTypes;
		default:
			return [builtinAny];
	}
}

/**
 * Ein Spread in der Argumentliste muss eine List sein. Ein Dictionary hat keine Reihenfolge,
 * die sich den Parametern zuordnen ließe, ebenso wenig ein Wert unbekannten Typs. false: gemeldet.
 */
function checkSpreadArgument(
	checkResult: CheckResult,
	writtenArgs: ParseArgumentList,
	errors: CompilerError[],
): boolean {
	let isValid = true;
	writtenArgs.values.filter(part => part.type === 'spread').forEach(spread => {
		const sourceType = getTypeInfo(checkResult, spread.value)?.type;
		if (sourceType && isSpreadableAsList(sourceType)) {
			return;
		}
		isValid = false;
		errors.push({
			code: ErrorCode.spreadArgumentNotList,
			message: 'A spread in the argument list must be a list.',
			startRowIndex: spread.startRowIndex,
			startColumnIndex: spread.startColumnIndex,
			endRowIndex: spread.endRowIndex,
			endColumnIndex: spread.endColumnIndex,
		});
	});
	return isValid;
}

//#endregion Zuordnung der Argumente

/**
 * Ein Params-Typ wird gegen die Argumentkollektion geprüft. Kann keiner seiner Werte eine
 * Kollektion sein, ist die Funktion nicht aufrufbar und greift auch als branch nie.
 */
function checkParamsTypeIsCollection(
	checkResult: CheckResult,
	params: SimpleExpression | ParseParameterFields,
	errors: CompilerError[],
): void {
	if (params.type === 'parameters') {
		return;
	}
	const paramsType = readAsType(getTypeInfo(checkResult, params)?.type);
	if (!isDefinitelyNotCollectionType(paramsType)) {
		return;
	}
	errors.push({
		code: ErrorCode.paramsTypeIsNotCollection,
		message: `Expected the params type to describe an argument collection. Did you mean [${upperBoundToString(paramsType, 0, 0)}]?`,
		startRowIndex: params.startRowIndex,
		startColumnIndex: params.startColumnIndex,
		endRowIndex: params.endRowIndex,
		endColumnIndex: params.endColumnIndex,
	});
}

/**
 * Ein Funktionswert in einem Typ-Kopf wie [isEven] ist ein Prädikat und muss dieselben
 * Bedingungen erfüllen wie in einem Typguard. Tiefer verschachtelte, etwa in Or(isEven Text),
 * prüft bereits der Type-Parameter von Or.
 */
function checkTypeHeadPredicates(
	checkResult: CheckResult,
	params: SimpleExpression | ParseParameterFields,
	errors: CompilerError[],
): void {
	if (params.type !== 'list') {
		return;
	}
	params.values.forEach(value => {
		if (value.type === 'spread') {
			return;
		}
		const valueType = getTypeInfo(checkResult, value)?.type;
		const assignability = valueType && checkPredicateFunction(valueType);
		// TODO warnen bei unbekannter assignability?
		if (assignability?.assignable === 'no') {
			errors.push({
				code: ErrorCode.typeGuardIsNotType,
				message: assignability.error.getMessage(),
				startRowIndex: value.startRowIndex,
				startColumnIndex: value.startColumnIndex,
				endRowIndex: value.endRowIndex,
				endColumnIndex: value.endColumnIndex,
			});
		}
	});
}

/** Die Parameter mit den Namen, unter denen ein Aufruf sie nennt, und ihren geprüften Typen. */
function getNamedParameters(checkResult: CheckResult, fields: ParseParameterField[]): Parameter[] {
	return fields.map(field => {
		return {
			name: field.source?.name ?? field.name.name,
			type: getTypeInfo(checkResult, field)?.type,
		};
	});
}

/**
 * Trägt den gerade geprüften Parameter in die Identität seiner Funktion ein: Ein Parametertyp darf
 * die Parameter davor nennen (`index: Not(GreaterInteger(length(values)))`) und braucht dafür deren
 * Typ. Die Identität bleibt offen (sealed), die Parameter danach fehlen noch.
 */
function publishParamsTypeSoFar(
	checkResult: CheckResult,
	fields: ParseParameterField[],
	index: number,
	functionScopes: NonEmptyArray<SymbolTable>,
): void {
	const field = fields[index]!;
	// Auf einen Parameter ohne Namen kann kein späterer verweisen.
	if (field.name.name === discardName) {
		return;
	}
	// Gesetzt von setFunctionRefForParams, bevor die Parameter geprüft werden.
	const identity = getFunctionRef(checkResult, findParameterSymbol(field, functionScopes))!;
	identity.params = {
		sealed: false,
		ParamsTypeSoFar: createParametersType(getNamedParameters(checkResult, fields.slice(0, index + 1))),
	};
}

function setFunctionRefForParams(
	checkResult: CheckResult,
	params: ParseParameterFields,
	identity: FunctionIdentity,
	functionScopes: NonEmptyArray<SymbolTable>,
): void {
	params.singleFields.forEach(parameter => {
		if (parameter.name.name === discardName) {
			return;
		}
		const parameterSymbol = findParameterSymbol(parameter, functionScopes);
		setFunctionRef(checkResult, parameterSymbol, identity);
	});
	const restParameter = params.rest;
	if (restParameter
		&& restParameter.name.name !== discardName) {
		const parameterSymbol = findParameterSymbol(restParameter, functionScopes);
		setFunctionRef(checkResult, parameterSymbol, identity);
	}
}

/**
 * Findet die innerste Position im Quelltext, an der der Zuweisungsfehler tatsächlich sitzt:
 * steigt durch verschachtelte Listen- und Dictionary-Literale sowie durch die Argumentliste
 * eines Aufrufs ab, solange ein geschriebenes Kind dem Typ widerspricht, den seine Stelle
 * verlangt. Welcher Typ das ist, hat der Checker beim Inferieren am Kind gemerkt (expectedType),
 * samt Spread und Aussortieren von Union-Zweigen. Ein fehlendes Feld oder Element hat keinen
 * Ausdruck zum Zeigen und bricht den Abstieg an dieser Stelle ab - undefined heißt "keine
 * genauere Position als die aufrufende Stelle".
 * Nach dem Vorbild von TypeScript/Rust/Elm: eine Diagnose, eine möglichst genaue Position,
 * statt einer zweiten Diagnose mit demselben Text an einer weniger genauen Stelle.
 */
function findInnermostErrorPosition(checkResult: CheckResult, value: PositionedExpression | undefined): Positioned | undefined {
	for (const child of getWrittenChildValues(value)) {
		const position = findErrorPositionInChild(checkResult, child);
		if (position) {
			return position;
		}
	}
	return undefined;
}

/**
 * Die innerste Position in child, falls child selbst seinem erwarteten Typ widerspricht.
 */
function findErrorPositionInChild(checkResult: CheckResult, child: ParseValueExpression): Positioned | undefined {
	return hasExpectedTypeError(checkResult, child)
		? findInnermostErrorPosition(checkResult, child) ?? child
		: undefined;
}

/**
 * Die geschriebenen Elemente einer Liste bzw. Feldwerte eines Dictionaries, ohne Spreads.
 */
function getWrittenChildValues(value: PositionedExpression | undefined): ParseValueExpression[] {
	switch (value?.type) {
		case 'arguments':
			return value.values
				.map(argument => argument.type === 'spread' ? undefined : getArgumentValue(argument))
				.filter(isDefined);
		case 'list':
			return value.values.filter((element): element is ParseValueExpression => element.type !== 'spread');
		case 'dictionary':
			return value.fields
				.map(field => field.type === 'singleDictionaryField' ? field.value : undefined)
				.filter(isDefined);
		default:
			return [];
	}
}

function hasExpectedTypeError(checkResult: CheckResult, expression: ParseValueExpression): boolean {
	const expectedType = getExpectedType(checkResult, expression);
	const ownType = getTypeInfo(checkResult, expression)?.type;
	if (!expectedType || !ownType) {
		return false;
	}
	// Roh, wie die Prüfung des Aufrufs selbst - sonst findet die Suche den Fehler nicht wieder, den sie
	// erklären soll.
	return subtypeRelation(ownType, expectedType) === 'no'
		|| fitsNoCaller(ownType, expectedType);
}

/**
 * Der Funktionstyp, mit dem ein Wert dieses Typs aufgerufen wird: durch Alias-Hüllen hindurch, bei
 * einem Parameterverweis oder einem Feld davon dessen deklarierter Typ. Parameter und Rückgabetyp
 * eines Aufrufs kommen beide von hier, damit sie nicht auseinanderlaufen.
 * Roh, nicht aufgelöst: Sonst stünde für einen Parametertyp wie TypeOf(x) schon die Schranke von x,
 * und der Rumpf würde nur für irgendeinen Aufruf geprüft statt für jeden.
 * Den Rückgabetyp rechnet der Aufruf danach mit den Argumenten weiter (dereferenceArgumentTypesNested).
 */
function getCalledFunctionType(possibleFunctionType: CompileTimeType | undefined): CompileTimeFunctionType | undefined {
	const functionType = possibleFunctionType && resolveAlias(possibleFunctionType);
	if (isFunctionType(functionType)) {
		return functionType;
	}
	// Ein offener Verweis (ein Parameter, ein Feld davon, TypeOf(callback)) steht für seine Schranke.
	if (functionType
		&& (functionType.julType === 'parameterReference' || awaitsCallSite(functionType))) {
		return getCalledFunctionTypeOfOpen(functionType);
	}
	return undefined;
}

/** Steht der Aufgerufene für das Argument eines Aufrufers (ein Parameter, ein Feld davon)? */
function isOpenCallee(functionType: CompileTimeType): boolean {
	return !isFunctionType(resolveAlias(functionType))
		&& (functionType.julType === 'parameterReference' || awaitsCallSite(functionType));
}

/**
 * Der Aufruf eines offenen Aufgerufenen liefert den Rückgabetyp des Arguments, das der Aufrufer
 * übergibt (TypeOf(read)/ReturnType), und zugleich den der Schranke, eingesetzt mit den Argumenten.
 * Ohne Normalisierung: Sie kürzte den Schnitt auf den Platzhalter, dessen Schranke die Rückgabe der
 * Schranke ist, und dem Wert fehlte dann der Teil, an dem sein Term hängt.
 */
function withArgumentReturnType(boundReturnType: CompileTimeType, functionType: CompileTimeType): CompileTimeType {
	return createCompileTimeIntersectionType([
		boundReturnType,
		createCompileTimeValueAsType(createCompileTimeAccessType(createCompileTimeTypeOfType(functionType), 'ReturnType')),
	]);
}

function getParamsType(possibleFunctionType: CompileTimeType | undefined): ResolvedType {
	const functionType = getCalledFunctionType(possibleFunctionType);
	if (functionType) {
		return resolveAlias(functionType.ParamsType);
	}
	// Ein Aufruf von etwas Ungültigem prüft seine Argumente gegen nichts Erfundenes.
	if (possibleFunctionType && resolveAlias(possibleFunctionType).julType === 'invalid') {
		return builtinInvalid;
	}
	return builtinAny;
}

function getReturnTypeFromFunctionType(possibleFunctionType: TypeInfo | undefined): CompileTimeType {
	const functionType = getCalledFunctionType(possibleFunctionType?.type);
	if (functionType) {
		return functionType.ReturnType;
	}
	if (possibleFunctionType && resolveAlias(possibleFunctionType.type).julType === 'invalid') {
		return builtinInvalid;
	}
	return builtinAny;
}

/** Je Position der geschriebene Ausdruck, beim Spread seine Quelle. undefined für einen übersprungenen Parameter. */
function getArgumentExpressions(checkResult: CheckResult, args: ParseArgumentList): (ParseValueExpression | undefined)[] {
	return getPositionedArguments(checkResult, args).map(argument => argument?.type === 'spread'
		? argument.value
		: argument);
}

//#region Fehler bei unknown

/**
 * Meldet ein unknown an einer meldenden Stelle: Der Wert könnte passen, bewiesen ist es nicht.
 */
function reportUnknown(
	assignability: TypeAssignability,
	checkContext: CheckContext,
	subject: 'Definition' | 'Argument' | 'Return' | 'Spread',
	source: CompileTimeType,
	target: CompileTimeType,
	position: Positioned,
): void {
	if (!checkContext.requiresProof
		|| assignability.assignable !== 'unknown') {
		return;
	}
	// Passen schon die Schranken, erklären sie nichts, dort stünde Integer gegen Integer. Dann die Namen.
	const showsNames = upperBoundsFit(source, target);
	const sourceText = showsNames
		? typeToString(source, 0, 1, true)
		: upperBoundToString(source, 0, 1, true);
	const targetText = showsNames
		? typeToString(target, 0, 1)
		: upperBoundToString(target, 0, 1);
	checkContext.file.errors.push({
		code: ErrorCode.typeNotProven,
		message: `${subject} type can not be verified.
Can not prove that ${sourceText} is assignable to ${targetText}.`,
		startRowIndex: position.startRowIndex,
		startColumnIndex: position.startColumnIndex,
		endRowIndex: position.endRowIndex,
		endColumnIndex: position.endColumnIndex,
	});
}

//#endregion Fehler bei unknown

//#region Schreibweise

/**
 * 'type': die Werte sind sicher Typen, 'value': sicher keine, 'unknown': lässt sich nicht sagen.
 * Kriterium ist der statische Typ, nicht die Zuweisbarkeit an Type - die erfüllt jeder Literalwert.
 */
export type Typeness = 'type' | 'value' | 'unknown';

/**
 * Teilt einen statischen Typ danach ein, ob die Werte, die er beschreibt, Typen sind.
 * Eine Funktion ist so viel Typ wie ihr Rückgabetyp: liefert sie sicher einen Typ, ist sie ein
 * höherer Typ. Prädikate sind vorerst ausgenommen.
 */
export function classifyTypeness(type: CompileTimeType | undefined): Typeness {
	return classifyTypenessOnPath(type, 0, []) ?? 'unknown';
}

/**
 * undefined: ein Alias, der schon auf dem Pfad liegt (Node in den eigenen children). Diese Stelle
 * ist so viel Typ wie der umgebende Typ und trägt nichts Eigenes bei. Ohne das liefe der Durchlauf
 * bei zwei rekursiven Feldern (Bin mit left und right) exponentiell, bis zur Tiefenbremse.
 */
function classifyTypenessOnPath(
	type: CompileTimeType | undefined,
	depth: number,
	/** Kurz, deshalb ein Array statt eines Set: das entstünde bei jedem Aufruf neu. */
	aliasesOnPath: SymbolDefinition[],
): Typeness | undefined {
	if (!type || depth > maxTypenessDepth) {
		return 'unknown';
	}
	if (type.julType === 'alias') {
		if (aliasesOnPath.includes(type.symbol)) {
			return undefined;
		}
		aliasesOnPath.push(type.symbol);
		try {
			return classifyTypenessOnPath(resolveAlias(type), depth + 1, aliasesOnPath);
		}
		finally {
			aliasesOnPath.pop();
		}
	}
	const resolved = resolveAlias(type);
	switch (resolved.julType) {
		case 'type':
		case 'typeOf':
			return 'type';
		case 'boolean':
		case 'booleanLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'text':
		case 'textLiteral':
		case 'date':
		case 'blob':
		case 'error':
		case 'regex':
		case 'empty':
		case 'stream':
		case 'bound':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'lengthOf':
		case 'keyOf':
		case 'indexRange':
			return 'value';
		case 'list':
		case 'dictionary':
			return classifyTypenessOnPath(resolved.ElementType, depth + 1, aliasesOnPath);
		case 'tuple':
			return combineTypeness(resolved.ElementTypes.map(elementType => classifyTypenessOnPath(elementType, depth + 1, aliasesOnPath)));
		// Ein Dictionary mit = ist ein Wert, auch wenn alle Felder Typen sind. Der Dictionary-Typ
		// [x: Integer] hat den Typ TypeOf(...) und wird oben als Typ erkannt. Anders als beim Tupel
		// gibt es hier keine gemeinsame Schreibweise für Wert und Typ.
		case 'dictionaryLiteral':
			return 'value';
		case 'or':
			return combineTypeness(resolved.ChoiceTypes.map(choiceType => classifyTypenessOnPath(choiceType, depth + 1, aliasesOnPath)));
		case 'and': {
			// Der Schnitt ist Teilmenge jedes Operanden: ein eindeutiger Operand genügt.
			const choices = resolved.ChoiceTypes.map(choiceType => classifyTypenessOnPath(choiceType, depth + 1, aliasesOnPath));
			const isType = choices.includes('type');
			const isValue = choices.includes('value');
			return isType === isValue
				? 'unknown'
				: isType ? 'type' : 'value';
		}
		// Wie jede Funktion nach ihrem Rückgabetyp: ein Prädikat liefert einen Boolean und wird
		// klein geschrieben wie or und equal, auch wenn es in Typ-Position stehen kann.
		case 'function':
			return classifyTypenessOnPath(openWithVariables(resolved, resolved.ReturnType), depth + 1, aliasesOnPath);
		// Ein Wert, der das Prädikat erfüllt, ist einer aus der Obermenge.
		case 'predicate':
			return classifyTypenessOnPath(resolved.UpperBound, depth + 1, aliasesOnPath);
		case 'parameterReference': {
			// Die Referenz steht für das Argument selbst (`(T: Type) => T`) oder für die Werte, die
			// es beschreibt (`(T: Type v: T) => v`). Bei einem Wert als Argument ist beides dasselbe
			// Singleton, bei einem Typ nicht - dann bleibt es offen.
			const declared = classifyTypenessOnPath(getParameterUpperBound(resolved), depth + 1, aliasesOnPath);
			return declared === 'value' ? 'value' : 'unknown';
		}
		// Dasselbe Argument, nur als Typ gelesen.
		case 'valueAsType':
			return resolved.Source.julType === 'parameterReference'
				? classifyTypenessOnPath(resolved.Source, depth + 1, aliasesOnPath)
				: 'unknown';
		case 'any':
		case 'invalid':
		case 'never':
		case 'not':
		case 'conditional':
		case 'mapElements':
		case 'concat':
		case 'withElementAt':
		case 'access':
		case 'parameters':
			return 'unknown';
		default: {
			const assertNever: never = resolved;
			throw new Error(`Unexpected julType: ${(assertNever as CompileTimeType).julType}`);
		}
	}
}

/**
 * Eindeutig nur, wenn alle Teile dasselbe sagen.
 */
function combineTypeness(rawParts: (Typeness | undefined)[]): Typeness | undefined {
	// Ein Alias, der schon auf dem Pfad liegt, trägt nichts bei (siehe classifyTypenessOnPath).
	const parts = rawParts.filter(isDefined);
	const first = parts[0];
	if (!first) {
		return rawParts.length ? undefined : 'unknown';
	}
	return parts.every(part => part === first)
		? first
		: 'unknown';
}

/**
 * Typen und höhere Typen beginnen groß, alles, was sicher kein Typ ist, klein.
 * Namen, die nicht mit einem Buchstaben beginnen, bleiben frei.
 */
function checkNamingCase(
	name: Name,
	type: CompileTimeType,
	errors: CompilerError[],
): void {
	const firstCharacter = name.name[0];
	if (!firstCharacter) {
		return;
	}
	const isUpperCase = /\p{Lu}/u.test(firstCharacter);
	const isLowerCase = /\p{Ll}/u.test(firstCharacter);
	if (!isUpperCase && !isLowerCase) {
		return;
	}
	const typeness = classifyTypeness(type);
	let message: string | undefined;
	if (typeness === 'type' && isLowerCase) {
		message = `'${name.name}' is a type and should start with an uppercase letter.`;
	}
	else if (typeness === 'value' && isUpperCase) {
		message = `'${name.name}' is not a type and should start with a lowercase letter.`;
	}
	if (message) {
		errors.push({
			code: ErrorCode.namingCase,
			message,
			startRowIndex: name.startRowIndex,
			startColumnIndex: name.startColumnIndex,
			endRowIndex: name.endRowIndex,
			endColumnIndex: name.endColumnIndex,
		});
	}
}

/**
 * Ein Name endet genau dann auf `$`, wenn sein Wert ein Stream ist oder die Funktion einen liefert.
 * Nur für JUL: Namen aus TypeScript gehören nicht uns.
 */
function checkStreamSuffix(
	name: string,
	position: Positioned,
	type: CompileTimeType,
	checkContext: CheckContext,
): void {
	if (name === discardName
		|| isTypeScriptFile(checkContext.filePath)) {
		return;
	}
	const hasSuffix = name.endsWith('$');
	const streamness = getStreamness(type);
	let message: string | undefined;
	if (streamness === 'stream' && !hasSuffix) {
		const subject = type.julType === 'function' ? 'returns' : 'is';
		message = `'${name}' ${subject} a stream and should be named '${name}$'.`;
	}
	else if (streamness === 'noStream' && hasSuffix) {
		message = `'${name}' is not a stream and should be named '${name.slice(0, -1)}'.`;
	}
	if (message) {
		checkContext.file.errors.push({
			code: ErrorCode.streamSuffix,
			message,
			startRowIndex: position.startRowIndex,
			startColumnIndex: position.startColumnIndex,
			endRowIndex: position.endRowIndex,
			endColumnIndex: position.endColumnIndex,
		});
	}
}

//#endregion Schreibweise

/**
 * Nur für JUL: In TypeScript ist das Verdecken erlaubt.
 */
function checkNameDefinedInUpperScope(
	expression: TypedExpression,
	scopes: NonEmptyArray<SymbolTable>,
	checkContext: CheckContext,
	name: string,
): void {
	const alreadyDefined = scopes.some((scope, index) =>
		// nur vorherige scopes prüfen
		index < scopes.length - 1
		&& scope[name] !== undefined);
	if (alreadyDefined
		&& !isTypeScriptFile(checkContext.filePath)) {
		checkContext.file.errors.push({
			code: ErrorCode.alreadyDefinedInUpperScope,
			message: `'${name}' is already defined in upper scope`,
			startRowIndex: expression.startRowIndex,
			startColumnIndex: expression.startColumnIndex,
			endRowIndex: expression.endRowIndex,
			endColumnIndex: expression.endColumnIndex,
		});
	}
}

/**
 * typeGuard.inferredType muss gesetzt sein
 */
function checkTypeGuardIsType(
	checkResult: CheckResult,
	typeGuard: ParseValueExpression,
	errors: CompilerError[],
): void {
	const typeGuardType = getTypeInfo(checkResult, typeGuard)!.type;
	const typeGuardAssignability = checkAssignability(typeGuardType, builtinType);
	if (typeGuardAssignability.assignable === 'no') {
		errors.push({
			code: ErrorCode.typeGuardIsNotType,
			message: typeErrorToString(typeGuardAssignability.error),
			startRowIndex: typeGuard.startRowIndex,
			startColumnIndex: typeGuard.startColumnIndex,
			endRowIndex: typeGuard.endRowIndex,
			endColumnIndex: typeGuard.endColumnIndex,
		});
	}
}

/**
 * Hinweis, wenn der Emitter für das branching keinen billigen Test findet und bei _branch bleibt
 * (voller Typcheck zur Laufzeit, je Aufruf ein Funktionsobjekt je branch). Markiert wird das
 * Argument oder der Kopf des branches, an dem es scheitert.
 */
function checkBranchingFallback(
	checkResult: CheckResult,
	branching: ParseBranching,
	errors: CompilerError[],
): void {
	const result = getBranchDispatchOrFallback(checkResult, branching);
	if (!('reason' in result)
		|| result.reason === 'unknown') {
		return;
	}
	const prefix = 'Branching uses the full runtime type check';
	const reportAt = (position: Positioned, reason: string): void => {
		errors.push({
			code: ErrorCode.branchingFallback,
			message: `${prefix}: ${reason}.`,
			startRowIndex: position.startRowIndex,
			startColumnIndex: position.startColumnIndex,
			endRowIndex: position.endRowIndex,
			endColumnIndex: position.endColumnIndex,
		});
	};
	const argumentPosition: Positioned = branching.args ?? branching;
	switch (result.reason) {
		case 'arguments':
			reportAt(argumentPosition, 'a cheap test needs exactly one argument without spread');
			return;
		case 'argumentType':
			reportAt(argumentPosition, `the argument type ${result.whole ? 'is' : 'contains'} ${result.uncheckable}`);
			return;
		case 'branchHead':
			reportAt(getBranchHeadPosition(branching.branches[result.branchIndex]!), 'this branch is not a function with a single type as head');
			return;
		case 'branchTest': {
			reportAt(getBranchHeadPosition(branching.branches[result.branchIndex]!), `no cheap test separates ${result.head} from ${result.remaining.join(' ')}`);
			return;
		}
	}
}

/** Der Kopf eines Funktionsliterals, sonst der ganze branch. */
function getBranchHeadPosition(branch: ParseValueExpression): Positioned {
	return branch.type === 'functionLiteral'
		&& !branch.isRestOfBlock
		? branch.params
		: branch;
}

/** Jede Funktion, das Ziel von checkIsFunction. */
const anyFunctionType = createCompileTimeFunctionType(builtinAny, builtinAny, 'unknown');

/**
 * Meldet, wenn der Ausdruck sicher keine Funktion ist. Genutzt für branches und für den
 * aufgerufenen Ausdruck eines functionCalls — beide unterscheiden sich nur in code und message.
 * Für any und unaufgelöste Referenzen ist das Ergebnis unbekannt, gemeldet wird also nur, wenn es
 * feststeht.
 * Liefert false, wenn gemeldet wurde. Der Aufrufer kann daran erkennen, dass die weitere
 * Auswertung als Funktion sinnlos ist.
 */
function checkIsFunction(
	checkResult: CheckResult,
	expression: TypedExpression,
	code: ErrorCode,
	message: string,
	errors: CompilerError[],
): boolean {
	const functionAssignability = checkAssignability(getTypeInfo(checkResult, expression)!.type, anyFunctionType);
	if (functionAssignability.assignable === 'no') {
		errors.push({
			code: code,
			message: `${message}\n${typeErrorToString(functionAssignability.error)}`,
			startRowIndex: expression.startRowIndex,
			startColumnIndex: expression.startColumnIndex,
			endRowIndex: expression.endRowIndex,
			endColumnIndex: expression.endColumnIndex,
		});
		return false;
	}
	return true;
}
