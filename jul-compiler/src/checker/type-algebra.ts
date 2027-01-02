import { equal, _Fraction, _fractionToString, _getDecimalPlaces, _isOfType, toFloat } from '../runtime/runtime.js';
import { tryBuildCallable, typeToConstantValue } from './constant-folding.js';
import { getAliasSymbolType } from './check-result.js';
import {
	CompileTimeAccessType,
	CompileTimeAliasType,
	CompileTimeBoundType,
	CompileTimeComplementType,
	CompileTimeFields,
	RegexGroup,
	CompileTimeLengthOfType,
	RegexType,
	CompileTimeOperationType,
	getOperands,
	getOwnLiteralField,
	isOperationType,
	mapFieldTypes,
	CompileTimeConditionalType,
	CompileTimeDictionaryLiteralType,
	FractionLiteralType,
	CompileTimeDictionaryType,
	CompileTimeFunctionType,
	CompileTimeIndexRangeType,
	CompileTimeIntersectionType,
	CompileTimeKeyOfType,
	CompileTimeListType,
	CompileTimePredicateType,
	CompileTimeStreamType,
	CompileTimeTupleType,
	CompileTimeType,
	CompileTimeTypeOfType,
	CompileTimeUnionType,
	LengthTerm,
	ConditionalTypeBranch,
	Parameter,
	ParameterReference,
	ParametersType,
	ResolvedType,
	TextLiteralType,
	TypePurity,
	builtinAny,
	builtinInvalid,
	builtinBoolean,
	builtinEmpty,
	builtinError,
	builtinFloat,
	builtinFraction,
	builtinInteger,
	builtinNever,
	builtinText,
	createBooleanLiteral,
	createCompileTimeAddType,
	createCompileTimeSubtractType,
	createCompileTimeFloatResultType,
	createCompileTimeAliasType,
	createCompileTimeBoundType,
	createCompileTimeComplementType,
	createCompileTimeConcatType,
	createCompileTimeConditionalType,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeDictionaryType,
	createCompileTimeFunctionType,
	createCompileTimeIndexRangeType,
	createCompileTimeIntersectionType,
	createCompileTimeLengthOfType,
	createCompileTimeKeyOfType,
	createCompileTimeListType,
	getPathLengthTerm,
	createFreshLengthTerm,
	createCompileTimeMapElementsType,
	createCompileTimePredicateType,
	createCompileTimeStreamType,
	createCompileTimeTupleType,
	createCompileTimeTypeOfType,
	createCompileTimeUnionType,
	clearInternedTypes,
	createCompileTimeValueAsType,
	createCompileTimeWithElementAtType,
	createFloatLiteral,
	createIntegerLiteral,
	createCompileTimeAccessType,
	createParametersType,
	createTextLiteral,
	discardName,
	createUnknownWithout,
	forEachChildType,
	getExcludedFromUnknown,
	getFunctionTypeFacts,
	getOwnField,
	createBoundParameterReference,
	createUnsealedFunctionIdentity,
	sealFunctionIdentity,
	type SealedFunctionIdentity,
	createParameterReference,
	mapChildTypes,
	type FloatOperation,
	type FunctionIdentity,
	type FunctionTypeFacts,
	type NoUpperBoundView,
	type SymbolDefinition,
	type UpperBoundView,
	type UpperBoundViewOf,
} from '../syntax-tree.js';
import { elementsEqual, fieldsEqual, isDefined, isNonEmpty, map, mapDictionary } from '../util.js';
import { checkerStats } from './checker-stats.js';
import { Allowance, AssumptionStack, clearResultCaches, PairCache, recordProvisionalRead, TypeCache, TypeListCache, verifyRememberedResults } from './result-cache.js';
import { getNameFromValue, isInsideFunctionLiteral } from '../parser/parser-utils.js';

/**
 * Was ein Typ an Verweisen enthält, je Typobjekt einmal berechnet (getReferenceSummary).
 */
const referenceSummaries = new WeakMap<CompileTimeType, ReferenceSummary>();

/**
 * Der aufgelöste Typ je Anwendungsknoten (Alias mit args), siehe dereferenceAlias.
 */
const aliasApplicationCache = new TypeCache<AliasApplication, CompileTimeType>(dereferenceAliasApplication, isSameTypeResult);

/**
 * Wie viele Anwendungsknoten ein Vergleich höchstens auflöst, bevor er das Paar als zuweisbar
 * annimmt. Der Stapel laufender Alias-Vergleiche erkennt Anwendungen mit gleichen Argumenten
 * wieder (isSameOrSameAliasApplication), aber nicht jede Rekursion wiederholt ihre Argumente -
 * erst das Budget garantiert, dass der Vergleich endet. Gilt für checkAssignability und typeEquals je
 * eigenen Stapel.
 */
const maxAliasApplicationExpansions = 100;

const assignabilityExpansions = new Allowance(maxAliasApplicationExpansions);

const typeEqualsExpansions = new Allowance(maxAliasApplicationExpansions);

//#region benannte Eigenschaften

/**
 * Lesen und Schreiben einer benannten Eigenschaft einer Knotenart, nebeneinander, damit beide
 * zusammenpassen. set liefert undefined, wenn sich die Eigenschaft nicht zurückschreiben lässt
 * (etwa weil sie berechnet ist wie der ElementType eines Tupels).
 */
interface NamedAccess<T extends ResolvedType> {
	get(type: T, name: string): CompileTimeType | undefined;
	set(type: T, name: string, value: CompileTimeType): CompileTimeType | undefined;
}

type NamedAccessTable = { [K in ResolvedType['julType']]?: NamedAccess<Extract<ResolvedType, { julType: K; }>> };

function withReturnOrParamsType(
	functionType: CompileTimeFunctionType,
	name: string,
	value: CompileTimeType,
): CompileTimeFunctionType | undefined {
	const paramsType = name === 'ParamsType' ? value : functionType.ParamsType;
	const returnType = name === 'ReturnType' ? value : functionType.ReturnType;
	if (paramsType === functionType.ParamsType
		&& returnType === functionType.ReturnType) {
		return undefined;
	}
	// Der Aliasname beschriebe die geänderte Signatur nicht mehr.
	return createCompileTimeFunctionType(paramsType, returnType, functionType.purity, undefined, getFunctionTypeFacts(functionType));
}

function withDictionaryLiteralField(
	type: Extract<ResolvedType, { julType: 'dictionaryLiteral'; }>,
	name: string,
	value: CompileTimeType,
): CompileTimeType | undefined {
	if (!Object.hasOwn(type.Fields, name)) {
		return undefined;
	}
	return createCompileTimeDictionaryLiteralType({ ...type.Fields, [name]: { type: value, optional: false } }, type.complete, type.declaration);
}

/** Eingebaute Typen, deren Instanzen Felder haben. decimal und fractionLiteral haben die von fraction. */
type InstanceFieldsOwner = 'error' | 'fraction';

/**
 * Die Felder der Instanzen eingebauter Typen, je das Record-Typ-Literal aus `Error = native(Type [...])` in
 * der core-lib. Gesetzt von initCoreLib, davor haben die Instanzen keine Felder.
 */
const instanceFieldsTypes = new Map<InstanceFieldsOwner, CompileTimeDictionaryLiteralType>();

/** undefined, wenn der Typ kein eingebauter mit Instanzfeldern ist. */
export function getInstanceFieldsType(type: CompileTimeType): CompileTimeDictionaryLiteralType | undefined {
	switch (type.julType) {
		case 'error':
			return instanceFieldsTypes.get('error');
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
			return instanceFieldsTypes.get('fraction');
		default:
			return undefined;
	}
}

export function setInstanceFieldsType(owner: InstanceFieldsOwner, fieldsType: CompileTimeDictionaryLiteralType): void {
	instanceFieldsTypes.set(owner, fieldsType);
}

const instanceFieldAccess = {
	get: (type: CompileTimeType, name: string) => {
		const fieldsType = getInstanceFieldsType(type);
		return fieldsType && valueFieldAccess.dictionaryLiteral!.get(fieldsType, name);
	},
	// Die Felder stehen in der core-lib fest.
	set: () => undefined,
};

/**
 * Felder eines Werts: `x/name`, wobei x einen Wert dieses Typs hat (`point/x`, `e/message`). Die
 * Einträge für Funktion und Stream tragen auch deren Typeigenschaften, typePropertyAccess übernimmt
 * sie. Über einen Wert gelesen werden sie nicht, siehe isTypePropertyOfValue.
 */
export const valueFieldAccess: NamedAccessTable = {
	dictionaryLiteral: {
		// Ein Feld mit ? kann im Wert fehlen, gelesen ergibt es dann Empty.
		get: (type, name) => {
			const field = getOwnLiteralField(type.Fields, name);
			return field?.optional
				? createNormalizedUnionType([builtinEmpty, field.type])
				: field?.type;
		},
		set: withDictionaryLiteralField,
	},
	dictionary: {
		// Der Typ nennt die Schlüssel nicht, jeder kann im Wert fehlen, gelesen ergibt er dann Empty.
		get: type => createNormalizedUnionType([builtinEmpty, type.ElementType]),
		// Der Typ eines Felds sagt nichts über die übrigen, der Elementtyp folgt nicht daraus.
		set: () => undefined,
	},
	error: instanceFieldAccess,
	fraction: instanceFieldAccess,
	decimal: instanceFieldAccess,
	// Zähler und Nenner stehen fest, der deklarierte Feldtyp wäre nur die Obermenge.
	fractionLiteral: {
		get: (type, name) => {
			switch (name) {
				case 'numerator':
				case 'denominator':
					return createIntegerLiteral(type[name]);
				default:
					return undefined;
			}
		},
		set: () => undefined,
	},
	function: {
		get: (type, name) => {
			switch (name) {
				case 'ParamsType':
					return openWithBounds(type, type.ParamsType);
				case 'ReturnType':
					return openWithBounds(type, type.ReturnType);
				case 'PredicateIfTrue':
					// Any als neutrales Element von And: ohne erkannte Prädikat-Form (kein
					// .predicate) soll die Projektion den ElementType unverändert lassen,
					// statt ihn fälschlich einzuschränken.
					return type.predicate
						? openWithBounds(type, type.predicate.ifTrue)
						: builtinAny;
				default:
					return undefined;
			}
		},
		set: withReturnOrParamsType,
	},
	parameters: {
		get: (type, name) => type.singleNames.find(parameter => parameter.name === name)?.type,
		set: (type, name, value) => {
			const index = type.singleNames.findIndex(parameter => parameter.name === name);
			if (index === -1) {
				return undefined;
			}
			const singleNames = type.singleNames.map((parameter, parameterIndex) =>
				parameterIndex === index
					? { name: parameter.name, type: value }
					: parameter);
			return createParametersType(singleNames, type.rest);
		},
	},
	stream: {
		get: (type, name) => name === 'ValueType' ? type.ValueType : undefined,
		set: (type, name, value) => name === 'ValueType'
			? createCompileTimeStreamType(value, type.finite)
			: undefined,
	},
};

/**
 * Eigenschaften eines Typs: `TypeOf(x)/name` (`TypeOf(values)/ElementType`).
 */
/**
 * Die Namen, unter denen typePropertyAccess eine Eigenschaft des Typs liefert, die kein Feld seiner Werte
 * ist. Wer der Tabelle eine solche Eigenschaft hinzufügt, nimmt ihren Namen hier auf.
 */
const typePropertyNames: ReadonlySet<string> = new Set([
	'ElementType',
	'NamedCaptures',
	'UnnamedCaptures',
	'ParamsType',
	'ReturnType',
	'PredicateIfTrue',
	'ValueType',
]);

export const typePropertyAccess: NamedAccessTable = {
	dictionary: {
		get: (type, name) => name === 'ElementType' ? type.ElementType : undefined,
		set: (_type, name, value) => name === 'ElementType'
			? createCompileTimeDictionaryType(value)
			: undefined,
	},
	dictionaryLiteral: {
		// Als Dictionary gelesen (toList, getField) sind die Elemente eines Records die Werte seiner Felder. Ein Feld,
		// das selbst ElementType heißt, geht vor.
		get: (type, name) => getOwnField(type.FieldTypes, name)
			?? (name === 'ElementType' && type.complete
				? createNormalizedUnionType(Object.values(type.FieldTypes))
				: undefined),
		set: withDictionaryLiteralField,
	},
	list: {
		get: (type, name) => name === 'ElementType' ? type.ElementType : undefined,
		set: (_type, name, value) => name === 'ElementType'
			? createCompileTimeListType(value)
			: undefined,
	},
	tuple: {
		get: (type, name) => name === 'ElementType'
			? createNormalizedUnionType(type.ElementTypes)
			: undefined,
		// Die Union der Elemente lässt sich nicht auf die einzelnen Positionen zurückverteilen.
		set: () => undefined,
	},
	regex: {
		get: (type, name) => {
			switch (name) {
				case 'NamedCaptures':
					return getRegexNamedCaptures(type);
				case 'UnnamedCaptures':
					return getRegexUnnamedCaptures(type);
				default:
					return undefined;
			}
		},
		// Die Captures folgen aus den Gruppen, nicht umgekehrt.
		set: () => undefined,
	},
	// Signatur und Werttyp sind Eigenschaften des Typs, derselbe Zugriff wie über einen Wert.
	function: valueFieldAccess.function,
	parameters: valueFieldAccess.parameters,
	stream: valueFieldAccess.stream,
};

function getRegexCaptureType(group: RegexGroup): CompileTimeType {
	return group.optional
		? createNormalizedUnionType([builtinEmpty, builtinText])
		: builtinText;
}

/**
 * Die benannten Captures eines Matches: ein Record mit einem Feld je benannter Gruppe, Empty ohne
 * benannte Gruppen (match.groups ist dann undefined).
 */
export function getRegexNamedCaptures(type: RegexType): CompileTimeType {
	if (!type.Groups) {
		return createNormalizedUnionType([
			builtinEmpty,
			createCompileTimeDictionaryType(createNormalizedUnionType([builtinEmpty, builtinText])),
		]);
	}
	const fields: CompileTimeFields = {};
	type.Groups.forEach(group => {
		if (group.name !== undefined) {
			fields[group.name] = { type: getRegexCaptureType(group), optional: false };
		}
	});
	return Object.keys(fields).length
		? createCompileTimeDictionaryLiteralType(fields, true)
		: builtinEmpty;
}

/**
 * Die Captures eines Matches nach Position: das ganze Match, dann jede Gruppe in der Reihenfolge der
 * öffnenden Klammern, benannte eingeschlossen.
 */
export function getRegexUnnamedCaptures(type: RegexType): CompileTimeType {
	if (!type.Groups) {
		return createCompileTimeListType(createNormalizedUnionType([builtinEmpty, builtinText]));
	}
	return createCompileTimeTupleType([builtinText, ...type.Groups.map(getRegexCaptureType)]);
}

function regexGroupsEqual(
	first: readonly RegexGroup[] | undefined,
	second: readonly RegexGroup[] | undefined,
): boolean {
	if (!first || !second) {
		return first === second;
	}
	return first.length === second.length
		&& first.every((group, index) =>
			group.name === second[index]!.name
			&& group.optional === second[index]!.optional);
}

/**
 * Jeder Regex passt zum allgemeinen. Zwei konkrete passen, wenn ihre Captures passen.
 */
function isRegexAssignable(sourceType: RegexType, targetType: RegexType): TypeAssignability {
	if (!targetType.Groups || regexGroupsEqual(sourceType.Groups, targetType.Groups)) {
		return { assignable: 'yes' };
	}
	if (!sourceType.Groups) {
		return getDefaultTypeError(sourceType, targetType);
	}
	const named = checkAssignability(getRegexNamedCaptures(sourceType), getRegexNamedCaptures(targetType));
	if (named.assignable !== 'yes') {
		return getDefaultTypeError(sourceType, targetType);
	}
	const unnamed = checkAssignability(getRegexUnnamedCaptures(sourceType), getRegexUnnamedCaptures(targetType));
	return unnamed.assignable === 'yes'
		? unnamed
		: getDefaultTypeError(sourceType, targetType);
}

/**
 * `Regex` für den allgemeinen, sonst die Gruppen in Klammern: der Name, `_` ohne Namen, `?` bei einer
 * optionalen Gruppe.
 */
function regexTypeToString(type: RegexType): string {
	if (!type.Groups) {
		return 'Regex';
	}
	const groups = type.Groups.map(group => `${group.name ?? '_'}${group.optional ? '?' : ''}`);
	return `Regex(${groups.join(' ')})`;
}

export function getNamedAccess(table: NamedAccessTable, type: ResolvedType): NamedAccess<ResolvedType> | undefined {
	return table[type.julType] as NamedAccess<ResolvedType> | undefined;
}

//#endregion benannte Eigenschaften

/** Ab dieser Länge wird eine Klammerform mehrzeilig geschrieben. */
const maxLineWidth = 80;

const maxFieldsInTypeDump = 5;

/** Notbremse gegen eine Alias-Kette ohne Ende. */
const maxAliasDepth = 100;

/**
 * Alias-Paare, deren Vergleich gerade läuft.
 * Ein Zyklus im Typgraph führt zwingend über einen Alias - nur er kann zurückverweisen -,
 * deshalb genügt die Besuchsmenge dort. Modul-Slot statt CheckContext-Feld, weil die
 * Typvergleiche (checkAssignability, typeEquals) keinen CheckContext bekommen; sie sind synchron und
 * nicht reentrant.
 */
const aliasComparisonsInProgress = new AssumptionStack<{ args: CompileTimeType; target: CompileTimeType; }>();

/** Wie aliasComparisonsInProgress, aber für typeEquals - eine eigene Rekursion. */
const aliasEqualityInProgress = new AssumptionStack<{ first: CompileTimeType; second: CompileTimeType; }>();

//#region Ergebnis-Caches

const assignabilityCache = new PairCache<TypeAssignability>(
	false,
	checkAssignabilityUncached,
	(first, second) => first.assignable === second.assignable);
const typeEqualsCache = new PairCache<boolean>(true, typeEqualsUncached, (first, second) => first === second);
const typesOverlapCache = new PairCache<Ternary>(true, typesOverlapUncached, (first, second) => first === second);
const unionCache = new TypeListCache<CompileTimeType>(createNormalizedUnionTypeUncached, isSameTypeResult);
const intersectionCache = new TypeListCache<CompileTimeType>(createNormalizedIntersectionTypeUncached, isSameTypeResult);
/** Das Ergebnis von upperBoundOf je Typ. Bei einem Typ ohne Platzhalter ist es der Typ selbst. */
const resolvedTypes = new TypeCache<CompileTimeType, CompileTimeType>(
	type => traversePlaceholdersUncached(type, undefined), isSameTypeResult);
/** Das Ergebnis von getErasedType je Typ. */
const erasedTypes = new TypeCache<CompileTimeType, CompileTimeType>(eraseTypeUncached, isSameTypeResult);
/** Wie resolvedTypes, aber nach unten genähert: an einer Stelle, an der sich die Richtung umkehrt. */
const lowerResolvedTypes = new TypeCache<CompileTimeType, CompileTimeType>(
	type => traversePlaceholdersUncached(type, lowerRootContext), isSameTypeResult);
/** Das Ergebnis von resolveValueTerms je Typ. */
const valueTermTypes = new TypeCache<CompileTimeType, CompileTimeType>(
	type => traversePlaceholdersUncached(type, computeRootContext), isSameTypeResult);

/**
 * Eine Berechnung kann einen frischen Längenterm erzeugen (createFreshLengthTerm), beim nächsten Mal also einen
 * anderen. Solche Typen unterscheiden sich nur im Term, und den zeigt der Text nicht.
 */
function isSameTypeResult(first: CompileTimeType, second: CompileTimeType): boolean {
	return typeEquals(first, second)
		|| typeToString(first, 0, 1) === typeToString(second, 0, 1);
}

/**
 * Leert Interning und alle Caches. Zu Beginn jeder Prüfung (loadFile): Ein gemerktes Ergebnis hält
 * über seine Typen Symbole und damit ganze Syntaxbäume am Leben.
 */
export function clearTypeCaches(): void {
	// Danach hätte ein Pfad einen neuen Längenterm, und die Neuberechnung ergäbe einen anderen Typ.
	verifyResultCaches();
	clearInternedTypes();
	clearResultCaches();
}

/**
 * Für die Tests: Wirft, wenn ein Cache ein vorläufiges Ergebnis behalten hat (siehe verifyRememberedResults).
 * Ohne JUL_VERIFY_RESULT_CACHES ist nichts aufgezeichnet.
 */
export function verifyResultCaches(): void {
	verifyRememberedResults(value =>
		typeof value === 'object' && value !== null && 'julType' in value
			? typeToString(value as CompileTimeType, 0, 1)
			: JSON.stringify(value));
}

//#endregion Ergebnis-Caches

/**
 * Notbremse für die Vergleichsrekursion.
 * Die Besuchsmengen decken Zyklen ab; eine sehr tiefe, nicht zyklische Verschachtelung läuft an
 * ihnen vorbei und kippt irgendwann in den Stack Overflow (gemessen ab rund 4000 Ebenen, je nach
 * Plattform). Der Wert liegt bewusst weit darunter und weit über jeder realen Verschachtelung -
 * eine Notbremse, die selbst am Abgrund steht, ist keine.
 */
const maxTypeComparisonDepth = 100;

const typeComparisonDepth = new Allowance(maxTypeComparisonDepth);

const typeEqualsDepth = new Allowance(maxTypeComparisonDepth);

/**
 * Einheit für eine Einrückungsebene in generiertem Diagnosetext (Fehlerketten, Typ-Dumps) -
 * geteilt zwischen indentLines und bracketedExpressionToString, damit beide nie auseinanderlaufen
 * (Fund im echten yugioh-Fehlerbild: Tabs vs. Leerzeichen mischten sich, weil beide Stellen ihre
 * eigene Einrückung hatten). Leerzeichen statt Tabs: das ist generierter Diagnosetext, kein
 * Quellcode (JULs Tab-Konvention gilt dort) - ein Tab-Zeichen rendert je nach Terminal/Editor-
 * Tabstop unterschiedlich breit, Leerzeichen sind überall gleich breit.
 */
const indentUnit = '  ';

/**
 * Ab wie vielen Choices die Teilmengen-Elimination in createNormalizedUnionType übersprungen
 * wird, um O(n²) checkAssignability-Aufrufe bei großen Unions zu vermeiden (wie TypeScript es bei
 * getUnionType(..., UnionReduction.Subtype) macht). Wert durch Messung belegt, nicht geschätzt.
 * Muss vor CompileTimePositiveInteger stehen, weil das schon beim Modul-Load
 * createNormalizedUnionType aufruft.
 */
const subtypeReductionLimit = 20;

/**
 * Ab dieser Länge bildet MapElements ein Tupel nicht mehr je Position ab, sondern alle Positionen
 * mit der Union der Elemente. Je Position entstehen sonst n verschiedene Typen, die weiter hinten
 * (etwa in removeSubtypes) quadratisch kosten.
 */
const maxMappedPositions = 50;

/**
 * Die Länge einer Kollektion, die nicht Empty ist: mindestens 1.
 */
const CompileTimePositiveInteger = createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(0n));

//#region dereference

/**
 * Faltet einen Zugriff so weit, wie die Position beweisbar ist: existiert sie, kommt ihr Typ
 * heraus; existiert sie nachweislich nicht, Empty; ist es nicht entscheidbar, die Vereinigung
 * aller Positionen. Ein noch unaufgelöster Schlüssel bleibt als Knoten stehen.
 */
export function dereferenceNestedKeyFromObject(
	rawNestedKey: string | number | CompileTimeType,
	rawSource: CompileTimeType,
): CompileTimeType | undefined {
	const nestedKey = typeof rawNestedKey === 'object'
		? resolveAlias(rawNestedKey)
		: rawNestedKey;
	const source = resolveAlias(rawSource);
	if (typeof nestedKey === 'string') {
		return dereferenceNestedKeyFromObject(createTextLiteral(nestedKey), source);
	}
	if (typeof nestedKey === 'number') {
		return dereferenceNestedKeyFromObject(createIntegerLiteral(BigInt(nestedKey)), source);
	}
	switch (nestedKey.julType) {
		case 'or': {
			// Jeder Choice ist ein eigener Zugriff. Sonst gälte die ganze Union als "steht nicht
			// fest", obwohl Or(1 2) auf einem Zweituple jede Position beweisbar trifft.
			const choices = nestedKey.ChoiceTypes
				.map(keyChoice => dereferenceNestedKeyFromObject(keyChoice, source))
				.filter((type): type is CompileTimeType => !!type);
			return createNormalizedUnionType(choices);
		}
		case 'integerLiteral': {
			const index = Number(nestedKey.value);
			const dereferenced = dereferenceIndexFromObject(index, source);
			if (dereferenced) {
				return dereferenced;
			}
			// Nur wo die Länge feststeht, heißt ein Fehlschlag "die Position gibt es nicht".
			return hasKnownLength(source)
				? builtinEmpty
				: dereferenceUnknownKeyFromObject(nestedKey, source);
		}
		case 'textLiteral': {
			const dereferenced = dereferenceNameFromObject(nestedKey.value, source);
			if (dereferenced) {
				return dereferenced;
			}
			return hasKnownFields(source)
				? builtinEmpty
				: dereferenceUnknownKeyFromObject(nestedKey, source);
		}
		case 'lengthOf': {
			// Der Index ist beweisbar die Länge genau dieser Quelle: bei einer List ist er
			// damit nie zu groß (er trifft exakt das letzte Element) und nie 0 (lengthOf.Source
			// ist per Konstruktion nie Empty, siehe getLengthFromType). Kein Empty im Ergebnis.
			// "Genau dieser Quelle" heißt: derselbe Längen-Term (typeEquals vergleicht ihn mit).
			// Ohne Term gälte die Länge jeder Liste gleichen Typs als Beweis
			// (docs/backlog/laengen-terme.md).
			// Mit Abstand (Länge - 1) fehlt die Untergrenze, siehe getElementTypeWithinLength.
			const elementType = getElementTypeWithinLength(nestedKey, source);
			if (elementType) {
				return elementType;
			}
			return dereferenceUnknownKeyFromObject(nestedKey, source);
		}
		case 'indexRange':
			return dereferenceIndexRangeFromObject(nestedKey, source);
		default: {
			// Ein Platzhalter kann sich noch zu einem Literal auflösen, der Knoten bleibt also
			// stehen. Nur ein aufgelöster, aber unbestimmter Schlüssel (PositiveInteger, Any)
			// heißt wirklich "die Position steht nicht fest".
			if (awaitsCallSite(nestedKey)) {
				return createCompileTimeAccessType(source, nestedKey);
			}
			// Länge minus Konstante mit Untergrenze aus einer Verengung (count - 1 bei count > 1).
			const elementType = getElementTypeWithinLength(nestedKey, source);
			if (elementType) {
				return elementType;
			}
			// Liegt er zwischen zwei Grenzen, stehen zumindest die möglichen Positionen fest.
			const range = getIntegerRange(nestedKey);
			return range?.isInteger
				? dereferenceIntegerRangeFromObject(range, nestedKey, source)
				: dereferenceUnknownKeyFromObject(nestedKey, source);
		}
	}
}

/**
 * Der Index liegt irgendwo in range: dann sind genau die Positionen darin möglich, und Empty nur,
 * wenn range über die Länge hinausreicht. Die Positionen werden direkt gewählt statt als
 * Or(1 2 … n) aufgezählt, damit ein großer Bereich keine große Union erzeugt.
 */
function dereferenceIntegerRangeFromObject(
	range: IntegerRange,
	nestedKey: CompileTimeType,
	rawSource: CompileTimeType,
): CompileTimeType | undefined {
	const source = resolveAlias(rawSource);
	if (source.julType === 'or'
		|| (source.julType === 'and' && !awaitsCallSite(source))) {
		return distributeOverChoices(source, choice => dereferenceIntegerRangeFromObject(range, nestedKey, choice));
	}
	switch (source.julType) {
		case 'tuple': {
			const length = BigInt(source.ElementTypes.length);
			const first = range.min === undefined || range.min < 1n ? 1n : range.min;
			const last = range.max === undefined || range.max > length ? length : range.max;
			const choices: CompileTimeType[] = [];
			for (let position = first; position <= last; position++) {
				choices.push(source.ElementTypes[Number(position) - 1]!);
			}
			const reachesOutside = range.min === undefined
				|| range.min < 1n
				|| range.max === undefined
				|| range.max > length;
			if (reachesOutside) {
				choices.push(builtinEmpty);
			}
			return createNormalizedUnionType(choices);
		}
		// Wie bei einem Literal: nur die erste Position ist beweisbar belegt.
		case 'list':
			return range.min !== undefined
				&& range.min >= 1n
				&& range.max !== undefined
				&& range.max <= 1n
				? source.ElementType
				: createNormalizedUnionType([builtinEmpty, source.ElementType]);
		default:
			return dereferenceUnknownKeyFromObject(nestedKey, source);
	}
}

/**
 * Der Schlüssel steht nicht fest, die Quelle schon: dann ist jede ihrer Positionen möglich,
 * dazu Empty, weil der Schlüssel danebenliegen kann.
 * Nur für Kollektionen mit Positionen. Ein Dictionary fällt bewusst auf Any: die Vereinigung
 * seiner Feldtypen ist zwar genauer, erzeugt aber Typen, an denen die weitere Prüfung erstickt -
 * gemessen hat sie parse+check vervierfacht.
 */
function dereferenceUnknownKeyFromObject(
	nestedKey: CompileTimeType,
	rawSource: CompileTimeType,
): CompileTimeType | undefined {
	const source = resolveAlias(rawSource);
	if (waitsWithOperation(source, true)) {
		return createCompileTimeAccessType(source, nestedKey);
	}
	switch (source.julType) {
		case 'empty':
			return builtinEmpty;
		case 'any':
			return builtinAny;
		case 'invalid':
			return builtinInvalid;
		// Einen Wert vom Typ Never gibt es nicht, also auch keine Position (wie dereferenceIndexFromObject).
		case 'never':
			return builtinNever;
		case 'tuple':
			return createNormalizedUnionType([builtinEmpty, ...source.ElementTypes]);
		case 'list':
			return createNormalizedUnionType([builtinEmpty, source.ElementType]);
		case 'or':
			return distributeOverChoices(source, choice => dereferenceUnknownKeyFromObject(nestedKey, choice));
		// Mit Platzhalter wartet der Schnitt als Ganzes (wie in dereferenceFromIntersection).
		case 'and':
			return awaitsCallSite(source)
				? createCompileTimeAccessType(source, nestedKey)
				: distributeOverChoices(source, choice => dereferenceUnknownKeyFromObject(nestedKey, choice));
		case 'concat': {
			// Der Schlüssel zählt über alle Quellen. In einer einzelnen Quelle kann er jede Position treffen, für
			// eine offene Quelle bleibt deshalb nicht dieser Schlüssel stehen, sondern irgendeine Position.
			const dereferencedSources = source.Sources
				.map(sourceType => dereferenceUnknownKeyFromObject(positionIndexType, sourceType))
				.filter((type): type is CompileTimeType => !!type);
			return createNormalizedUnionType(dereferencedSources);
		}
		case 'access':
		case 'parameterReference':
			return createCompileTimeAccessType(source, nestedKey);
		case 'typeOf':
			return dereferenceUnknownKeyFromObject(nestedKey, source.value);
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge und hat deren Gestalt.
		case 'predicate':
			return dereferenceUnknownKeyFromObject(nestedKey, source.UpperBound);
		// Weder Positionen noch benannte Felder mit unbekanntem Schlüssel bekannt - bisheriges,
		// unverändertes Verhalten wie vor der Exhaustivitätsprüfung: permissiv wie 'any'.
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'dictionary':
		case 'dictionaryLiteral':
		case 'error':
		case 'regex':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'function':
		case 'bound':
		case 'integer':
		case 'integerLiteral':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'lengthOf':
		case 'keyOf':
		case 'not':
		case 'parameters':
		case 'indexRange':
		case 'stream':
		case 'text':
		case 'textLiteral':
		case 'mapElements':
		case 'type':
		case 'conditional':
		case 'withElementAt':
		case 'valueAsType':
			return builtinAny;
		default: {
			const assertNever: never = source;
			throw new Error('Unexpected source.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Kennt dieser Typ seine Feldmenge?
 * Nur dann heißt ein fehlgeschlagenes dereferenceNameFromObject "das Feld gibt es nicht".
 * Bei allen anderen liefert es undefined, weil der Typ noch nicht ausgewertet ist oder
 * dereferenceNameFromObject ihn nicht behandelt — daraus darf kein Fehler werden.
 */
export function hasKnownFields(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'empty':
		case 'dictionary':
			// dereferenceNameFromObject liefert für JEDEN Namen einen Treffer (vakuos bei Empty,
			// den ElementType bei dictionary) - nie undefined. Damit ist die Feldmenge in dem
			// Sinn, den dieser Test braucht (kann dereferenceNameFromObject je scheitern?),
			// bereits vollständig entschieden.
			return true;
		case 'dictionaryLiteral':
			return type.complete;
		case 'error':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'function':
		case 'parameters':
		case 'stream':
			return true;
		case 'or':
			// Jeder Choice muss selbst entscheidbar sein - erst dann ist auch für die ganze
			// Union feststellbar, ob ein Feld existiert (siehe dereferenceNameFromObject,
			// case 'or': das setzt genau diese Entscheidbarkeit je Choice voraus).
			return type.ChoiceTypes.every(choiceType => !canHaveFields(choiceType) || hasKnownFields(choiceType));
		// Ein Feld des Schnitts gibt es nur, wenn es jeder Operand hat (dereferenceFromIntersection).
		// Kennt einer seine Feldmenge, heißt sein Fehlschlag schon "das Feld gibt es nicht".
		case 'and':
			return !awaitsCallSite(type)
				&& type.ChoiceTypes.some(hasKnownFields);
		// Die Felder eines Typwerts sind die Eigenschaften seiner Typart (dereferenceNameFromObjectType).
		// Ohne diesen Fall stiege der Zugriff beim Fehlschlag in den Wert ab: Aus der fehlenden
		// Eigenschaft würde ein Feldzugriff auf den Wert, und die Definitionsstelle meldete nichts.
		case 'typeOf':
			return hasKnownTypeProperties(type.value);
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge.
		case 'predicate':
			return hasKnownFields(type.UpperBound);
		default:
			return false;
	}
}

/**
 * Kennt diese Typart die Menge ihrer Eigenschaften (`TypeOf(x)/name`, siehe
 * dereferenceNameFromObjectType)? Nur dann heißt eine fehlende Eigenschaft "gibt es nicht".
 */
function hasKnownTypeProperties(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		// Wie bei hasKnownFields: erst wenn jeder Choice entscheidbar ist.
		case 'or':
			return type.ChoiceTypes.every(hasKnownTypeProperties);
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'bound':
		case 'date':
		case 'dictionary':
		case 'empty':
		case 'error':
		case 'regex':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'function':
		case 'integer':
		case 'integerLiteral':
		case 'list':
		case 'parameters':
		case 'stream':
		case 'text':
		case 'textLiteral':
		case 'tuple':
			return true;
		case 'dictionaryLiteral':
			return type.complete;
		// Platzhalter, Unbekanntes und Typen, deren Gestalt erst eine weitere Auswertung zeigt.
		case 'add':
		case 'and':
		case 'any':
		case 'concat':
		case 'conditional':
		case 'indexRange':
		case 'invalid':
		case 'lengthOf':
		case 'keyOf':
		case 'mapElements':
		case 'access':
		case 'never':
		case 'not':
		case 'parameterReference':
		case 'predicate':
		case 'subtract':
		case 'floatResult':
		case 'type':
		case 'typeOf':
		case 'withElementAt':
		case 'valueAsType':
			return false;
		default: {
			const assertNever: never = type;
			throw new Error('Unexpected julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Kennt dieser Typ seine Länge?
 * Nur dann heißt ein fehlgeschlagenes dereferenceIndexFromObject "der Index liegt daneben".
 * Eine List hat keine bekannte Länge, dort ist kein Index zu weit. Bei einer Union muss jeder Choice seine
 * Länge kennen.
 */
export function hasKnownLength(type: CompileTimeType): boolean {
	const resolved = resolveAlias(type);
	switch (resolved.julType) {
		case 'empty':
		case 'tuple':
			return true;
		case 'or':
			return resolved.ChoiceTypes.every(hasKnownLength);
		// Ein Wert des Schnitts liegt in jedem Operanden, eine bekannte Länge genügt.
		case 'and':
			return resolved.ChoiceTypes.some(hasKnownLength);
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge.
		case 'predicate':
			return hasKnownLength(resolved.UpperBound);
		default:
			return false;
	}
}

/**
 * Kann dieser Typ überhaupt benannte Felder tragen?
 * Ein Nein heißt: der Name liegt nicht daneben, er passt gar nicht zur Art der Quelle.
 * Im Zweifel ja, damit aus "weiß ich nicht" kein Fehler wird.
 */
export function canHaveFields(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'bound':
		case 'date':
		case 'float':
		case 'floatLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'keyOf':
		case 'lengthOf':
		case 'list':
		case 'text':
		case 'regex':
		case 'textLiteral':
		case 'tuple':
			return false;
		// Ein Wert des Schnitts liegt in jedem Operanden, einer ohne Felder genügt.
		case 'and':
			return type.ChoiceTypes.every(canHaveFields);
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge.
		case 'predicate':
			return canHaveFields(type.UpperBound);
		// Ohne default, damit eine neue Typart hier eine Antwort bekommt.
		case 'access':
		case 'add':
		case 'any':
		case 'concat':
		case 'conditional':
		case 'decimal':
		case 'dictionary':
		case 'dictionaryLiteral':
		case 'empty':
		case 'error':
		case 'floatResult':
		case 'fraction':
		case 'fractionLiteral':
		case 'function':
		case 'indexRange':
		case 'invalid':
		case 'mapElements':
		case 'never':
		case 'not':
		case 'or':
		case 'parameterReference':
		case 'parameters':
		case 'stream':
		case 'subtract':
		case 'type':
		case 'typeOf':
		case 'valueAsType':
		case 'withElementAt':
			return true;
	}
}

/**
 * Liest x/name bei einem Wert x dieses Typs eine Eigenschaft des Typs statt eines Felds des Werts?
 * Die Typeigenschaften eines Typwerts (TypeOf(x)/name) sind es immer.
 */
export function isTypePropertyOfValue(julType: ResolvedType['julType'], name: string): boolean {
	switch (julType) {
		case 'function':
			return name === 'ParamsType' || name === 'ReturnType' || name === 'PredicateIfTrue';
		case 'stream':
			return name === 'ValueType';
		default:
			return false;
	}
}

export function dereferenceNameFromObject(
	name: string,
	rawSourceObjectType: CompileTimeType,
): CompileTimeType | undefined {
	const sourceObjectType = resolveAlias(rawSourceObjectType);
	if (waitsWithOperation(sourceObjectType, false)) {
		return createCompileTimeAccessType(sourceObjectType, name);
	}
	switch (sourceObjectType.julType) {
		case 'empty':
			return builtinEmpty;
		// Einen Wert vom Typ Never gibt es nicht, also auch kein Feld und keine Position, die etwas anderes wäre.
		case 'never':
			return builtinNever;
		case 'any':
			return builtinAny;
		case 'invalid':
			return builtinInvalid;
		case 'function':
		case 'stream':
			// Signatur und Werttyp sind Eigenschaften des Typs, gelesen über TypeOf(s$)/ValueType.
			// Der Wert selbst hat sie nicht, ein Funktionswert hat gar keine Felder.
			if (isTypePropertyOfValue(sourceObjectType.julType, name)) {
				return undefined;
			}
			return getNamedAccess(valueFieldAccess, sourceObjectType)!.get(sourceObjectType, name);
		case 'dictionaryLiteral':
		case 'dictionary':
		case 'error':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'parameters':
			return getNamedAccess(valueFieldAccess, sourceObjectType)!.get(sourceObjectType, name);
		case 'concat':
		case 'list':
		case 'tuple':
			// List/Tuple/Concat tragen keine benannten Felder; gemeldet wird an der Aufrufstelle.
			return undefined;
		case 'access':
		case 'parameterReference':
			return createCompileTimeAccessType(sourceObjectType, name);
		case 'or': {
			const dereferencedChoices: CompileTimeType[] = [];
			// Hat ein Choice das Feld wirklich? Empty liefert für jeden Namen vakuos Empty und zählt nicht,
			// sonst überdeckte es in Or([] [a: X])/b den Tippfehler.
			let isFieldOfSomeChoice = false;
			let isMissingInClosedRecord = false;
			for (const choiceType of sourceObjectType.ChoiceTypes) {
				const dereferenced = dereferenceNameFromObject(name, choiceType);
				if (dereferenced) {
					dereferencedChoices.push(dereferenced);
					if (resolveAlias(choiceType).julType !== 'empty') {
						isFieldOfSomeChoice = true;
					}
					continue;
				}
				// Ein vollständiger Record ist geschlossen: Jedes Feld, das er nicht nennt, ist Empty.
				// Hat ein anderer Choice das Feld, ist es für diesen Choice also Empty.
				const resolvedChoice = resolveAlias(choiceType);
				if (resolvedChoice.julType === 'dictionaryLiteral' && resolvedChoice.complete) {
					isMissingInClosedRecord = true;
					continue;
				}
				// Fehlt das Feld sonst nachweislich (die Art kennt ihre Feldmenge oder kann grundsätzlich
				// keine Felder tragen), ist der Zugriff für die GANZE Union unsicher - ein anderer
				// Choice (z.B. Empty) darf das nicht stillschweigend überdecken. Ein Choice, der nur
				// noch nicht aufgelöst ist (unvollständiges Dictionary), bleibt dagegen unentschieden,
				// und mit ihm die ganze Union.
				return undefined;
			}
			if (isMissingInClosedRecord) {
				// Nennt kein Choice das Feld, ist es wie beim einzelnen Record ein Tippfehler.
				if (!isFieldOfSomeChoice) {
					return undefined;
				}
				dereferencedChoices.push(builtinEmpty);
			}
			// Kein Choice hat etwas beigetragen: unbekannt, nicht die leere Union Never.
			return dereferencedChoices.length
				? createNormalizedUnionType(dereferencedChoices)
				: undefined;
		}
		case 'typeOf': {
			const innerType = sourceObjectType.value;
			return dereferenceNameFromObjectType(name, innerType, sourceObjectType);
		}
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge und hat deren Gestalt.
		case 'predicate':
			return dereferenceNameFromObject(name, sourceObjectType.UpperBound);
		case 'and':
			return dereferenceFromIntersection(
				sourceObjectType,
				sourceObjectType,
				name,
				operand => dereferenceNameFromObject(name, operand));
		// Keine benannten Felder und kein Sonderfall nötig - unverändertes Verhalten wie vor der
		// Exhaustivitätsprüfung.
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'bound':
		case 'integer':
		case 'integerLiteral':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'lengthOf':
		case 'keyOf':
		case 'not':
		case 'indexRange':
		case 'text':
		case 'regex':
		case 'textLiteral':
		case 'mapElements':
		case 'type':
		case 'conditional':
		case 'withElementAt':
		case 'valueAsType':
			return undefined;
		default: {
			const assertNever: never = sourceObjectType;
			throw new Error('Unexpected sourceObjectType.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Der Zugriff auf einen Schnitt.
 * Mit Platzhalter wartet der Schnitt als Ganzes, wie eine offene Rechnung: Erst mit dem eingesetzten
 * Operanden wird geschnitten und dann nachgeschlagen. Pro Operand nachzuschlagen verlöre die
 * Verengung: And(p Not(Empty))/name ergäbe p/name, und das ist für p: Or([] [name: Text]) wieder
 * Or(Empty Text). So bleibt eine Verengung generisch, ohne ihre Wirkung zu verlieren.
 * Ohne Platzhalter liegt ein Wert in And(A B) in A und in B, seine Eigenschaft also in beiden
 * Eigenschaften. Ein Operand ohne Antwort (ein Not, ein Typ ohne diese Eigenschaft) schränkt nichts
 * ein und wird übergangen. Das Ergebnis wird dadurch nur weiter, nie falsch.
 */
/**
 * Wendet eine Operation auf einen Typ an und verteilt sie dabei über Or und And. Die Operation
 * selbst behandelt nur die einfachen Typarten, und keine kann den Fall And vergessen.
 * - Or: jede Choice einzeln, die Ergebnisse vereinigt. Ist eine Choice unbekannt (undefined),
 *   ist es das Ganze.
 * - And: jeder Operand einzeln, die Ergebnisse geschnitten. Das gilt für Operationen, die eine
 *   Teilmenge auf eine Teilmenge abbilden (op(A ∩ B) ⊆ op(A) ∩ op(B)), also für Abbilden, Spread,
 *   Länge und Zugriffe. Ein unbekannter Operand (z.B. Not(Empty)) fällt weg, das Ergebnis ist dann
 *   nur weniger genau. Ein Schnitt mit Platzhalter geht als Ganzes an die Operation, die ihn
 *   aufschiebt, sonst wäre er vorschnell auf die übrigen Operanden verengt. Die Operation darf ihn
 *   deshalb nicht selbst wieder hierher geben, sonst ruft sie sich endlos auf.
 * undefined: über das Ergebnis ist nichts bekannt, der Aufrufer entscheidet, was dann gilt.
 */
function distributeOverChoices(
	rawType: CompileTimeType,
	operation: (rawType: CompileTimeType) => CompileTimeType | undefined,
): CompileTimeType | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'or': {
			const results: CompileTimeType[] = [];
			for (const choice of type.ChoiceTypes) {
				const result = distributeOverChoices(choice, operation);
				if (!result) {
					return undefined;
				}
				results.push(result);
			}
			return createNormalizedUnionType(results);
		}
		case 'and': {
			if (awaitsCallSite(type)) {
				return operation(rawType);
			}
			const results = type.ChoiceTypes
				.map(operand => distributeOverChoices(operand, operation))
				.filter(isDefined);
			switch (results.length) {
				case 0:
					return undefined;
				case 1:
					return results[0];
				default:
					return createNormalizedIntersectionType(results);
			}
		}
		default:
			return operation(rawType);
	}
}

function dereferenceFromIntersection(
	intersection: CompileTimeIntersectionType,
	deferredSource: CompileTimeType,
	key: string | number,
	dereference: (operand: CompileTimeType) => CompileTimeType | undefined,
	intersect: (properties: CompileTimeType[]) => CompileTimeType = createNormalizedIntersectionType,
): CompileTimeType | undefined {
	if (awaitsCallSite(intersection)) {
		return createCompileTimeAccessType(deferredSource, key);
	}
	const properties = intersection.ChoiceTypes
		.map(dereference)
		.filter((type): type is CompileTimeType => !!type);
	switch (properties.length) {
		case 0:
			return undefined;
		case 1:
			return properties[0];
		default:
			return intersect(properties);
	}
}

function dereferenceNameFromObjectType(
	name: string,
	rawInnerType: CompileTimeType,
	sourceObjectType: CompileTimeType,
): CompileTimeType | undefined {
	const innerType = resolveAlias(rawInnerType);
	if (waitsWithOperation(innerType, true)
		|| (innerType.julType === 'and' && awaitsCallSite(innerType))) {
		return accessOpenTypeValue(innerType, sourceObjectType, name);
	}
	// T/a ist der Typ von x/a für ein x vom Typ T, wie bei einem offenen Typ (accessOpenTypeValue). Empty
	// allein hat keine Felder, der Name ist dann ein Tippfehler.
	if (isValueKeyOfOpenType(name)
		&& innerType.julType !== 'empty') {
		const field = dereferenceNameFromObject(name, innerType);
		return field && createCompileTimeTypeOfType(field);
	}
	switch (innerType.julType) {
		case 'dictionary':
		case 'dictionaryLiteral':
		case 'function':
		case 'list':
		case 'parameters':
		case 'regex':
		case 'stream':
		case 'tuple': {
			// Die Tabelle liefert den Typ selbst, der Ausdruck bezeichnet ihn aber als Wert:
			// List(Integer)/ElementType ist der Typ Integer, wie ein geschriebenes Integer auch.
			const property = getNamedAccess(typePropertyAccess, innerType)!.get(innerType, name);
			return property && createCompileTimeTypeOfType(property);
		}
		case 'mapElements':
		case 'access':
		case 'parameterReference':
			return accessOpenTypeValue(innerType, sourceObjectType, name);
		case 'or': {
			// Ein leerer Choice steuert nichts bei (siehe case 'empty'). Weglassen statt TypeOf(Never)
			// vereinigen: Die Union aus Typwerten vereinfacht TypeOf(Never) nicht weg.
			// Hat ein anderer Choice die Eigenschaft nicht, hat sie die Union nicht.
			const dereferencedChoices = innerType.ChoiceTypes.filter(choiceType => resolveAlias(choiceType).julType !== 'empty').map(choiceType => {
				// Der choice braucht seine eigene TypeOf Hülle: sonst entsteht für einen noch
				// nicht aufgelösten choice die Referenz values/ElementType statt
				// TypeOf(values)/ElementType, und die ist nicht auflösbar, weil ElementType
				// eine Eigenschaft des Typs ist und nicht des Werts.
				return dereferenceNameFromObjectType(name, choiceType, createCompileTimeTypeOfType(choiceType));
			});
			return dereferencedChoices.every(isDefined)
				? createNormalizedUnionType(dereferencedChoices)
				: undefined;
		}
		case 'concat': {
			// Gleiches Prinzip wie 'or': jede Quelle einzeln dereferenzieren (mit eigener TypeOf-
			// Hülle, aus demselben Grund wie dort) und die Ergebnisse zur Union zusammenfassen.
			// Eine noch unaufgelöste Quelle (z.B. ein generischer Funktionsparameter hinter einem
			// Spread) liefert über den 'parameterReference'-Fall bereits eine offene
			// access zurück - die Generizität bleibt so erhalten, statt hier auf Any
			// zu kollabieren.
			const dereferencedSources = innerType.Sources.filter(sourceType => resolveAlias(sourceType).julType !== 'empty').map(sourceType => {
				return dereferenceNameFromObjectType(name, sourceType, createCompileTimeTypeOfType(sourceType));
			});
			return dereferencedSources.every(isDefined)
				? createNormalizedUnionType(dereferencedSources)
				: undefined;
		}
		// Empty ist die leere Kollektion: Sie hat keine Elemente, ihr ElementType ist Never. Sonst
		// fiele der Zugriff auf den Feldzugriff des Werts zurück (Empty), und ein leeres Argument
		// brächte ein leeres Element in den Elementtyp, z.B. bei filter auf [...x v] mit x = [].
		case 'empty':
			return name === 'ElementType'
				? createCompileTimeTypeOfType(builtinNever)
				: undefined;
		case 'and':
			// Jeder Operand mit eigener TypeOf-Hülle, aus demselben Grund wie bei 'or'. Die Ergebnisse
			// sind Typwerte: Geschnitten werden die Typen darin, nicht die Werte, denn TypeOf(A) und
			// TypeOf(B) haben als Werte nichts gemeinsam.
			return dereferenceFromIntersection(
				innerType,
				sourceObjectType,
				name,
				operand => dereferenceNameFromObjectType(name, operand, createCompileTimeTypeOfType(operand)),
				properties => createCompileTimeTypeOfType(createNormalizedIntersectionType(properties.map(readAsType))));
		// Den Typ Never bewohnt kein Wert, jede seiner Eigenschaften ist leer. Sonst würde der Zugriff zu
		// Any, und eine Näherung nach unten (ein Parameter unter Not) wüchse zu allem.
		case 'never':
			return createCompileTimeTypeOfType(builtinNever);
		// Keine Eigenschaft mit diesem Namen bekannt - unverändertes Verhalten wie vor der
		// Exhaustivitätsprüfung.
		case 'any':
		case 'invalid':
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'error':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'bound':
		case 'integer':
		case 'integerLiteral':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'lengthOf':
		case 'keyOf':
		case 'not':
		case 'indexRange':
		case 'text':
		case 'textLiteral':
		case 'type':
		case 'typeOf':
		case 'conditional':
		case 'withElementAt':
		// Ein Prädikat als Typwert hat keine benannten Felder wie ElementType.
		case 'predicate':
		case 'valueAsType':
			return undefined;
		default: {
			const assertNever: never = innerType;
			throw new Error('Unexpected innerType.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Ein Zugriff auf einen Typwert, dessen Typ noch offen ist (TypeOf(d)/a, TypeOf(p)/1). Ist der Schlüssel
 * ein Feld oder eine Position des Werts, ist der Typ darunter der Typ von d/a bzw. p/1, und so wird er
 * auch dargestellt: als Zugriff auf den offenen Typ, in TypeOf gehüllt. Sonst stünden für denselben Typ
 * zwei Formen da, zwischen denen keine Regel vermittelt. Eine Eigenschaft des Typs (ElementType,
 * ValueType) hat der Wert nicht, sie bleibt ein Zugriff auf den Typwert.
 */
function accessOpenTypeValue(
	innerType: CompileTimeType,
	sourceObjectType: CompileTimeType,
	key: string | number,
): CompileTimeType {
	return isValueKeyOfOpenType(key)
		? createCompileTimeTypeOfType(createCompileTimeAccessType(innerType, key))
		: createCompileTimeAccessType(sourceObjectType, key);
}

/**
 * Bezeichnet der Schlüssel am offenen Typ ein Feld oder eine Position des Werts? Ein Index immer, ein Name,
 * wenn er keine Eigenschaft des Typs ist: Außer diesen Namen kennt typePropertyAccess nur die Felder eines
 * Records und die Parameter einer Parameterliste, und die hat der Wert genauso. Die Schranke wird dafür
 * nicht gelesen, sie steht bei einem gebundenen Parameter noch gar nicht fest.
 */
function isValueKeyOfOpenType(key: string | number): boolean {
	return typeof key === 'number'
		|| !typePropertyNames.has(key);
}

/**
 * Eine Position eines Typwerts: TypeOf([Integer Text])/1 ist der Typ Integer, als Wert bezeichnet wie
 * bei dereferenceNameFromObjectType.
 */
function dereferenceIndexFromObjectType(
	index: number,
	rawInnerType: CompileTimeType,
	sourceObjectType: CompileTimeType,
): CompileTimeType | undefined {
	const innerType = resolveAlias(rawInnerType);
	if (waitsWithOperation(innerType, true)
		|| (innerType.julType === 'and' && awaitsCallSite(innerType))) {
		return accessOpenTypeValue(innerType, sourceObjectType, index);
	}
	switch (innerType.julType) {
		case 'tuple': {
			const element = innerType.ElementTypes[index - 1];
			return element && createCompileTimeTypeOfType(element);
		}
		case 'mapElements':
		case 'access':
		case 'parameterReference':
			return accessOpenTypeValue(innerType, sourceObjectType, index);
		case 'or': {
			// Wie bei dereferenceNameFromObjectType: jeder Choice mit eigener TypeOf-Hülle.
			const dereferencedChoices = innerType.ChoiceTypes.map(choiceType =>
				dereferenceIndexFromObjectType(index, choiceType, createCompileTimeTypeOfType(choiceType)));
			return dereferencedChoices.every(isDefined)
				? createNormalizedUnionType(dereferencedChoices)
				: undefined;
		}
		case 'and':
			return dereferenceFromIntersection(
				innerType,
				sourceObjectType,
				index,
				operand => dereferenceIndexFromObjectType(index, operand, createCompileTimeTypeOfType(operand)),
				properties => createCompileTimeTypeOfType(createNormalizedIntersectionType(properties.map(readAsType))));
		// Wie bei dereferenceNameFromObjectType: Never hat nur leere Positionen.
		case 'never':
			return createCompileTimeTypeOfType(builtinNever);
		default:
			return undefined;
	}
}

export function dereferenceIndexFromObject(
	index: number,
	rawSourceObjectType: CompileTimeType,
): CompileTimeType | undefined {
	if (rawSourceObjectType === undefined) {
		return undefined;
	}
	const sourceObjectType = resolveAlias(rawSourceObjectType);
	if (waitsWithOperation(sourceObjectType, true)) {
		return createCompileTimeAccessType(sourceObjectType, index);
	}
	switch (sourceObjectType.julType) {
		case 'empty':
			return builtinEmpty;
		// Einen Wert vom Typ Never gibt es nicht, also auch kein Feld und keine Position, die etwas anderes wäre.
		case 'never':
			return builtinNever;
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge und hat deren Gestalt.
		case 'predicate':
			return dereferenceIndexFromObject(index, sourceObjectType.UpperBound);
		case 'dictionaryLiteral':
			// Ein Dictionary trägt keine Positionen; gemeldet wird an der Aufrufstelle.
			return undefined;
		case 'list':
			// List(X) schliesst Empty als Typ aus, ein Wert hat also mindestens ein Element -
			// Index 1 existiert beweisbar. Ab Index 2 ist die Länge weiterhin nicht bekannt.
			return index === 1
				? sourceObjectType.ElementType
				: createNormalizedUnionType([builtinEmpty, sourceObjectType.ElementType]);
		case 'or': {
			// Wie bei den Feldern einer Union (dereferenceNameFromObject): Hat ein Choice die Position, ist sie
			// für ein kürzeres Tupel Empty. Hat sie keiner, liegt der Index daneben, Empty zählt dafür nicht. Trägt
			// ein Choice keine Positionen, ist der Zugriff für die ganze Union unsicher.
			const dereferencedChoices: CompileTimeType[] = [];
			let isPositionOfSomeChoice = false;
			for (const choiceType of sourceObjectType.ChoiceTypes) {
				const dereferenced = dereferenceIndexFromObject(index, choiceType);
				if (!dereferenced
					&& !hasKnownLength(choiceType)) {
					return undefined;
				}
				isPositionOfSomeChoice ||= !!dereferenced && resolveAlias(choiceType).julType !== 'empty';
				dereferencedChoices.push(dereferenced ?? builtinEmpty);
			}
			return isPositionOfSomeChoice
				? createNormalizedUnionType(dereferencedChoices)
				: undefined;
		}
		case 'and':
			return dereferenceFromIntersection(
				sourceObjectType,
				sourceObjectType,
				index,
				operand => dereferenceIndexFromObject(index, operand));
		// Ein offenes MapElements wartet auf seine Quelle, der Zugriff darauf ebenso.
		case 'mapElements':
		case 'access':
		case 'parameterReference':
			return createCompileTimeAccessType(sourceObjectType, index);
		case 'tuple':
			return sourceObjectType.ElementTypes[index - 1];
		case 'typeOf':
			return dereferenceIndexFromObjectType(index, sourceObjectType.value, sourceObjectType);
		case 'concat': {
			// Ein Concat bleibt nur stehen, solange eine Quelle offen ist (siehe concatFromTypes), außer als
			// Argumentliste (createArgumentsType), die niemand dereferenziert.
			// Die Quellen werden abgezählt, solange ihre Länge feststeht; liegt die Position
			// dahinter, hängt sie vom Argument ab, und der Zugriff wartet auf die aufgelösten
			// Quellen, statt verloren zu gehen.
			const deferred = sourceObjectType.Sources.some(awaitsCallSite)
				? createCompileTimeAccessType(sourceObjectType, index)
				: undefined;
			let remainingIndex = index;
			for (const rawSource of sourceObjectType.Sources) {
				const source = resolveAlias(readAsType(rawSource));
				switch (source.julType) {
					case 'empty':
						continue;
					case 'tuple':
						if (remainingIndex <= source.ElementTypes.length) {
							return source.ElementTypes[remainingIndex - 1];
						}
						remainingIndex -= source.ElementTypes.length;
						continue;
					case 'list':
						// Wie im Fall 'list': nur die erste Position ist beweisbar belegt.
						return remainingIndex === 1
							? source.ElementType
							: deferred;
					default:
						return deferred;
				}
			}
			return deferred;
		}
		case 'any':
			return builtinAny;
		case 'invalid':
			return builtinInvalid;
		// Keine Position mit diesem Index bekannt - unverändertes Verhalten wie vor der
		// Exhaustivitätsprüfung.
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'dictionary':
		case 'error':
		case 'regex':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'function':
		case 'bound':
		case 'integer':
		case 'integerLiteral':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'lengthOf':
		case 'keyOf':
		case 'not':
		case 'parameters':
		case 'indexRange':
		case 'stream':
		case 'text':
		case 'textLiteral':
		case 'type':
		case 'conditional':
		case 'withElementAt':
		case 'valueAsType':
			return undefined;
		default: {
			const assertNever: never = sourceObjectType;
			throw new Error('Unexpected sourceObjectType.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Setzt die Argumente eines Aufrufs in einen Teil der Signatur des Aufgerufenen ein. Ein fehlendes
 * Argument ist Empty, wie zur Laufzeit.
 * binders: Steht der Teil innerhalb der Signatur unter weiteren Funktionstypen (etwa in einem
 * Callback-Typ), ihre Zahl. Die Referenzen auf die Parameter des Aufgerufenen haben dort diese Tiefe.
 */
export function dereferenceArgumentTypesNested(
	calledFunction: CompileTimeFunctionType,
	argsType: CompileTimeType,
	typeToDereference: CompileTimeType,
	binders = 0,
): CompileTimeType {
	return substituteArguments(calledFunction, argsType, typeToDereference, binders, 'empty');
}

/**
 * Setzt nur die Argumente ein, die am Aufruf dastehen, für die Signatur in Hover und Signaturhilfe:
 * Der Parameter eines fehlenden Arguments bleibt stehen, als Variable des geöffneten Aufgerufenen
 * (getOpeningIdentity), damit eine Rechnung darin ihn wie jeden freien Parameter über seine Schranke
 * liest. Das Ergebnis ist offen und wird mit closeOverGivenArguments zur Signatur geschlossen.
 */
export function dereferenceGivenArgumentTypes(
	calledFunction: CompileTimeFunctionType,
	argsType: CompileTimeType,
	typeToDereference: CompileTimeType,
): CompileTimeType {
	return substituteArguments(calledFunction, argsType, typeToDereference, 0, 'parameter');
}

/**
 * Die Signatur eines Aufrufs aus den Teilen, die dereferenceGivenArgumentTypes geliefert hat: Die
 * Variablen der fehlenden Argumente werden an diese Parameterliste gebunden, die deshalb die des
 * Aufgerufenen sein muss, mit eingesetzten Argumenten. facts gehören zum Aufgerufenen und sind schon
 * geschlossen.
 */
export function closeOverGivenArguments(
	calledFunction: CompileTimeFunctionType,
	paramsType: CompileTimeType,
	returnType: CompileTimeType,
	purity: TypePurity,
	facts: FunctionTypeFacts | undefined,
): CompileTimeFunctionType {
	const identity = getOpeningIdentity(calledFunction);
	return createCompileTimeFunctionType(
		abstractIdentity(paramsType, identity),
		abstractIdentity(returnType, identity),
		purity,
		undefined,
		facts);
}

function substituteArguments(
	calledFunction: CompileTimeFunctionType,
	argsType: CompileTimeType,
	typeToDereference: CompileTimeType,
	binders: number,
	missingArgument: MissingArgument,
): CompileTimeType {
	const atRoot = binders
		? renameParameterReferences(
			typeToDereference,
			(summary, innerBinders) => summary.loose > binders + innerBinders,
			(reference, innerBinders) =>
				reference.depth === binders + innerBinders
					? createBoundParameterReference(reference.name, reference.index, innerBinders)
					: undefined)
		: typeToDereference;
	return traversePlaceholders(atRoot, {
		mode: {
			kind: 'substitute',
			argument: {
				calledFunction: calledFunction,
				argsType: argsType,
				missingArgument: missingArgument,
			},
		},
		locals: undefined,
		contravariant: false,
	});
}

/**
 * Benennt die Parameter-Referenzen um, rein strukturell (mapChildTypes): Die Bedeutung ändert sich
 * nicht, gefragt wird nichts. rename bekommt die Zahl der Funktionstypen zwischen der Wurzel und der
 * Referenz, undefined lässt sie stehen. affects sagt anhand der Zusammenfassung eines Teilbaums, ob
 * rename darin etwas finden kann, sonst bleibt er unberührt.
 */
function renameParameterReferences(
	type: CompileTimeType,
	affects: (summary: ReferenceSummary, binders: number) => boolean,
	rename: (reference: ParameterReference, binders: number) => CompileTimeType | undefined,
	binders = 0,
): CompileTimeType {
	if (type.julType === 'parameterReference') {
		return rename(type, binders) ?? type;
	}
	if (!affects(getReferenceSummary(type), binders)) {
		return type;
	}
	return mapChildTypes(type, (child, binder) => renameParameterReferences(child, affects, rename, binder ? binders + 1 : binders));
}

/**
 * Schließt einen Teil einer Signatur: Jede freie Referenz auf identity wird gebunden und trägt danach
 * ihren Abstand zum Binder (depth). Gebundene Referenzen, die über die Wurzel hinaus zeigen, rücken
 * um diesen Binder weiter. Gegenstück zu openWithIdentity.
 */
function abstractIdentity(type: CompileTimeType, identity: FunctionIdentity): CompileTimeType {
	return renameParameterReferences(type, (summary, binders) => summary.free || summary.loose > binders, (reference, binders) => {
		if (reference.depth === undefined) {
			return reference.functionRef === identity
				? createBoundParameterReference(reference.name, reference.index, binders)
				: undefined;
		}
		return reference.depth >= binders
			? createBoundParameterReference(reference.name, reference.index, reference.depth + 1)
			: undefined;
	});
}

/**
 * Der Funktionstyp zu einer fertigen Signatur, deren Referenzen auf die eigenen Parameter noch frei
 * über identity zeigen: Signatur, Prädikat-Fakten und Contract werden geschlossen, jede dieser
 * Referenzen wird gebunden. Referenzen auf Parameter umgebender Funktionen bleiben frei. Gerufen am
 * Ende eines Funktionsliterals, eines Funktionstyp-Literals, für die deklarierte Signatur im eigenen
 * Rumpf und bei den Typfunktionen der core-lib. Danach hängt die Bedeutung des Funktionstyps nicht
 * mehr an identity.
 */
export function createClosedFunctionType(
	identity: FunctionIdentity,
	paramsType: NoUpperBoundView,
	returnType: NoUpperBoundView,
	purity: TypePurity,
	facts?: FunctionTypeFacts,
): CompileTimeFunctionType {
	const predicate = facts?.predicate;
	const contract = facts?.contract;
	return createCompileTimeFunctionType(
		abstractIdentity(paramsType, identity),
		abstractIdentity(returnType, identity),
		purity,
		undefined,
		{
			...facts,
			predicate: predicate && {
				ifTrue: abstractIdentity(predicate.ifTrue, identity),
				excludedIfFalse: predicate.excludedIfFalse && abstractIdentity(predicate.excludedIfFalse, identity),
			},
			contract: contract && {
				argumentIndex: contract.argumentIndex,
				type: abstractIdentity(contract.type, identity),
			},
		});
}

/**
 * Für Hover und Signaturhilfe: Wo die Schranke eines Parameters eine obere Schranke ist, steht sie
 * (`(x: Integer) -> Integer` statt `(x: Integer) -> TypeOf(x)`), an einer Stelle mit umgekehrter
 * Richtung bleibt der Name (`(x: Integer y: TypeOf(x))`). So sagt die Anzeige nie etwas Falsches.
 * Ein bedingter Typ wird dabei wie beim Nähern entschieden. Meldungen zeigen dagegen den Typ, mit dem
 * der Checker rechnet.
 */
export function toDisplayType(rawType: CompileTimeType): CompileTimeType {
	return traversePlaceholders(rawType, displayRootContext);
}

/**
 * Öffnet einen Teil der Signatur von functionType (Parameter- oder Rückgabetyp), der ohne seinen
 * Funktionstyp weiterverwendet wird: Die Referenzen auf dessen Parameter stehen danach für ihre
 * Schranke. Ohne das Öffnen trüge der Teil gebundene Referenzen außerhalb ihres Binders.
 */
export function openWithBounds(functionType: CompileTimeFunctionType, type: CompileTimeType): CompileTimeType {
	if (!containsPlaceholder(type)) {
		return type;
	}
	return upperBoundOf(openWithIdentity(type, getOpeningIdentity(functionType)));
}

/**
 * Die Parameterliste ohne ihren Funktionstyp, für einen Vergleich Stelle für Stelle: Ein Parametertyp, der einen
 * früheren Parameter nennt (`(m: Integer n: GreaterInteger(m))`), ist darin offen und behält beide Grenzen.
 * Die Schranke allein (openWithBounds) taugt nur als Obergrenze.
 */
export function getOpenedParamsType(functionType: CompileTimeFunctionType): CompileTimeType {
	return containsPlaceholder(functionType.ParamsType)
		? getOpeningIdentity(functionType).params.ParamsType
		: functionType.ParamsType;
}

/**
 * Öffnet einen Teil einer Signatur mit Variablen: Die Referenzen auf ihren Binder werden zu freien
 * Referenzen auf identity, deren Schranken in ihrer ParamsType stehen. Zwei Signaturen, die mit
 * derselben identity geöffnet sind, sprechen danach von denselben Parametern und lassen sich Teil für
 * Teil vergleichen, ohne dass die Beziehung zum Argument verloren geht. Rein strukturell
 * (renameParameterReferences), Gegenstück zu abstractIdentity.
 */
function openWithIdentity(type: CompileTimeType, identity: FunctionIdentity): CompileTimeType {
	return renameParameterReferences(type, (summary, binders) => summary.loose > binders, (reference, binders) => {
		if (reference.depth === undefined) {
			return undefined;
		}
		if (reference.depth === binders) {
			return createParameterReference(reference.name, reference.index, identity);
		}
		return reference.depth > binders
			? createBoundParameterReference(reference.name, reference.index, reference.depth - 1)
			: undefined;
	});
}

/**
 * Öffnet einen Teil der Signatur von functionType mit dessen Variablen (getOpeningIdentity): Die
 * Referenzen bleiben Referenzen, frei, mit dem Parametertyp als Schranke. Für Fragen an den Verweis
 * selbst, nicht an seine Schranke.
 */
export function openWithVariables(functionType: CompileTimeFunctionType, type: CompileTimeType): CompileTimeType {
	return openWithIdentity(type, getOpeningIdentity(functionType));
}

/**
 * Die Verweise in einem Typ, je Typ einmal berechnet: ob die Traversierung beim Einsetzen etwas darin
 * ersetzen würde (substitution, siehe containsPlaceholder), ob er freie Referenzen enthält und wie
 * viele Binder über ihm seine gebundenen erreichen (loose, 0: keine, wie looseBVarRange in Lean).
 */
interface ReferenceSummary {
	readonly substitution: boolean;
	readonly free: boolean;
	readonly loose: number;
}

const noReferences: ReferenceSummary = { substitution: false, free: false, loose: 0 };
const freeReferenceSummary: ReferenceSummary = { substitution: true, free: true, loose: 0 };
/** Je Tiefe einer gebundenen Referenz. */
const boundReferenceSummaries: ReferenceSummary[] = [];

function getReferenceSummary(type: CompileTimeType): ReferenceSummary {
	switch (type.julType) {
		case 'parameterReference': {
			const depth = type.depth;
			if (depth === undefined) {
				return freeReferenceSummary;
			}
			return boundReferenceSummaries[depth] ??= { substitution: true, free: false, loose: depth + 1 };
		}
		// Ohne Kinder, und ein Alias steigt nicht in sein Ziel ab, nur in seine Argumente: ohne Cache,
		// diese Fälle sind die häufigsten.
		case 'alias':
			return type.args ? getReferenceSummary(type.args) : noReferences;
		case 'any':
		case 'invalid':
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'empty':
		case 'error':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'never':
		case 'regex':
		case 'text':
		case 'textLiteral':
		case 'type':
			return noReferences;
		default:
			break;
	}
	const known = referenceSummaries.get(type);
	if (known) {
		return known;
	}
	let substitution = type.julType === 'access';
	let free = false;
	let loose = 0;
	const shift = type.julType === 'function' ? 1 : 0;
	forEachChildType(type, child => {
		const summary = getReferenceSummary(child);
		substitution ||= summary.substitution;
		free ||= summary.free;
		loose = Math.max(loose, summary.loose - shift);
	});
	const summary = substitution || free || loose
		? { substitution: substitution, free: free, loose: loose }
		: noReferences;
	referenceSummaries.set(type, summary);
	return summary;
}

/** Verweist die Signatur auf die eigenen Parameter (gebunden mit Tiefe 0 an ihrer Wurzel)? */
function hasOwnReferences(functionType: CompileTimeFunctionType): boolean {
	return getReferenceSummary(functionType.ParamsType).loose > 0
		|| getReferenceSummary(functionType.ReturnType).loose > 0;
}

function isClosedType(type: CompileTimeType): boolean {
	const summary = getReferenceSummary(type);
	return !summary.free && summary.loose === 0;
}

const openedReturnTypes = new WeakMap<CompileTimeFunctionType, CompileTimeType>();

/** Der Rückgabetyp, geöffnet mit getOpeningIdentity, je Funktionstyp einmal. */
function getOpenedReturnType(functionType: CompileTimeFunctionType): CompileTimeType {
	const known = openedReturnTypes.get(functionType);
	if (known) {
		return known;
	}
	const opened = openWithIdentity(functionType.ReturnType, getOpeningIdentity(functionType));
	openedReturnTypes.set(functionType, opened);
	return opened;
}

const openingIdentities = new WeakMap<CompileTimeType, SealedFunctionIdentity>();

/**
 * Die Variablen, mit denen ein Funktionstyp als Ziel einer Zuweisung geöffnet wird, je Parameter eine
 * mit dessen Parametertyp als Schranke: Die Werte, die eine Funktion an dieser Stelle bekommt, stammen
 * aus der Parameterliste des Ziels. Je Parameterliste einmal, damit gleiche Vergleiche gleiche Typen
 * sehen. Auch die Traversierung steigt mit ihnen in einen Funktionstyp ab.
 */
function getOpeningIdentity(functionType: CompileTimeFunctionType): SealedFunctionIdentity {
	const paramsType = functionType.ParamsType;
	const known = openingIdentities.get(paramsType);
	if (known) {
		return known;
	}
	const unsealed = createUnsealedFunctionIdentity(paramsType);
	const identity = sealFunctionIdentity(unsealed, openWithIdentity(paramsType, unsealed));
	openingIdentities.set(paramsType, identity);
	return identity;
}

/**
 * Gegenstück zu joinReceiver für die Stellen, die nach Position binden: der Empfänger, falls die
 * Argumente die Form Concat([Empfänger] Rest) haben, und der Rest. Ein Tuple mit dem Empfänger vorn
 * bindet ohne Empfänger genauso und bleibt ungeteilt.
 */
export function splitReceiver(rawArgsType: CompileTimeType): {
	receiverType: CompileTimeType | undefined;
	argsType: CompileTimeType;
} {
	const argsType = resolveAlias(rawArgsType);
	if (argsType.julType === 'concat'
		&& argsType.Sources.length === 2) {
		const leading = resolveAlias(argsType.Sources[0]!);
		if (leading.julType === 'tuple'
			&& leading.ElementTypes.length === 1) {
			return { receiverType: leading.ElementTypes[0]!, argsType: argsType.Sources[1]! };
		}
	}
	return { receiverType: undefined, argsType: rawArgsType };
}

/**
 * Die Argumenttypen in Reihenfolge, der Empfänger zuerst. undefined, wenn die Argumente keine
 * Positionen haben (benannt, Spread).
 */
export function getAllArgTypes(
	rawCallArgsType: CompileTimeType,
): CompileTimeType[] | undefined {
	const { receiverType: prefixArgumentType, argsType: rawArgsType } = splitReceiver(rawCallArgsType);
	const argsType = resolveAlias(rawArgsType);
	const prefixArgTypes = prefixArgumentType
		? [prefixArgumentType]
		: [];
	if (argsType.julType === 'empty') {
		return prefixArgTypes;
	}
	if (isTupleType(argsType)) {
		const allArgTypes = [
			...prefixArgTypes,
			...argsType.ElementTypes,
		];
		return allArgTypes;
	}
	// TODO other argsType types
	return undefined;
}

/** Der Typ des Arguments zu einem Parameter, undefined, wenn es am Aufruf fehlt. */
function dereferenceParameterFromArgumentType(
	calledFunction: CompileTimeFunctionType,
	rawCallArgsType: CompileTimeType,
	parameterReference: ParameterReference,
): CompileTimeType | undefined {
	const { receiverType: prefixArgumentType, argsType: rawArgsType } = splitReceiver(rawCallArgsType);
	const argsType = resolveAlias(rawArgsType);
	// TODO Param index nicht in ParameterReference, stattdessen mithilfe von parameterReference.functionRef.paramsType ermitteln?
	const paramIndex = parameterReference.index;
	const paramsType = asParametersType(calledFunction.ParamsType);
	const isRest = paramsType
		? paramsType.singleNames.length === paramIndex
		// TODO?
		: false;
	if (isRest) {
		const allArgTypes = getAllArgTypes(rawCallArgsType);
		if (allArgTypes === undefined) {
			// Ohne feste Positionen (Spread) bleibt für den Rest, was hinter den einzelnen Parametern
			// übrig ist. Der Empfänger belegt den ersten, ohne einzelne Parameter steht er vorn im Rest.
			if (!prefixArgumentType) {
				return getArgumentsBehind(rawArgsType, paramIndex);
			}
			return paramIndex === 0
				? concatFromTypes([createCompileTimeTupleType([prefixArgumentType]), rawArgsType])
				: getArgumentsBehind(rawArgsType, paramIndex - 1);
		}
		return getRestArgumentType(allArgTypes.slice(paramIndex));
	}
	if (prefixArgumentType && paramIndex === 0) {
		return prefixArgumentType;
	}
	return getArgumentFromCollection(
		argsType,
		prefixArgumentType ? paramIndex - 1 : paramIndex);
}

/** So viele Elemente hat eine Kollektion mindestens. */
function getMinimumElementCount(rawType: CompileTimeType): number {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'tuple':
			return type.ElementTypes.length;
		case 'list':
			return 1;
		case 'or':
			return Math.min(...type.ChoiceTypes.map(getMinimumElementCount));
		case 'and':
			return Math.max(...type.ChoiceTypes.map(getMinimumElementCount));
		default:
			return 0;
	}
}

/**
 * Die Argumentliste eines Aufrufs mit Spread. Wie jede Aneinanderreihung, nur bleiben ihre Quellen stehen, wenn
 * die Länge unbekannt ist: In `f(1 2 ...xs)` füllen 1 und 2 sicher die ersten beiden Parameter, als
 * `List(Or(1 2 X))` ginge das verloren.
 */
export function createArgumentsType(sourceTypes: CompileTimeType[]): CompileTimeType {
	const folded = concatFromTypes(sourceTypes);
	return getResolvedChoices(folded).some(choice => choice.julType === 'list')
		? createCompileTimeConcatType(flattenConcatSources(sourceTypes))
		: folded;
}

/**
 * Was von einer Argumentkollektion hinter den ersten count Positionen übrig bleibt, Empty, wenn nichts. Bei
 * unbekannter Länge ist nur die Art der Elemente bekannt. Any, wenn eine Quelle keine Positionen hat (der Spread
 * eines Dictionaries, gemeldet an der Aufrufstelle).
 */
function getArgumentsBehind(rawArgsType: CompileTimeType, count: number): CompileTimeType {
	const argsType = resolveAlias(rawArgsType);
	if (!count) {
		// Ab hier ist es ein Wert wie jeder andere, nur die Argumentliste behält ihre Quellen.
		return argsType.julType === 'concat'
			? concatFromTypes(argsType.Sources)
			: rawArgsType;
	}
	switch (argsType.julType) {
		case 'empty':
		case 'never':
			return argsType;
		case 'tuple':
			return argsType.ElementTypes.length > count
				? createCompileTimeTupleType(argsType.ElementTypes.slice(count))
				: builtinEmpty;
		case 'list':
			return createNormalizedUnionType([builtinEmpty, createCompileTimeListType(argsType.ElementType)]);
		case 'or':
			return createNormalizedUnionType(argsType.ChoiceTypes.map(choice => getArgumentsBehind(choice, count)));
		case 'concat': {
			const describe = (source: CompileTimeType) => hasOpenShape(source)
				? describeCollectionByAccesses(source)
				: resolveConcatSource(source);
			const [first, ...others] = argsType.Sources;
			const firstSource = resolveAlias(describe(first!));
			if (!others.length) {
				return getArgumentsBehind(firstSource, count);
			}
			if (firstSource.julType === 'tuple') {
				const length = firstSource.ElementTypes.length;
				return length > count
					? concatFromTypes([getArgumentsBehind(firstSource, count), ...others])
					: getArgumentsBehind(createArgumentsType(others), count - length);
			}
			const sources = argsType.Sources.map(describe);
			const collapsed = concatSequenceSourcesLinear(sources);
			if (!collapsed) {
				return builtinAny;
			}
			const minimumLength = sources.reduce((sum, source) => sum + getMinimumElementCount(source), 0);
			return minimumLength > count
				? collapsed
				: createNormalizedUnionType([builtinEmpty, collapsed]);
		}
		// Jeder Operand beschreibt dieselben Argumente, ihr Rest liegt also in jedem Ergebnis.
		case 'and':
			return createNormalizedIntersectionType(argsType.ChoiceTypes.map(operand => getArgumentsBehind(operand, count)));
		default:
			return hasOpenShape(argsType)
				? getArgumentsBehind(describeCollectionByAccesses(argsType), count)
				: builtinAny;
	}
}

/**
 * Der Teil einer Argumentliste, der zu einem Parameter gehört. undefined, wenn er sicher fehlt. Kann er je nach
 * Länge oder Zweig fehlen, enthält der Typ Empty. Hat eine Quelle keine Positionen, ist er Any (der Spread
 * eines Dictionaries, gemeldet an der Aufrufstelle).
 */
function getArgumentFromCollection(
	argsType: ResolvedType,
	index: number,
): CompileTimeType | undefined {
	if (argsType.julType === 'tuple') {
		return argsType.ElementTypes[index];
	}
	// Ein Spread ist eine Aneinanderreihung. Eine Quelle mit offener Form wird über die Zugriffe auf
	// sie beschrieben, so bleibt der Teil an ihren Parameter gebunden.
	const sources = argsType.julType === 'concat'
		? argsType.Sources
		: [argsType];
	return getPositionalArgumentFromSources(
		sources.map(source => hasOpenShape(source)
			? resolveAlias(describeCollectionByAccesses(source))
			: resolveConcatSource(source)),
		index);
}

/**
 * Abgezählt wird über die Quellen hinweg. Eine List hat mindestens ein Element, die Position dahinter
 * liegt also in ihr oder, je nach ihrer Länge, an einer früheren Stelle der folgenden Quellen.
 */
function getPositionalArgumentFromSources(
	sources: ResolvedType[],
	index: number,
): CompileTimeType | undefined {
	const known = new Map<string, CompileTimeType | undefined>();
	const getFrom = (sourceIndex: number, remainingIndex: number): CompileTimeType | undefined => {
		const source = sources[sourceIndex];
		if (!source) {
			return undefined;
		}
		// Mehrere Wege führen zur selben Stelle, ohne Merken wüchse ihre Zahl mit jeder Quelle.
		const key = `${sourceIndex} ${remainingIndex}`;
		if (known.has(key)) {
			return known.get(key);
		}
		const result = getFromSource(source, sourceIndex, remainingIndex);
		known.set(key, result);
		return result;
	};
	const getFromSource = (
		source: ResolvedType,
		sourceIndex: number,
		remainingIndex: number,
	): CompileTimeType | undefined => {
		switch (source.julType) {
			case 'empty':
				return getFrom(sourceIndex + 1, remainingIndex);
			case 'tuple': {
				const length = source.ElementTypes.length;
				return remainingIndex < length
					? source.ElementTypes[remainingIndex]
					: getFrom(sourceIndex + 1, remainingIndex - length);
			}
			case 'list': {
				const behindList = Array.from(
					{ length: remainingIndex },
					(_, nextIndex) => getFrom(sourceIndex + 1, nextIndex));
				return unionOfArguments([source.ElementType, ...behindList]);
			}
			case 'or':
				return unionOfArguments(source.ChoiceTypes.map(choice =>
					getFromSource(resolveAlias(choice), sourceIndex, remainingIndex)));
			case 'and': {
				// Jeder Operand beschreibt denselben Wert, sein Teil liegt also in jedem Ergebnis.
				const parts = source.ChoiceTypes.map(operand =>
					getFromSource(resolveAlias(operand), sourceIndex, remainingIndex));
				return parts.every(part => part === undefined)
					? undefined
					: createNormalizedIntersectionType(parts.map(part => part ?? builtinEmpty));
			}
			case 'never':
				return builtinNever;
			default:
				return builtinAny;
		}
	};
	return getFrom(0, index);
}

/** Die Union der Teile, ein fehlender ist Empty. undefined, wenn er überall fehlt. */
function unionOfArguments(parts: (CompileTimeType | undefined)[]): CompileTimeType | undefined {
	return parts.some(isDefined)
		? createNormalizedUnionType(parts.map(part => part ?? builtinEmpty))
		: undefined;
}

/**
 * Löst parameterReference und access über ihre Deklaration rekursiv soweit wie möglich auf.
 * Nicht Auflösbares wird zu Any: der Typ ist danach konkret, hat aber seine Generizität verloren
 * (aus dem Elementtyp `TypeOf(a)/ElementType` eines Parameters `a: List(Any)` wird Any).
 *
 * Gedacht für Prüfung und Anzeige. Gespeichert wird der aufgelöste Typ nur dort, wo ein Platzhalter
 * nicht erkannt würde und der Typ sonst still auf Any fiele: Spread in Listen, Tupeln und
 * Dictionaries und Nachschlagen in einer Verengung (And).
 * Zum Nachschlagen eines Feldes oder Index gibt es getLookupType.
 */
function upperBoundOf(rawType: CompileTimeType): UpperBoundView {
	return traversePlaceholders(rawType, undefined) as UpperBoundView;
}

/**
 * Rechnet aus, was über einen Platzhalter exakt feststeht. LengthOf und KeyOf über einen Parameter
 * oder einen Feldpfad darauf werden zur Länge bzw. zu den Schlüsseln genau dieses Werts
 * (docs/backlog/laengen-terme.md), über die isAtMostLength und hasSameKeys vergleichen. Ein Parameter
 * mit Literaltyp wird zu diesem Literal, er hat genau diesen Wert. Jeder andere Platzhalter bleibt
 * roh. Ohne Näherung: Die Schranke wird nur gelesen, um den Term oder das Literal zu bilden. Ist das
 * Ergebnis nicht exakt (eine Quelle ohne Term, etwa ein Parameter vom Typ Any), bleibt die Rechnung
 * roh.
 */
export function resolveValueTerms(rawType: CompileTimeType): CompileTimeType {
	return traversePlaceholders(rawType, computeRootContext);
}

/**
 * Der Typ, auf dem nachgeschlagen wird (Feld, Index, ElementType): Ein zusammengesetzter Typ mit
 * Platzhalter wird aufgelöst, etwa das And aus der Verengung eines Parameters
 * (And(values List(X))) oder das Or, in das sich ein And bei einer Verengung auf eine Vereinigung
 * verteilt. dereferenceNameFromObject und dereferenceIndexFromObject kennen diese Formen nicht und
 * fielen auf Any. Ein bloßer Platzhalter bleibt roh: der Zugriff darauf liefert einen
 * aufgeschobenen Knoten, der für Generizität nötig ist.
 * Nur zum Nachschlagen und Prüfen, nie zum Speichern (siehe upperBoundOf).
 */
export function getLookupType(rawType: UpperBoundView): UpperBoundView;
export function getLookupType(rawType: CompileTimeType): CompileTimeType;
export function getLookupType(rawType: CompileTimeType): CompileTimeType {
	return (rawType.julType === 'and' || rawType.julType === 'or')
		&& awaitsCallSite(rawType)
		? upperBoundOf(rawType)
		: rawType;
}

/**
 * Enthält der Typ etwas, das traversePlaceholders beim Einsetzen ersetzen würde? Folgt denselben
 * Abstiegen, auch in Funktionstypen und Parameterlisten, nicht aber in das Ziel eines Alias. Das Flag
 * awaitsCallSite ist eine andere Frage (wartet der Typ als Ganzes?) und taugt dafür nicht: Ein
 * Dictionary-Literal setzt es bewusst nie.
 * Gecacht, weil große Dictionary-Literale sonst bei jedem Aufruf durchlaufen würden. Das geht, weil
 * Dictionary-Literale und Tupel nach dem Erzeugen nicht mehr verändert werden.
 * Auch für den Emitter: Ein solcher Typ hängt von einem Parameter ab, sein emittierter Ausdruck ist
 * zur Laufzeit kein verlässlicher Typwert.
 */
export function containsPlaceholder(type: CompileTimeType): boolean {
	return getReferenceSummary(type).substitution;
}

/** Die Argumente eines Aufrufs, über die ein parameterReference aufgelöst wird. */
interface ArgumentContext {
	calledFunction: CompileTimeFunctionType;
	/** Mit dem Empfänger, siehe joinReceiver. */
	argsType: CompileTimeType;
	missingArgument: MissingArgument;
}

/**
 * Wofür der Parameter eines Arguments steht, das am Aufruf fehlt: Empty, wie zur Laufzeit, oder der
 * Parameter selbst, für die Anzeige eines Aufrufs, der noch geschrieben wird.
 */
type MissingArgument = 'empty' | 'parameter';

/**
 * Was eine Traversierung mit einem freien Platzhalter tut. Exakt sind Einsetzen und Ausrechnen, nur
 * das Nähern und die Anzeige lesen die Richtung der Stelle.
 * - substitute: Die Referenzen auf die Parameter des Aufgerufenen bekommen die Argumente
 *   (dereferenceArgumentTypesNested). Eine freie Referenz gehört zu einer umgebenden Funktion und
 *   bleibt stehen.
 * - compute: Ausrechnen, was exakt feststeht (resolveValueTerms): die Term-Form von LengthOf und
 *   KeyOf, ein Parameter mit Literaltyp. Jeder andere Platzhalter bleibt stehen.
 * - approximate: Nähern gegen die Schranken (upperBoundOf), nach oben zur Schranke, nach unten
 *   zu Never.
 * - display: für die Anzeige (toDisplayType). Wo die Schranke eine obere Schranke ist, steht sie, an
 *   einer Stelle mit umgekehrter Richtung bleibt der Name. Auch die eigenen Parameter eines
 *   angezeigten Funktionstyps.
 */
type TraversalMode =
	| { readonly kind: 'substitute'; readonly argument: ArgumentContext }
	| { readonly kind: 'compute' }
	| { readonly kind: 'approximate' }
	| { readonly kind: 'display' };

const computeMode: TraversalMode = { kind: 'compute' };
const approximateMode: TraversalMode = { kind: 'approximate' };
const displayMode: TraversalMode = { kind: 'display' };

/**
 * Der Kontext einer Traversierung. undefined steht für das Nähern nach oben an der Wurzel, den
 * häufigsten Fall (upperBoundOf), der als einziger über resolvedTypes gecacht wird.
 */
interface TraversalContext {
	mode: TraversalMode;
	/**
	 * Die Variablen der Funktionstypen, in die die Traversierung abgestiegen ist (geöffnet mit
	 * getOpeningIdentity). Sie bleiben stehen, die Funktionstypen werden danach mit ihnen wieder
	 * geschlossen.
	 */
	locals: FunctionIdentity[] | undefined;
	/**
	 * Die Richtung der Stelle hat sich umgekehrt (unter Not, Parameter eines Funktionstyps). Sie gehört
	 * zur Stelle, nicht zur Betriebsart: Der Abstieg kehrt sie immer um, gelesen wird sie nur beim
	 * Nähern. Dort ist die Schranke eines freien Platzhalters zu groß, er wird nach unten genähert.
	 */
	contravariant: boolean;
}

const computeRootContext: TraversalContext = {
	mode: computeMode,
	locals: undefined,
	contravariant: false,
};

const displayRootContext: TraversalContext = {
	mode: displayMode,
	locals: undefined,
	contravariant: false,
};

/** Das Nähern nach unten an der Wurzel, Gegenstück zum Kontext undefined. */
const lowerRootContext: TraversalContext = {
	mode: approximateMode,
	locals: undefined,
	contravariant: true,
};

function getArgument(context: TraversalContext | undefined): ArgumentContext | undefined {
	return context?.mode.kind === 'substitute'
		? context.mode.argument
		: undefined;
}

function isSubstitution(context: TraversalContext | undefined): boolean {
	return context?.mode.kind === 'substitute';
}

function isComputation(context: TraversalContext | undefined): boolean {
	return context?.mode.kind === 'compute';
}

function isDisplay(context: TraversalContext | undefined): boolean {
	return context?.mode.kind === 'display';
}

/**
 * Bleibt ein Platzhalter, den nichts exakt ausrechnet, an dieser Stelle stehen? Beim Ausrechnen immer,
 * in der Anzeige an einer Stelle mit umgekehrter Richtung.
 */
function keepsPlaceholder(context: TraversalContext | undefined): boolean {
	return isComputation(context)
		|| (isDisplay(context) && context!.contravariant);
}

function isApproximation(context: TraversalContext | undefined): boolean {
	return !context
		|| context.mode.kind === 'approximate';
}

/** Ausrechnen an derselben Stelle: Die Variablen eines Funktionstyps bleiben stehen. */
function getComputeContext(context: TraversalContext | undefined): TraversalContext {
	return context?.locals
		? { mode: computeMode, locals: context.locals, contravariant: false }
		: computeRootContext;
}

/** Wird an dieser Stelle nach unten genähert? */
function isLowerApproximation(context: TraversalContext | undefined): boolean {
	return !!context
		&& context.mode.kind === 'approximate'
		&& context.contravariant;
}

/**
 * Eine Grenze, deren Wert nicht feststeht, nach unten genähert: Nur was jenseits aller möglichen Werte
 * liegt, liegt sicher jenseits des einen. GreaterInteger(Or(x 0)) mit x: Or(1 2) enthält sicher nur, was
 * größer als 2 ist. Never, wenn die Werte kein bekanntes Ende haben.
 */
function createBoundBeyondAll(bound: CompileTimeBoundType, possibleValues: CompileTimeType): CompileTimeType {
	if (bound.Family !== 'integer') {
		return builtinNever;
	}
	const { min, max } = getIntegerHull(possibleValues, undefined);
	const end = bound.Relation === 'greater'
		? max
		: min;
	return end === undefined
		? builtinNever
		: createCompileTimeBoundType(bound.Relation, bound.Family, createIntegerLiteral(end));
}

/** Der Kontext für einen Operanden, an dem sich die Richtung umkehrt. */
function flipVariance(context: TraversalContext | undefined): TraversalContext | undefined {
	const mode = context?.mode ?? approximateMode;
	const contravariant = !context?.contravariant;
	if (mode.kind === 'approximate'
		&& !context?.locals) {
		return contravariant
			? lowerRootContext
			: undefined;
	}
	return {
		mode: mode,
		locals: context?.locals,
		contravariant: contravariant,
	};
}

/**
 * Der Kontext, in dem der Operand einer wertgebundenen Rechnung für ihren Term gelesen wird: nach oben
 * gegen die Schranken genähert, gleich an welcher Stelle, die Variablen eines Funktionstyps bleiben
 * stehen.
 */
function getTermSourceContext(context: TraversalContext | undefined): TraversalContext | undefined {
	return context?.locals
		? { mode: approximateMode, locals: context.locals, contravariant: false }
		: undefined;
}

/**
 * Für die Tests: Eine lose gebundene Referenz wirft, statt still für ihre Schranke zu stehen. Nur mit
 * JUL_VERIFY_BOUND_REFERENCES=1 (test-setup.mjs), CLI und Language Server bleiben robust.
 */
const verifyBoundReferences = typeof process !== 'undefined'
	&& process.env.JUL_VERIFY_BOUND_REFERENCES === '1';

function throwLooseReference(reference: ParameterReference): void {
	if (verifyBoundReferences) {
		throw new Error(`Lose gebundene Referenz ${reference.name} (depth ${reference.depth}): Ein Teil der Signatur wurde ohne openWithBounds herausgenommen.`);
	}
}

function enterFunctionType(context: TraversalContext | undefined, identity: FunctionIdentity): TraversalContext {
	return {
		mode: context?.mode ?? approximateMode,
		locals: context?.locals ? [...context.locals, identity] : [identity],
		contravariant: !!context?.contravariant,
	};
}

/**
 * Die einzige Traversierung über einen Typbaum, die etwas ausrechnet. Ein Abstieg für alle drei
 * Betriebsarten (TraversalMode): Einsetzen (dereferenceArgumentTypesNested), Ausrechnen
 * (resolveValueTerms) und Nähern (upperBoundOf). Anders je Betriebsart sind nur das Blatt
 * parameterReference, LengthOf/KeyOf und die bedingten Typen. Die Richtung der Stelle kehrt der Abstieg
 * an Not und an den Parametern eines Funktionstyps um. Schließen und Öffnen benennen nur um
 * (renameParameterReferences). In Funktionstypen steigt sie geöffnet ab,
 * sodass die eigenen Parameter eines inneren Funktionstyps als Variablen stehen bleiben und keine
 * Frage unterwegs eine gebundene Referenz sieht. Gefaltet wird ausschließlich in den
 * *FromTypes-Funktionen.
 */
function traversePlaceholders(
	rawType: CompileTimeType,
	context: TraversalContext | undefined,
): CompileTimeType {
	// Die Anzeige läuft nur für einen Hover, und sie öffnet auch geschlossene Funktionstypen, die die
	// Abkürzungen über containsPlaceholder als unverändert übergehen.
	if (isSubstitution(context)
		|| isDisplay(context)) {
		return traversePlaceholdersUncached(rawType, context);
	}
	// Auflösen innerhalb eines Funktionstyps: Das Ergebnis hängt an den Variablen, die stehen bleiben,
	// und gehört nicht in den Cache, der für die Wurzel gilt.
	if (context?.locals) {
		if (!containsPlaceholder(rawType)) {
			return rawType;
		}
		return traversePlaceholdersUncached(rawType, context);
	}
	// Ausrechnen liest die Richtung nicht, ein Cache genügt dafür.
	const cache = isComputation(context)
		? valueTermTypes
		: isLowerApproximation(context)
			? lowerResolvedTypes
			: resolvedTypes;
	if (!context) {
		checkerStats.upperBoundOf++;
	}
	return cache.get(rawType);
}

function traversePlaceholdersUncached(
	rawType: CompileTimeType,
	context: TraversalContext | undefined,
): CompileTimeType {
	if (isOperationType(rawType)) {
		// Ein bedingter Typ wird beim Nähern nicht mit der Richtung der Stelle entschieden.
		if (rawType.julType === 'conditional'
			&& (isApproximation(context) || (isDisplay(context) && !context!.contravariant))) {
			return approximateConditionalType(rawType, context);
		}
		return traverseOperation(rawType, context);
	}
	switch (rawType.julType) {
		case 'any':
		case 'invalid':
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'empty':
		case 'error':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'never':
		case 'regex':
		case 'text':
		case 'textLiteral':
		case 'type':
			// Blatt-Typen: kein verschachtelter CompileTimeType, der einen Platzhalter tragen könnte.
			return rawType;
		case 'and': {
			const rawChoices = rawType.ChoiceTypes;
			const dereferencedChoices = rawChoices.map(choiceType => traversePlaceholders(choiceType, context));
			if (elementsEqual(rawChoices, dereferencedChoices)) {
				return rawType;
			}
			return createNormalizedIntersectionType(dereferencedChoices);
		}
		case 'dictionary': {
			const rawElement = rawType.ElementType;
			const dereferencedElement = traversePlaceholders(rawElement, context);
			if (dereferencedElement === rawElement) {
				return rawType;
			}
			return createCompileTimeDictionaryType(
				dereferencedElement,
				isSubstitution(context) ? undefined : rawType.aliasName,
				rawType.Keys);
		}
		case 'dictionaryLiteral': {
			// Auch mit context: ein Typparameter in einem Feld (`[value: T]`) wird erst am
			// Aufruf der Typfunktion konkret.
			if (isSubstitution(context) && !containsPlaceholder(rawType)) {
				return rawType;
			}
			const rawFields = rawType.FieldTypes;
			const dereferencedFieldTypes = mapDictionary(rawFields, field => traversePlaceholders(field, context));
			if (fieldsEqual(rawFields, dereferencedFieldTypes)) {
				return rawType;
			}
			return createCompileTimeDictionaryLiteralType(mapFieldTypes(rawType.Fields, (_type, name) => dereferencedFieldTypes[name]!), rawType.complete, rawType.declaration, rawType.aliasName);
		}
		case 'function': {
			// Ohne freie Referenzen und ohne gebundene, die über ihn hinaus zeigen, ändert keine
			// Traversierung etwas an ihm.
			if (isClosedType(rawType)
				&& !(isDisplay(context) && hasOwnReferences(rawType))) {
				return rawType;
			}
			// Verweist die Signatur nicht auf die eigenen Parameter, ist nichts zu öffnen.
			if (!hasOwnReferences(rawType)) {
				const plainParamsType = traversePlaceholders(rawType.ParamsType, flipVariance(context));
				const plainReturnType = traversePlaceholders(rawType.ReturnType, context);
				if (plainParamsType === rawType.ParamsType
					&& plainReturnType === rawType.ReturnType) {
					return rawType;
				}
				return createCompileTimeFunctionType(
					plainParamsType,
					plainReturnType,
					rawType.purity,
					rawType.aliasName,
					getFunctionTypeFacts(rawType));
			}
			// Geöffnet absteigen: Die eigenen Parameter werden zu Variablen, die stehen bleiben, danach
			// wird mit ihnen wieder geschlossen. So sieht keine Frage darin eine gebundene Referenz.
			const identity = getOpeningIdentity(rawType);
			const openedParamsType = identity.params.ParamsType;
			const openedReturnType = getOpenedReturnType(rawType);
			const innerContext = enterFunctionType(context, identity);
			const dereferencedParamsType = traversePlaceholders(openedParamsType, flipVariance(innerContext));
			const dereferencedReturnType = traversePlaceholders(openedReturnType, innerContext);
			if (dereferencedParamsType === openedParamsType
				&& dereferencedReturnType === openedReturnType) {
				return rawType;
			}
			// Die Prädikat-Fakten und das Literal beschreiben den Wert, nicht die Platzhalter darin -
			// sie gehen beim Neubau sonst still verloren. Am Literal hängt die Faltung.
			return createCompileTimeFunctionType(
				abstractIdentity(dereferencedParamsType, identity),
				abstractIdentity(dereferencedReturnType, identity),
				rawType.purity,
				rawType.aliasName,
				getFunctionTypeFacts(rawType));
		}
		case 'bound': {
			const rawValue = rawType.Value;
			const dereferencedValue = traversePlaceholders(rawValue, context);
			if (isLowerApproximation(context)) {
				const possibleValues = traversePlaceholders(rawValue, flipVariance(context));
				if (!typeEquals(possibleValues, dereferencedValue)) {
					return createBoundBeyondAll(rawType, possibleValues);
				}
			}
			if (dereferencedValue === rawValue) {
				return rawType;
			}
			// Die Grenze gilt über die möglichen Werte (größer als irgendein Wert darin). Ohne möglichen
			// Wert, etwa nach unten genähert, liegt keine Zahl darin. Als Grenze stehen gelassen, läse
			// die Typalgebra sie wie eine unbestimmte und damit zu groß.
			if (dereferencedValue.julType === 'never') {
				return builtinNever;
			}
			return createCompileTimeBoundType(rawType.Relation, rawType.Family, dereferencedValue);
		}
		case 'list': {
			const rawElement = rawType.ElementType;
			const dereferencedElement = traversePlaceholders(rawElement, context);
			if (dereferencedElement === rawElement) {
				return rawType;
			}
			return createCompileTimeListType(dereferencedElement, rawType.Length);
		}
		case 'not': {
			const rawSource = rawType.SourceType;
			const dereferencedSource = traversePlaceholders(rawSource, flipVariance(context));
			if (dereferencedSource === rawSource) {
				return rawType;
			}
			return createCompileTimeComplementType(dereferencedSource);
		}
		case 'lengthOf': {
			const rawSource = rawType.Source;
			if (!isSubstitution(context)) {
				// Wertgebunden: Die Länge genau dieses Werts ist exakt und hängt nicht an der Richtung der
				// Stelle. Der Operand wird dafür nach oben gegen seine Schranke gelesen.
				const termSource = traversePlaceholders(rawSource, getTermSourceContext(context));
				if (termSource === rawSource) {
					return rawType;
				}
				const length = shiftLength(getLengthFromType(termSource), rawType.Offset);
				if (isExactLength(length)) {
					return length;
				}
				// Ohne Term eine echte Näherung: oben aus der Schranke, unten liegt für keinen Aufrufer
				// sicher eine Länge darin.
				return keepsPlaceholder(context)
					? rawType
					: isLowerApproximation(context)
						? builtinNever
						: length;
			}
			const dereferencedSource = traversePlaceholders(rawSource, context);
			if (dereferencedSource === rawSource) {
				return rawType;
			}
			// Nicht nur die aufgelöste Source in lengthOf einpacken: getLengthFromType splittet
			// z.B. Or([] List(T)) in Or(0 lengthOf(List(T))) auf. Würde hier stattdessen direkt
			// lengthOf(Or([] List(T))) entstehen, gölte die Source-nie-Empty-Invariante
			// (checkAssignability, case 'lengthOf') nicht mehr, obwohl der Aufrufer sich genau darauf
			// verlässt.
			return shiftLength(getLengthFromType(dereferencedSource), rawType.Offset);
		}
		case 'keyOf': {
			const rawSource = rawType.Source;
			if (!isSubstitution(context)) {
				// Wertgebunden wie lengthOf: die Schlüssel genau dieses Werts.
				const termSource = traversePlaceholders(rawSource, getTermSourceContext(context));
				if (termSource === rawSource) {
					return rawType;
				}
				const keys = getKeyOfFromType(termSource);
				if (keys.julType === 'keyOf'
					&& !keys.Keys
					&& getKeysTerm(keys)) {
					return keys;
				}
				return keepsPlaceholder(context)
					? rawType
					: isLowerApproximation(context)
						? builtinNever
						: keys;
			}
			const dereferencedSource = traversePlaceholders(rawSource, context);
			if (dereferencedSource === rawSource) {
				return rawType;
			}
			// Wie bei lengthOf neu ausrechnen: Ein Record-Typ wird zur Union seiner Feldnamen, ein Or
			// zum Schnitt.
			return getKeyOfFromType(dereferencedSource);
		}
		case 'or': {
			const rawChoices = rawType.ChoiceTypes;
			const dereferencedChoices = rawChoices.map(choiceType => traversePlaceholders(choiceType, context));
			if (elementsEqual(rawChoices, dereferencedChoices)) {
				return rawType;
			}
			return createNormalizedUnionType(dereferencedChoices);
		}
		case 'parameterReference': {
			if (rawType.depth !== undefined) {
				// Gebunden: Die Wurzel ist ein Teil der Signatur des Aufgerufenen, depth 0 ist ein
				// Parameter des Aufgerufenen. In innere Funktionstypen steigt die Traversierung geöffnet
				// ab, dort gibt es keine gebundenen Referenzen.
				const argument = getArgument(context);
				if (argument && rawType.depth === 0) {
					const argType = dereferenceParameterFromArgumentType(argument.calledFunction, argument.argsType, rawType);
					if (argType) {
						return argType;
					}
					// Ohne Argument kommt der Parameter zur Laufzeit als Empty an.
					return argument.missingArgument === 'empty'
						? builtinEmpty
						: createParameterReference(rawType.name, rawType.index, getOpeningIdentity(argument.calledFunction));
				}
				// Sonst ist sie lose: außerhalb ihres Binders, weil jemand einen Teil der Signatur
				// herausgenommen hat, ohne ihn zu öffnen (openWithBounds). Das ist ein Fehler des
				// Aufrufers.
				throwLooseReference(rawType);
				return builtinAny;
			}
			// Frei: verweist über die Identität auf eine Funktion, deren Rumpf gerade geprüft wird, auf
			// eine Signatur, die noch nicht geschlossen ist, oder auf die Variablen eines Funktionstyps,
			// in den die Traversierung geöffnet abgestiegen ist.
			if (rawType.functionRef
				&& context?.locals?.includes(rawType.functionRef)
				&& !isDisplay(context)) {
				return rawType;
			}
			switch (context?.mode.kind) {
				// Beim Einsetzen bleibt sie stehen: Die Signatur des Aufgerufenen ist geschlossen, eine
				// freie Referenz gehört also zu einer umgebenden Funktion.
				case 'substitute':
					return rawType;
				// Beim Ausrechnen bleibt sie stehen, außer ihre Schranke ist ein Literal: Dann hat der
				// Parameter genau diesen Wert, das Ersetzen nähert nichts.
				case 'compute': {
					const bound = getParameterUpperBound(rawType);
					const resolvedBound = bound && resolveAlias(bound);
					return resolvedBound && isLiteralType(resolvedBound)
						? resolvedBound
						: rawType;
				}
				// Die Anzeige setzt die Schranke nur ein, wo sie eine obere Schranke ist, auch die eines
				// eigenen Parameters des angezeigten Funktionstyps.
				case 'display':
					if (context.contravariant) {
						return rawType;
					}
					break;
				case 'approximate':
				case undefined:
					break;
			}
			// Nach unten genähert: Für jeden Aufrufer liegt sicher kein Wert darin.
			if (isLowerApproximation(context)) {
				return builtinNever;
			}
			const dereferenced1 = getParameterUpperBound(rawType);
			if (!dereferenced1) {
				return builtinAny;
			}
			if (dereferenced1 === rawType) {
				return rawType;
			}
			// Im Rumpf steht der Parameter für genau ein Argument: Eine Liste daraus bekommt die
			// Länge dieses Parameters, nicht die irgendeiner Liste gleichen Typs
			// (docs/backlog/laengen-terme.md). Auch in der Anzeige, sonst passt ein Index, der an
			// dieser Länge hängt, nicht mehr zur Liste.
			const resolvedParameter = isDisplay(context)
				? traversePlaceholders(dereferenced1, context)
				: upperBoundOf(dereferenced1);
			return rawType.functionRef && hasTermChoice(resolvedParameter)
				? withValueTerm(
					resolvedParameter,
					getPathLengthTerm(rawType.functionRef, ['parameter', rawType.index], rawType.name),
					false)
				: resolvedParameter;
		}
		case 'parameters': {
			const dereferencedSingleNames = rawType.singleNames.map(parameter => dereferenceNestedParameter(parameter, context));
			const rawRest = rawType.rest;
			const dereferencedRest = rawRest
				? dereferenceNestedParameter(rawRest, context)
				: undefined;
			if (rawRest === dereferencedRest
				&& elementsEqual(rawType.singleNames, dereferencedSingleNames)) {
				return rawType;
			}
			return createParametersType(dereferencedSingleNames, dereferencedRest);
		}
		case 'stream': {
			const rawValue = rawType.ValueType;
			const dereferencedValue = traversePlaceholders(rawValue, context);
			if (dereferencedValue === rawValue) {
				return rawType;
			}
			return createCompileTimeStreamType(dereferencedValue, rawType.finite);
		}
		case 'tuple': {
			// Auch mit context: ein Typparameter in einem Tupel (`[T T]`) wird erst am
			// Aufruf der Typfunktion konkret.
			if (isSubstitution(context) && !containsPlaceholder(rawType)) {
				return rawType;
			}
			const rawElements = rawType.ElementTypes;
			const dereferencedElements = rawElements.map(element => traversePlaceholders(element, context));
			if (elementsEqual(rawElements, dereferencedElements)) {
				return rawType;
			}
			return createCompileTimeTupleType(dereferencedElements);
		}
		case 'typeOf': {
			const rawValue = rawType.value;
			const dereferencedValue = traversePlaceholders(rawValue, context);
			if (dereferencedValue === rawValue) {
				return rawType;
			}
			return createCompileTimeTypeOfType(dereferencedValue);
		}
		case 'indexRange': {
			const rawStart = rawType.Start;
			const rawEnd = rawType.End;
			const dereferencedStart = traversePlaceholders(rawStart, context);
			const dereferencedEnd = traversePlaceholders(rawEnd, context);
			if (dereferencedStart === rawStart
				&& dereferencedEnd === rawEnd) {
				return rawType;
			}
			return createCompileTimeIndexRangeType(dereferencedStart, dereferencedEnd);
		}
		case 'alias': {
			// Stoppt vor dem Ziel: Absteigen würde bei einem rekursiven Typ nicht terminieren.
			// Nur die Argumente einer Anwendung (Tree(T)) tragen Platzhalter, und die sind endlich.
			const rawArgs = rawType.args;
			if (!rawArgs) {
				return rawType;
			}
			const dereferencedArgs = traversePlaceholders(rawArgs, context);
			if (dereferencedArgs === rawArgs) {
				return rawType;
			}
			return createCompileTimeAliasType(rawType.name, rawType.symbol, rawType.symbolResult, dereferencedArgs);
		}
		case 'predicate': {
			// Aufgelöst werden nur die Schranken. Die Funktion bleibt dasselbe Objekt, an ihr
			// hängen Identität und Faltung.
			const rawUpper = rawType.UpperBound;
			const rawLower = rawType.LowerBound;
			const dereferencedUpper = traversePlaceholders(rawUpper, context);
			const dereferencedLower = traversePlaceholders(rawLower, context);
			if (dereferencedUpper === rawUpper
				&& dereferencedLower === rawLower) {
				return rawType;
			}
			return createCompileTimePredicateType(rawType.FunctionType, dereferencedUpper, dereferencedLower, rawType.name);
		}
		default: {
			const assertNever: never = rawType;
			throw new Error('Unexpected rawType.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

//#region offene Rechnungen

/**
 * Was eine offene Rechnung von den anderen unterscheidet. Alles Übrige behandeln die Relationen für
 * alle gleich: Als Quelle zählt die aufgelöste Rechnung, als Ziel ist sie unbekannt, und verglichen
 * wird über die Operanden (getOperands).
 */
interface Operation<T extends CompileTimeOperationType> {
	/**
	 * Rechnet mit den eingesetzten Operanden, in der Reihenfolge von getOperands, so weit wie möglich
	 * aus. Bleibt ein Operand offen, entsteht wieder eine offene Rechnung.
	 */
	evaluate(type: T, operands: CompileTimeType[], context: TraversalContext | undefined): CompileTimeType;
	/** Ein Operand, der beim Einsetzen nicht wie jeder andere Typ durchlaufen wird. */
	traverseOperand?(type: T, operand: CompileTimeType, index: number, context: TraversalContext | undefined): CompileTimeType;
	/**
	 * Auch mit unveränderten Operanden neu ausrechnen: Das Ergebnis hängt dann nicht nur an den
	 * Operanden.
	 */
	evaluateUnchanged?: true;
	/** Was außer den Operanden zur Gleichheit gehört. */
	isSameShape(first: T, second: T): boolean;
}

type OperationTable = { [K in CompileTimeOperationType['julType']]: Operation<Extract<CompileTimeOperationType, { julType: K; }>> };

const alwaysSameShape = () => true;

const operations: OperationTable = {
	access: {
		evaluate: (type, [source, key]) => {
			const dereferencedNested = dereferenceNestedKeyFromObject(
				typeof type.key === 'object' ? key! : type.key,
				source!);
			return dereferencedNested ?? builtinAny;
		},
		isSameShape: (first, second) =>
			typeof first.key === 'object'
				? typeof second.key === 'object'
				: first.key === second.key,
	},
	add: {
		evaluate: (_type, [args]) => addFromTypes(args!),
		isSameShape: alwaysSameShape,
	},
	subtract: {
		evaluate: (_type, [minuend, subtrahend]) => subtractFromTypes(minuend!, subtrahend!),
		isSameShape: alwaysSameShape,
	},
	floatResult: {
		evaluate: (type, operands) => floatResultFromTypes(type.Operation, operands),
		isSameShape: (first, second) => first.Operation === second.Operation
			&& first.Operands.length === second.Operands.length,
	},
	concat: {
		evaluate: (_type, sources) => concatFromTypes(sources),
		isSameShape: alwaysSameShape,
	},
	mapElements: {
		evaluate: (_type, [source, callback], context) => {
			const mapped = mapElementsFromTypes(source!, callback!);
			// Der Rückgabetyp des Callbacks kann noch Parameter der umgebenden Funktion nennen.
			return mapped.julType !== 'mapElements' && awaitsCallSite(mapped)
				? traversePlaceholders(mapped, context)
				: mapped;
		},
		isSameShape: alwaysSameShape,
	},
	withElementAt: {
		evaluate: (_type, [source, index, value]) => withElementAtFromTypes(source!, index!, value!),
		isSameShape: alwaysSameShape,
	},
	conditional: {
		evaluate: (type, operands) => {
			const operandCount = type.Operands.length;
			const branches = type.Branches.map((_branch, index) => ({
				Head: operands[operandCount + 2 * index]!,
				Result: operands[operandCount + 2 * index + 1]!,
			}));
			return createConditionalType(operands.slice(0, operandCount), branches);
		},
		// Nur die Operanden entscheiden über den Zweig. Köpfe und Ergebnisse werden mit aufgelöst,
		// damit ein Ergebnis wie TypeOf(a) am Aufruf ebenfalls konkret wird.
		traverseOperand: (type, operand, index, context) => {
			const branchOffset = index - type.Operands.length;
			return branchOffset >= 0 && branchOffset % 2 === 0
				? traverseConditionalHead(operand, context)
				: traversePlaceholders(operand, context);
		},
		isSameShape: (first, second) =>
			first.Operands.length === second.Operands.length
			&& first.Branches.length === second.Branches.length,
	},
	valueAsType: {
		evaluate: (_type, [source]) => readAsType(source!),
		isSameShape: alwaysSameShape,
	},
};

function getOperation<T extends CompileTimeOperationType>(type: T): Operation<T> {
	return operations[type.julType] as Operation<CompileTimeOperationType> as Operation<T>;
}

/**
 * Setzt die Operanden ein und rechnet neu aus, statt neu einzupacken: sonst bliebe die Rechnung trotz
 * aufgelöster Operanden offen.
 */
function traverseOperation(
	rawType: CompileTimeOperationType,
	context: TraversalContext | undefined,
): CompileTimeType {
	const operation = getOperation(rawType);
	const rawOperands = getOperands(rawType);
	const operands = rawOperands.map((operand, index) => operation.traverseOperand
		? operation.traverseOperand(rawType, operand, index, context)
		: traversePlaceholders(operand, context));
	if (!operation.evaluateUnchanged
		&& elementsEqual(rawOperands, operands)) {
		return rawType;
	}
	const evaluated = operation.evaluate(rawType, operands, context);
	if (rawType.julType !== 'access'
		|| !hasTermChoice(evaluated)) {
		return evaluated;
	}
	// Ein Feldpfad auf einem Parameter (a/past im Rumpf) bezeichnet wie der Parameter selbst genau
	// einen Wert, siehe case 'parameterReference' in traversePlaceholdersUncached. Am Aufruf ist es
	// der Wert im Argument dieses einen Aufrufs.
	const path = getParameterAccessPath(rawType);
	if (!path) {
		return evaluated;
	}
	const name = path.keys.join('/');
	const argument = getArgument(context);
	const term = argument
		? getArgumentLengthTerm(argument, path.index, path.keys, name)
		: getPathLengthTerm(path.functionRef, ['parameter', path.index, ...path.keys], name);
	return withValueTerm(evaluated, term, false);
}

const argumentLengthTerms = new WeakMap<ArgumentContext, Map<string, LengthTerm>>();

/** Die Länge eines Feldpfads im Argument eines Aufrufs, gleich für alle Zugriffe dieses Aufrufs. */
function getArgumentLengthTerm(
	argument: ArgumentContext,
	index: number,
	keys: (string | number)[],
	name: string,
): LengthTerm {
	let terms = argumentLengthTerms.get(argument);
	if (!terms) {
		terms = new Map();
		argumentLengthTerms.set(argument, terms);
	}
	const key = [index, ...keys].join('/');
	let term = terms.get(key);
	if (!term) {
		term = createFreshLengthTerm(name);
		terms.set(key, term);
	}
	return term;
}

/** Parameter und Feldschlüssel eines Zugriffs wie a/past/1, falls er ein reiner Pfad ist. */
function getParameterAccessPath(type: CompileTimeType): {
	functionRef: object;
	index: number;
	keys: (string | number)[];
} | undefined {
	switch (type.julType) {
		case 'parameterReference':
			return type.functionRef
				? { functionRef: type.functionRef, index: type.index, keys: [] }
				: undefined;
		case 'access': {
			if (typeof type.key === 'object') {
				return undefined;
			}
			const sourcePath = getParameterAccessPath(type.source);
			return sourcePath && { ...sourcePath, keys: [...sourcePath.keys, type.key] };
		}
		// Eine Verengung (And über dem Pfad) ändert den Wert nicht, er bleibt der Wert dieses Pfads.
		case 'and': {
			const paths = type.ChoiceTypes.map(getParameterAccessPath).filter(isDefined);
			return paths.length === 1
				? paths[0]
				: undefined;
		}
		default:
			return undefined;
	}
}

/**
 * Ein Typ, der als Ganzes auf das Argument eines Aufrufs wartet: ein Parameterverweis oder eine Rechnung
 * darauf. Ein Concat, das an einer unbestimmten Quelle hängt statt an einem Aufruf, gehört nicht dazu.
 * Ebensowenig ein Argument, das als Typ gelesen wird, aber auch eine Funktion sein kann (`(a: p)` mit
 * einer Funktion p): Es ist ein Prädikat, und ob ein Wert es erfüllt, prüft die Laufzeit.
 */
function isRigidType(type: CompileTimeType): boolean {
	if (!awaitsCallSite(type)) {
		return false;
	}
	if (type.julType === 'parameterReference') {
		return true;
	}
	if (type.julType === 'valueAsType'
		&& type.Source.julType === 'parameterReference') {
		const upperBound = getParameterUpperBound(type.Source);
		return !!upperBound && resolveAlias(upperBound).julType === 'type';
	}
	return isOperationType(type);
}

/**
 * Wartet ein Zugriff auf diese Quelle mit ihr auf den Aufruf? Für jede offene Rechnung gleich: Erst
 * mit den eingesetzten Operanden steht fest, was die Quelle an der Stelle hat. Concat ist ausgenommen,
 * wo es eine eigene Regel hat (concatHasOwnRule): Es reicht Positionen seiner festen Quellen schon
 * vorher durch und verteilt sich über die Quellen, beides genauer als das bloße Warten.
 */
function waitsWithOperation(source: CompileTimeType, concatHasOwnRule: boolean): boolean {
	return isOperationType(source)
		&& awaitsCallSite(source)
		&& !(concatHasOwnRule && source.julType === 'concat');
}

function operationEquals(first: CompileTimeOperationType, second: CompileTimeType): boolean {
	if (second.julType !== first.julType) {
		return false;
	}
	const operation = getOperation(first);
	if (!operation.isSameShape(first, second as CompileTimeOperationType)) {
		return false;
	}
	const firstOperands = getOperands(first);
	const secondOperands = getOperands(second as CompileTimeOperationType);
	return firstOperands.length === secondOperands.length
		&& firstOperands.every((operand, index) => typeEquals(operand, secondOperands[index]!));
}

//#endregion offene Rechnungen

function dereferenceNestedParameter(parameter: Parameter, context: TraversalContext | undefined): Parameter {
	const type = parameter.type;
	if (!type) {
		return parameter;
	}
	const dereferenced = traversePlaceholders(type, context);
	return dereferenced === type ? parameter : { name: parameter.name, type: dereferenced };
}

/**
 * Die Obergrenze eines Parameter-Platzhalters: sein deklarierter Typ. Jedes Argument, das der
 * Parameter bei einem Aufruf bekommen kann, liegt darin. undefined, wenn es keinen gibt (der
 * Platzhalter kennt seine Funktion nicht, der Parameter ist nicht typisiert oder der Index zeigt auf
 * keinen Parameter).
 */
export function getParameterUpperBound(parameterReference: ParameterReference): CompileTimeType | undefined {
	if (parameterReference.depth !== undefined) {
		// Gebunden: Der Typ steht in der Parameterliste des Binders, außerhalb davon ist sie lose.
		throwLooseReference(parameterReference);
		return undefined;
	}
	const params = parameterReference.functionRef?.params;
	if (!params?.sealed) {
		recordProvisionalRead();
	}
	if (params) {
		const paramsType = asParametersType(params.sealed ? params.ParamsType : params.ParamsTypeSoFar);
		if (paramsType) {
			// Nach Index, nicht Name: ParamsType speichert bei einem aliasierten Parameter
			// (name = source) den Quellnamen, parameterReference.name aber den lokalen Namen
			// aus dem Rumpf - bei einem Alias laufen beide auseinander. Der Rest-Parameter steht
			// hinter den einzelnen.
			const { singleNames, rest } = paramsType;
			return parameterReference.index === singleNames.length
				? rest?.type
				: singleNames[parameterReference.index]?.type;
		}
	}
	return undefined;
}

//#endregion dereference

//#region CompileTimeType guards

function isComplementType(type: ResolvedType | undefined): type is CompileTimeComplementType {
	return !!type && type.julType === 'not';
}

/** Was ein Not ausschließt, einzeln: aus Not(Or(A B)) A und B. */
function getExcludedTypes(complement: CompileTimeComplementType): CompileTimeType[] {
	const source = resolveAlias(complement.SourceType);
	return isUnionType(source)
		? source.ChoiceTypes
		: [complement.SourceType];
}

/**
 * Die Bedingungen, die ein Wert des Typs alle erfüllt, einzeln: aus And(X Not(Or(A B))) X, Not(A) und
 * Not(B). And(Not(A) Not(B)) wird als Not(Or(A B)) gespeichert (createNormalizedIntersectionType). Wer
 * Bereiche oder Grenzen aus einem And liest, liest sie hierüber, sonst übersieht er B.
 */
function getConditions(type: CompileTimeIntersectionType | CompileTimeComplementType): readonly CompileTimeType[] {
	const parts = type.julType === 'and'
		? type.ChoiceTypes
		: [type];
	return parts.flatMap(part => {
		const resolved = resolveAlias(part);
		if (!isComplementType(resolved)) {
			return [part];
		}
		const excluded = getExcludedTypes(resolved);
		return excluded.length > 1
			? excluded.map(createCompileTimeComplementType)
			: [part];
	});
}

export function isDictionaryType(type: ResolvedType | undefined): type is CompileTimeDictionaryType {
	return !!type && type.julType === 'dictionary';
}

export function isDictionaryLiteralType(type: ResolvedType | undefined): type is CompileTimeDictionaryLiteralType {
	return !!type && type.julType === 'dictionaryLiteral';
}

export function isFunctionType(type: ResolvedType | undefined): type is CompileTimeFunctionType {
	return !!type && type.julType === 'function';
}

export function isListType(type: ResolvedType | undefined): type is CompileTimeListType {
	return !!type && type.julType === 'list';
}

export function isParametersType(type: ResolvedType | undefined): type is ParametersType {
	return !!type && type.julType === 'parameters';
}

/**
 * Ein Kopf, der als Listenliteral geschrieben ist (`[Integer] => …`, ein Branch-Arm), ist eine
 * Parameterliste ohne Namen: Er nennt die Argumente, die er braucht, und lässt weitere zu. Ein
 * Datentupel ist dagegen geschlossen. Jede Position heißt
 * intern leer. Alles außer einem Tupel (Any, ein Typ, eine Liste) bleibt als Typ-Kopf stehen und
 * beschreibt die ganze Argumentkollektion.
 */
export function createUnnamedParametersType(headType: CompileTimeType): CompileTimeType {
	return headType.julType === 'tuple'
		? createParametersType(headType.ElementTypes.map(elementType => ({ name: unnamedParameterName, type: elementType })))
		: headType;
}

export const unnamedParameterName = '';

export function isUnnamedParameters(type: ParametersType): boolean {
	return !!type.singleNames.length
		&& type.singleNames.every(parameter => parameter.name === unnamedParameterName);
}

export function isParameterReference(type: CompileTimeType | undefined): type is ParameterReference {
	return !!type && type.julType === 'parameterReference';
}

function isStreamType(type: ResolvedType | undefined): type is CompileTimeStreamType {
	return !!type && type.julType === 'stream';
}

export function isTextLiteralType(type: ResolvedType | undefined): type is TextLiteralType {
	return !!type && type.julType === 'textLiteral';
}

export function isTupleType(type: ResolvedType | undefined): type is CompileTimeTupleType {
	return !!type && type.julType === 'tuple';
}

export function isTypeOfType(type: ResolvedType | undefined): type is CompileTimeTypeOfType {
	return !!type && type.julType === 'typeOf';
}

export function isUnionType(type: ResolvedType | undefined): type is CompileTimeUnionType {
	return !!type && type.julType === 'or';
}

//#endregion CompileTimeType guards
//#region auflösende Zugriffe

// Die Guards oben nehmen nur aufgelöste Typen: Ein Alias auf einen Funktionstyp ist selbst kein
// Funktionstyp, isFunctionType wäre für ihn still false. Wer einen Typ hat, der ein Alias sein kann
// (ParamsType einer Funktion, Typ eines Parameters, Feldtyp), fragt über diese Zugriffe.

export function asDictionaryLiteralType(type: CompileTimeType | undefined): CompileTimeDictionaryLiteralType | undefined {
	const resolved = type && resolveAlias(type);
	return isDictionaryLiteralType(resolved)
		? resolved
		: undefined;
}

export function asFunctionType(type: CompileTimeType | undefined): CompileTimeFunctionType | undefined {
	const resolved = type && resolveAlias(type);
	return isFunctionType(resolved)
		? resolved
		: undefined;
}

export function asListType(type: CompileTimeType | undefined): CompileTimeListType | undefined {
	const resolved = type && resolveAlias(type);
	return isListType(resolved)
		? resolved
		: undefined;
}

export function asParametersType(type: CompileTimeType | undefined): ParametersType | undefined {
	const resolved = type && resolveAlias(type);
	return isParametersType(resolved)
		? resolved
		: undefined;
}

/**
 * Der Kopf als geschriebene Parameterliste (`[Integer] => …`, `(a: Integer) => …`). Ein Kopf über einen
 * Typ beschreibt die ganze Argumentkollektion, auch wenn er ein Alias auf eine Parameterliste ist
 * (`TypeOf(f)/ParamsType`): Gefragt ist hier der Knoten, nicht der Typ dahinter.
 */
export function getWrittenParameters(head: CompileTimeType): ParametersType | undefined {
	return head.julType !== 'alias' && isParametersType(head)
		? head
		: undefined;
}

//#endregion auflösende Zugriffe

//#region branch narrowing

/**
 * Der Typ des Elements an dieser Stelle einer Kollektion.
 * undefined, wenn er sich nicht bestimmen lässt - dann wird nicht verengt.
 */
export function getElementTypeAtIndex(
	rawType: CompileTimeType | undefined,
	index: number,
): CompileTimeType | undefined {
	return rawType && distributeOverChoices(rawType, choice => {
		const type = resolveAlias(choice);
		switch (type.julType) {
			case 'any':
			case 'invalid':
				return type;
			case 'list':
				return type.ElementType;
			case 'tuple':
				return type.ElementTypes[index];
			default:
				return undefined;
		}
	});
}

//#endregion branch narrowing

//#region Sequenz Arithmetik

/**
 * Die Teilfolge der Quelle zwischen den Bereichsgrenzen. Bei bekannter Länge und literalen
 * Grenzen ein Tuple der getroffenen Positionen, sonst eine List - mit Empty, solange nicht
 * feststeht, dass der Bereich mindestens eine Position trifft.
 */
function dereferenceIndexRangeFromObject(
	range: CompileTimeIndexRangeType,
	rawSource: CompileTimeType,
): CompileTimeType | undefined {
	const source = resolveAlias(rawSource);
	if (awaitsCallSite(source)) {
		return createCompileTimeAccessType(source, range);
	}
	// Steht die Quelle fest, müssen die Grenzen jetzt entschieden werden. Ein weggelassenes
	// optionales Argument bleibt sonst für immer parameterReference, der Knoten bliebe stehen -
	// und ein stehengebliebener Knoten wird permissiv geprüft, der Fehler verschwände lautlos.
	if (source.julType === 'or'
		|| source.julType === 'and') {
		return distributeOverChoices(source, choice => dereferenceIndexRangeFromObject(range, choice));
	}
	const start = resolveAlias(upperBoundOf(range.Start));
	const end = resolveAlias(upperBoundOf(range.End));
	switch (source.julType) {
		case 'empty':
			return builtinEmpty;
		case 'tuple': {
			const length = source.ElementTypes.length;
			const isStartKnown = start.julType === 'integerLiteral';
			const isEndKnown = end.julType === 'integerLiteral' || end.julType === 'empty';
			// Eine offene Grenze kann überall liegen, dann stehen nur die Elemente fest, die in Frage
			// kommen. Die Laufzeit schneidet an den Rändern ab, statt zu melden.
			const from = isStartKnown
				? Math.max(Number(start.value), 1)
				: 1;
			const to = end.julType === 'integerLiteral'
				? Math.min(Number(end.value), length)
				: length;
			if (from > to) {
				return builtinEmpty;
			}
			const elementTypes = source.ElementTypes.slice(from - 1, to);
			return isStartKnown && isEndKnown
				? createCompileTimeTupleType(elementTypes)
				: createNormalizedUnionType([builtinEmpty, createCompileTimeListType(createNormalizedUnionType(elementTypes))]);
		}
		case 'list': {
			const sliced = createCompileTimeListType(source.ElementType);
			return rangeCoversFirstPosition(start, end)
				? sliced
				: createNormalizedUnionType([builtinEmpty, sliced]);
		}
		default:
			break;
	}
	return dereferenceUnknownKeyFromObject(range, source);
}

/**
 * Trifft der Bereich garantiert mindestens eine Position? Nur dann darf Empty entfallen.
 * Beweisbar, wenn er bei 1 beginnt und bis zum Ende läuft - offen geschrieben oder über die
 * Länge einer Quelle, die nicht Empty sein kann (siehe getMinimalLength).
 */
function rangeCoversFirstPosition(rawStart: CompileTimeType, rawEnd: CompileTimeType): boolean {
	const start = resolveAlias(rawStart);
	const end = resolveAlias(rawEnd);
	if (start.julType !== 'integerLiteral'
		|| start.value !== 1n) {
		return false;
	}
	switch (end.julType) {
		case 'empty':
			return true;
		case 'lengthOf':
			return getMinimalLength(end) + end.Offset >= 1n;
		case 'integerLiteral':
			return end.value >= 1n;
		default:
			return false;
	}
}

/**
 * Source, jede Position abgebildet durch callback. Bei einem Tuple wird der Rückgabetyp des
 * Callbacks je Position instanziiert, mit dem Element und seinem Index als Argumenten. Der Rumpf
 * wird dafür nicht neu inferiert: sein Rückgabetyp nennt die eigenen Parameter noch als Verweise,
 * eingesetzt wird wie beim Aufruf einer Funktion mit generischem Rückgabetyp.
 */
/**
 * Der Index eines Elements dieser Liste: mit Längen-Term höchstens die Länge, wie der Index im Callback
 * von map in der core-lib (docs/backlog/laengen-terme.md).
 */
function getListIndexType(sourceType: CompileTimeListType): CompileTimeType {
	if (sourceType.Length === undefined) {
		return positionIndexType;
	}
	return createNormalizedIntersectionType([
		positionIndexType,
		createCompileTimeComplementType(createCompileTimeBoundType('greater', 'integer', createCompileTimeLengthOfType(sourceType))),
	]);
}

export function mapElementsFromTypes(
	rawSourceType: CompileTimeType,
	rawCallbackType: CompileTimeType,
): CompileTimeType {
	const callbackType = resolveAlias(rawCallbackType);
	if (callbackType.julType !== 'function'
		&& awaitsCallSite(callbackType)) {
		return createCompileTimeMapElementsType(rawSourceType, rawCallbackType);
	}
	// Über eine Quelle unbekannter Gestalt (z.B. And(Any Not(Empty))) ist auch das Ergebnis unbekannt,
	// statt eine Liste zu raten: Das Dictionary eines mapDictionary wäre sonst eine Liste.
	return distributeOverChoices(rawSourceType, choice => mapElementsOfSource(choice, rawCallbackType, callbackType))
		?? builtinAny;
}

/** mapElementsFromTypes für eine Quelle ohne Or und And, undefined bei unbekannter Quelle. */
function mapElementsOfSource(
	rawSourceType: CompileTimeType,
	rawCallbackType: CompileTimeType,
	callbackType: ResolvedType,
): CompileTimeType | undefined {
	const sourceType = resolveAlias(rawSourceType);
	switch (sourceType.julType) {
		case 'never':
			return builtinNever;
		case 'empty':
			return builtinEmpty;
		case 'tuple': {
			const elementTypes = sourceType.ElementTypes;
			if (!elementTypes.length) {
				return builtinEmpty;
			}
			if (elementTypes.length > maxMappedPositions) {
				const mapped = mapElementType(callbackType, createNormalizedUnionType(elementTypes), positionIndexType);
				return createCompileTimeTupleType(new Array(elementTypes.length).fill(mapped));
			}
			return createCompileTimeTupleType(elementTypes.map((elementType, index) =>
				mapElementType(callbackType, elementType, createIntegerLiteral(BigInt(index + 1)))));
		}
		case 'list':
			// Die Länge steht nicht fest, jedes Element bekommt denselben Typ.
			return createCompileTimeListType(mapElementType(callbackType, sourceType.ElementType, getListIndexType(sourceType)));
		case 'dictionaryLiteral': {
			const fieldNames = Object.keys(sourceType.FieldTypes);
			if (!fieldNames.length
				&& sourceType.complete) {
				return builtinEmpty;
			}
			const mappedFields: CompileTimeFields = {};
			if (fieldNames.length > maxMappedPositions) {
				const mapped = mapElementType(callbackType, createNormalizedUnionType(Object.values(sourceType.FieldTypes)), builtinText);
				fieldNames.forEach(fieldName => {
					mappedFields[fieldName] = { type: mapped, optional: sourceType.Fields[fieldName]!.optional };
				});
			}
			else {
				fieldNames.forEach(fieldName => {
					mappedFields[fieldName] = {
						type: mapElementType(callbackType, sourceType.FieldTypes[fieldName]!, createTextLiteral(fieldName)),
						optional: sourceType.Fields[fieldName]!.optional,
					};
				});
			}
			// Weitere, unbekannte Felder werden ebenso abgebildet, bleiben also unbekannt.
			return createCompileTimeDictionaryLiteralType(mappedFields, sourceType.complete);
		}
		case 'dictionary':
			// Die Schlüssel stehen nicht fest, jeder Wert bekommt denselben Typ. Der Schlüssel ist einer
			// dieser Quelle (KeyOf).
			return createCompileTimeDictionaryType(mapElementType(callbackType, sourceType.ElementType, getKeyOfFromType(sourceType)));
		// Unverengt kommt Any nur von map, dessen Parameter eine Liste verlangt: leer oder eine Liste.
		// mapDictionary engt die Quelle vorher auf Or([] Dictionary(Any)) ein. Eine Einengung auch in
		// map (And(TypeOf(values) Or([] List(Any)))) verlor in yugioh den Elementtyp großer Listen.
		case 'any':
			return createNormalizedUnionType([
				builtinEmpty,
				createCompileTimeListType(mapElementType(callbackType, builtinAny, positionIndexType)),
			]);
		default:
			return awaitsCallSite(sourceType)
				? createCompileTimeMapElementsType(rawSourceType, rawCallbackType)
				: undefined;
	}
}

/** Der deklarierte Typ des Index-Parameters von map über eine Sequenz (1 basiert). */
const positionIndexType = createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(0n));

/**
 * Der Rückgabetyp von callback für ein Element. Steht der Index nicht fest, bekommt der Callback
 * den deklarierten Typ des Parameters (positionIndexType bzw. Text als Schlüssel), sonst würde
 * der Verweis auf index ins Leere greifen und zu Empty.
 */
function mapElementType(
	callbackType: ResolvedType,
	elementType: CompileTimeType,
	indexType: CompileTimeType,
): CompileTimeType {
	if (callbackType.julType !== 'function') {
		return builtinAny;
	}
	const argsType = createCompileTimeTupleType([elementType, indexType]);
	return dereferenceArgumentTypesNested(callbackType, argsType, callbackType.ReturnType);
}

/** Bis zu so vielen Fällen verteilt concatFromTypes Or-Quellen exakt (Tuple-Längen bleiben erhalten). */
const maxConcatLeafCount = 8;

/**
 * Aneinanderreihung ohne Fallunterscheidung: Elementtypen aller Quellen vereinigt, das Ergebnis
 * ist eine List und nur dann auch leer, wenn jede Quelle leer sein kann. undefined, wenn eine
 * Quelle keine Sequenz ist (dann bleibt nur die Verteilung).
 */
function concatSequenceSourcesLinear(sourceTypes: CompileTimeType[]): CompileTimeType | undefined {
	const elementTypes: CompileTimeType[] = [];
	let hasListSource = false;
	let canBeEmpty = true;
	for (const rawSource of sourceTypes) {
		const source = resolveAlias(readAsType(rawSource));
		const choices = source.julType === 'or'
			? source.ChoiceTypes.map(choice => resolveAlias(readAsType(choice)))
			: [source];
		let sourceCanBeEmpty = false;
		for (const choice of choices) {
			switch (choice.julType) {
				case 'empty':
					sourceCanBeEmpty = true;
					break;
				case 'tuple':
					elementTypes.push(...choice.ElementTypes);
					// ein Tuple unter mehreren Choices hat unbekannte Länge
					hasListSource ||= choices.length > 1;
					break;
				case 'list':
					elementTypes.push(choice.ElementType);
					hasListSource = true;
					break;
				default:
					return undefined;
			}
		}
		canBeEmpty &&= sourceCanBeEmpty;
	}
	if (!elementTypes.length) {
		return builtinEmpty;
	}
	const listType = createCompileTimeListType(createNormalizedUnionType(elementTypes));
	return canBeEmpty
		? createNormalizedUnionType([builtinEmpty, listType])
		: listType;
}

/**
 * Eine Aneinanderreihung als Quelle durch ihre Quellen ersetzt: `[...[1 ...xs]]` ist `[1 ...xs]`. Als eine Quelle
 * gelesen wäre sie eine Liste, und ihre festen Positionen gingen verloren.
 */
function flattenConcatSources(sourceTypes: CompileTimeType[]): CompileTimeType[] {
	return sourceTypes.some(source => source.julType === 'concat')
		? sourceTypes.flatMap(source => source.julType === 'concat'
			? flattenConcatSources(source.Sources)
			: [source])
		: sourceTypes;
}

/**
 * Die Aneinanderreihung mehrerer Quellen. Sind alle Quellen Tupel, wird das Ergebnis ihr Tuple; hat
 * eine Quelle eine List, Union der Elementtypen als List; solange die Form einer Quelle offen ist,
 * aufschieben. Offene Elemente in einer Quelle fester Form (`[x]` mit einem Parameter x) bleiben
 * stehen, wie sie sind.
 */
export function concatFromTypes(rawSourceTypes: CompileTimeType[]): CompileTimeType {
	const sourceTypes = flattenConcatSources(rawSourceTypes);
	// Einen Wert der Quelle Never gibt es nicht, also auch keine Aneinanderreihung mit ihm.
	if (sourceTypes.some(source => resolveConcatSource(source).julType === 'never')) {
		return builtinNever;
	}
	if (sourceTypes.some(hasOpenShape)) {
		return createCompileTimeConcatType(sourceTypes);
	}
	// Or-Quelle zuerst verteilen (Fund: Or([] List(X)) ist das Idiom für eine möglicherweise
	// leere Liste, CLAUDE.md) - sonst gilt eine Quelle mit unbestimmter Länge fälschlich als
	// nicht auflösbar.
	// Jede Or-Quelle verdoppelt die Zahl der Fälle: Bei vielen möglicherweise leeren Listen
	// ([...a() ...b() ...c()]) wären es 2^n Blätter mit je eigener Union-Normalisierung.
	// Darüber wird nicht verteilt, sondern linear zusammengefasst.
	const leafCount = sourceTypes.reduce((count, source) => {
		const resolved = resolveConcatSource(source);
		return resolved.julType === 'or'
			? count * resolved.ChoiceTypes.length
			: count;
	}, 1);
	if (leafCount > maxConcatLeafCount) {
		const collapsed = concatSequenceSourcesLinear(sourceTypes);
		if (collapsed) {
			return collapsed;
		}
	}
	const orIndex = sourceTypes.findIndex(source => resolveConcatSource(source).julType === 'or');
	if (orIndex !== -1) {
		const orSource = resolveConcatSource(sourceTypes[orIndex]!);
		if (orSource.julType === 'or') {
			const choiceResults = orSource.ChoiceTypes.map(choice => {
				const substituted = sourceTypes.slice();
				substituted[orIndex] = choice;
				return concatFromTypes(substituted);
			});
			return createNormalizedUnionType(choiceResults);
		}
	}
	// Eine And-Quelle wie bei distributeOverChoices: jeder Operand als eigene Quelle, die Ergebnisse
	// geschnitten. Eine Quelle offener Form gibt es hier nicht mehr (siehe oben). Ein Operand, mit dem die
	// Aneinanderreihung offen bleibt (ein Concat-Knoten, z.B. für Not(Empty)), fällt weg.
	const andIndex = sourceTypes.findIndex(source => resolveConcatSource(source).julType === 'and');
	if (andIndex !== -1) {
		const andSource = resolveConcatSource(sourceTypes[andIndex]!) as CompileTimeIntersectionType;
		const operandResults = andSource.ChoiceTypes
			.map(operand => {
				const substituted = sourceTypes.slice();
				substituted[andIndex] = operand;
				return concatFromTypes(substituted);
			})
			.filter(result => result.julType !== 'concat');
		switch (operandResults.length) {
			case 0:
				return createCompileTimeConcatType(sourceTypes);
			case 1:
				return operandResults[0]!;
			default:
				return createNormalizedIntersectionType(operandResults);
		}
	}
	// Ein Literal mit reinen Spreads (f(...a ...b)) kann auch ein Dictionary meinen: Sind alle Quellen
	// Dictionaries (und Empty), gilt der Spread eines Dictionaries, sonst bleibt es unentschieden.
	const resolvedSources = sourceTypes.map(rawSource => resolveConcatSource(rawSource));
	if (resolvedSources.some(source => isDictionaryType(source) || isDictionaryLiteralType(source))) {
		let dictionaryType: CompileTimeType | undefined = createCompileTimeDictionaryLiteralType({}, true);
		for (const source of resolvedSources) {
			dictionaryType = dictionaryType && spreadDictionaryTypes(
				dictionaryType,
				source,
				(fields, complete) => createCompileTimeDictionaryLiteralType(fields, complete));
		}
		return dictionaryType ?? createCompileTimeConcatType(sourceTypes);
	}
	const elementTypes: CompileTimeType[] = [];
	let hasListSource = false;
	for (const rawSource of sourceTypes) {
		const source = resolveConcatSource(rawSource);
		if (source.julType === 'empty') {
			continue;
		}
		if (source.julType === 'tuple') {
			elementTypes.push(...source.ElementTypes);
		} else if (source.julType === 'list') {
			// Über eine List-Quelle ist die Länge unbekannt, das Ergebnis bleibt List.
			hasListSource = true;
			elementTypes.push(source.ElementType);
		} else if (source.julType === 'any') {
			// Steht eine andere Quelle als Liste fest, kann auch diese nur eine sein, sonst kann es ebenso ein
			// Dictionary sein.
			if (!resolvedSources.some(other => other.julType === 'tuple' || other.julType === 'list')) {
				return builtinAny;
			}
			hasListSource = true;
			elementTypes.push(builtinAny);
		} else {
			// Unknown: nicht entscheidbar, bleibt aufschiebbar.
			return createCompileTimeConcatType(sourceTypes);
		}
	}
	if (hasListSource) {
		return elementTypes.length
			? createCompileTimeListType(createNormalizedUnionType(elementTypes))
			: createCompileTimeListType(builtinNever);
	}
	return elementTypes.length
		? createCompileTimeTupleType(elementTypes)
		: builtinEmpty;
}

/**
 * Eine Quelle der Aneinanderreihung ohne Alias und ohne TypeOf-Hülle, sonst würde z.B.
 * Concat(TypeOf(a) TypeOf(b)) nie greifen. Nur die Hülle fällt weg: Die Elemente sind schon Typen,
 * als Werte gelesen (readAsType) würde aus dem Parameter x im Tupel [x] der Typwert x.
 */
function resolveConcatSource(source: CompileTimeType): ResolvedType {
	const resolved = resolveAlias(source);
	return resolved.julType === 'typeOf'
		? resolveAlias(resolved.value)
		: resolved;
}

/**
 * Ist die Form einer Quelle noch offen? Fest ist sie bei jeder Kollektion, auch mit offenen Elementen,
 * und bei einer Union oder einem Schnitt daraus. describeCollectionByAccesses liefert nur feste Formen,
 * sonst beschriebe ein Aufrufer das Ergebnis endlos weiter.
 */
function hasOpenShape(source: CompileTimeType): boolean {
	if (!awaitsCallSite(source)) {
		return false;
	}
	const resolved = resolveConcatSource(source);
	switch (resolved.julType) {
		case 'or':
		case 'and':
			return resolved.ChoiceTypes.some(hasOpenShape);
		default:
			return !hasCollectionParts(resolved);
	}
}

/**
 * Eine offene Rechnung als Quelle: eine Aneinanderreihung mit ihren Quellen als Zugriffe
 * (describeCollectionByAccesses), so bleibt `[x ...ws]` an x gebunden. Jede andere Rechnung aufgelöst.
 */
function describeOperationSource(source: CompileTimeOperationType): CompileTimeType {
	return source.julType === 'concat'
		? concatFromTypes(source.Sources.map(part => hasOpenShape(part) ? describeCollectionByAccesses(part) : part))
		: upperBoundOf(source);
}

/**
 * Die möglichen Summen der Integer-Argumente ArgsType (Tuple oder List). Gerechnet wird mit dem
 * Mindestwert m je Argument (x ≥ m, siehe getIntegerMinimum): Hat jedes Argument einen, ist die
 * Summe ≥ Σm. Eine List zählt wie ein Argument ihres Elementtyps, denn sie ist nie leer - aber nur
 * bei m ≥ 0, sonst senkt jedes weitere Element die Summe. Ohne Grenze bleibt Integer, auch für
 * Argumente, die nicht sicher Integer sind: Den Rest deckt der catchAll von add ab.
 * Eine Länge plus feste Zahlen behält den Bezug zur Liste, siehe withShiftedLength.
 * Bleibt stehen, solange ArgsType noch Platzhalter enthält.
 */
export function addFromTypes(rawArgsType: CompileTimeType): CompileTimeType {
	if (awaitsCallSite(rawArgsType)) {
		return createCompileTimeAddType(rawArgsType);
	}
	const argsType = resolveAlias(rawArgsType);
	let elementTypes: CompileTimeType[];
	switch (argsType.julType) {
		case 'tuple':
			elementTypes = argsType.ElementTypes;
			break;
		case 'list':
			elementTypes = [argsType.ElementType];
			break;
		default:
			// Weder Tuple noch Liste (etwa Empty oder eine nicht aufgelöste Form): grobe, aber gültige
			// Obergrenze, denn die Summe ganzer Zahlen ist eine ganze Zahl.
			return builtinInteger;
	}
	let sum = 0n;
	for (const elementType of elementTypes) {
		// Nur für ganze Zahlen heißt > a dasselbe wie ≥ a + 1.
		if (subtypeRelation(elementType, builtinInteger) !== 'yes') {
			return builtinInteger;
		}
		const minimum = getIntegerMinimum(elementType);
		if (minimum === undefined
			|| (argsType.julType === 'list' && minimum < 0n)) {
			return builtinInteger;
		}
		sum += minimum;
	}
	const bounds = createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(sum - 1n));
	if (argsType.julType !== 'tuple') {
		return bounds;
	}
	// Länge plus Konstanten: Nur ein einziger Summand darf offen sein.
	let openSummand: CompileTimeType | undefined;
	let offset = 0n;
	for (const elementType of elementTypes) {
		const summand = resolveAlias(elementType);
		if (summand.julType === 'integerLiteral') {
			offset += summand.value;
			continue;
		}
		if (openSummand) {
			return bounds;
		}
		openSummand = summand;
	}
	return openSummand
		? withShiftedLength(openSummand, offset, bounds)
		: bounds;
}

/**
 * Das Ergebnis der Rechnung Wert + offset mit den Zahlengrenzen bounds. Ist der Wert eine Länge, behält
 * es den Bezug zur Liste, die Grenzen (etwa aus einer Verengung) bleiben daneben stehen
 * (docs/backlog/laengen-terme.md, Schritt 3). Sonst bleiben nur die Grenzen.
 */
function withShiftedLength(rawType: CompileTimeType, offset: bigint, bounds: CompileTimeType): CompileTimeType {
	const type = resolveAlias(rawType);
	const length = type.julType === 'and'
		? type.ChoiceTypes.find(choice => choice.julType === 'lengthOf')
		: type;
	if (length?.julType !== 'lengthOf') {
		return bounds;
	}
	const shifted = createCompileTimeLengthOfType(length.Source, length.Offset + offset);
	return type.julType === 'and'
		? createNormalizedIntersectionType([shifted, bounds])
		: shifted;
}

/**
 * Die möglichen Differenzen der Integer minuend und subtrahend. Gerechnet wird mit Grenzen: Ist
 * minuend ≥ m und subtrahend ≤ s, ist die Differenz ≥ m - s. Umgekehrt gilt für minuend ≤ n und
 * subtrahend ≥ t die Obergrenze n - t. Ohne Grenzen bleibt Integer, auch für Argumente, die nicht
 * sicher Integer sind: Den Rest deckt der catchAll von subtract ab.
 * Bleibt stehen, solange minuend oder subtrahend noch Platzhalter enthält.
 */
export function subtractFromTypes(rawMinuendType: CompileTimeType, rawSubtrahendType: CompileTimeType): CompileTimeType {
	if (awaitsCallSite(rawMinuendType)
		|| awaitsCallSite(rawSubtrahendType)) {
		return createCompileTimeSubtractType(rawMinuendType, rawSubtrahendType);
	}
	if (subtypeRelation(rawMinuendType, builtinInteger) !== 'yes'
		|| subtypeRelation(rawSubtrahendType, builtinInteger) !== 'yes') {
		return builtinInteger;
	}
	const bounds = subtractBounds(rawMinuendType, rawSubtrahendType);
	const subtrahend = resolveAlias(rawSubtrahendType);
	return subtrahend.julType === 'integerLiteral'
		? withShiftedLength(rawMinuendType, -subtrahend.value, bounds)
		: bounds;
}

/**
 * Bezeichnet length die Länge eines bestimmten Werts? Eine feste Zahl (Tupel, Empty) oder die Länge
 * einer Liste mit Längen-Term, auch als Or (Or([] List(T)) hat die Länge 0 oder die der Liste).
 */
function isExactLength(length: CompileTimeType): boolean {
	switch (length.julType) {
		case 'integerLiteral':
			return true;
		case 'lengthOf': {
			const source = resolveAlias(length.Source);
			return source.julType === 'list'
				&& source.Length !== undefined;
		}
		case 'or':
			return length.ChoiceTypes.every(isExactLength);
		default:
			return false;
	}
}

/** Die Länge mit einem weiteren Abstand, siehe CompileTimeLengthOfType.Offset. */
function shiftLength(length: CompileTimeType, offset: bigint): CompileTimeType {
	return offset === 0n
		? length
		: subtractFromTypes(length, createIntegerLiteral(-offset));
}

/** Die Differenz aus den Zahlengrenzen von minuend und subtrahend, siehe subtractFromTypes. */
function subtractBounds(rawMinuendType: CompileTimeType, rawSubtrahendType: CompileTimeType): CompileTimeType {
	const minuendMinimum = getIntegerMinimum(rawMinuendType);
	const subtrahendMaximum = getIntegerMaximum(rawSubtrahendType);
	const minuendMaximum = getIntegerMaximum(rawMinuendType);
	const subtrahendMinimum = getIntegerMinimum(rawSubtrahendType);
	const minimum = minuendMinimum !== undefined && subtrahendMaximum !== undefined
		? minuendMinimum - subtrahendMaximum
		: undefined;
	const maximum = minuendMaximum !== undefined && subtrahendMinimum !== undefined
		? minuendMaximum - subtrahendMinimum
		: undefined;
	if (minimum !== undefined
		&& minimum === maximum) {
		return createIntegerLiteral(minimum);
	}
	const boundTypes: CompileTimeType[] = [];
	if (minimum !== undefined) {
		boundTypes.push(createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(minimum - 1n)));
	}
	if (maximum !== undefined) {
		boundTypes.push(createCompileTimeBoundType('less', 'integer', createIntegerLiteral(maximum + 1n)));
	}
	if (!isNonEmpty(boundTypes)) {
		return builtinInteger;
	}
	return boundTypes.length === 1
		? boundTypes[0]
		: createNormalizedIntersectionType(boundTypes);
}

/**
 * Der größte Wert m, für den jeder Integer dieses Typs x ≤ m erfüllt. undefined heißt: nach
 * oben offen, oder die Grenze ist hier nicht ablesbar. Das Spiegelbild zu getIntegerMinimum.
 */
function getIntegerMaximum(rawType: CompileTimeType): bigint | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'integerLiteral':
			return type.value;
		case 'bound': {
			const value = resolveAlias(type.Value);
			return type.Relation === 'less'
				&& type.Family === 'integer'
				&& value.julType === 'integerLiteral'
				? value.value - 1n
				: undefined;
		}
		case 'and': {
			let minimum: bigint | undefined;
			for (const condition of getConditions(type)) {
				const maximum = getIntegerMaximum(condition);
				if (maximum !== undefined
					&& (minimum === undefined || maximum < minimum)) {
					minimum = maximum;
				}
			}
			return minimum;
		}
		case 'or': {
			let maximum: bigint | undefined;
			for (const choiceType of type.ChoiceTypes) {
				const choiceMaximum = getIntegerMaximum(choiceType);
				if (choiceMaximum === undefined) {
					return undefined;
				}
				if (maximum === undefined || choiceMaximum > maximum) {
					maximum = choiceMaximum;
				}
			}
			return maximum;
		}
		default:
			return undefined;
	}
}

/**
 * Der kleinste Wert m, für den jeder Integer dieses Typs x ≥ m erfüllt. undefined heißt: nach
 * unten offen, oder die Grenze ist hier nicht ablesbar.
 */
function getIntegerMinimum(rawType: CompileTimeType): bigint | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'integerLiteral':
			return type.value;
		case 'bound': {
			const value = resolveAlias(type.Value);
			return type.Relation === 'greater'
				&& type.Family === 'integer'
				&& value.julType === 'integerLiteral'
				? value.value + 1n
				: undefined;
		}
		case 'lengthOf':
			return getMinimalLength(type) + type.Offset;
		case 'and': {
			let maximum: bigint | undefined;
			for (const condition of getConditions(type)) {
				const minimum = getIntegerMinimum(condition);
				if (minimum !== undefined
					&& (maximum === undefined || minimum > maximum)) {
					maximum = minimum;
				}
			}
			return maximum;
		}
		case 'or': {
			let minimum: bigint | undefined;
			for (const choiceType of type.ChoiceTypes) {
				const choiceMinimum = getIntegerMinimum(choiceType);
				if (choiceMinimum === undefined) {
					return undefined;
				}
				if (minimum === undefined || choiceMinimum < minimum) {
					minimum = choiceMinimum;
				}
			}
			return minimum;
		}
		default:
			return undefined;
	}
}

/**
 * Die kleinste Länge, die der Knoten ohne Abstand haben kann. Eine Liste ist nie leer, ein Or mit Empty
 * zerlegt getLengthFromType. Nur eine noch offene Quelle (Parameter, Feldzugriff) kann Empty noch
 * enthalten, das sagt ihre Schranke.
 */
function getMinimalLength(type: CompileTimeLengthOfType): 0n | 1n {
	const source = type.Source;
	if (source.julType === 'list') {
		return 1n;
	}
	return typesOverlap(builtinEmpty, upperBoundOf(source)) === 'no'
		? 1n
		: 0n;
}

export function getLengthFromType(rawArgType: CompileTimeType | undefined): CompileTimeType {
	if (!rawArgType) {
		// TODO non negative
		return builtinInteger;
	}
	return distributeOverChoices(getLookupType(resolveAlias(rawArgType)), getLengthOfSource)
		// TODO non negative
		?? builtinInteger;
}

/** getLengthFromType für eine Quelle ohne Or und And, undefined bei unbekannter Länge. */
function getLengthOfSource(rawArgType: CompileTimeType): CompileTimeType | undefined {
	const argType = getLookupType(resolveAlias(rawArgType));
	switch (argType.julType) {
		case 'empty':
			return createIntegerLiteral(0n);
		case 'tuple':
			return createIntegerLiteral(BigInt(argType.ElementTypes.length));
		case 'list':
			return createCompileTimeLengthOfType(argType);
		default:
			// Ohne Identität wie eine Liste ohne Term: die Länge irgendeines Werts der Schranke.
			if (isTypePlaceholder(argType)) {
				return getLengthOfSource(withValueTerm(upperBoundOf(argType), createFreshLengthTerm(''), false));
			}
			// Quelle wartet noch auf weitere Auflösung (z.B. ein Feldzugriff wie history/gameStates
			// als access): Länge an die Quelle binden, statt sie auf ein anonymes Integer
			// abzuflachen - sonst erkennt ElementAt später nicht mehr, dass ein Index exakt diese
			// Länge ist (siehe dereferenceNestedKeyFromObject, case 'lengthOf').
			return awaitsCallSite(argType)
				? createCompileTimeLengthOfType(argType)
				: undefined;
	}
}

/**
 * Bezeichnet der offene Typ einen Typ mit vielen Werten statt genau einen Wert? Das tut ein Pfad über
 * eine Eigenschaft des Typs (TypeOf(read)/ReturnType, TypeOf(values)/ElementType, die Namen in
 * typePropertyNames), auch mit weiteren Zugriffen dahinter. Ein Parameter, ein Feld-, Index- oder
 * Bereichszugriff darauf und TypeOf eines solchen Werts bezeichnen dagegen einen Wert. Nur ein Wert hat
 * eine Identität: dieselben Schlüssel (KeyOf), dieselbe Länge.
 */
export function isTypePlaceholder(type: CompileTimeType): boolean {
	switch (type.julType) {
		case 'valueAsType':
			return isTypePropertyPath(type.Source);
		case 'access':
			return isTypePropertyPath(type);
		default:
			return false;
	}
}

function isTypePropertyPath(type: CompileTimeType): boolean {
	return type.julType === 'access'
		&& ((typeof type.key === 'string' && typePropertyNames.has(type.key))
			|| isTypePropertyPath(type.source));
}

/**
 * Die Schlüssel eines Werts vom Typ rawType (KeyOf). Für ein Dictionary bleibt der Knoten stehen, für einen
 * Record sind es seine Feldnamen, sofern jeder Wert genau diese hat. Kann ein Schlüssel fehlen (ein Feld
 * mit `?`, eine Union, Empty), bezeichnet kein Text die Schlüssel genau dieses Werts: Der Knoten bleibt
 * stehen, und die Zuweisbarkeit fragt als Quelle, welche Schlüssel möglich sind (getPossibleKeys), und als
 * Ziel, welche sicher sind (getCertainKeys).
 */
export function getKeyOfFromType(rawType: CompileTimeType): CompileTimeType {
	const type = getLookupType(resolveAlias(rawType));
	switch (type.julType) {
		case 'dictionary':
			return type.Keys
				? createCompileTimeKeyOfType(type)
				: createCompileTimeKeyOfType(type, createFreshLengthTerm(''));
		case 'dictionaryLiteral':
			return type.complete && !hasOptionalField(type)
				? getRecordKeys(type)
				: createCompileTimeKeyOfType(type, createFreshLengthTerm(''));
		case 'any':
			return builtinText;
		case 'invalid':
			return builtinInvalid;
		case 'or': {
			const choices = getNonEmptyChoices(type);
			if (!choices.length) {
				return builtinNever;
			}
			const [firstKeys, ...otherKeys] = choices.map(getKeyOfFromType) as [CompileTimeType, ...CompileTimeType[]];
			// Dieselben Schlüssel in jedem Choice. Ein Schlüssel vom Typ KeyOf(d) beweist, dass d nicht leer
			// ist: Jeder Weg zu ihm (hasField, ein Callback, findKey, die Prüfung zur Laufzeit) setzt einen
			// nicht leeren Wert voraus, und eine Bindung bleibt, wie sie ist. Empty trägt dort also nichts
			// bei. Ein Feldname beweist das dagegen nicht.
			if (firstKeys.julType === 'keyOf') {
				const term = getKeysTerm(firstKeys);
				if (term && otherKeys.every(keys => keys.julType === 'keyOf' && getKeysTerm(keys) === term)) {
					return firstKeys;
				}
			}
			else if (choices.length === type.ChoiceTypes.length
				&& otherKeys.every(keys => typeEquals(keys, firstKeys))) {
				return firstKeys;
			}
			const isOpen = [firstKeys, ...otherKeys].some(keys => keys.julType === 'keyOf' && !getKeysTerm(keys));
			return createCompileTimeKeyOfType(type, isOpen
				? undefined
				: createFreshLengthTerm(''));
		}
		case 'and': {
			// Ein Typ-Platzhalter trägt keine Schlüssel bei: Er hat keine Identität, und ein Wert des
			// Schnitts hat die Schlüssel der übrigen Choices sicher.
			const identityChoices = type.ChoiceTypes.filter(choice => !isTypePlaceholder(choice));
			if (identityChoices.length < type.ChoiceTypes.length) {
				return identityChoices.length
					? getKeyOfFromType(createNormalizedIntersectionType(identityChoices))
					: getKeyOfFromType(upperBoundOf(type));
			}
			// Mit Platzhalter wartet der Schnitt als Ganzes, wie beim Feldzugriff.
			return awaitsCallSite(type)
				? createCompileTimeKeyOfType(type)
				: getCertainKeys(type);
		}
		case 'predicate':
			return getKeyOfFromType(type.UpperBound);
		default:
			// Ohne Identität wie ein Typ ohne Term: die Schlüssel irgendeines Werts der Schranke.
			if (isTypePlaceholder(type)) {
				return getKeyOfFromType(upperBoundOf(type));
			}
			return awaitsCallSite(type)
				? createCompileTimeKeyOfType(type)
				: builtinNever;
	}
}

function getNonEmptyChoices(type: CompileTimeUnionType): CompileTimeType[] {
	return type.ChoiceTypes.filter(choice => resolveAlias(choice).julType !== 'empty');
}

function hasOptionalField(type: CompileTimeDictionaryLiteralType): boolean {
	for (const name in type.Fields) {
		if (type.Fields[name]!.optional) {
			return true;
		}
	}
	return false;
}

/**
 * Die Schlüssel, die jeder Wert von rawType sicher hat: Nur sie dürfen in KeyOf dieses Typs hinein. Ein Wert
 * aus Or(A B) liegt in A oder in B, sicher sind also nur die Schlüssel beider: der Schnitt. Ein Wert
 * aus And(A B) liegt in beiden, er hat die Schlüssel von A und die von B. Empty und alles ohne
 * Schlüssel tragen Never bei.
 */
function getCertainKeys(rawType: CompileTimeType): CompileTimeType {
	const type = getLookupType(resolveAlias(rawType));
	switch (type.julType) {
		case 'dictionaryLiteral':
			return getRecordKeys(type);
		case 'or':
			return createNormalizedIntersectionType(type.ChoiceTypes.map(getCertainKeys));
		case 'and':
			return createNormalizedUnionType(type.ChoiceTypes.map(getCertainKeys));
		default:
			return getKeyOfFromType(type);
	}
}

/**
 * Die Texte, die ein Schlüssel eines Werts von rawType sein kann: die Feldnamen jedes Records, auch die mit `?`.
 * Von einem Dictionary und einem unvollständigen Record ist nur bekannt, dass es ein Text ist.
 */
function getPossibleKeys(rawType: CompileTimeType): CompileTimeType {
	const type = getLookupType(resolveAlias(rawType));
	switch (type.julType) {
		case 'dictionaryLiteral':
			return type.complete
				? createNormalizedUnionType(Object.keys(type.Fields).map(createTextLiteral))
				: builtinText;
		case 'or':
			return createNormalizedUnionType(getNonEmptyChoices(type).map(getPossibleKeys));
		case 'and':
			return createNormalizedIntersectionType(type.ChoiceTypes.map(getPossibleKeys));
		default:
			return builtinText;
	}
}

const recordKeys = new WeakMap<CompileTimeDictionaryLiteralType, CompileTimeType>();

/**
 * Die Pflichtfeld-Namen eines Record-Typs als Union, je Typ einmal gebaut. Ohne Normalisierung: Die
 * Namen sind verschieden, und das Entfernen von Dubletten ist quadratisch. Ein JSON-Import hat
 * Tausende Felder, und getField fragt bei jedem Aufruf (Kopf KeyOf(dictionary)).
 */
function getRecordKeys(type: CompileTimeDictionaryLiteralType): CompileTimeType {
	const cached = recordKeys.get(type);
	if (cached) {
		return cached;
	}
	const names: CompileTimeType[] = [];
	for (const name in type.Fields) {
		if (!type.Fields[name]!.optional) {
			names.push(createTextLiteral(name));
		}
	}
	const keys = names.length > 1
		? createCompileTimeUnionType(names)
		: names[0] ?? builtinNever;
	recordKeys.set(type, keys);
	return keys;
}

/**
 * Der Term der Schlüssel: der frische des Knotens oder der des Dictionary. undefined nur, solange
 * Source noch offen ist.
 */
function getKeysTerm(type: CompileTimeKeyOfType): LengthTerm | undefined {
	if (type.Keys) {
		return type.Keys;
	}
	const source = resolveAlias(type.Source);
	return source.julType === 'dictionary'
		? source.Keys
		: undefined;
}

/**
 * Bezeichnen beide dieselben Schlüssel, also die Schlüssel desselben Werts? Verglichen wird auf der
 * exakten Form: KeyOf(TypeOf(d)) roh und KeyOf(d) mit Term meinen dieselben Schlüssel, etwa die
 * Schranke eines Parameters k: KeyOf(d) gegen den ausgerechneten Kopf von getField.
 */
function hasSameKeys(first: CompileTimeKeyOfType, second: CompileTimeKeyOfType): boolean {
	const keys = getExactKeysTerm(first);
	return keys !== undefined
		&& keys === getExactKeysTerm(second);
}

function getExactKeysTerm(type: CompileTimeKeyOfType): LengthTerm | undefined {
	const exact = resolveValueTerms(type);
	return exact.julType === 'keyOf'
		? getKeysTerm(exact)
		: undefined;
}

/**
 * Liegt in type direkt (ohne Verschachtelung) eine Liste oder ein Dictionary, das einen Term tragen
 * kann? Billige Vorprüfung für withValueTerm.
 */
export function hasTermChoice(type: CompileTimeType): boolean {
	switch (type.julType) {
		case 'list':
		case 'dictionary':
			return true;
		case 'alias':
			return isTermCarrier(resolveAlias(type).julType);
		case 'or':
		case 'and':
			return type.ChoiceTypes.some(choice => isTermCarrier(choice.julType)
				|| (choice.julType === 'alias' && isTermCarrier(resolveAlias(choice).julType)));
		default:
			return false;
	}
}

/**
 * Kann der Wert eines Ausdrucks vom Typ type jetzt seinen Term bekommen (withValueTerm)? Ein Typ mit
 * Wert-Platzhalter bekommt ihn erst beim Auflösen (case 'parameterReference' in
 * traversePlaceholdersUncached). Ein Typ-Platzhalter hat keine Identität, der Wert bekommt sie hier,
 * über einen Schnitt mit der Schranke.
 */
export function canTakeValueTerm(type: CompileTimeType): boolean {
	if (!awaitsCallSite(type)) {
		return hasTermChoice(type);
	}
	if (isTypePlaceholder(type)) {
		return hasTermChoice(upperBoundOf(type));
	}
	switch (type.julType) {
		case 'or':
		case 'and':
			return type.ChoiceTypes.every(choice => !awaitsCallSite(choice) || isTypePlaceholder(choice))
				&& type.ChoiceTypes.some(canTakeValueTerm);
		default:
			return false;
	}
}

function isTermCarrier(julType: CompileTimeType['julType']): boolean {
	return julType === 'list'
		|| julType === 'dictionary';
}

/** Verlangt type direkt (ohne Verschachtelung) eine bestimmte Listenlänge oder Schlüsselmenge? */
function hasValueTerm(type: CompileTimeType): boolean {
	switch (type.julType) {
		case 'list':
			return type.Length !== undefined;
		case 'dictionary':
			return type.Keys !== undefined;
		case 'or':
		case 'and':
			return type.ChoiceTypes.some(hasValueTerm);
		default:
			return false;
	}
}

/**
 * Liegt der Index beweisbar zwischen 1 und der Länge genau dieser Liste? Er enthält dafür die Länge
 * derselben Quelle mit einem Abstand ≤ 0 (derselbe Längen-Term, typeEquals vergleicht ihn mit) und
 * ist mindestens 1: Die Länge einer Liste ist es immer (siehe getMinimalLength),
 * Länge - k nur mit einer Untergrenze aus einem Schnitt, etwa der Verengung count > 1. Ebenso der
 * Index im Callback von map/forEach: Or(length(values) LessInteger(length(values))).
 * Ohne Längen-Term an der Liste gälte die Länge jeder Liste gleichen Typs als Beweis
 * (docs/backlog/laengen-terme.md).
 */
function getElementTypeWithinLength(key: CompileTimeType, source: ResolvedType): CompileTimeType | undefined {
	if (source.julType !== 'list'
		|| source.Length === undefined) {
		return undefined;
	}
	if (!isAtMostLength(key, source, 0n)) {
		return undefined;
	}
	const minimum = getIntegerMinimum(key);
	return minimum !== undefined && minimum >= 1n
		? source.ElementType
		: undefined;
}

/** Ist jeder Integer von type höchstens die Länge von source (derselbe Längen-Term) plus offset? */
function isAtMostLength(type: CompileTimeType, source: CompileTimeType, offset: bigint): boolean {
	switch (type.julType) {
		case 'lengthOf':
			return type.Offset <= offset
				&& typeEquals(type.Source, source);
		case 'bound': {
			// x < Länge + k heißt x ≤ Länge + k - 1.
			const value = type.Value;
			return type.Relation === 'less'
				&& type.Family === 'integer'
				&& value.julType === 'lengthOf'
				&& value.Offset <= offset + 1n
				&& typeEquals(value.Source, source);
		}
		case 'not': {
			// Not(GreaterInteger(Länge + k)) heißt x ≤ Länge + k.
			return getExcludedTypes(type).some(bound =>
				bound.julType === 'bound'
				&& bound.Relation === 'greater'
				&& bound.Family === 'integer'
				&& bound.Value.julType === 'lengthOf'
				&& bound.Value.Offset <= offset
				&& typeEquals(bound.Value.Source, source));
		}
		case 'or':
			return type.ChoiceTypes.every(choice => isAtMostLength(choice, source, offset));
		case 'and':
			return type.ChoiceTypes.some(choice => isAtMostLength(choice, source, offset));
		default:
			return false;
	}
}

/**
 * Liegt der Wert sicher in Not(GreaterInteger(Länge + k)), ist er also höchstens so groß wie die Länge
 * einer bestimmten Liste? Das Gegenstück zu integerRangeFits für eine Grenze, die keine feste Zahl ist.
 * Beide Seiten nennen die Länge womöglich verschieden (LengthOf(TypeOf(xs)) und die Länge der Liste mit
 * dem Term xs), resolveValueTerms bringt sie auf dieselbe Form.
 */
function fitsLengthLimit(sourceType: CompileTimeType, targetType: CompileTimeType): boolean {
	if (targetType.julType !== 'not') {
		return false;
	}
	const bound = resolveAlias(targetType.SourceType);
	if (bound.julType !== 'bound'
		|| bound.Relation !== 'greater'
		|| bound.Family !== 'integer'
		|| bound.Value.julType === 'integerLiteral') {
		return false;
	}
	const limit = resolveValueTerms(bound.Value);
	if (limit.julType !== 'lengthOf') {
		return false;
	}
	const source = resolveValueTerms(sourceType);
	// Die kürzeste Liste, die es an dieser Stelle geben kann. Das gilt auch ohne Längen-Term und für
	// eine offene Quelle, deren Schranke Empty ausschließt.
	const maximum = getIntegerMaximum(source);
	const minimalLimit = maximum === undefined
		? undefined
		: getIntegerMinimum(shiftLength(getLengthFromType(upperBoundOf(limit.Source)), limit.Offset));
	if (maximum !== undefined
		&& minimalLimit !== undefined
		&& maximum <= minimalLimit) {
		return true;
	}
	return isExactLength(limit)
		&& isAtMostLength(source, limit.Source, limit.Offset);
}

/**
 * Gibt den Listen und Dictionaries in rawType den Term des Werts, den der Ausdruck liefert: die
 * Länge einer Liste (docs/backlog/laengen-terme.md), die Schlüssel eines Dictionary (KeyOf).
 * Ein Or/And beschreibt denselben Wert, jeder Zweig bekommt also denselben
 * Term. override: auch einen schon vorhandenen Term ersetzen (der Pfad einer Bindung ist der genauere
 * Name als ein Term, den der Typ von woanders mitbringt). term undefined mit override entfernt ihn.
 */
export function withValueTerm(rawType: CompileTimeType, term: LengthTerm | undefined, override: boolean): CompileTimeType {
	switch (rawType.julType) {
		case 'list':
			return rawType.Length === term
				|| (rawType.Length !== undefined && !override)
				? rawType
				: createCompileTimeListType(rawType.ElementType, term);
		case 'dictionary':
			// Der Alias-Name bleibt, er ist nur Beschriftung.
			return rawType.Keys === term
				|| (rawType.Keys !== undefined && !override)
				? rawType
				: createCompileTimeDictionaryType(rawType.ElementType, rawType.aliasName, term);
		case 'alias': {
			// Nur ein Alias auf eine Liste oder ein Dictionary. Die Beschriftung geht dabei verloren.
			const resolved = resolveAlias(rawType);
			if (!isTermCarrier(resolved.julType)) {
				return rawType;
			}
			const withTerm = withValueTerm(resolved, term, override);
			return withTerm === resolved
				? rawType
				: withTerm;
		}
		// Nur Listen- und Dictionary-Zweige ändern sich, die Union bleibt normalisiert, solange dabei
		// keine zwei Zweige gleich werden. Die Normalisierung wäre hier der teuerste Teil.
		case 'or': {
			const choices = rawType.ChoiceTypes.map(choice => withValueTerm(choice, term, override));
			return elementsEqual(choices, rawType.ChoiceTypes)
				? rawType
				: hasDuplicateTypes(choices)
					? createNormalizedUnionType(choices)
					: createCompileTimeUnionType(choices);
		}
		case 'and': {
			// Ein Typ-Platzhalter neben einem Träger bleibt, wie er ist: Der Träger trägt den Term.
			const hasCarrier = rawType.ChoiceTypes.some(choice => !isTypePlaceholder(choice) && hasTermChoice(choice));
			const choices = rawType.ChoiceTypes.map(choice => hasCarrier && isTypePlaceholder(choice)
				? choice
				: withValueTerm(choice, term, override));
			return elementsEqual(choices, rawType.ChoiceTypes)
				? rawType
				: hasDuplicateTypes(choices)
					? createNormalizedIntersectionType(choices)
					: createCompileTimeIntersectionType(choices);
		}
		default: {
			// Ein Typ-Platzhalter bekommt die Identität des Werts über einen Schnitt mit seiner
			// Schranke, die den Term trägt.
			if (!term || !isTypePlaceholder(rawType)) {
				return rawType;
			}
			const bound = upperBoundOf(rawType);
			return hasTermChoice(bound)
				? createCompileTimeIntersectionType([withValueTerm(bound, term, override), rawType])
				: rawType;
		}
	}
}

function hasDuplicateTypes(types: CompileTimeType[]): boolean {
	return types.some((type, index) => types.indexOf(type) !== index);
}

/**
 * Entfernt die Terme aus dem Rückgabetyp einer Funktion: Sie bezeichnen Werte eines einzelnen
 * Aufrufs. Ein anderer Aufruf (Rekursion) liefert andere Werte unter demselben Term. Ohne Term
 * beweist ein lengthOf oder keyOf nichts mehr. Die Schlüssel einer Top-Level-Bindung bleiben: Sie
 * bezeichnen in jedem Aufruf denselben Wert (KeyOf(allCardData) im abgeleiteten Typ eines filter).
 */
const erasedValueTerms = new WeakMap<CompileTimeType, CompileTimeType>();

export function eraseValueTerms(rawType: CompileTimeType): CompileTimeType {
	// Typen sind interniert, große Rückgabetypen (ein Spielzustand) kommen oft wieder.
	const cached = erasedValueTerms.get(rawType);
	if (cached) {
		return cached;
	}
	const erased = eraseValueTermsUncached(rawType);
	erasedValueTerms.set(rawType, erased);
	return erased;
}

function eraseValueTermsUncached(rawType: CompileTimeType): CompileTimeType {
	switch (rawType.julType) {
		case 'list': {
			const elementType = eraseValueTerms(rawType.ElementType);
			return rawType.Length === undefined && elementType === rawType.ElementType
				? rawType
				: createCompileTimeListType(elementType);
		}
		case 'dictionary': {
			const elementType = eraseValueTerms(rawType.ElementType);
			const keys = rawType.Keys?.global
				? rawType.Keys
				: undefined;
			return keys === rawType.Keys && elementType === rawType.ElementType
				? rawType
				: createCompileTimeDictionaryType(elementType, rawType.aliasName, keys);
		}
		case 'lengthOf': {
			const source = eraseValueTerms(rawType.Source);
			return source === rawType.Source
				? rawType
				: createCompileTimeLengthOfType(source, rawType.Offset);
		}
		case 'keyOf': {
			const source = eraseValueTerms(rawType.Source);
			// Ohne den Term der Quelle bezeichnet der Knoten keinen bestimmten Wert mehr, er bekommt
			// einen frischen (siehe CompileTimeKeyOfType.Keys).
			return source === rawType.Source
				? rawType
				: createCompileTimeKeyOfType(source, rawType.Keys ?? createFreshLengthTerm(''));
		}
		case 'tuple': {
			const elementTypes = rawType.ElementTypes.map(eraseValueTerms);
			return elementsEqual(elementTypes, rawType.ElementTypes)
				? rawType
				: createCompileTimeTupleType(elementTypes);
		}
		case 'or': {
			const choices = rawType.ChoiceTypes.map(eraseValueTerms);
			return elementsEqual(choices, rawType.ChoiceTypes)
				? rawType
				: createNormalizedUnionType(choices);
		}
		case 'and': {
			const choices = rawType.ChoiceTypes.map(eraseValueTerms);
			return elementsEqual(choices, rawType.ChoiceTypes)
				? rawType
				: createNormalizedIntersectionType(choices);
		}
		case 'dictionaryLiteral': {
			let changed = false;
			const fields = mapFieldTypes(rawType.Fields, fieldType => {
				const erased = eraseValueTerms(fieldType);
				changed ||= erased !== fieldType;
				return erased;
			});
			return changed
				? createCompileTimeDictionaryLiteralType(fields, rawType.complete, rawType.declaration, rawType.aliasName)
				: rawType;
		}
		default:
			return rawType;
	}
}

/**
 * Source mit Value an Position Index. Faltet so weit, wie die Position feststeht; solange Quelle
 * oder Index noch Platzhalter sind, bleibt der Knoten stehen und wird am Aufruf erneut gefaltet.
 */
export function withElementAtFromTypes(
	rawSourceType: CompileTimeType,
	rawIndexType: CompileTimeType,
	valueType: CompileTimeType,
): CompileTimeType {
	const sourceType = resolveAlias(rawSourceType);
	const indexType = resolveAlias(rawIndexType);
	// Ein Platzhalter kann sich noch zu einem Literal auflösen - dann steht genau eine Position
	// fest. Vorschnelles Falten würde stattdessen jede Position mit Value vereinigen.
	if (awaitsCallSite(sourceType)
		|| awaitsCallSite(indexType)) {
		return createCompileTimeWithElementAtType(sourceType, indexType, valueType);
	}
	// Ohne möglichen Wert für die Quelle oder den Index gibt es kein Ergebnis.
	if (sourceType.julType === 'never'
		|| indexType.julType === 'never') {
		return builtinNever;
	}
	if (isUnionType(indexType)) {
		const indexChoices = indexType.ChoiceTypes.map(indexChoice =>
			withElementAtFromTypes(sourceType, indexChoice, valueType));
		return createNormalizedUnionType(indexChoices);
	}
	return distributeOverChoices(sourceType, sourceChoice => withElementAtOfSource(sourceChoice, indexType, valueType))
		?? builtinAny;
}

/** withElementAtFromTypes für eine Quelle ohne Or und And, undefined bei unbekannter Quelle. */
function withElementAtOfSource(
	rawSourceType: CompileTimeType,
	indexType: ResolvedType,
	valueType: CompileTimeType,
): CompileTimeType | undefined {
	const sourceType = resolveAlias(rawSourceType);
	switch (sourceType.julType) {
		// Eine Position, die es nicht gibt, lässt sich nicht ersetzen.
		case 'empty':
			return builtinNever;
		case 'tuple': {
			const existingElementTypes = sourceType.ElementTypes;
			if (indexType.julType === 'integerLiteral') {
				const position = Number(indexType.value);
				return position >= 1 && position <= existingElementTypes.length
					? createCompileTimeTupleType(existingElementTypes.with(position - 1, valueType))
					: builtinNever;
			}
			// Ohne feste Position kann es jede vorhandene getroffen haben.
			return createCompileTimeTupleType(existingElementTypes.map(elementType =>
				createNormalizedUnionType([elementType, valueType])));
		}
		case 'list':
			return createCompileTimeListType(createNormalizedUnionType([sourceType.ElementType, valueType]));
		default:
			return undefined;
	}
}

//#endregion Sequenz Arithmetik

//#region Bedingte Typen

/**
 * Eine Parameterliste löst traversePlaceholders am Aufruf nicht auf, sie gehört zu ihrer Funktion.
 * Ein Kopf ohne Namen ist aber keine Signatur, sondern die Typen, gegen die die Operanden geprüft
 * werden: Ein Platzhalter darin wird wie in jedem anderen Kopf am Aufruf konkret.
 */
function traverseConditionalHead(head: CompileTimeType, context: TraversalContext | undefined): CompileTimeType {
	const parameters = getWrittenParameters(head);
	if (!parameters
		|| !isUnnamedParameters(parameters)) {
		return traversePlaceholders(head, context);
	}
	const singleNames = parameters.singleNames.map(parameter => ({
		name: parameter.name,
		type: parameter.type && traversePlaceholders(parameter.type, context),
	}));
	return singleNames.every((parameter, index) => parameter.type === parameters.singleNames[index]!.type)
		? head
		: createParametersType(singleNames);
}

/** Wartet der Kopf noch auf einen Parameter? Bei einer Parameterliste zählen ihre Typen. */
function isOpenHead(head: CompileTimeType): boolean {
	const parameters = getWrittenParameters(head);
	return parameters
		? parameters.singleNames.some(parameter => parameter.type !== undefined && containsPlaceholder(parameter.type))
		: containsPlaceholder(head);
}

/**
 * `(Operanden) :?`: prüft die Kollektion der Operanden der Reihe nach gegen die Köpfe der Zweige.
 * Teilmenge: Ergebnis aufnehmen, fertig. Disjunkt: Zweig überspringen. Überlappend: Ergebnis
 * aufnehmen, weiter mit dem nächsten Zweig. Das Ergebnis ist die Union der aufgenommenen
 * Ergebnisse, ohne Treffer also Never.
 * Solange ein Operand noch Platzhalter enthält, bleibt der Knoten stehen und wird am Aufruf bzw.
 * per upperBoundOf erneut ausgewertet.
 */
export function createConditionalType(
	operands: CompileTimeType[],
	branches: ConditionalTypeBranch[],
): CompileTimeType {
	// Auch ein offener Kopf entscheidet noch nichts: KeyOf(dictionary) im Kopf von getField wartet
	// im Rumpf auf den Parameter der umgebenden Funktion.
	if (operands.some(awaitsCallSite)
		|| branches.some(branch => isOpenHead(branch.Head))) {
		return createCompileTimeConditionalType(operands, branches);
	}
	const collection = operands.length
		? createCompileTimeTupleType(operands)
		: builtinEmpty;
	// Ganz im Kopf liegen die Operanden nur bewiesen. Steckt Any darin, ist das unbekannt, sie
	// überlappen den Kopf dann höchstens.
	const results: CompileTimeType[] = [];
	for (const branch of branches) {
		const relation = getOperandsRelationToHead(operands, collection, branch.Head);
		if (relation === 'subset') {
			results.push(branch.Result);
			break;
		}
		if (relation === 'disjoint') {
			continue;
		}
		results.push(branch.Result);
	}
	return createNormalizedUnionType(results);
}

/**
 * Ein bedingter Typ, genähert. Die Bedingung läuft weder mit der Richtung der Stelle noch gegen sie: Ein
 * größerer Operand kann einen anderen Zweig treffen. Entschieden wird deshalb auf den exakten Formen
 * von Operanden und Köpfen (resolveValueTerms), das gilt für jeden Aufrufer. „Trifft sicher“ prüft mit
 * dem Kopf als rigidem Ziel, sodass ein Kopf TypeOf(y) nur von y selbst sicher getroffen wird und
 * KeyOf(d) von einem Schlüssel von d. „Trifft sicher nicht“ prüft über die oberen Schranken beider
 * Seiten. Genähert werden nur die Ergebnisse: Nach oben ist der Typ die Vereinigung der Zweige, die
 * treffen können. Nach unten liegt ein Wert nur sicher darin, wenn er in jedem Zweig liegt, der treffen
 * kann, und einer davon sicher trifft. Sonst gibt es einen Aufrufer, dessen Operanden keinen Zweig
 * treffen.
 */
function approximateConditionalType(rawType: CompileTimeConditionalType, context: TraversalContext | undefined): CompileTimeType {
	const exactContext = getComputeContext(context);
	const operands = rawType.Operands.map(operand => traversePlaceholders(operand, exactContext));
	const collection = operands.length
		? createCompileTimeTupleType(operands)
		: builtinEmpty;
	const results: CompileTimeType[] = [];
	let isCovered = false;
	for (const branch of rawType.Branches) {
		const head = traverseConditionalHead(branch.Head, exactContext);
		const relation = getOperandsRelationToHead(operands, collection, head, upperBoundsOverlap);
		if (relation === 'disjoint') {
			continue;
		}
		results.push(traversePlaceholders(branch.Result, context));
		if (relation === 'subset') {
			isCovered = true;
			break;
		}
	}
	if (isLowerApproximation(context)) {
		return isCovered
			? createNormalizedIntersectionType(results)
			: builtinNever;
	}
	return createNormalizedUnionType(results);
}

/**
 * Überlappen sich zwei Typen für irgendeinen Aufrufer? Über die oberen Schranken ihrer Platzhalter.
 * Davor das, was für jeden Aufrufer gilt: `And(x Not(TypeOf(b)))` überlappt `TypeOf(b)` nie, auch wenn
 * die Schranken beider Seiten es tun.
 */
export function upperBoundsOverlap(first: CompileTimeType, second: CompileTimeType): Ternary {
	if (excludes(first, second)
		|| excludes(second, first)) {
		return 'no';
	}
	return typesOverlap(upperBoundOf(first), upperBoundOf(second));
}

/** Schließt first second aus, weil es Not(second) als Teil hat? */
function excludes(first: CompileTimeType, second: CompileTimeType): boolean {
	const parts = first.julType === 'and'
		? first.ChoiceTypes
		: [first];
	return parts.some(part =>
		part.julType === 'not'
		&& (typeEquals(part.SourceType, second)
			|| getExcludedTypes(part).some(excluded => typeEquals(excluded, second))));
}

/**
 * Wie die Operanden zu einem Kopf stehen. Ein Kopf ohne Namen (`[Integer Integer] => …`) ist eine
 * Parameterliste: Er prüft seine Positionen einzeln und lässt weitere Operanden zu, wie ein
 * Branch-Kopf zur Laufzeit (isHeadOfTypes). Ein fehlender Operand zählt als Empty. Jeder andere Kopf
 * ist ein Typ und beschreibt die ganze Kollektion, auch ein Alias auf ein Tupel.
 */
function getOperandsRelationToHead(
	operands: CompileTimeType[],
	collection: CompileTimeType,
	rawHead: CompileTimeType,
	overlap: (first: CompileTimeType, second: CompileTimeType) => Ternary = typesOverlap,
): 'subset' | 'disjoint' | 'overlap' {
	const head = resolveAlias(rawHead);
	if (isParametersType(head)
		&& isUnnamedParameters(head)) {
		let isSubset = true;
		for (const [index, parameter] of head.singleNames.entries()) {
			const operand = operands[index] ?? builtinEmpty;
			const parameterType = parameter.type ?? builtinAny;
			if (overlap(operand, parameterType) === 'no') {
				return 'disjoint';
			}
			isSubset &&= subtypeRelation(operand, parameterType) === 'yes';
		}
		return isSubset
			? 'subset'
			: 'overlap';
	}
	if (subtypeRelation(collection, head) === 'yes') {
		return 'subset';
	}
	return overlap(collection, head) === 'no'
		? 'disjoint'
		: 'overlap';
}

//#endregion Bedingte Typen

//#region Typ Arithmetik

/**
 * Wartet dieser Typ als Ganzes noch auf den Aufrufort? Nicht dasselbe wie "enthält einen Platzhalter",
 * siehe awaitsCallSite in syntax-tree.ts.
 * Choices, für die das gilt, werden nie verworfen und verwerfen auch nichts, damit die
 * Elimination im Zweifel keine Information wegwirft (Prinzip Korrektheit) - checkAssignability prüft eine
 * parameterReference gegen ihren deklarierten Typ, ein Ja darüber würde sonst eine Elimination
 * erlauben, die den Platzhalter-Anteil verwirft, bevor er am Aufrufort genauer aufgelöst ist.
 * Reiner Feldzugriff: das Ergebnis wird beim Konstruieren berechnet (siehe die Konstruktoren in
 * syntax-tree.ts), weil die Frage pro Typ vielfach gestellt wird - unter anderem in einer
 * verschachtelten Schleife in removeSubtypes.
 */
export function awaitsCallSite(type: CompileTimeType): boolean {
	return type.awaitsCallSite;
}

/**
 * Zwei Dictionary-Literale, die in einem gemeinsamen Feld nur Literale (oder Empty) mit
 * verschiedenen Werten tragen, haben keinen gemeinsamen Wert (status: §a§ gegen status: §b§):
 * keines ist Teilmenge des anderen. Das ist billiger als die Teilmengenprüfung, die auch die
 * Felder vor dem Diskriminator vergleicht.
 */
function createDisjointByDiscriminantCheck(): (first: CompileTimeType, second: CompileTimeType) => boolean {
	const isLiteralOnly = (type: CompileTimeType): boolean => {
		const resolved = resolveAlias(type);
		return resolved.julType === 'empty'
			|| isLiteralType(resolved)
			|| (isUnionType(resolved) && resolved.ChoiceTypes.every(isLiteralOnly));
	};
	return (rawFirst, rawSecond) => {
		const first = resolveAlias(rawFirst);
		const second = resolveAlias(rawSecond);
		if (!isDictionaryLiteralType(first)
			|| !isDictionaryLiteralType(second)) {
			return false;
		}
		for (const fieldName in first.Fields) {
			const firstField = first.Fields[fieldName]!;
			const firstFieldType = firstField.type;
			const secondField = getOwnLiteralField(second.Fields, fieldName);
			const secondFieldType = secondField?.type;
			// Ein optionales Feld kann fehlen, dann gibt es keinen Widerspruch.
			if (secondFieldType === undefined
				|| firstField.optional
				|| secondField!.optional
				|| firstFieldType === secondFieldType
				|| !isLiteralOnly(firstFieldType)
				|| !isLiteralOnly(secondFieldType)) {
				continue;
			}
			if (typesOverlap(firstFieldType, secondFieldType) === 'no') {
				return true;
			}
		}
		return false;
	};
}

/**
 * Or(GreaterInteger(-1) LessInteger(0)) => Integer: Decken Bereiche zusammen alle Zahlen ihrer Familie ab, steht
 * dafür die Familie. Sonst gäbe es für dieselbe Menge zwei Formen. undefined, wenn nichts zusammenfällt.
 */
function collapseCoveringNumberRanges(choices: CompileTimeType[]): CompileTimeType[] | undefined {
	const isNumberRange = (choice: CompileTimeType) =>
		!isOpaqueForNormalization(choice)
		&& ['bound', 'and'].includes(resolveAlias(choice).julType);
	// Ein Bereich allein lässt immer Zahlen aus.
	if (choices.filter(isNumberRange).length < 2) {
		return undefined;
	}
	const transparentChoices = choices.filter(choice => !isOpaqueForNormalization(choice));
	// Steht die Familie schon allein da, fällt nichts zusammen.
	const collapseTo = (family: CompileTimeType, covering: CompileTimeType[]) =>
		covering.length > 1
			? [family, ...choices.filter(choice => !covering.includes(choice))]
			: undefined;

	// Eine ganze Zahl ist auch als Integer geschrieben ein Float: Or(LessFloat(0f) 0 GreaterFloat(0f)) ist Float.
	const getFloatIntervals = (choice: CompileTimeType) => {
		const type = resolveAlias(choice);
		if (type.julType === 'integerLiteral') {
			const value = Number(type.value);
			return Number.isSafeInteger(value)
				? [{ min: value, max: value }]
				: undefined;
		}
		const set = getFloatSet(type);
		return set?.isFloat && set.isExact
			? set.intervals
			: undefined;
	};
	const floatChoices = transparentChoices.filter(getFloatIntervals);
	const floatIntervals = uniteFloatIntervals(floatChoices.flatMap(choice => getFloatIntervals(choice)!));

	// Umgekehrt enthält ein Float-Bereich ganze Zahlen: Or(LessInteger(0) GreaterFloat(-1f) GreaterInteger(0)) ist
	// Or(Integer GreaterFloat(-1f)). Der Float-Bereich bleibt, er enthält noch mehr.
	const integerChoices = transparentChoices.filter(choice => getIntegerRange(choice)?.isInteger);
	const integerRange = unionOfIntegerRanges([
		...integerChoices.map(choice => getIntegerRange(choice)!),
		...floatIntervals.map(getIntegerRangeOfFloats),
	].filter(range => !isEmptyIntegerRange(range)), true);
	const collapsedIntegers = integerRange
		&& integerRange.min === undefined
		&& integerRange.max === undefined
		? collapseTo(builtinInteger, integerChoices)
		: undefined;
	if (collapsedIntegers) {
		return collapsedIntegers;
	}
	const [firstInterval, ...otherIntervals] = floatIntervals;
	return firstInterval
		&& !otherIntervals.length
		&& firstInterval.min === allFloats.min
		&& firstInterval.max === allFloats.max
		? collapseTo(builtinFloat, floatChoices)
		: undefined;
}

/**
 * Entfernt Choices, die bereits Teilmenge eines anderen Choice in derselben Liste sind:
 * Or(Boolean False) => [Boolean]. Beschreiben zwei Choices dieselbe Menge, entscheidet
 * chooseSameSet, damit das Ergebnis nicht an der Reihenfolge hängt.
 */
function removeSubtypes(choices: CompileTimeType[]): CompileTimeType[] {
	const isDisjointByDiscriminant = createDisjointByDiscriminantCheck();
	const isComparable = (type: CompileTimeType) =>
		!awaitsCallSite(type)
		&& !isOpaqueForNormalization(type);
	return choices.filter((choice, index) => {
		if (!isComparable(choice)) {
			return true;
		}
		return !choices.some((otherChoice, otherIndex) => {
			if (index === otherIndex
				|| !isComparable(otherChoice)) {
				return false;
			}
			if (isDisjointByDiscriminant(choice, otherChoice)) {
				return false;
			}
			if (subtypeRelation(choice, otherChoice) !== 'yes') {
				return false;
			}
			if (subtypeRelation(otherChoice, choice) !== 'yes') {
				return true;
			}
			switch (chooseSameSet(choice, otherChoice)) {
				case 'first':
					return false;
				case 'second':
					return true;
				case 'either':
					return otherIndex < index;
				case 'both':
					return false;
			}
		});
	});
}

/**
 * Welcher von zwei Typen bleibt, die dieselbe Menge beschreiben (gegenseitig Teilmenge)?
 * And(Any Not(X)) hat dieselben Werte wie Not(X), ist aber unbekannt und deshalb nachgiebig. Wie bei
 * Or(Any X) bleibt das Unbekannte. Das verlangt auch das Distributivgesetz: And(Or(Any Not(X)) Not(X))
 * ist And(Any Not(X)), ausverteilt Or(And(Any Not(X)) Not(X)).
 * 'both': Beide enthalten Unbekanntes, womöglich an verschiedenen Stellen, keiner ersetzt den anderen.
 * Sonst bleibt die einfachere Schreibweise. 'either': Es ist derselbe Typ, höchstens anders benannt.
 */
function chooseSameSet(first: CompileTimeType, second: CompileTimeType): 'first' | 'second' | 'either' | 'both' {
	const firstIsUnknown = containsUnknownRemainder(first, new Set());
	const secondIsUnknown = containsUnknownRemainder(second, new Set());
	if (firstIsUnknown && secondIsUnknown) {
		return typeEquals(first, second)
			? 'either'
			: 'both';
	}
	if (firstIsUnknown) {
		return 'first';
	}
	if (secondIsUnknown) {
		return 'second';
	}
	if (typeEquals(first, second)) {
		return 'either';
	}
	const order = compareSpelling(first, second);
	return order === 0
		? 'either'
		: order < 0
			? 'first'
			: 'second';
}

/** Welche Seite eines And bleibt, wenn eine in der anderen liegt? 'both', wenn keine die andere ersetzt. */
function chooseSubtype(
	first: CompileTimeType,
	second: CompileTimeType,
	firstIsSubtype: boolean,
	secondIsSubtype: boolean,
): 'first' | 'second' | 'either' | 'both' {
	if (firstIsSubtype && secondIsSubtype) {
		return chooseSameSet(first, second);
	}
	if (firstIsSubtype) {
		return 'first';
	}
	return secondIsSubtype
		? 'second'
		: 'both';
}

/** Feste Rangfolge zweier Schreibweisen: zuerst die mit weniger Bestandteilen, sonst nach der Anzeige ohne Aliase. */
function compareSpelling(first: CompileTimeType, second: CompileTimeType): number {
	const sizeDifference = countTypeNodes(first, new Set()) - countTypeNodes(second, new Set());
	if (sizeDifference !== 0) {
		return sizeDifference;
	}
	const firstText = typeToString(resolveAlias(first), 0, 0, true);
	const secondText = typeToString(resolveAlias(second), 0, 0, true);
	return firstText === secondText
		? 0
		: firstText < secondText ? -1 : 1;
}

function countTypeNodes(rawType: CompileTimeType, visiting: Set<CompileTimeType>): number {
	// Ein rekursiver Typ zählt an der Stelle, an der er sich selbst nennt, wie ein Blatt.
	if (visiting.has(rawType)
		|| isOpaqueForNormalization(rawType)) {
		return 1;
	}
	visiting.add(rawType);
	let count = 1;
	forEachChildType(resolveAlias(rawType), child => {
		count += countTypeNodes(child, visiting);
	});
	visiting.delete(rawType);
	return count;
}

/** Steht irgendwo im Typ ein And(Any Not(X)), also ein bis auf X unbekannter Wert? */
function containsUnknownRemainder(rawType: CompileTimeType, visited: Set<CompileTimeType>): boolean {
	if (visited.has(rawType)
		|| isOpaqueForNormalization(rawType)) {
		return false;
	}
	visited.add(rawType);
	const type = resolveAlias(rawType);
	if (getExcludedFromUnknown(type)) {
		return true;
	}
	let found = false;
	forEachChildType(type, child => {
		found ||= containsUnknownRemainder(child, visited);
	});
	return found;
}

export function createNormalizedUnionType(choiceTypes: CompileTimeType[]): CompileTimeType {
	return unionCache.get(choiceTypes);
}

//#region Duplikate einer Union

/**
 * Behält von gleichen Choices die erste. Verglichen wird nur, was denselben Hash hat: Jede mit jeder zu
 * vergleichen wäre quadratisch und dauerte bei einigen tausend Choices (Texte aus Daten) Sekunden.
 */
export function removeDuplicateChoices(choices: readonly CompileTimeType[]): CompileTimeType[] {
	const candidates = [...new Set(choices)];
	if (candidates.length === 1) {
		return candidates;
	}
	const uniqueChoices: CompileTimeType[] = [];
	const opaqueChoices: CompileTimeType[] = [];
	const choicesByHash = new Map<number, CompileTimeType[]>();
	/** Ohne Hash kann eine Choice jeder anderen gleichen. */
	const choicesWithoutHash: CompileTimeType[] = [];
	candidates.forEach(choice => {
		if (isOpaqueForNormalization(choice)) {
			if (!opaqueChoices.some(opaqueChoice => isSameOpaqueChoice(choice, opaqueChoice))) {
				opaqueChoices.push(choice);
				uniqueChoices.push(choice);
			}
			return;
		}
		const isDuplicateOf = (uniqueChoice: CompileTimeType) => typeEquals(choice, uniqueChoice);
		const hash = getEqualityHash(choice, equalityHashDepth);
		if (hash === undefined) {
			if (!choicesWithoutHash.some(isDuplicateOf)
				&& ![...choicesByHash.values()].some(sameHash => sameHash.some(isDuplicateOf))) {
				choicesWithoutHash.push(choice);
				uniqueChoices.push(choice);
			}
			return;
		}
		const sameHash = choicesByHash.get(hash);
		if (sameHash?.some(isDuplicateOf)
			|| choicesWithoutHash.some(isDuplicateOf)) {
			return;
		}
		if (sameHash) {
			sameHash.push(choice);
		}
		else {
			choicesByHash.set(hash, [choice]);
		}
		uniqueChoices.push(choice);
	});
	return uniqueChoices;
}

/** Wie tief der Hash in einen Typ hineinsieht. Rekursive Typen enden daran. */
const equalityHashDepth = 3;

/**
 * Ein Hash, der für gleiche Typen (typeEquals) gleich ist. Verschiedene Typen dürfen denselben haben: Wo die
 * Gleichheit nicht am Aufbau abzulesen ist, trägt nur die Art des Typs bei.
 * undefined, wenn ein Alias darin noch geprüft wird oder eine Typfunktion anwendet. Wofür er steht, ist noch nicht
 * bekannt oder erst nach dem Ausrechnen.
 */
function getEqualityHash(rawType: CompileTimeType, depth: number): number | undefined {
	if (depth === 0) {
		return 0;
	}
	let type = rawType;
	for (let aliasDepth = 0; type.julType === 'alias'; aliasDepth++) {
		if (type.args
			|| aliasDepth >= maxAliasDepth
			|| !getAliasSymbolType(type)) {
			return undefined;
		}
		type = dereferenceAlias(type);
	}
	switch (type.julType) {
		// 1 und 1f sind gleich, auch 0f und -0f.
		case 'integerLiteral':
		case 'floatLiteral':
			return hashText(String(type.value));
		case 'textLiteral':
			return combineHashes(hashText(type.julType), hashText(type.value));
		case 'booleanLiteral':
			return combineHashes(hashText(type.julType), type.value ? 1 : 2);
		case 'fractionLiteral':
			return combineHashes(hashText(type.julType), hashText(`${type.numerator}/${type.denominator}`));
		case 'list':
		case 'dictionary':
			return hashParts(type.julType, [type.ElementType], depth);
		case 'stream':
			return hashParts(type.julType, [type.ValueType], depth);
		case 'not':
			return hashParts(type.julType, [type.SourceType], depth);
		case 'bound':
			return hashParts(type.julType + type.Relation + type.Family, [type.Value], depth);
		case 'typeOf':
			return hashParts(type.julType, [type.value], depth);
		case 'tuple':
			return hashParts(type.julType, type.ElementTypes, depth);
		case 'dictionaryLiteral': {
			// Die Reihenfolge der Felder ist egal, deshalb eine Summe.
			let sum = 0;
			for (const name in type.Fields) {
				const fieldHash = getEqualityHash(type.Fields[name]!.type, depth - 1);
				if (fieldHash === undefined) {
					return undefined;
				}
				sum = (sum + combineHashes(hashText(name), fieldHash)) | 0;
			}
			return combineHashes(hashText(type.julType), sum);
		}
		default:
			return hashText(type.julType);
	}
}

function hashParts(kind: string, parts: readonly CompileTimeType[], depth: number): number | undefined {
	let hash = combineHashes(hashText(kind), parts.length);
	for (const part of parts) {
		const partHash = getEqualityHash(part, depth - 1);
		if (partHash === undefined) {
			return undefined;
		}
		hash = combineHashes(hash, partHash);
	}
	return hash;
}

function combineHashes(first: number, second: number): number {
	const hash = Math.imul(first ^ second, 0x9e3779b1) + first | 0;
	return hash ^ hash >>> 15;
}

function hashText(text: string): number {
	let hash = text.length;
	for (let index = 0; index < text.length; index++) {
		hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
	}
	return hash;
}

//#endregion Duplikate einer Union

function createNormalizedUnionTypeUncached(choiceTypes: readonly CompileTimeType[]): CompileTimeType {
	//#region flatten UnionTypes
	// Or(1 Or(2 3)) => Or(1 2 3)
	// Auch ein Alias auf eine Union wird aufgeklappt: Jede Operation auf der Union (Feldzugriff,
	// Zuweisbarkeit, Verengung) sieht dann alle Choices, statt einen Alias als Choice eigens
	// behandeln zu müssen. Der Name bleibt in origin für die Anzeige erhalten.
	// Stehen bleibt ein Alias, dessen Symbol noch geprüft wird (er ergäbe Any), und die Anwendung
	// einer Typfunktion: Um zu sehen, ob Bin(T) eine Union ist, müsste man sie auflösen, und bei einer
	// rekursiven Typfunktion enthält die Auflösung wieder Or([] Bin(T)).
	const flatChoices: CompileTimeType[] = [];
	const origin: CompileTimeType[] = [];
	let hasOrigin = false;
	choiceTypes.forEach(choiceType => {
		if (choiceType.julType !== 'alias'
			&& isUnionType(choiceType)) {
			flatChoices.push(...choiceType.ChoiceTypes);
			if (choiceType.origin) {
				hasOrigin = true;
			}
			origin.push(...choiceType.origin ?? choiceType.ChoiceTypes);
			return;
		}
		if (choiceType.julType === 'alias'
			&& !choiceType.args
			&& !isPendingAlias(choiceType)) {
			const resolved = resolveAlias(choiceType);
			if (isUnionType(resolved)) {
				flatChoices.push(...resolved.ChoiceTypes);
				hasOrigin = true;
				origin.push(choiceType);
				return;
			}
		}
		flatChoices.push(choiceType);
		origin.push(choiceType);
	});
	const uniqueOrigin = hasOrigin
		? [...new Set(origin)]
		: undefined;
	// Or(ZoneIndex) und Or(ZoneIndex ZoneIndex) sind ZoneIndex: unter seinem Namen, nicht als Union.
	if (uniqueOrigin?.length === 1) {
		return uniqueOrigin[0]!;
	}
	//#endregion flatten UnionTypes
	// Undurchsichtige Choices (isOpaqueForNormalization) werden hier nie aufgelöst: sie machen die
	// Union weder zu Any noch fallen sie als Never weg.
	// Ein schon gemeldeter Fehler macht die ganze Vereinigung ungültig, auch neben Any.
	if (flatChoices.some(choice =>
		!isOpaqueForNormalization(choice)
		&& resolveAlias(choice).julType === 'invalid')) {
		return builtinInvalid;
	}
	if (flatChoices.some(choice =>
		!isOpaqueForNormalization(choice)
		&& resolveAlias(choice).julType === 'any')) {
		return builtinAny;
	}
	//#region remove Never
	const choicesWithoutNever = flatChoices.filter(choice =>
		isOpaqueForNormalization(choice)
		|| resolveAlias(choice).julType !== 'never');
	if (!choicesWithoutNever.length) {
		return builtinNever;
	}
	if (choicesWithoutNever.length === 1) {
		return choicesWithoutNever[0]!;
	}
	//#endregion remove Never
	//#region remove duplicates
	const uniqueChoices = removeDuplicateChoices(choicesWithoutNever);
	if (uniqueChoices.length === 1) {
		return uniqueChoices[0]!;
	}
	//#endregion remove duplicates
	//#region complement
	// Or(A Not(A)) => Any: jeder Wert liegt in A oder nicht. Gilt auch für ein Prädikat, dessen
	// Inhalt der Checker nicht kennt - nur so ist [isEven] … [Not(isEven)] erschöpfend.
	// Ebenso Or(A Not(B)), wenn B in A liegt: Or(GreaterInteger(0) Not(2)).
	// Ist B selbst eine Union, können ihre Choices in verschiedenen liegen: Or(Not(Or(1 2)) 1 2).
	// Ein Unbekanntes ohne B zählt wie Not(B): Or(And(Any Not(1)) Integer) => Any.
	const isCovered = (type: CompileTimeType) => uniqueChoices.some(choice =>
		!isOpaqueForNormalization(choice)
		&& (typeEquals(choice, type)
			|| subtypeRelation(type, choice) === 'yes'));
	if (uniqueChoices.some(choice => {
		if (isOpaqueForNormalization(choice)) {
			return false;
		}
		const resolved = resolveAlias(choice);
		const excluded = isComplementType(resolved)
			? resolved.SourceType
			: getExcludedFromUnknown(resolved);
		if (!excluded) {
			return false;
		}
		const source = resolveAlias(excluded);
		return isUnionType(source)
			? source.ChoiceTypes.every(isCovered)
			: isCovered(source);
	})) {
		return builtinAny;
	}
	//#endregion complement
	//#region collapse Boolean
	// Or(true false) => Boolean: die einzigen zwei möglichen Werte, kein Informationsverlust.
	if (uniqueChoices.length === 2
		&& uniqueChoices.some(choice => {
			const resolved = !isOpaqueForNormalization(choice) && resolveAlias(choice);
			return resolved && resolved.julType === 'booleanLiteral' && resolved.value === true;
		})
		&& uniqueChoices.some(choice => {
			const resolved = !isOpaqueForNormalization(choice) && resolveAlias(choice);
			return resolved && resolved.julType === 'booleanLiteral' && resolved.value === false;
		})) {
		return builtinBoolean;
	}
	//#endregion collapse Boolean
	//#region collapse Zahlbereiche
	const collapsedNumberChoices = collapseCoveringNumberRanges(uniqueChoices);
	if (collapsedNumberChoices) {
		return createNormalizedUnionType(collapsedNumberChoices);
	}
	//#endregion collapse Zahlbereiche
	//#region remove subtypes
	// Or(Boolean False) => Boolean: ein Choice, der schon Teilmenge eines anderen ist, trägt
	// keine zusätzliche Information mehr. Nur bis zu einer
	// Größenschwelle, sonst O(n²) mit checkAssignability - einem der teuersten Checker-Aufrufe (wie
	// TypeScript es bei getUnionType(..., UnionReduction.Subtype) macht). Choices, die nicht
	// sicher aufgelöst sind (parameterReference/access), werden nie verworfen und
	// verwerfen auch nichts - im Zweifel nicht kollabieren (Prinzip Korrektheit).
	const reducedChoices = uniqueChoices.length <= subtypeReductionLimit
		? removeSubtypes(uniqueChoices)
		: uniqueChoices;
	if (reducedChoices.length === 1) {
		return reducedChoices[0]!;
	}
	//#endregion remove subtypes
	//#region collapse Streams
	// Or(Stream(1) Stream(2)) => Stream(Or(1 2))
	// TODO? diese Zusammenfassung ist eigentlich inhaltlich falsch, denn der Typ ist ungenauer
	// Or([1 1] [2 2]) != [Or(1 2) Or(1 2)] wegen Mischungen wie [1 2], [2 1] obwohl nur [1 1] oder [2 2] erlaubt sein sollten
	// Wie beim Abflachen verschachtelter Unions nur geschriebene Streams: ein Alias behält seinen Namen.
	const streamChoices = reducedChoices.filter(choiceType => choiceType.julType !== 'alias' && isStreamType(choiceType));
	let collapsedStreamChoices: CompileTimeType[];
	if (streamChoices.length > 1) {
		collapsedStreamChoices = [];
		const streamValueChoices = streamChoices.map(stream => stream.ValueType);
		const collapsedValueType = createNormalizedUnionType(streamValueChoices);
		collapsedStreamChoices.push(
			// Endlich nur, wenn jeder Choice endlich ist, sonst verspräche die Union mehr als ihre Teile.
			createCompileTimeStreamType(collapsedValueType, streamChoices.every(stream => stream.finite)),
			...reducedChoices.filter(choiceType =>
				choiceType.julType === 'alias' || !isStreamType(choiceType)),
		);
		if (collapsedStreamChoices.length === 1) {
			return collapsedStreamChoices[0]!;
		}
	}
	else {
		collapsedStreamChoices = reducedChoices;
	}
	//#endregion collapse Streams
	// Das Zusammenfassen der Streams macht die Union weiter, origin beschriebe sie dann nicht mehr.
	if (!uniqueOrigin
		|| collapsedStreamChoices !== reducedChoices) {
		return createCompileTimeUnionType(collapsedStreamChoices);
	}
	// Wie bei den Choices: Or(Integer Rational) zeigt Rational, Integer steckt schon darin.
	const reducedOrigin = uniqueOrigin.length <= subtypeReductionLimit
		? removeSubtypes(uniqueOrigin)
		: uniqueOrigin;
	if (reducedOrigin.length === 1) {
		return reducedOrigin[0]!;
	}
	return createCompileTimeUnionType(collapsedStreamChoices, reducedOrigin);
}

/**
 * Der Typ von [...left ...right]: Felder von right überschreiben gleichnamige von left.
 * Eine Union verteilt sich über ihre Choices, auf jeder Seite. Empty trägt keine Felder bei.
 * Liefert undefined, wenn eine Seite kein Dictionary-Literal ist - dann ist nichts entscheidbar.
 */
export function spreadDictionaryTypes(
	rawLeft: CompileTimeType,
	rawRight: CompileTimeType,
	createDictionary: (fields: CompileTimeFields, complete: boolean) => CompileTimeType,
): CompileTimeType | undefined {
	return distributeOverChoices(rawLeft, left =>
		distributeOverChoices(rawRight, right =>
			spreadDictionarySources(left, right, createDictionary)));
}

/** spreadDictionaryTypes für zwei Seiten ohne Or und And. */
function spreadDictionarySources(
	rawLeft: CompileTimeType,
	rawRight: CompileTimeType,
	createDictionary: (fields: CompileTimeFields, complete: boolean) => CompileTimeType,
): CompileTimeType | undefined {
	const left = resolveAlias(rawLeft);
	const right = resolveAlias(rawRight);
	// Einen Wert vom Typ Never gibt es nicht, also auch kein Dictionary mit seinen Feldern.
	if (left.julType === 'never'
		|| right.julType === 'never') {
		return builtinNever;
	}
	if (right.julType === 'empty') {
		return left;
	}
	if (left.julType === 'empty') {
		return right;
	}
	if (isDictionaryLiteralType(left)
		&& isDictionaryLiteralType(right)) {
		// Ist eine Seite unvollständig, kann der Wert weitere Felder haben, und das Ergebnis ebenso.
		return createDictionary(
			spreadFields(left.Fields, right.Fields),
			left.complete && right.complete);
	}
	if (isDictionaryType(left)
		|| isDictionaryType(right)) {
		// Ein Dictionary(X) hat beliebige Schlüssel mit Werten aus X. Mit einem Literal daneben ist das
		// Ergebnis ein Dictionary über die Vereinigung aller Werttypen: die Felder des Literals stehen
		// nicht mehr einzeln da, es gilt aber für jeden Schlüssel. Ein unvollständiges Literal kann
		// weitere Felder unbekannten Typs haben, dann ist nichts entscheidbar.
		const valueTypes: CompileTimeType[] = [];
		for (const side of [left, right]) {
			if (isDictionaryType(side)) {
				valueTypes.push(side.ElementType);
			}
			else if (isDictionaryLiteralType(side)
				&& side.complete) {
				valueTypes.push(...Object.values(side.FieldTypes));
			}
			else {
				return undefined;
			}
		}
		return createCompileTimeDictionaryType(createNormalizedUnionType(valueTypes));
	}
	return undefined;
}

/**
 * Die Felder von [...left ...right]. Ein Feld von right überschreibt das von left. Darf es fehlen
 * (`?`), scheint left durch: Der Typ ist dann die Vereinigung, und das Feld darf nur fehlen, wenn es
 * auch in left fehlen darf oder dort nicht steht.
 */
function spreadFields(left: CompileTimeFields, right: CompileTimeFields): CompileTimeFields {
	const fields: CompileTimeFields = { ...left };
	for (const name in right) {
		const rightField = right[name]!;
		const leftField = getOwnLiteralField(left, name);
		fields[name] = rightField.optional
			? {
				type: leftField ? createNormalizedUnionType([leftField.type, rightField.type]) : rightField.type,
				optional: !leftField || leftField.optional,
			}
			: rightField;
	}
	return fields;
}

export function createNormalizedIntersectionType(ChoiceTypes: CompileTimeType[]): CompileTimeType {
	return intersectionCache.get(ChoiceTypes);
}

function createNormalizedIntersectionTypeUncached(ChoiceTypes: readonly CompileTimeType[]): CompileTimeType {
	// Ein schon gemeldeter Fehler macht den ganzen Schnitt ungültig, auch neben Never und Any.
	if (ChoiceTypes.some(choice =>
		!isOpaqueForNormalization(choice)
		&& resolveAlias(choice).julType === 'invalid')) {
		return builtinInvalid;
	}

	// Mit einer anderen Operandenzahl als zwei läuft alles über die Reduktion auf einer flachen
	// Operandenliste, die die Paarregeln unten wiederverwendet. Zwei Operanden gehen zuerst durch
	// die Paarregeln: Die liefern den geschriebenen Operanden samt Alias zurück, ein Aufflachen
	// vorher ginge verloren (And(Rng Integer) mit Rng = And(...) soll Rng bleiben).
	if (ChoiceTypes.length !== 2) {
		return reduceIntersectionOperands(ChoiceTypes);
	}

	// Ab hier genau zwei Operanden.
	const first = resolveAlias(ChoiceTypes[0]!);
	const second = resolveAlias(ChoiceTypes[1]!);

	// Never ist das absorbierende Element:
	// And(A Never) => Never
	if (first.julType === 'never'
		|| second.julType === 'never') {
		return builtinNever;
	}

	// Any ist das neutrale Element:
	// And(A Any) => A
	// Außer neben einem Not: And(Any Not(Integer)) ist ein unbekannter Wert, der nur kein Integer
	// ist, etwa nach dem Verengen eines Any. Not(Integer) allein hieße "alles außer Integer" und
	// wäre damit keinem engeren Typ zuweisbar, das Unwissen ginge verloren.
	// Ein Alias in Prüfung ist aufgelöst auch Any, steht aber für seinen fertigen Typ (isPendingAlias).
	if (first.julType === 'any'
		&& !isPendingAlias(ChoiceTypes[0]!)) {
		return isComplementType(second)
			? createUnknownWithout(second)
			: ChoiceTypes[1]!;
	}
	if (second.julType === 'any'
		&& !isPendingAlias(ChoiceTypes[1]!)) {
		return isComplementType(first)
			? createUnknownWithout(first)
			: ChoiceTypes[0]!;
	}
	// Was von And(Node Integer) in der Definition von Node übrig bleibt, ist erst danach bekannt: Das And
	// bleibt stehen, jeder Vergleich fragt beide Seiten.
	if (ChoiceTypes.some(isPendingAlias)) {
		return ChoiceTypes[0] === ChoiceTypes[1]
			? ChoiceTypes[0]!
			: createCompileTimeIntersectionType(ChoiceTypes);
	}

	// Distributivgesetz anwenden:
	// And(Or(A B) C) => Or(And(A C) And(B C)
	// beide Seiten prüfen, damit die Reihenfolge der Argumente egal ist
	const unionIndex = isUnionType(first) ? 0 : isUnionType(second) ? 1 : -1;
	if (unionIndex >= 0) {
		const unionType = (unionIndex ? second : first) as CompileTimeUnionType;
		const otherIntersectionType = unionIndex ? first : second;
		// Liegt die Union schon ganz in der anderen Seite, ändert der Schnitt nichts: die
		// geschriebene Union (mit ihrem Alias) statt einer neu gebauten. Dictionaries sind
		// ausgenommen, dort führt die Distribution unvollständige Felder zusammen.
		const unionIsSubtype = otherIntersectionType.julType !== 'dictionaryLiteral'
			&& subtypeRelation(unionType, otherIntersectionType) === 'yes';
		// Ebenso umgekehrt, wenn beide Seiten Unions sind.
		const otherIsSubtype = isUnionType(otherIntersectionType)
			&& subtypeRelation(otherIntersectionType, unionType) === 'yes';
		const keptUnion = chooseSubtype(unionType, otherIntersectionType, unionIsSubtype, otherIsSubtype);
		if (keptUnion !== 'both') {
			return ChoiceTypes[keptUnion === 'second' ? 1 - unionIndex : unionIndex]!;
		}
		const distributedChoices = unionType.ChoiceTypes.map(choice => {
			return createNormalizedIntersectionType([choice, otherIntersectionType]);
		});
		const distributedType = createNormalizedUnionType(distributedChoices);
		return distributedType;
	}

	// Boolean hat nur zwei Werte, ohne den einen bleibt der andere:
	// And(Boolean Not(true)) => false
	const booleanRemainder = getBooleanWithoutLiteral(first, second)
		?? getBooleanWithoutLiteral(second, first);
	if (booleanRemainder) {
		return booleanRemainder;
	}

	// beide Seiten prüfen, damit die Reihenfolge der Argumente egal ist
	for (const [index, complement, other] of [[0, second, first], [1, first, second]] as const) {
		// Zwei Not fasst die Regel für And(Not(A) Not(B)) unten zusammen.
		if (!isComplementType(complement)
			|| isComplementType(other)) {
			continue;
		}
		const source = complement.SourceType;
		if (typeEquals(other, source)) {
			// And(A Not(A)) => Never
			return builtinNever;
		}
		// And(A Not(B))
		// Wenn B keine Schnittmenge mit A hat: nur A liefern. Dass B keine Teilmenge von A ist,
		// reicht nicht: Or(0 §a§) liegt nicht in Integer, schließt aber die 0 aus.
		if (typesOverlap(other, source) === 'no') {
			// Der geschriebene Typ statt des aufgelösten, damit ein Alias wie PositiveInteger in
			// der Anzeige erhalten bleibt.
			return ChoiceTypes[index]!;
		}
		// And(A Not(Or(B C))) => And(A Not(C)), wenn B keine Schnittmenge mit A hat.
		const excludedTypes = getExcludedTypes(complement);
		const relevantTypes = excludedTypes.length > 1
			? excludedTypes.filter(excluded => typesOverlap(other, excluded) !== 'no')
			: excludedTypes;
		if (relevantTypes.length < excludedTypes.length) {
			return createNormalizedIntersectionType([
				ChoiceTypes[index]!,
				createCompileTimeComplementType(createNormalizedUnionType(relevantTypes)),
			]);
		}
	}

	// Zwei Dictionaries werden feldweise zusammengeführt.
	if (first.julType === 'dictionaryLiteral'
		&& second.julType === 'dictionaryLiteral') {
		const keys = new Set([...Object.keys(first.Fields), ...Object.keys(second.Fields)]);
		const mergedFields: CompileTimeFields = {};
		for (const key of keys) {
			const firstField = getOwnLiteralField(first.Fields, key);
			const secondField = getOwnLiteralField(second.Fields, key);
			const firstFieldType = firstField?.type;
			const secondFieldType = secondField?.type;
			// Eine vollständige Seite nennt alle ihre Felder, ein weiteres ist auch mit dem Wert
			// Empty nicht erlaubt. Ein unvollständiges Gegenüber weiß nichts darüber.
			const closedSideLacksField = (firstFieldType === undefined && first.complete)
				|| (secondFieldType === undefined && second.complete);
			if (closedSideLacksField) {
				// Ein optionales Feld darf fehlen, mehr bleibt dann nicht übrig.
				if ((firstField ?? secondField)!.optional) {
					continue;
				}
				return builtinNever;
			}
			else if (firstFieldType && secondFieldType) {
				const mergedFieldType = createNormalizedIntersectionType([firstFieldType, secondFieldType]);
				// Beide Seiten verlangen das Feld, kein Wert erfüllt beide: dann gibt es auch
				// kein Dictionary, das beide erfüllt. So fällt z.B. beim Verengen über
				// step/type die Choice mit dem anderen type aus der Union.
				const bothOptional = firstField!.optional && secondField!.optional;
				if (mergedFieldType.julType === 'never'
					&& !bothOptional) {
					return builtinNever;
				}
				// Fehlen darf das Feld nur, wenn beide Seiten es zulassen.
				mergedFields[key] = { type: mergedFieldType, optional: bothOptional };
			}
			else {
				mergedFields[key] = (firstField ?? secondField)!;
			}
		}
		// Eine Verengung ([x: Not(Empty)]) hat keine eigene Herkunft, die Felder stammen weiter von
		// der deklarierten Seite. Zwei verschiedene Herkünfte lassen sich nicht auf eine abbilden.
		const declaration = first.declaration === second.declaration || !second.declaration
			? first.declaration
			: !first.declaration
				? second.declaration
				: undefined;
		return createCompileTimeDictionaryLiteralType(mergedFields, first.complete || second.complete, declaration);
	}

	// Ein vollständiger Record ist geschlossen: And(Dictionary(X) [a: A]) => [a: And(A X)].
	if (first.julType === 'dictionary'
		&& second.julType === 'dictionaryLiteral'
		&& second.complete) {
		return intersectDictionaryWithRecord(first, second);
	}
	if (second.julType === 'dictionary'
		&& first.julType === 'dictionaryLiteral'
		&& first.complete) {
		return intersectDictionaryWithRecord(second, first);
	}

	// Teilmenge liefern:
	// And(A B) => A, wenn A Teilmenge von B ist
	// z.B. And(Integer Rational) => Integer, And(Integer Integer) => Integer
	// Dictionaries sind Strukturen, keine Wertemengen: bei einer unvollständigen Seite
	// (complete: false) heißt "zuweisbar" nur "widerspricht nicht nachweisbar", nicht "enthält schon
	// alles". Der Shortcut würde Felder verlieren, die nur die andere Seite kennt.
	if (first.julType !== 'dictionaryLiteral'
		&& second.julType !== 'dictionaryLiteral') {
		// Der geschriebene Typ statt des aufgelösten, damit ein Alias in der Anzeige erhalten bleibt.
		const firstIsSubtype = subtypeRelation(first, second) === 'yes';
		const secondIsSubtype = subtypeRelation(second, first) === 'yes';
		const kept = chooseSubtype(first, second, firstIsSubtype, secondIsSubtype);
		if (kept !== 'both') {
			return ChoiceTypes[kept === 'second' ? 1 : 0]!;
		}
	}

	// And(Not(A) Not(B)) => Not(Or(A B)): sonst gäbe es zwei Schreibweisen derselben Menge, und welche
	// ein Or behält, hinge von der Reihenfolge ab.
	if (isComplementType(first)
		&& isComplementType(second)) {
		return createCompileTimeComplementType(createNormalizedUnionType([first.SourceType, second.SourceType]));
	}

	// leere Schnittmenge:
	// And(A B) => Never, wenn A und B keinen gemeinsamen Wert haben
	// z.B. And(Integer Text) => Never
	if (typesOverlap(first, second) === 'no') {
		return builtinNever;
	}

	// Kein Paarregel hat gegriffen: ein verschachteltes And wird aufgeflacht und dann mit den
	// Operanden der anderen Seite reduziert.
	if (ChoiceTypes.some(isNestedIntersection)) {
		return reduceIntersectionOperands(ChoiceTypes);
	}
	return finishIntersection(ChoiceTypes);
}

/**
 * Schnitt aus Dictionary(X) und einem vollständigen Record: Der Record nennt alle Schlüssel, X
 * schränkt nur deren Werte ein. Wie bei der Zuweisung Record => Dictionary (checkAssignabilityByStructure)
 * gilt das für jedes Feld, auch ein optionales, solange es da ist. Ein optionales Feld, dessen Wert
 * nicht zu X passen kann, muss fehlen und fällt weg, ein Pflichtfeld macht den Schnitt leer.
 * Ein unvollständiger Record bleibt als And stehen: Über seine weiteren Felder weiß nur
 * Dictionary(X) etwas, und dafür hat der Record keine Darstellung.
 */
function intersectDictionaryWithRecord(
	dictionary: CompileTimeDictionaryType,
	record: CompileTimeDictionaryLiteralType,
): CompileTimeType {
	const elementType = dictionary.ElementType;
	const fields: CompileTimeFields = {};
	for (const name in record.Fields) {
		const field = record.Fields[name]!;
		const fieldType = createNormalizedIntersectionType([field.type, elementType]);
		if (fieldType.julType === 'never') {
			if (field.optional) {
				continue;
			}
			return builtinNever;
		}
		fields[name] = { type: fieldType, optional: field.optional };
	}
	return createCompileTimeDictionaryLiteralType(fields, true, record.declaration);
}

/** Das andere Literal, wenn type Boolean ist und other eines der beiden Literale ausschließt. */
function getBooleanWithoutLiteral(rawType: CompileTimeType, rawOther: CompileTimeType): CompileTimeType | undefined {
	const other = resolveAlias(rawOther);
	if (resolveAlias(rawType).julType !== 'boolean'
		|| !isComplementType(other)) {
		return undefined;
	}
	const excluded = resolveAlias(other.SourceType);
	return excluded.julType === 'booleanLiteral'
		? createBooleanLiteral(!excluded.value)
		: undefined;
}

function isNestedIntersection(choice: CompileTimeType): boolean {
	return !isOpaqueForNormalization(choice)
		&& resolveAlias(choice).julType === 'and';
}

/**
 * Baut das And aus Operanden, die sich paarweise nicht weiter reduzieren lassen.
 */
function finishIntersection(ChoiceTypes: readonly CompileTimeType[]): CompileTimeType {
	const intersectionType = createCompileTimeIntersectionType(ChoiceTypes);
	// Aus den Grenzen allein folgt nichts, solange eine Seite noch in Prüfung ist.
	if (ChoiceTypes.some(isPendingAlias)) {
		return intersectionType;
	}
	// Grenzen ohne gemeinsame ganze Zahl, auch über mehr als zwei Choices:
	// And(Integer GreaterInteger(2) LessInteger(2)) => Never
	const range = getIntegerRange(intersectionType);
	const collapsed = range?.isInteger
		? collapseIntegerRange(range)
		: undefined;
	if (collapsed) {
		return collapsed;
	}
	const integerIntersection = createIntersectionOfIntegerBounds(getConditions(intersectionType));
	if (integerIntersection) {
		return integerIntersection;
	}
	const floatSet = getFloatSet(intersectionType);
	if (floatSet?.isFloat
		&& !floatSet.intervals.length) {
		return builtinNever;
	}
	return intersectionType;
}

/**
 * Never für einen leeren Bereich, die Zahl selbst für einen mit genau einer. Sonst gäbe es mehrere Schreibweisen
 * desselben Typs, und welche ein Or behält, hinge von der Reihenfolge ab.
 */
function collapseIntegerRange(range: IntegerRange): CompileTimeType | undefined {
	if (isEmptyIntegerRange(range)) {
		return builtinNever;
	}
	return range.min !== undefined && range.min === range.max
		? createIntegerLiteral(range.min)
		: undefined;
}

/**
 * Ein And, das nur ganze Zahlen beschreibt, in seiner einen Schreibweise: untere Grenze, obere Grenze, Float, wenn
 * nur die ganzen Zahlen im sicheren Bereich gemeint sind, dann der Größe nach, was im Inneren fehlt. Eine
 * ausgeschlossene Zahl am Rand verschiebt die Grenze, Not(GreaterInteger(3)) wird zu LessInteger(4),
 * And(Integer GreaterFloat(1f)) zu And(GreaterInteger(1) Float).
 * Not(GreaterFloat(2f)) nimmt nur ganze Zahlen im sicheren Bereich weg. Reicht der Bereich darüber hinaus, bleibt es
 * deshalb als Bedingung stehen, und auch seine Grenze verschiebt sich um eine ausgeschlossene Zahl am Rand. Fehlt der
 * ganze sichere Bereich, bleibt die Seite daneben als Grenze oder, wenn es beide gibt, And(Integer Not(Float)).
 * undefined, wenn eine andere Bedingung dabei ist oder eine Grenze nicht als Zahl dasteht: LengthOf(x) nennt die
 * Länge eines bestimmten Werts, das ginge mit der ausgerechneten Zahl verloren.
 */
function createIntersectionOfIntegerBounds(conditions: readonly CompileTimeType[]): CompileTimeType | undefined {
	const isFloat = conditions.some(condition => getTypeFamily(resolveAlias(condition)) === 'float');
	const excluded: bigint[] = [];
	const excludedFloats: IntegerRange[] = [];
	let range: IntegerRange = { isInteger: false };
	for (const condition of conditions) {
		const read = readIntegerCondition(resolveAlias(condition));
		if (read === undefined) {
			return undefined;
		}
		if (typeof read === 'bigint') {
			excluded.push(read);
		}
		else if ('safeRange' in read) {
			excludedFloats.push(read.safeRange);
		}
		else {
			range = intersectIntegerRanges(range, read);
		}
	}
	if (!range.isInteger) {
		return undefined;
	}
	const outer = trimIntegerRange(range, excluded).range;
	const safe = trimIntegerRange(excludedFloats.reduce(intersectIntegerRanges, intersectIntegerRanges(outer, integerRangeOfAllFloats)), excluded);
	const isSafeEmpty = isEmptyIntegerRange(safe.range);
	const safeMin = safe.range.min!;
	const safeMax = safe.range.max!;
	const { min: firstSafe, max: lastSafe } = integerRangeOfAllFloats as Required<IntegerRange>;
	const reachesBelow = outer.min === undefined || outer.min < firstSafe;
	const reachesAbove = outer.max === undefined || outer.max > lastSafe;
	const { range: trimmed, holes } = trimIntegerRange({
		isInteger: true,
		min: reachesBelow
			? outer.min
			: isSafeEmpty
				? maxBound(outer.min, lastSafe + 1n)
				: safeMin,
		max: reachesAbove
			? outer.max
			: isSafeEmpty
				? minBound(outer.max, firstSafe - 1n)
				: safeMax,
	}, excluded);
	const collapsed = collapseIntegerRange(trimmed);
	if (collapsed) {
		return collapsed;
	}
	const { min, max } = trimmed;
	// Eine schon geschriebene Bedingung bleibt, damit ein Alias wie PositiveInteger in der Anzeige erhalten bleibt.
	const reuseWritten = (type: CompileTimeType) =>
		conditions.find(condition => typeEquals(condition, type)) ?? type;
	const createBound = (relation: CompileTimeBoundType['Relation'], value: bigint) =>
		reuseWritten(createCompileTimeBoundType(relation, 'integer', createIntegerLiteral(value)));
	// Das Ende des sicheren Bereichs steckt schon in Float.
	const hasLowerBound = min !== undefined && !(isFloat && min === integerRangeOfAllFloats.min);
	const hasUpperBound = max !== undefined && !(isFloat && max === integerRangeOfAllFloats.max);
	const choices: CompileTimeType[] = [];
	if (hasLowerBound) {
		choices.push(createBound('greater', min - 1n));
	}
	if (hasUpperBound) {
		choices.push(createBound('less', max + 1n));
	}
	if (!choices.length) {
		choices.push(reuseWritten(builtinInteger));
	}
	if (isFloat
		&& !(hasLowerBound && hasUpperBound)) {
		choices.push(reuseWritten(builtinFloat));
	}
	const missing: CompileTimeType[] = [];
	if (isSafeEmpty && reachesBelow && reachesAbove) {
		missing.push(builtinFloat);
	}
	if (!isSafeEmpty && reachesBelow && safeMin > firstSafe) {
		missing.push(createCompileTimeBoundType('less', 'float', createFloatLiteral(Number(safeMin))));
	}
	missing.push(...holes
		.filter(value => value < firstSafe || value > lastSafe || safe.holes.includes(value))
		.sort((first, second) => first < second ? -1 : 1)
		.map(createIntegerLiteral));
	if (!isSafeEmpty && reachesAbove && safeMax < lastSafe) {
		missing.push(createCompileTimeBoundType('greater', 'float', createFloatLiteral(Number(safeMax))));
	}
	if (missing.length) {
		choices.push(reuseWritten(createCompileTimeComplementType(createNormalizedUnionType(missing))));
	}
	return choices.length === 1
		? choices[0]!
		: createCompileTimeIntersectionType(choices);
}

/**
 * Die ganzen Zahlen, die eine einzelne Bedingung zulässt, oder die eine, die sie ausschließt. Als safeRange, wenn
 * die Antwort nur im sicheren Bereich gilt: Not(GreaterFloat(1f)) enthält auch die ganzen Zahlen jenseits davon.
 * undefined, wenn sie etwas anderes beschreibt oder ihre Grenze nicht als Zahl dasteht.
 */
function readIntegerCondition(condition: ResolvedType): IntegerRange | { safeRange: IntegerRange; } | bigint | undefined {
	const type = isComplementType(condition)
		? resolveAlias(condition.SourceType)
		: condition;
	if (type.julType === 'bound') {
		const value = resolveAlias(type.Value);
		if (value.julType !== 'integerLiteral'
			&& value.julType !== 'floatLiteral') {
			return undefined;
		}
	}
	if (!isComplementType(condition)) {
		return type.julType === 'integer' || type.julType === 'float' || type.julType === 'bound'
			? getIntegerRange(type)
			: undefined;
	}
	switch (type.julType) {
		case 'integerLiteral':
			return type.value;
		case 'floatLiteral':
			return Number.isSafeInteger(type.value)
				? BigInt(type.value)
				: { isInteger: false };
		case 'float':
			return { safeRange: { isInteger: false, min: 1n, max: 0n } };
		case 'bound': {
			if (type.Family === 'integer') {
				return getIntegerRange(condition);
			}
			const [interval] = getFloatSet(condition)!.intervals;
			return interval && { safeRange: { ...getIntegerRangeOfFloats(interval), isInteger: false } };
		}
		default:
			return undefined;
	}
}

/**
 * Normalisiert ein And mit beliebig vielen Operanden und verschachtelten Operanden.
 * Verschachtelte And werden aufgeflacht, dann wird jeder Operand paarweise gegen die schon
 * behaltenen reduziert (Teilmenge, Disjunktheit, Not, Any, Never, Distribution). Ein Paar, das
 * sich reduziert, geht als Ergebnis zurück in die Warteschlange und trifft erneut auf die
 * übrigen Operanden. Die Paarregeln selbst stehen in createNormalizedIntersectionTypeUncached.
 */
function reduceIntersectionOperands(ChoiceTypes: readonly CompileTimeType[]): CompileTimeType {
	const pending = [...ChoiceTypes];
	const kept: CompileTimeType[] = [];
	while (pending.length > 0) {
		const operand = pending.shift()!;
		const resolved = isOpaqueForNormalization(operand)
			? undefined
			: resolveAlias(operand);
		if (resolved?.julType === 'and') {
			// Aufflachen unter Erhalt der Reihenfolge
			pending.unshift(...resolved.ChoiceTypes);
			continue;
		}
		let reducedWith: number | undefined;
		let reduced: CompileTimeType | undefined;
		for (let index = 0; index < kept.length; index++) {
			const other = kept[index]!;
			const pair = createNormalizedIntersectionType([other, operand]);
			if (pair.julType === 'never') {
				return builtinNever;
			}
			// Unverändert, wenn das Paar mit denselben beiden Operanden zurückkommt, auch vertauscht.
			const unchanged = pair.julType === 'and'
				&& pair.ChoiceTypes.length === 2
				&& pair.ChoiceTypes.includes(other)
				&& pair.ChoiceTypes.includes(operand);
			if (!unchanged) {
				reducedWith = index;
				reduced = pair;
				break;
			}
		}
		if (reducedWith === undefined) {
			kept.push(operand);
		}
		else {
			kept.splice(reducedWith, 1);
			pending.unshift(reduced!);
		}
	}
	if (kept.length === 0) {
		return builtinAny;
	}
	if (kept.length === 1) {
		return kept[0]!;
	}
	return finishIntersection(kept);
}

/**
 * Die grobe Laufzeit-Familie eines Typs. Werte aus verschiedenen Familien sind disjunkt,
 * ihr Schnitt ist also leer.
 * undefined = Familie unbekannt, dann ist keine Aussage über Disjunktheit möglich.
 */
function getTypeFamily(type: ResolvedType): string | undefined {
	switch (type.julType) {
		case 'blob':
			return 'blob';
		case 'boolean':
		case 'booleanLiteral':
			return 'boolean';
		case 'date':
			return 'date';
		case 'dictionary':
		case 'dictionaryLiteral':
			return 'dictionary';
		case 'empty':
			return 'empty';
		case 'error':
			return 'error';
		case 'float':
		case 'floatLiteral':
			return 'float';
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
			return 'fraction';
		case 'function':
			return 'function';
		case 'integer':
		case 'integerLiteral':
			return 'integer';
		case 'bound':
			return type.Family;
		case 'list':
		case 'tuple':
			return 'list';
		case 'stream':
			return 'stream';
		case 'text':
		case 'textLiteral':
			return 'text';
		default:
			return undefined;
	}
}

/**
 * Haben die beiden Typen mindestens einen gemeinsamen Wert?
 * Das ist eine andere Relation als die Zuweisbarkeit (checkAssignability), die nur Teilmengen prüft:
 * Integer ist keine Teilmenge von 0, überlappt mit 0 aber sehr wohl.
 * Unbekannt ('unknown') heißt: Aufrufer müssen permissiv sein, sonst entstehen Falschfehler.
 */
/**
 * Sicher überlappend nur für dasselbe Prädikat oder einen konstanten Wert, für den es true
 * liefert. Sicher disjunkt, wenn der Wert es nicht erfüllt oder außerhalb der Obermenge liegt.
 */
function predicateOverlapsWith(predicate: CompileTimePredicateType, other: ResolvedType): Ternary {
	if (other.julType === 'predicate'
		&& isSamePredicate(predicate, other)) {
		return 'yes';
	}
	const folded = tryFoldPredicate(predicate, other);
	if (folded !== 'unknown') {
		return folded;
	}
	return typesOverlap(predicate.UpperBound, other) === 'no'
		? 'no'
		: 'unknown';
}

export function typesOverlap(rawFirst: CompileTimeType, rawSecond: CompileTimeType): Ternary {
	if (rawFirst === rawSecond
		&& rawFirst.julType !== 'never') {
		return 'yes';
	}
	return typesOverlapCache.get(rawFirst, rawSecond);
}

function typesOverlapUncached(rawFirst: CompileTimeType, rawSecond: CompileTimeType): Ternary {
	const first = resolveAlias(rawFirst);
	const second = resolveAlias(rawSecond);
	// never enthält keinen Wert, any alle
	if (first.julType === 'never'
		|| second.julType === 'never') {
		return 'no';
	}
	if (first.julType === 'any'
		|| second.julType === 'any') {
		return 'yes';
	}
	// Or überlappt, wenn ein Choice überlappt, und ist disjunkt, wenn alle Choices disjunkt sind
	if (isUnionType(first)) {
		return someTypeOverlaps(first.ChoiceTypes, second);
	}
	if (isUnionType(second)) {
		return someTypeOverlaps(second.ChoiceTypes, first);
	}
	// Aus den Teilen eines And lässt sich keine Überlappung bestätigen, aus Grenzen um ganze
	// Zahlen schon: And(Integer Not(GreaterInteger(3))) und GreaterInteger(2) teilen sich die 3.
	const firstRange = getIntegerRange(first);
	const secondRange = getIntegerRange(second);
	if (firstRange
		&& secondRange
		&& (firstRange.isInteger || secondRange.isInteger)) {
		const min = maxBound(firstRange.min, secondRange.min);
		const max = minBound(firstRange.max, secondRange.max);
		return toTernary(min === undefined
			|| max === undefined
			|| min <= max);
	}
	const firstFloats = getFloatSet(first);
	const secondFloats = firstFloats && getFloatSet(second);
	if (firstFloats
		&& secondFloats
		&& (firstFloats.isFloat || secondFloats.isFloat)) {
		if (!intersectFloatIntervals(firstFloats.intervals, secondFloats.intervals).length) {
			return 'no';
		}
		if (firstFloats.isExact && secondFloats.isExact) {
			return 'yes';
		}
	}
	// And ist disjunkt, sobald ein Choice disjunkt ist.
	// Überlappung lässt sich aus den Teilen dagegen nicht bestätigen.
	if (first.julType === 'and') {
		return everyTypeOverlaps(first.ChoiceTypes, second);
	}
	if (second.julType === 'and') {
		return everyTypeOverlaps(second.ChoiceTypes, first);
	}
	// A überlappt Not(B) genau dann, wenn A keine Teilmenge von B ist.
	if (isComplementType(first)) {
		return invertKnown(subtypeRelation(second, first.SourceType));
	}
	if (isComplementType(second)) {
		return invertKnown(subtypeRelation(first, second.SourceType));
	}
	if (first.julType === 'predicate') {
		return predicateOverlapsWith(first, second);
	}
	if (second.julType === 'predicate') {
		return predicateOverlapsWith(second, first);
	}
	const firstFamily = getTypeFamily(first);
	const secondFamily = getTypeFamily(second);
	if (!firstFamily
		|| !secondFamily) {
		return 'unknown';
	}
	if (firstFamily !== secondFamily) {
		// Integer und Float überlappen in den ganzzahligen Floats. Hierher kommt ein solches Paar nur, wenn
		// eine Grenze nicht feststeht (GreaterInteger(length(xs))). Ohne ganze Zahl bleibt es disjunkt.
		const canShareIntegers = (firstFamily === 'integer' && secondFamily === 'float')
			|| (firstFamily === 'float' && secondFamily === 'integer');
		return canShareIntegers
			&& !(firstRange && isEmptyIntegerRange(firstRange))
			&& !(secondRange && isEmptyIntegerRange(secondRange))
			? 'unknown'
			: 'no';
	}
	//#region gleiche Familie
	// Innerhalb der Familie beantwortet eine Grenze nur die Bereichssicht oben. Konnte sie es nicht
	// (unbekannter Wert), ist die Überlappung unbekannt, nicht wie beim Basistyp gegeben.
	if (first.julType === 'bound'
		|| second.julType === 'bound') {
		return 'unknown';
	}
	const firstIsLiteral = isLiteralType(first);
	const secondIsLiteral = isLiteralType(second);
	if (firstIsLiteral
		&& secondIsLiteral) {
		return toTernary(typeEquals(first, second));
	}
	if (firstFamily === 'fraction') {
		// 1/3 ist eine Fraction, aber kein Decimal.
		return toTernary(!(first.julType === 'fractionLiteral' && second.julType === 'decimal' && !isDecimalLiteral(first))
			&& !(second.julType === 'fractionLiteral' && first.julType === 'decimal' && !isDecimalLiteral(second)));
	}
	if (firstIsLiteral
		|| secondIsLiteral) {
		// ein Literal gegen den Basistyp derselben Familie: das Literal ist enthalten
		return 'yes';
	}
	switch (firstFamily) {
		case 'list':
			return sequencesOverlap(first, second);
		case 'dictionary':
			return dictionaryLiteralsOverlap(first, second);
		// strukturierte Typen derselben Familie können sich beliebig überschneiden
		case 'function':
		case 'stream':
			return 'unknown';
		default:
			// zwei Basistypen derselben Familie, z.B. Integer und Integer
			return 'yes';
	}
	//#endregion gleiche Familie
}

/**
 * Zwei Dictionary-Literale sind disjunkt, wenn ein Feld, das beide nennen, in beiden disjunkte
 * Typen hat (type: §a§ gegen type: §b§). Sonst können sie sich überschneiden, das lässt sich aus
 * den Feldern nicht bestätigen.
 */
function dictionaryLiteralsOverlap(first: ResolvedType, second: ResolvedType): 'no' | 'unknown' {
	if (first.julType !== 'dictionaryLiteral'
		|| second.julType !== 'dictionaryLiteral') {
		return 'unknown';
	}
	for (const [name, firstField] of Object.entries(first.Fields)) {
		const firstFieldType = firstField.type;
		const secondField = getOwnLiteralField(second.Fields, name);
		const secondFieldType = secondField?.type;
		// Dürfen beide fehlen, teilen sie sich den Wert ohne dieses Feld.
		if (secondFieldType
			&& !(firstField.optional && secondField!.optional)
			&& typesOverlap(firstFieldType, secondFieldType) === 'no') {
			return 'no';
		}
		// Eine vollständige Seite nennt alle ihre Felder. Verlangt die andere ein weiteres, teilen
		// beide keinen Wert, auch wenn es Empty sein darf.
		if (!secondFieldType
			&& second.complete
			&& !firstField.optional) {
			return 'no';
		}
	}
	for (const [name, secondField] of Object.entries(second.Fields)) {
		if (!getOwnLiteralField(first.Fields, name)
			&& first.complete
			&& !secondField.optional) {
			return 'no';
		}
	}
	return 'unknown';
}

/**
 * Überlappung zweier Tuples oder Lists, Position für Position. Beide schließen das Leere aus, und
 * ein Tuple nennt alle seine Positionen: [Integer] und [Integer Text] haben keinen gemeinsamen Wert.
 * Bei gleicher Länge gibt es einen genau dann, wenn jede Position überlappt.
 * Eine List legt jede Position auf ihren Elementtyp fest.
 */
function sequencesOverlap(first: ResolvedType, second: ResolvedType): Ternary {
	let pairs: [CompileTimeType, CompileTimeType][];
	if (first.julType === 'tuple' && second.julType === 'tuple') {
		if (first.ElementTypes.length !== second.ElementTypes.length) {
			return 'no';
		}
		pairs = first.ElementTypes.map((element, index) =>
			[element, second.ElementTypes[index]!]);
	}
	else if (first.julType === 'tuple' && second.julType === 'list') {
		pairs = first.ElementTypes.map(element => [element, second.ElementType]);
	}
	else if (first.julType === 'list' && second.julType === 'tuple') {
		pairs = second.ElementTypes.map(element => [first.ElementType, element]);
	}
	else if (first.julType === 'list' && second.julType === 'list') {
		pairs = [[first.ElementType, second.ElementType]];
	}
	else {
		return 'unknown';
	}
	const results = pairs.map(([firstElement, secondElement]) => typesOverlap(firstElement, secondElement));
	if (results.some(result => result === 'no')) {
		return 'no';
	}
	return results.every(result => result === 'yes')
		? 'yes'
		: 'unknown';
}

/**
 * Die ganzen Zahlen eines Typs als lückenloser Bereich von min bis max (beide inklusive,
 * undefined = offen, min > max = leer). isInteger, wenn der Typ nur ganze Zahlen enthält. Sonst
 * beschreiben die Grenzen nur seine ganzzahligen Werte, etwa Not(GreaterInteger(2)) bis 2.
 */
interface IntegerRange {
	isInteger: boolean;
	min?: bigint;
	max?: bigint;
}

/**
 * Der Wert einer Grenze, ein Platzhalter darin exakt ausgerechnet: Die Länge eines Tupel-Parameters
 * steht fest, auch wenn die Grenze sie als LengthOf(TypeOf(x)) nennt.
 */
function getExactBoundValue(rawValue: CompileTimeType): CompileTimeType {
	const value = resolveAlias(rawValue);
	return value.julType === 'integerLiteral'
		? value
		: resolveAlias(resolveValueTerms(value));
}

/**
 * Die ganzen Zahlen unter den Floats von min bis max. Zur Laufzeit ist eine ganzzahlige number im sicheren Bereich
 * (±2^53 − 1) Integer und Float zugleich, eine größere nur Float (docs/integer-darstellung.md).
 */
function getIntegerRangeOfFloats(interval: FloatInterval): IntegerRange {
	const min = Math.max(Math.ceil(interval.min), Number.MIN_SAFE_INTEGER);
	const max = Math.min(Math.floor(interval.max), Number.MAX_SAFE_INTEGER);
	return {
		isInteger: interval.min === interval.max && Number.isSafeInteger(interval.min),
		// Leer heißt min > max. Außerhalb des sicheren Bereichs sind die Enden sonst keine genauen ganzen Zahlen.
		...min <= max
			? { min: BigInt(min), max: BigInt(max) }
			: { min: 1n, max: 0n },
	};
}

/**
 * Der Typ als IntegerRange. undefined, wenn er nicht allein aus Integer, Float, deren Literalen und
 * Grenzen, dem Not einer Integer-Grenze, And und Or besteht, oder wenn seine
 * ganzen Zahlen eine Lücke haben: Or(1 3) und And(Integer Not(3)) sind kein Bereich.
 */
function getIntegerRange(rawType: CompileTimeType): IntegerRange | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'integer':
			return { isInteger: true };
		case 'integerLiteral':
			return { isInteger: true, min: type.value, max: type.value };
		case 'float':
			return integerRangeOfAllFloats;
		case 'floatLiteral':
			return Number.isFinite(type.value)
				? getIntegerRangeOfFloats({ min: type.value, max: type.value })
				: undefined;
		case 'bound': {
			if (type.Family === 'float') {
				const floats = getFloatSet(type)!;
				if (!floats.isExact) {
					return undefined;
				}
				const [interval] = floats.intervals;
				return interval
					? getIntegerRangeOfFloats(interval)
					: { isInteger: true, min: 1n, max: 0n };
			}
			const value = getExactBoundValue(type.Value);
			if (value.julType !== 'integerLiteral') {
				return undefined;
			}
			return type.Relation === 'greater'
				? { isInteger: true, min: value.value + 1n }
				: { isInteger: true, max: value.value - 1n };
		}
		// Not(GreaterInteger(3)) enthält außer den ganzen Zahlen bis 3 auch alles andere, etwa Text.
		case 'not': {
			const source = resolveAlias(type.SourceType);
			if (isUnionType(source)) {
				return getIntegerRangeOfConditions(getConditions(type));
			}
			if (source.julType !== 'bound'
				|| source.Family !== 'integer') {
				return undefined;
			}
			const value = getExactBoundValue(source.Value);
			if (value.julType !== 'integerLiteral') {
				return undefined;
			}
			return source.Relation === 'greater'
				? { isInteger: false, max: value.value }
				: { isInteger: false, min: value.value };
		}
		case 'and':
			return getIntegerRangeOfConditions(getConditions(type));
		case 'or': {
			const ranges: IntegerRange[] = [];
			let isInteger = true;
			for (const choiceType of type.ChoiceTypes) {
				const choiceRange = getIntegerRange(choiceType);
				if (!choiceRange) {
					return undefined;
				}
				// Auch ein Choice ohne ganze Zahl kann Werte haben, etwa 0.5f.
				isInteger &&= choiceRange.isInteger;
				if (!isEmptyIntegerRange(choiceRange)) {
					ranges.push(choiceRange);
				}
			}
			return unionOfIntegerRanges(ranges, isInteger);
		}
		default:
			return undefined;
	}
}

function getIntegerRangeOfConditions(conditions: readonly CompileTimeType[]): IntegerRange | undefined {
	let range: IntegerRange = { isInteger: false };
	// Ein Not(n) nimmt eine einzelne Zahl heraus. Das ist nur dann wieder ein Bereich, wenn
	// sie am Rand liegt: ≤ 3 ohne 3 ist ≤ 2.
	const excluded: bigint[] = [];
	for (const conditionType of conditions) {
		const condition = resolveAlias(conditionType);
		if (condition.julType === 'not') {
			const source = resolveAlias(condition.SourceType);
			if (source.julType === 'integerLiteral') {
				excluded.push(source.value);
				continue;
			}
		}
		const conditionRange = getIntegerRange(condition);
		if (!conditionRange) {
			return undefined;
		}
		range = intersectIntegerRanges(range, conditionRange);
	}
	const { range: trimmed, holes } = trimIntegerRange(range, excluded);
	return holes.length
		? undefined
		: trimmed;
}

function intersectIntegerRanges(first: IntegerRange, second: IntegerRange): IntegerRange {
	return {
		isInteger: first.isInteger || second.isInteger,
		min: maxBound(first.min, second.min),
		max: minBound(first.max, second.max),
	};
}

/**
 * Der Bereich eines Or ohne die Choices, die keine ganze Zahl enthalten: Für einen Wert aus ganzen
 * Zahlen sind sie bedeutungslos, Or([] LessInteger(2)) nimmt von ihm dasselbe auf wie LessInteger(2).
 */
function getIntegerRangeOfIntegerChoices(rawType: CompileTimeType): IntegerRange | undefined {
	const type = resolveAlias(rawType);
	if (type.julType !== 'or') {
		return undefined;
	}
	const integerChoices = type.ChoiceTypes.filter(choiceType =>
		typesOverlap(choiceType, builtinInteger) !== 'no');
	return integerChoices.length < type.ChoiceTypes.length
		? getIntegerRange(createNormalizedUnionType(integerChoices))
		: undefined;
}

function isEmptyIntegerRange(range: IntegerRange): boolean {
	return range.min !== undefined
		&& range.max !== undefined
		&& range.min > range.max;
}

/**
 * Nimmt einzelne Zahlen aus dem Bereich heraus. Am Rand verschiebt das die Grenze, so lange, bis
 * der Rand nicht mehr ausgenommen ist. Liegt eine Zahl im Inneren, hat der Bereich dort eine Lücke (holes).
 */
function trimIntegerRange(range: IntegerRange, excluded: bigint[]): { range: IntegerRange; holes: bigint[]; } {
	let { min, max } = range;
	let remaining = excluded;
	let changed = true;
	while (changed) {
		changed = false;
		remaining = remaining.filter(value => {
			if (value === min) {
				min = value + 1n;
				changed = true;
				return false;
			}
			if (value === max) {
				max = value - 1n;
				changed = true;
				return false;
			}
			return true;
		});
	}
	return {
		range: { isInteger: range.isInteger, min, max },
		holes: remaining.filter(value =>
			(min === undefined || value > min)
			&& (max === undefined || value < max)),
	};
}

/**
 * Die Vereinigung, falls sie wieder lückenlos ist: überlappend oder angrenzend, bei ganzen Zahlen
 * also auch 3 und 4. Leer, wenn es keinen Bereich gibt.
 */
function unionOfIntegerRanges(ranges: IntegerRange[], isInteger: boolean): IntegerRange | undefined {
	if (!ranges.length) {
		return { isInteger, min: 1n, max: 0n };
	}
	// Nach unterer Grenze sortiert, offen nach unten zuerst.
	const sorted = [...ranges].sort((first, second) => {
		if (first.min === second.min) {
			return 0;
		}
		if (first.min === undefined) {
			return -1;
		}
		if (second.min === undefined) {
			return 1;
		}
		return first.min < second.min ? -1 : 1;
	});
	const min = sorted[0]!.min;
	let max = sorted[0]!.max;
	for (const range of sorted.slice(1)) {
		if (max === undefined) {
			// Schon nach oben offen, alles Weitere liegt darin.
			break;
		}
		if (range.min! > max + 1n) {
			return undefined;
		}
		max = range.max === undefined || range.max > max
			? range.max
			: max;
	}
	return { isInteger, min, max };
}

/** Die größere zweier unteren Grenzen, undefined = offen. */
function maxBound(first: bigint | undefined, second: bigint | undefined): bigint | undefined {
	if (first === undefined) {
		return second;
	}
	if (second === undefined) {
		return first;
	}
	return first > second ? first : second;
}

/** Die kleinere zweier oberen Grenzen, undefined = offen. */
function minBound(first: bigint | undefined, second: bigint | undefined): bigint | undefined {
	if (first === undefined) {
		return second;
	}
	if (second === undefined) {
		return first;
	}
	return first < second ? first : second;
}

//#region Float-Bereiche

/** Alle Floats von min bis max, beide inklusive. Floats sind diskret, strikte Grenzen braucht es deshalb nicht. */
interface FloatInterval {
	min: number;
	max: number;
}

/**
 * Die Floats eines Typs als disjunkte Intervalle, aufsteigend sortiert. isFloat, wenn der Typ nur Floats
 * enthält, sonst beschreiben die Intervalle nur seine Floats (Not(GreaterFloat(1f)) enthält auch Texte).
 * Ohne isExact sind sie nur eine Obermenge.
 */
interface FloatSet {
	isFloat: boolean;
	isExact: boolean;
	intervals: FloatInterval[];
}

const allFloats: FloatInterval = { min: -Number.MAX_VALUE, max: Number.MAX_VALUE };

const integerRangeOfAllFloats = getIntegerRangeOfFloats(allFloats);

/** Der nächstgrößere Float, nach dem größten Infinity. */
export function nextFloat(value: number): number {
	if (value === 0) {
		return Number.MIN_VALUE;
	}
	// Als ganze Zahl gelesen folgen die Bitmuster positiver Floats aufeinander, negative umgekehrt.
	const view = new DataView(new ArrayBuffer(8));
	view.setFloat64(0, value);
	view.setBigInt64(0, view.getBigInt64(0) + (value > 0 ? 1n : -1n));
	return view.getFloat64(0);
}

export function previousFloat(value: number): number {
	return -nextFloat(-value);
}

/** undefined, wenn sich die Floats des Typs nicht ablesen lassen. */
export function getFloatSet(rawType: CompileTimeType): FloatSet | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'float':
			return { isFloat: true, isExact: true, intervals: [allFloats] };
		case 'floatLiteral':
			return Number.isFinite(type.value)
				? { isFloat: true, isExact: true, intervals: [{ min: type.value, max: type.value }] }
				: undefined;
		case 'bound': {
			if (type.Family !== 'float') {
				return undefined;
			}
			const value = resolveAlias(type.Value);
			if (value.julType !== 'floatLiteral'
				&& value.julType !== 'integerLiteral') {
				return { isFloat: true, isExact: false, intervals: [allFloats] };
			}
			const limit = Number(value.value);
			return {
				isFloat: true,
				isExact: true,
				intervals: intersectFloatIntervals([allFloats], [type.Relation === 'greater'
					? { min: nextFloat(limit), max: Infinity }
					: { min: -Infinity, max: previousFloat(limit) }]),
			};
		}
		case 'not': {
			if (isUnionType(resolveAlias(type.SourceType))) {
				return getFloatSetOfConditions(getConditions(type));
			}
			const source = getFloatSet(type.SourceType);
			return source?.isFloat && source.isExact
				? { isFloat: false, isExact: true, intervals: complementFloatIntervals(source.intervals) }
				: undefined;
		}
		case 'and':
			return getFloatSetOfConditions(getConditions(type));
		case 'or': {
			const choices: FloatSet[] = [];
			for (const choiceType of type.ChoiceTypes) {
				const choice = getFloatSet(choiceType);
				if (!choice) {
					return undefined;
				}
				choices.push(choice);
			}
			return {
				isFloat: choices.every(choice => choice.isFloat),
				isExact: choices.every(choice => choice.isExact),
				intervals: uniteFloatIntervals(choices.flatMap(choice => choice.intervals)),
			};
		}
		default:
			return undefined;
	}
}

function getFloatSetOfConditions(conditions: readonly CompileTimeType[]): FloatSet | undefined {
	let result: FloatSet | undefined;
	let hasUnreadable = false;
	for (const conditionType of conditions) {
		const condition = getFloatSet(conditionType);
		if (!condition) {
			// Eine weitere Bedingung nimmt höchstens Werte weg.
			hasUnreadable = true;
			continue;
		}
		result = result
			? {
				isFloat: result.isFloat || condition.isFloat,
				isExact: result.isExact && condition.isExact,
				intervals: intersectFloatIntervals(result.intervals, condition.intervals),
			}
			: condition;
	}
	return result && hasUnreadable
		? { ...result, isExact: false }
		: result;
}

function intersectFloatIntervals(first: FloatInterval[], second: FloatInterval[]): FloatInterval[] {
	return first.flatMap(a => second
		.map(b => ({ min: Math.max(a.min, b.min), max: Math.min(a.max, b.max) }))
		.filter(interval => interval.min <= interval.max));
}

/** Überlappende und angrenzende Intervalle werden eines: Zwischen 1 und nextFloat(1) liegt kein Float. */
function uniteFloatIntervals(intervals: FloatInterval[]): FloatInterval[] {
	const result: FloatInterval[] = [];
	for (const interval of [...intervals].sort((a, b) => a.min - b.min)) {
		const previous = result[result.length - 1];
		if (previous && interval.min <= nextFloat(previous.max)) {
			result[result.length - 1] = { min: previous.min, max: Math.max(previous.max, interval.max) };
		}
		else {
			result.push(interval);
		}
	}
	return result;
}

function complementFloatIntervals(intervals: FloatInterval[]): FloatInterval[] {
	return intervals.reduce(
		(rest, interval) => intersectFloatIntervals(rest, [
			{ min: -Infinity, max: previousFloat(interval.min) },
			{ min: nextFloat(interval.max), max: Infinity },
		]),
		[allFloats]);
}

/** Liegen die Floats des Werts sicher im target? 'unknown' heißt: hier nicht zu entscheiden. */
function floatSetFits(sourceType: CompileTimeType, targetType: ResolvedType): 'yes' | 'unknown' {
	const argumentsSet = getFloatSet(sourceType);
	if (!argumentsSet?.isFloat) {
		return 'unknown';
	}
	// Was sich an einem Or nicht genau ablesen lässt, fehlt nur in der Zielmenge.
	const targetSets = (targetType.julType === 'or' ? targetType.ChoiceTypes : [targetType])
		.map(getFloatSet)
		.filter(isDefined)
		.filter(set => set.isExact);
	const targetIntervals = uniteFloatIntervals(targetSets.flatMap(set => set.intervals));
	return argumentsSet.intervals.every(interval =>
		targetIntervals.some(target => interval.min >= target.min && interval.max <= target.max))
		? 'yes'
		: 'unknown';
}

/**
 * Der Ergebnistyp einer Float-Rechnung. Gerechnet wird mit den Enden der Bereiche: Die Rundung ist monoton,
 * jedes gerundete Ergebnis liegt also zwischen den gerundeten Enden. Bleiben sie endlich, kann die Rechnung
 * nicht überlaufen. Bleibt stehen, solange ein Operand noch Platzhalter enthält.
 */
export function floatResultFromTypes(operation: FloatOperation, rawOperands: CompileTimeType[]): CompileTimeType {
	if (rawOperands.some(awaitsCallSite)) {
		return createCompileTimeFloatResultType(operation, rawOperands);
	}
	return isFloatResultFinite(operation, rawOperands)
		? builtinFloat
		: createNormalizedUnionType([builtinFloat, builtinError]);
}

function isFloatResultFinite(operation: FloatOperation, rawOperands: CompileTimeType[]): boolean {
	let operandTypes = rawOperands;
	if (operation === 'add' || operation === 'multiply') {
		// Bei einer List ist die Zahl der Schritte unbekannt.
		const argsType = rawOperands[0] && resolveAlias(rawOperands[0]);
		if (argsType?.julType !== 'tuple') {
			return false;
		}
		operandTypes = argsType.ElementTypes;
	}
	const operands = operandTypes.map(getOperandIntervals).filter(isDefined);
	const [first, ...others] = operands;
	if (!first
		|| operands.length < operandTypes.length) {
		return false;
	}
	let result = getFloatHull(first);
	for (const other of others) {
		if (!isFiniteInterval(result)) {
			return false;
		}
		result = getFloatHull(operation === 'divide'
			? splitAtZero(other).map(divisor => calculateFloatInterval(operation, result, divisor))
			: [calculateFloatInterval(operation, result, getFloatHull(other))]);
	}
	return isFiniteInterval(result);
}

function calculateFloatInterval(operation: FloatOperation, first: FloatInterval, second: FloatInterval): FloatInterval {
	switch (operation) {
		case 'add':
			return { min: first.min + second.min, max: first.max + second.max };
		case 'subtract':
			return { min: first.min - second.max, max: first.max - second.min };
		case 'multiply':
			return getCornerInterval(first, second, (a, b) => a * b);
		case 'divide':
			return getCornerInterval(first, second, (a, b) => a / b);
		case 'fromRational':
			throw new Error('fromRational has only one operand');
		default: {
			const assertNever: never = operation;
			throw new Error('Unexpected operation: ' + assertNever);
		}
	}
}

/** Kleinster und größter Wert einer Rechnung, die in jedem Operanden monoton ist. */
function getCornerInterval(first: FloatInterval, second: FloatInterval, calculate: (a: number, b: number) => number): FloatInterval {
	const corners = [
		calculate(first.min, second.min),
		calculate(first.min, second.max),
		calculate(first.max, second.min),
		calculate(first.max, second.max),
	];
	return { min: Math.min(...corners), max: Math.max(...corners) };
}

/** Der negative und der positive Teil. Die 0 fehlt, sie ist als Divisor ausgeschlossen. */
function splitAtZero(intervals: FloatInterval[]): FloatInterval[] {
	return intersectFloatIntervals(intervals, [
		{ min: -Infinity, max: -Number.MIN_VALUE },
		{ min: Number.MIN_VALUE, max: Infinity },
	]);
}

/** Das kleinste Intervall um alle, ohne Intervalle nicht endlich. */
function getFloatHull(intervals: FloatInterval[]): FloatInterval {
	return intervals.length
		? {
			min: Math.min(...intervals.map(interval => interval.min)),
			max: Math.max(...intervals.map(interval => interval.max)),
		}
		: { min: -Infinity, max: Infinity };
}

function isFiniteInterval(interval: FloatInterval): boolean {
	return Number.isFinite(interval.min)
		&& Number.isFinite(interval.max);
}

/** Der Wertebereich einer Zahl nach der Umwandlung in Float. Ein offenes Ende ist ±Infinity. */
function getOperandIntervals(rawType: CompileTimeType): FloatInterval[] | undefined {
	const type = resolveAlias(rawType);
	const floatSet = getFloatSet(type);
	if (floatSet?.isFloat) {
		return floatSet.intervals;
	}
	switch (type.julType) {
		case 'or': {
			const choices = type.ChoiceTypes.map(getOperandIntervals);
			return choices.every(isDefined)
				? choices.flat()
				: undefined;
		}
		case 'fractionLiteral': {
			const value = toFloat(new _Fraction(type.numerator, type.denominator));
			return typeof value === 'number'
				? [{ min: value, max: value }]
				: undefined;
		}
		default:
			return subtypeRelation(type, builtinInteger) === 'yes'
				? [{
					min: Number(getIntegerMinimum(type) ?? -Infinity),
					max: Number(getIntegerMaximum(type) ?? Infinity),
				}]
				: undefined;
	}
}

//#endregion Float-Bereiche

function someTypeOverlaps(choiceTypes: readonly CompileTimeType[], other: CompileTimeType): Ternary {
	const results = choiceTypes.map(choiceType => typesOverlap(choiceType, other));
	if (results.some(result => result === 'yes')) {
		return 'yes';
	}
	return results.every(result => result === 'no')
		? 'no'
		: 'unknown';
}

function everyTypeOverlaps(choiceTypes: readonly CompileTimeType[], other: CompileTimeType): Ternary {
	const results = choiceTypes.map(choiceType => typesOverlap(choiceType, other));
	return results.some(result => result === 'no')
		? 'no'
		: 'unknown';
}

/** Ein sicheres Ergebnis. */
function toTernary(value: boolean): Ternary {
	return value ? 'yes' : 'no';
}

/** Kehrt ein bekanntes Ergebnis um, unbekannt bleibt unbekannt. */
function invertKnown(value: Ternary): Ternary {
	switch (value) {
		case 'yes':
			return 'no';
		case 'no':
			return 'yes';
		case 'unknown':
			return 'unknown';
	}
}

function isDecimalLiteral(type: FractionLiteralType): boolean {
	return _getDecimalPlaces(type.denominator) !== undefined;
}

function isLiteralType(type: ResolvedType): boolean {
	switch (type.julType) {
		case 'booleanLiteral':
		case 'floatLiteral':
		case 'fractionLiteral':
		case 'integerLiteral':
		case 'textLiteral':
			return true;
		default:
			return false;
	}
}

//#region Reinheit

const purityOrder: readonly TypePurity[] = ['pure', 'pureIfArgsPure', 'unknown', 'impure'];

/**
 * Der schwächste Beitrag gewinnt: pure < pureIfArgsPure < unknown < impure. In einem Rumpf heißt pureIfArgsPure: rein,
 * sofern das rein ist, was die Funktion selbst übergeben bekommt.
 */
export function joinPurity(first: TypePurity, second: TypePurity): TypePurity {
	return purityOrder.indexOf(first) < purityOrder.indexOf(second)
		? second
		: first;
}

/** Die Funktion, deren Rumpf gerade untersucht wird. */
export interface PurityView {
	readonly ownIdentity: FunctionIdentity;
	/**
	 * Ein Funktionstyp, dessen Reinheit allein nicht entscheidbar ist, aus Sicht dieser Funktion: Ruft ein
	 * Literal in ihrem Rumpf einen ihrer Parameter auf, ist es hier bedingt rein.
	 */
	readonly getUndecidedPurity: (functionType: CompileTimeFunctionType) => TypePurity;
}

/**
 * Purity-Beitrag eines übergebenen Werts (Argument, Prefix-Argument oder ganze Argumentliste).
 * view ist gesetzt, wenn innerhalb eines Rumpfes inferiert wird: Was aus einem eigenen Parameter
 * stammt und unrein sein kann, ist dann bedingt rein, darüber entscheidet der Aufrufer. Was aus dem Parameter
 * einer umgebenden Funktion stammt, ist 'unknown', ebenso alles ohne diesen Kontext (Faltung).
 */
export function getArgumentPurity(
	rawArgType: CompileTimeType,
	view: PurityView | undefined,
	isAnyCallable = false,
): TypePurity {
	return getPurityOfPassedType(rawArgType, { view: view, isAnyCallable: isAnyCallable }, new Set());
}

interface PassedContext {
	readonly view: PurityView | undefined;
	/**
	 * Einen Wert vom Typ Any ruft in JUL niemand auf, und wer ihn erst zur Funktion verengt, ist selbst nicht
	 * bedingt rein (isPartOfOwnParameter). TypeScript darf ihn aufrufen.
	 */
	readonly isAnyCallable: boolean;
}

/**
 * visited: die schon betrachteten Typen. Ein rekursiver Record (Tree mit einem Feld Or([] Tree)) enthält sich selbst,
 * die Wiederholung trägt nichts Neues bei und zählt deshalb als rein.
 */
function getPurityOfPassedType(
	rawArgType: CompileTimeType,
	context: PassedContext,
	visited: Set<CompileTimeType>,
): TypePurity {
	const argType = resolveAlias(rawArgType);
	if (isFunctionType(argType)) {
		// Mit welchen Argumenten eine bedingt reine Funktion später gerufen wird, ist an der
		// Übergabestelle nicht bekannt - sie zählt hier wie 'unknown'.
		return argType.purity === 'pureIfArgsPure'
			? 'unknown'
			: getFunctionPurity(argType, context.view);
	}
	if (argType.julType === 'parameterReference') {
		// Nicht pauschal unentscheidbar, sondern nur so weit, wie der deklarierte Typ überhaupt eine
		// Funktion sein kann - ein Integer ist nie aufrufbar und kann die Weitergabe nicht unrein machen.
		const declaredType = getParameterUpperBound(argType);
		return limitToOwnParameter(
			declaredType && declaredType !== argType
				? getPurityOfPassedType(declaredType, context, visited)
				: getAnyPurity(context),
			argType,
			context.view);
	}
	// Ein Schnitt ist höchstens so groß wie sein kleinster Teil: kann ein Teil keine Funktion
	// sein, kann es der ganze Schnitt nicht. Deshalb genügt hier ein reiner Teil - anders als bei
	// der Vereinigung unten, wo jeder Teil möglich ist und deshalb jeder rein sein muss.
	// Ohne diesen Abstieg fällt schon ein verengter Parameter durch (im branch steht statt `a`
	// der genarrowte Typ `And(a Not(0))`).
	// Jeder Teil bekommt seine eigene Kopie von visited: Was ein Teil schon gesehen hat, zählt sonst im
	// nächsten als rein, obwohl das Ergebnis des ersten hier verfallen kann.
	if (argType.julType === 'and') {
		const purities = argType.ChoiceTypes.map(choiceType =>
			getPurityOfPassedType(choiceType, context, new Set(visited)));
		return purities.find(purity => purity === 'pure')
			?? purities.find(purity => purity === 'pureIfArgsPure')
			?? 'unknown';
	}
	if (argType.julType === 'or') {
		return argType.ChoiceTypes.reduce<TypePurity>(
			(purity, choiceType) => joinPurity(purity, getPurityOfPassedType(choiceType, context, visited)),
			'pure');
	}
	if (isTupleType(argType)) {
		if (visited.has(argType)) {
			return 'pure';
		}
		visited.add(argType);
		return argType.ElementTypes.reduce<TypePurity>(
			(purity, elementType) => joinPurity(purity, getPurityOfPassedType(elementType, context, visited)),
			'pure');
	}
	// Eine Liste oder ein Dictionary enthält nur dann Funktionen, wenn es ihr Elementtyp zulässt.
	if (argType.julType === 'list' || argType.julType === 'dictionary') {
		if (visited.has(argType)) {
			return 'pure';
		}
		visited.add(argType);
		return getPurityOfPassedType(argType.ElementType, context, visited);
	}
	if (isDictionaryLiteralType(argType)) {
		if (visited.has(argType)) {
			return 'pure';
		}
		visited.add(argType);
		return Object.values(argType.FieldTypes).reduce<TypePurity>(
			(purity, fieldType) => joinPurity(purity, getPurityOfPassedType(fieldType, context, visited)),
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
		// Gemeldet ist der Fehler schon.
		case 'invalid':
			return 'pure';
		// Ein Typ als Wert (Integer in aggregate(values Integer ...)) ist ein Beschreibungsobjekt und
		// nicht aufrufbar, die Weitergabe kann nichts Unreines auslösen.
		case 'typeOf':
			return 'pure';
		case 'any':
		case 'not':
			return getAnyPurity(context);
		// Abgeleitete Typen (Feldzugriff, KeyOf, MapElements): Was sie sein können, sagt ihre Schranke.
		default: {
			const bound = getResolvedUpperBound(argType);
			if (bound === argType || visited.has(argType)) {
				return 'unknown';
			}
			visited.add(argType);
			return limitToOwnParameter(getPurityOfPassedType(bound, context, visited), argType, context.view);
		}
	}
}

function getAnyPurity({ isAnyCallable }: PassedContext): TypePurity {
	return isAnyCallable
		? 'unknown'
		: 'pure';
}

export function getFunctionPurity(functionType: CompileTimeFunctionType, view: PurityView | undefined): TypePurity {
	return functionType.purity === 'unknown' && view
		? view.getUndecidedPurity(functionType)
		: functionType.purity;
}

/** purity ist die des Werts laut seiner Schranke. Ob ein Wert aus einem eigenen Parameter rein ist, entscheidet der Aufrufer. */
export function limitToOwnParameter(
	purity: TypePurity,
	valueType: CompileTimeType,
	view: PurityView | undefined,
): TypePurity {
	return purity !== 'pure' && view && isPartOfOwnParameter(valueType, view.ownIdentity)
		? 'pureIfArgsPure'
		: purity;
}

/**
 * Ist der Wert ein eigener Parameter, eines seiner Felder oder Elemente, auch verengt? Nur solche Werte sieht der Aufrufer
 * an seinem Argument (getArgumentPurity). Was ein Callback zurückgibt, gehört nicht dazu, und auch kein Parameter, der laut
 * Typ keine Funktion enthält (Any, das erst ein Zweig verengt): Dort sucht der Aufrufer keine.
 */
function isPartOfOwnParameter(rawType: CompileTimeType, ownIdentity: FunctionIdentity): boolean {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'parameterReference':
			return type.functionRef === ownIdentity
				&& getArgumentPurity(getParameterUpperBound(type) ?? builtinAny, undefined) !== 'pure';
		case 'access':
			return (type.key === 'ElementType' || typeof type.key !== 'string' || !typePropertyNames.has(type.key))
				&& isPartOfOwnParameter(type.source, ownIdentity);
		case 'and':
			return type.ChoiceTypes.some(choiceType => isPartOfOwnParameter(choiceType, ownIdentity));
		default:
			return false;
	}
}

/**
 * Ist alles rein, was die Funktion laut ihren Parametertypen übergeben bekommt? isAnyCallable wie bei
 * getArgumentPurity.
 */
export function getsOnlyPureArguments(rawParamsType: CompileTimeType, isAnyCallable: boolean): boolean {
	const paramsType = asParametersType(resolveAlias(rawParamsType));
	if (!paramsType) {
		return false;
	}
	const parameters = paramsType.rest
		? [...paramsType.singleNames, paramsType.rest]
		: paramsType.singleNames;
	return parameters.every(parameter =>
		getArgumentPurity(parameter.type ?? builtinAny, undefined, isAnyCallable) === 'pure');
}

/** Je Signatur gemerkt, gefragt wird bei jedem Aufruf einer bedingt reinen Funktion. */
const callsAnyCache = new WeakMap<CompileTimeType, boolean>();

/**
 * Kann eine bedingt reine Funktion auch Any aufrufen? Bedingt rein ohne einen Callback in der Signatur ist nur eine
 * Funktion aus TypeScript.
 */
export function canCallAny(functionType: CompileTimeFunctionType): boolean {
	const known = callsAnyCache.get(functionType.ParamsType);
	if (known !== undefined) {
		return known;
	}
	const callsAny = getsOnlyPureArguments(functionType.ParamsType, false);
	callsAnyCache.set(functionType.ParamsType, callsAny);
	return callsAny;
}

/**
 * Verspricht die Funktion, was -> am Ziel zusagt? Eine bedingt reine genügt, wenn ihr das Ziel nur Reines übergibt.
 */
function isProvenPure(functionType: CompileTimeFunctionType, targetParamsType: CompileTimeType): boolean {
	return functionType.purity === 'pure'
		|| (functionType.purity === 'pureIfArgsPure' && getsOnlyPureArguments(targetParamsType, canCallAny(functionType)));
}

//#endregion Reinheit

// 'unknown', 'impure' und 'pureIfArgsPure' fallen zusammen, weil kein Algorithmus sie
// unterscheidet - sonst bekäme createNormalizedUnionType eine zweite künstliche Trennung.
function effectivePurity(purity: TypePurity): 'pure' | 'notPure' {
	return purity === 'pure' ? 'pure' : 'notPure';
}

type AliasApplication = CompileTimeAliasType & { readonly args: CompileTimeType; };

function isAliasApplication(type: CompileTimeType): type is AliasApplication {
	return type.julType === 'alias' && !!type.args;
}

/**
 * Dieselbe Typfunktion mit gleichen Argumenten, etwa Tree(Integer) und Tree(Integer) aus zwei
 * Auflösungen: gleich, ohne aufzulösen.
 */
function isSameAliasApplication(first: CompileTimeType, second: CompileTimeType): boolean {
	return isAliasApplication(first)
		&& isAliasApplication(second)
		&& first.symbol === second.symbol
		&& typeEquals(first.args, second.args);
}

/**
 * Für den Stapel laufender Alias-Vergleiche: jede Auflösung von Tree(Text) erzeugt einen neuen
 * inneren Knoten, derselbe Vergleich eine Ebene tiefer wäre an der Identität nicht zu erkennen.
 */
function isSameOrSameAliasApplication(first: CompileTimeType, second: CompileTimeType): boolean {
	return first === second
		|| isSameAliasApplication(first, second);
}

export function typeEquals(first: CompileTimeType, second: CompileTimeType): boolean {
	if (first === second) {
		return true;
	}
	// Dieselbe Notbremse wie in checkAssignability. Hier fällt sie auf "nicht gleich" zurück: eine
	// ausgelassene Deduplizierung ist harmlos, eine fälschlich angenommene Gleichheit nicht.
	if (typeEqualsDepth.isExhausted()) {
		return false;
	}
	// Gleichheit ist symmetrisch: ein Eintrag für beide Richtungen.
	return typeEqualsCache.get(first, second);
}

function typeEqualsUncached(first: CompileTimeType, second: CompileTimeType): boolean {
	typeEqualsDepth.take();
	try {
		return typeEqualsAtDepth(first, second);
	}
	finally {
		typeEqualsDepth.giveBack();
	}
}

/** Außerhalb des sicheren Bereichs ist ein Integer ein bigint, also ein anderer Wert als der gleich große Float. */
function isSameWholeNumber(integer: Extract<ResolvedType, { julType: 'integerLiteral'; }>, float: Extract<ResolvedType, { julType: 'floatLiteral'; }>): boolean {
	return Number.isSafeInteger(float.value)
		&& BigInt(float.value) === integer.value;
}

function typeEqualsAtDepth(first: CompileTimeType, second: CompileTimeType): boolean {
	checkerStats.typeComparisons++;
	// Der Alias ist reine Beschriftung: geprüft wird der Typ dahinter. Vor dem switch, weil sonst
	// jeder Zweig seinen eigenen Alias-Fall auf der Gegenseite bräuchte.
	// Liegt das Paar bereits auf dem Stack, gilt es als gleich - dieselbe coinduktive Annahme wie
	// in checkAssignability, ohne die der Vergleich rekursiver Typen nicht endet.
	if (first.julType === 'alias'
		|| second.julType === 'alias') {
		if (aliasEqualityInProgress.assumes(pair =>
			isSameOrSameAliasApplication(pair.first, first)
			&& isSameOrSameAliasApplication(pair.second, second))) {
			return true;
		}
		if (isSameAliasApplication(first, second)) {
			return true;
		}
		if (aliasEqualityInProgress.isEmpty) {
			typeEqualsExpansions.refill();
		}
		if (isAliasApplication(first) || isAliasApplication(second)) {
			// Wie bei der Tiefenbremse "nicht gleich": eine ausgelassene Deduplizierung ist harmlos.
			if (typeEqualsExpansions.isExhausted()) {
				return false;
			}
			typeEqualsExpansions.take();
		}
		aliasEqualityInProgress.push({ first: first, second: second });
		try {
			return typeEquals(
				first.julType === 'alias' ? dereferenceAlias(first) : first,
				second.julType === 'alias' ? dereferenceAlias(second) : second);
		}
		finally {
			aliasEqualityInProgress.pop();
		}
	}
	if (isOperationType(first)) {
		return operationEquals(first, second);
	}
	switch (first.julType) {
		case 'empty':
		case 'any':
		case 'invalid':
		case 'blob':
		case 'boolean':
		case 'date':
		case 'error':
		case 'integer':
		case 'float':
		case 'fraction':
		case 'decimal':
		case 'never':
		case 'text':
		case 'type':
			return first.julType === second.julType;
		case 'fractionLiteral':
			return second.julType === 'fractionLiteral'
				&& first.numerator === second.numerator
				&& first.denominator === second.denominator;
		case 'regex':
			return second.julType === 'regex'
				&& regexGroupsEqual(first.Groups, second.Groups);
		// 1 und 1f sind zur Laufzeit derselbe Wert.
		case 'integerLiteral':
			return second.julType === 'integerLiteral'
				? first.value === second.value
				: second.julType === 'floatLiteral' && isSameWholeNumber(first, second);
		case 'floatLiteral':
			return second.julType === 'floatLiteral'
				? first.value === second.value
				: second.julType === 'integerLiteral' && isSameWholeNumber(second, first);
		case 'booleanLiteral':
		case 'textLiteral':
			return first.julType === second.julType
				&& first.value === second.value;
		case 'dictionary':
			return second.julType === 'dictionary'
				&& first.Keys === second.Keys
				&& typeEquals(first.ElementType, second.ElementType);
		case 'keyOf':
			return second.julType === 'keyOf'
				&& first.Keys === second.Keys
				&& typeEquals(first.Source, second.Source);
		case 'bound':
			return second.julType === 'bound'
				&& first.Relation === second.Relation
				&& first.Family === second.Family
				&& typeEquals(first.Value, second.Value);
		case 'lengthOf':
			return second.julType === 'lengthOf'
				&& first.Offset === second.Offset
				&& typeEquals(first.Source, second.Source);
		case 'list':
			return second.julType === 'list'
				&& first.Length === second.Length
				&& typeEquals(first.ElementType, second.ElementType);
		case 'not':
			return second.julType === 'not'
				&& typeEquals(first.SourceType, second.SourceType);
		case 'stream':
			return second.julType === 'stream'
				&& first.finite === second.finite
				&& typeEquals(first.ValueType, second.ValueType);
		case 'typeOf':
			return second.julType === 'typeOf'
				&& typeEquals(first.value, second.value);
		case 'function':
			return second.julType === 'function'
				&& typeEquals(first.ParamsType, second.ParamsType)
				&& typeEquals(first.ReturnType, second.ReturnType)
				&& effectivePurity(first.purity) === effectivePurity(second.purity);
		case 'indexRange':
			return second.julType === 'indexRange'
				&& typeEquals(first.Start, second.Start)
				&& typeEquals(first.End, second.End);
		case 'tuple':
			return second.julType === 'tuple'
				&& first.ElementTypes.length === second.ElementTypes.length
				&& first.ElementTypes.every((elem, i) => typeEquals(elem, second.ElementTypes[i]!));
		case 'or':
			// Or-Typen sind Mengen, nicht Sequenzen: Reihenfolge ist egal,
			// aber jede Choice muss in beiden vorhanden sein.
			return second.julType === 'or'
				&& first.ChoiceTypes.length === second.ChoiceTypes.length
				&& first.ChoiceTypes.every(choice =>
					second.ChoiceTypes.some(otherChoice => typeEquals(choice, otherChoice)));
		case 'and':
			// Wie 'or': Schnittmengen sind kommutativ
			return second.julType === 'and'
				&& first.ChoiceTypes.length === second.ChoiceTypes.length
				&& first.ChoiceTypes.every(choice =>
					second.ChoiceTypes.some(otherChoice => typeEquals(choice, otherChoice)));
		case 'dictionaryLiteral':
			return second.julType === 'dictionaryLiteral'
				&& Object.keys(first.Fields).length === Object.keys(second.Fields).length
				&& Object.entries(first.Fields).every(([key, field]) => {
					const otherField = getOwnLiteralField(second.Fields, key);
					return otherField !== undefined
						&& field.optional === otherField.optional
						&& typeEquals(field.type, otherField.type);
				});
		case 'parameterReference':
			// Frei verweist sie über die Funktion, gebunden über die Tiefe: Gleichnamige Parameter
			// verschiedener Funktionen sind verschiedene Werte.
			return second.julType === 'parameterReference'
				&& first.name === second.name
				&& first.index === second.index
				&& first.depth === second.depth
				&& first.functionRef === second.functionRef;
		case 'parameters':
			return second.julType === 'parameters'
				&& first.singleNames.length === second.singleNames.length
				&& first.singleNames.every((param, i) => {
					const otherParam = second.singleNames[i];
					return otherParam !== undefined
						&& param.name === otherParam.name
						&& (param.type === undefined && otherParam.type === undefined
							|| param.type !== undefined && otherParam.type !== undefined && typeEquals(param.type, otherParam.type));
				})
				&& (first.rest === undefined && second.rest === undefined
					|| first.rest !== undefined && second.rest !== undefined
					&& first.rest.name === second.rest.name
					&& (first.rest.type === undefined && second.rest.type === undefined
						|| first.rest.type !== undefined && second.rest.type !== undefined && typeEquals(first.rest.type, second.rest.type)));
		case 'predicate':
			return second.julType === 'predicate'
				&& isSamePredicate(first, second);
		default:
			const assertNever: never = first;
			throw new Error('Unexpected julType: ' + (assertNever as CompileTimeType).julType);
	}
}

/**
 * Zwei Prädikate sind gleich, wenn es dieselbe Funktion ist und sie rein ist - nur dann liefert
 * sie für denselben Wert bei jeder Auswertung dasselbe. Gleiches Verhalten zweier verschiedener
 * Funktionen lässt sich nicht feststellen. Eine fälschlich angenommene Gleichheit wäre unsound,
 * deshalb zählt nur dasselbe Funktionstyp-Objekt. Auch das reicht nicht, wenn das Literal in
 * einer anderen Funktion steht: dann ist der Funktionstyp der deklarierte Rückgabetyp, den jeder
 * Aufruf teilt, und divisibleBy(5) wäre dasselbe wie divisibleBy(3). Solange der Funktionstyp
 * nicht festhält, woran seine freien Referenzen gebunden sind, gilt so ein Prädikat nie als gleich.
 */
function isSamePredicate(first: CompileTimePredicateType, second: CompileTimePredicateType): boolean {
	const firstFunction = first.FunctionType;
	const secondFunction = second.FunctionType;
	if (firstFunction.purity !== 'pure'
		|| secondFunction.purity !== 'pure') {
		return false;
	}
	const literal = firstFunction.literal;
	if (!literal) {
		// Ohne Literal (native, Import aus .ts) bleibt nur dasselbe Objekt.
		return firstFunction === secondFunction;
	}
	if (literal !== secondFunction.literal) {
		return false;
	}
	if (!isInsideFunctionLiteral(literal)) {
		return true;
	}
	const firstCaptured = firstFunction.capturedArguments;
	const secondCaptured = secondFunction.capturedArguments;
	return !!firstCaptured
		&& !!secondCaptured
		&& haveSameCapturedValues(firstCaptured.values, secondCaptured.values);
}

function haveSameCapturedValues(
	first: { [name: string]: unknown; },
	second: { [name: string]: unknown; },
): boolean {
	const names = Object.keys(first);
	return names.length === Object.keys(second).length
		&& names.every(name =>
			Object.hasOwn(second, name)
			&& equal(first[name], second[name]));
}

//#endregion Typ Arithmetik

/**
 * Der Typ hinter einem Alias.
 * Any, solange das Symbol noch gecheckt wird - das ist der Zyklusfall, und unproduktive Zyklen
 * sind an dieser Stelle bereits als JUL5170 gemeldet.
 */
function dereferenceAlias(alias: CompileTimeAliasType): CompileTimeType {
	const symbolType = getAliasSymbolType(alias);
	if (!symbolType) {
		return builtinAny;
	}
	if (isAliasApplication(alias)) {
		return aliasApplicationCache.get(alias);
	}
	// Eine Typdefinition hält ihren Typ als TypeOf; der Alias steht für den Typ selbst.
	return symbolType.julType === 'typeOf'
		? symbolType.value
		: symbolType;
}

/**
 * Ein Alias, dessen Definition gerade geprüft wird (`Node` in `Node = [left: Or([] Node)]`): sein
 * Symbol hat noch keinen Typ, aufgelöst ergibt er Any. Wer Typen dabei vergleicht oder
 * zusammenfasst, darf das nicht für bare Münze nehmen - er steht für den fertigen Typ.
 */
function isPendingAlias(type: CompileTimeType): type is CompileTimeAliasType {
	return type.julType === 'alias'
		&& !getAliasSymbolType(type);
}

/**
 * Choices, die das Normalisieren einer Union nicht auflösen darf: ein Alias in Prüfung (aufgelöst
 * Any, siehe isPendingAlias) und eine Anwendung wie Bin(T) - ihre Auflösung enthielte wieder ein Or
 * mit einer Anwendung, das Normalisieren liefe endlos. Sie verwerfen nichts, werden nicht verworfen
 * und gelten nur bei gleichem Symbol und gleichen args als Duplikat.
 */
function isOpaqueForNormalization(type: CompileTimeType): boolean {
	return isPendingAlias(type)
		|| isAliasApplication(type);
}

function isSameOpaqueChoice(first: CompileTimeType, second: CompileTimeType): boolean {
	if (first === second) {
		return true;
	}
	if (first.julType !== 'alias'
		|| second.julType !== 'alias'
		|| first.symbol !== second.symbol) {
		return false;
	}
	return first.args && second.args
		? typeEquals(first.args, second.args)
		: !first.args && !second.args;
}

/**
 * Tree(T) als Rückgabetyp der fertigen Typfunktion mit diesen Argumenten, eine Ebene tief: die
 * Selbstanwendung darin bleibt wieder ein Knoten. Erst hier, nicht beim Erzeugen, denn beim
 * Erzeugen wird die Typfunktion selbst noch geprüft.
 */
function dereferenceAliasApplication(alias: AliasApplication): CompileTimeType {
	const functionType = resolveAlias(getAliasSymbolType(alias) ?? builtinAny);
	if (!isFunctionType(functionType)) {
		return builtinAny;
	}
	const returnType = dereferenceArgumentTypesNested(functionType, alias.args, functionType.ReturnType);
	// Wie bei einer Typdefinition steht der Typ als TypeOf, der Alias steht für den Typ selbst.
	return returnType.julType === 'typeOf'
		? returnType.value
		: returnType;
}

/**
 * Der Typ ohne Alias-Hüllen, auch mehrfach geschachtelte (B = A = ...).
 * Die Schleifengrenze ist eine Notbremse: unproduktive Zyklen meldet bereits JUL5170, aber ein
 * hängender Language Server wäre ein schlechterer Ausgang als ein ungenauer Typ.
 */
export function resolveAlias(type: UpperBoundView): UpperBoundViewOf<ResolvedType>;
export function resolveAlias(type: CompileTimeType): ResolvedType;
export function resolveAlias(type: CompileTimeType): ResolvedType {
	let current = type;
	for (let depth = 0; current.julType === 'alias'; depth++) {
		if (depth >= maxAliasDepth) {
			return builtinAny;
		}
		current = dereferenceAlias(current);
	}
	return current;
}

/**
 * Die Menge der Werte, für die functionType true liefert, soweit der Checker sie kennt.
 * Obermenge ist der erste Parametertyp, denn die Laufzeit bindet den Wert als einziges Argument
 * und ein unpassender Wert erfüllt das Prädikat nicht. Dazu kommen die erkannten Fakten.
 */
function createPredicateFromFunctionType(functionType: CompileTimeFunctionType): CompileTimePredicateType {
	const parameterType = getFirstParameterType(functionType.ParamsType);
	const facts = functionType.predicate;
	const upperBound = facts
		? createNormalizedIntersectionType([parameterType, openWithBounds(functionType, facts.ifTrue)])
		: parameterType;
	// Die Fakten gelten für einen Wert, der schon gebunden ist: Not(§a§) enthält auch Listen.
	const lowerBound = facts?.excludedIfFalse
		? createNormalizedIntersectionType([parameterType, openWithBounds(functionType, facts.excludedIfFalse)])
		: builtinNever;
	const name = functionType.capturedArguments?.display
		?? (functionType.literal && getNameFromValue(functionType.literal));
	return createCompileTimePredicateType(functionType, upperBound, lowerBound, name);
}

/**
 * Was ein einzelnes Argument erfüllen muss, um an die erste Stelle gebunden zu werden.
 * Ohne Parameter wird ein einzelnes Argument schlicht nicht gebunden, jeder Wert passt.
 */
function getFirstParameterType(rawParamsType: CompileTimeType): CompileTimeType {
	const paramsType = asParametersType(rawParamsType);
	if (paramsType) {
		const firstParameter = paramsType.singleNames[0];
		if (firstParameter) {
			return firstParameter.type ?? builtinAny;
		}
		const restType = paramsType.rest?.type;
		return restType
			? getElementTypeAtIndex(restType, 0) ?? builtinAny
			: builtinAny;
	}
	return getElementTypeAtIndex(rawParamsType, 0) ?? builtinAny;
}

export function readAsType(type: UpperBoundView): UpperBoundView;
export function readAsType(type: CompileTimeType | undefined): CompileTimeType;
export function readAsType(type: CompileTimeType | undefined): CompileTimeType {
	if (!type) {
		return builtinAny;
	}
	switch (type.julType) {
		case 'dictionaryLiteral': {
			return createCompileTimeDictionaryLiteralType(mapFieldTypes(type.Fields, fieldType => readAsType(fieldType)), type.complete);
		}
		case 'function':
			// Ein Funktionswert in Typ-Position ist ein Prädikat. Das Funktionstyp-Literal kommt
			// hier nicht an: es steht als TypeOf(F) und wird oben zu F ausgepackt.
			return createPredicateFromFunctionType(type);
		case 'predicate':
			return type;
		// Der Wert steht erst am Aufruf fest, ausgepackt wird dann (valueAsType).
		case 'mapElements':
		case 'access':
		case 'parameterReference':
			return createCompileTimeValueAsType(type);
		// Schon als Typ gelesen: ein zweites Lesen ändert nichts.
		case 'valueAsType':
			return type;
		case 'parameters':
			return type;
		case 'stream':
			// TODO?
			return type;
		case 'tuple':
			return createCompileTimeTupleType(type.ElementTypes.map(readAsType));
		// Wie beim Tuple je Element, nur mit offener Länge: eine List, deren Elemente Typwerte
		// sind, als Typ gelesen ist die List dieser Typen.
		case 'list': {
			const elementValue = readAsType(type.ElementType);
			return elementValue === type.ElementType
				? type
				: createCompileTimeListType(elementValue);
		}
		case 'dictionary': {
			const elementValue = readAsType(type.ElementType);
			return elementValue === type.ElementType
				? type
				: createCompileTimeDictionaryType(elementValue, undefined, type.Keys);
		}
		case 'or': {
			// Der Wert ist einer der Choices, als Typ gelesen also die Union ihrer Werte:
			// Or(TypeOf(Integer) TypeOf(Text)) wird zu Or(Integer Text). Neu gebaut wird nur, wenn
			// sich ein Choice ändert, das Normalisieren der Union ist nicht billig.
			const choiceValues = type.ChoiceTypes.map(readAsType);
			return choiceValues.every((choiceValue, index) => choiceValue === type.ChoiceTypes[index])
				? type
				: createNormalizedUnionType(choiceValues);
		}
		case 'typeOf':
			return type.value;
		// Kein TypeOf zum Auspacken und keine Felder, die eines enthalten könnten: der Typ ist
		// bereits der Wert. Zusammengesetzte Varianten steigen bewusst nicht ab - ein TypeOf
		// darin ist Teil des Typs, nicht seine Verpackung.
		case 'alias':
		case 'and':
		case 'any':
		case 'invalid':
		case 'blob':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'boolean':
		case 'booleanLiteral':
		case 'concat':
		case 'conditional':
		case 'date':
		case 'empty':
		case 'error':
		case 'regex':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'bound':
		case 'integer':
		case 'integerLiteral':
		case 'lengthOf':
		case 'keyOf':
		case 'never':
		case 'not':
		case 'indexRange':
		case 'text':
		case 'textLiteral':
		case 'type':
		case 'withElementAt':
			return type;
		default: {
			const assertNever: never = type;
			throw new Error('Unexpected type.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Der Typ eines Ausdrucks in Typ-Position (Kopf eines branch, TypeGuard, Argument
 * von Not, Or und And). Ein Wert steht dort für "gleich diesem Wert". Exakt ist das nur bei einem
 * Typ (TypeOf) und bei Literalen, auch als Tupel oder Record daraus. Bei einem berechneten Wert
 * ([a.length().add(b.length())]) ist sein statischer Typ (GreaterInteger(1)) nur die Obermenge des
 * einen Werts. readAsType liest ihn trotzdem als die ganze Menge, so fing der Kopf zu viel, und Not
 * nahm zu viel heraus (Jul-Fund 96 in yugioh). Hier wird er zu einem Prädikat mit dieser
 * Obermenge und leerer Untermenge: Es verengt, beweist aber nichts. Sein Funktionstyp ist nicht
 * pure, damit gelten zwei solche Prädikate nie als dasselbe (isSamePredicate) und keines wird
 * gefaltet (tryFoldPredicate): Zwei berechnete Werte mit gleichem Typ können verschieden sein.
 * readAsType bleibt für die Operanden von Typfunktionen: In GreaterInteger(count) ist count ein Wert.
 */
export function readValueAsType(type: UpperBoundView): UpperBoundView;
export function readValueAsType(type: CompileTimeType | undefined): CompileTimeType;
export function readValueAsType(type: CompileTimeType | undefined): CompileTimeType {
	if (!type) {
		return builtinAny;
	}
	switch (type.julType) {
		case 'typeOf':
			return type.value;
		case 'booleanLiteral':
		case 'integerLiteral':
		case 'floatLiteral':
		case 'fractionLiteral':
		case 'textLiteral':
		case 'empty':
			return type;
		case 'tuple': {
			const elements = type.ElementTypes.map(readValueAsType);
			return elements.every((element, index) => element === type.ElementTypes[index])
				? type
				: createCompileTimeTupleType(elements);
		}
		case 'dictionaryLiteral':
			return createCompileTimeDictionaryLiteralType(mapFieldTypes(type.Fields, fieldType => readValueAsType(fieldType)), type.complete);
		// Wie readAsType: ein Prädikat, ein Wert, der erst am Aufruf feststeht, oder nichts Bekanntes.
		case 'function':
		case 'predicate':
		case 'mapElements':
		case 'access':
		case 'parameterReference':
		case 'valueAsType':
		case 'parameters':
		case 'any':
		case 'invalid':
		case 'never':
		case 'type':
		case 'conditional':
		case 'withElementAt':
			return readAsType(type);
		// Ein Wert aus einer Menge mit mehr als einem Element
		case 'alias':
		case 'and':
		case 'or':
		case 'not':
		case 'blob':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'boolean':
		case 'concat':
		case 'date':
		case 'error':
		case 'regex':
		case 'float':
		case 'fraction':
		case 'decimal':
		case 'bound':
		case 'integer':
		case 'lengthOf':
		case 'keyOf':
		case 'indexRange':
		case 'text':
		case 'list':
		case 'dictionary':
		case 'stream':
			return createUnknownValuePredicate(readAsType(type));
		default: {
			const assertNever: never = type;
			throw new Error('Unexpected type.julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/** Ein unbekannter Wert aus upperBound als Typ, siehe readValueAsType */
function createUnknownValuePredicate(upperBound: CompileTimeType): CompileTimeType {
	const functionType = createCompileTimeFunctionType(
		createParametersType([{ name: 'value', type: upperBound }]),
		builtinBoolean,
		'unknown');
	return createCompileTimePredicateType(functionType, upperBound, builtinNever, `ValueOf(${typeToString(upperBound, 0, 1)})`);
}

//#region TypeAssignability

/**
 * Liegt jeder Wert von type in superType?
 */
export function subtypeRelation(type: CompileTimeType, superType: NoUpperBoundView): Ternary {
	return checkAssignability(type, superType).assignable;
}

/**
 * Liegt type bewiesen in superType, so dass sich generierter Code darauf verlassen darf? Strenger als
 * subtypeRelation: Ein schon gemeldeter Fehler (Invalid) passt dort überall, damit er nicht noch einmal
 * gemeldet wird, über seinen Wert ist aber nichts bekannt.
 */
export function isProvenSubtype(type: CompileTimeType, superType: NoUpperBoundView): boolean {
	return !containsInvalid(upperBoundOf(type), new Set())
		&& subtypeRelation(type, superType) === 'yes';
}

function containsInvalid(rawType: CompileTimeType, visited: Set<CompileTimeType>): boolean {
	if (visited.has(rawType)) {
		return false;
	}
	visited.add(rawType);
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'invalid':
			return true;
		case 'or':
		case 'and':
			return type.ChoiceTypes.some(choiceType => containsInvalid(choiceType, visited));
		default:
			return false;
	}
}

/**
 * Passt type für keinen Aufrufer zu superType? true bewiesen, false unbekannt oder passt.
 * Die Platzhalter in superType stehen für die Argumente beliebiger Aufrufer. Liegt type nicht in
 * ihrer Schranke, liegt es in keinem Argument, deshalb wird gegen die Schranke geprüft. Ein „passt“
 * gegen die Schranke hieße nur „passt für irgendeinen Aufrufer“, es gibt daher kein Gegenstück, das
 * true liefert. „Passt für jeden Aufrufer“ beantwortet subtypeRelation mit dem rohen superType.
 * Ein Platzhalter in type ist für einen Aufrufer jeder Wert seiner Schranke. Ein Nein der Zuweisung
 * hieße nur „passt nicht für jeden Aufrufer“, bewiesen ist „für keinen“ erst, wenn sich die Schranken
 * nicht überlappen und type einen Wert hat.
 */
export function fitsNoCaller(type: CompileTimeType, superType: CompileTimeType): boolean {
	if (containsPlaceholder(type)) {
		return upperBoundsOverlap(type, superType) === 'no'
			&& upperBoundOf(type).julType !== 'never';
	}
	return checkAssignability(type, upperBoundAsTarget(upperBoundOf(superType))).assignable === 'no';
}

//#region Antworten über einen rohen Typ

/*
 * Wer etwas über die Werte eines Typs wissen will, fragt hier mit dem rohen Typ. Ein offener Typ wird
 * dabei über seine Schranke beantwortet, die Schranke selbst verlässt die Typalgebra nicht.
 */

/**
 * Der Funktionstyp, über den ein offener Aufgerufener aufgerufen wird. Ein Parameter und ein Feld-
 * oder Indexzugriff darauf haben einen deklarierten Typ. Er wird roh gelesen, damit die Platzhalter in
 * seinen Parametern stehen bleiben und am Aufruf rigid geprüft werden: x passt auf (a: TypeOf(x)),
 * angenähert wäre dort Never. Sonst antwortet die Schranke.
 */
export function getCalledFunctionTypeOfOpen(rawType: CompileTimeType): CompileTimeFunctionType | undefined {
	const declared = getDeclaredUpperBound(rawType);
	const declaredType = declared && resolveAlias(declared);
	if (isFunctionType(declaredType)) {
		return declaredType;
	}
	const bound = resolveAlias(upperBoundOf(rawType));
	return isFunctionType(bound)
		? bound
		: undefined;
}

/** Der deklarierte Typ eines Parameters oder eines Feld- oder Indexzugriffs darauf, roh. */
function getDeclaredUpperBound(rawType: CompileTimeType): CompileTimeType | undefined {
	switch (rawType.julType) {
		case 'parameterReference':
			return getParameterUpperBound(rawType);
		case 'access': {
			const key = rawType.key;
			if (typeof key === 'object'
				|| !isValueKeyOfOpenType(key)) {
				return undefined;
			}
			const source = getDeclaredUpperBound(rawType.source);
			if (!source) {
				return undefined;
			}
			return typeof key === 'number'
				? dereferenceIndexFromObject(key, source)
				: dereferenceNameFromObject(key, source);
		}
		default:
			return undefined;
	}
}

/**
 * Passt die Schranke von type auf die von superType? Ein Ja beweist nichts, es gilt nur für irgendeinen
 * Aufrufer. Nur für die Wahl eines Meldungstexts.
 */
export function upperBoundsFit(type: CompileTimeType, superType: CompileTimeType): boolean {
	return checkAssignability(upperBoundOf(type), upperBoundAsTarget(upperBoundOf(superType))).assignable === 'yes';
}

/** Der Text der Schranke, für Meldungen und Anzeige. */
export function upperBoundToString(rawType: CompileTimeType, indent: number, depth: number, suppressAlias = false): string {
	return typeToString(upperBoundOf(rawType), indent, depth, suppressAlias);
}

/** Ob der Name eines Werts auf `$` enden muss (stream), nicht darf (noStream) oder ob der Typ es offen lässt. */
export type Streamness = 'stream' | 'noStream' | 'open';

/**
 * Bei einer Funktion zählt der Rückgabetyp. Empty zählt in einer Union nicht mit, `Or([] Stream(X))` ist also
 * ein Stream. Ein Stream in einem Record oder einer Liste macht diese nicht zum Stream.
 */
export function getStreamness(rawType: CompileTimeType): Streamness {
	const streamness = getStreamnessOnPath(rawType, new Set());
	return streamness === 'empty'
		? 'noStream'
		: streamness ?? 'open';
}

/** undefined: Ein Alias, der schon auf dem Pfad liegt, er trägt nichts bei. */
function getStreamnessOnPath(
	rawType: CompileTimeType,
	enclosingAliases: ReadonlySet<SymbolDefinition>,
): Streamness | 'empty' | undefined {
	const inner = enterAlias(rawType, enclosingAliases);
	if (!inner) {
		return undefined;
	}
	const bound = resolveBoundIfOpen(rawType);
	switch (bound.julType) {
		case 'stream':
			return 'stream';
		case 'empty':
			return 'empty';
		case 'function':
			return getStreamnessOnPath(openWithVariables(bound, bound.ReturnType), inner);
		case 'predicate':
			return getStreamnessOnPath(bound.UpperBound, inner);
		case 'or': {
			const parts = bound.ChoiceTypes
				.map(choiceType => getStreamnessOnPath(choiceType, inner))
				.filter(isDefined);
			const notEmpty = parts.filter(part => part !== 'empty');
			const first = notEmpty[0];
			if (!first) {
				return parts.length ? 'empty' : undefined;
			}
			return notEmpty.every(part => part === first)
				? first
				: 'open';
		}
		case 'and': {
			const parts = bound.ChoiceTypes.map(choiceType => getStreamnessOnPath(choiceType, inner));
			return parts.includes('stream') ? 'stream'
				: parts.includes('noStream') ? 'noStream'
					: 'open';
		}
		case 'any':
		case 'invalid':
		case 'never':
		case 'not':
		case 'conditional':
		case 'parameterReference':
		case 'valueAsType':
		case 'access':
		case 'parameters':
			return 'open';
		default:
			return 'noStream';
	}
}

/** Die Felder von einem Wert bis zu einem Stream darin, leer: Der Wert selbst ist der Stream. */
export type StreamPath = readonly string[];

const noStreamPaths: readonly StreamPath[] = [];

/**
 * Wo in jedem Wert ein Stream steht, der nicht endet (oder offen lässt, ob er endet): der Wert selbst
 * oder ein Feld eines Records.
 */
export function getInfiniteStreamPaths(rawType: CompileTimeType, enclosingAliases: ReadonlySet<SymbolDefinition> = new Set()): readonly StreamPath[] {
	const inner = enterAlias(rawType, enclosingAliases);
	if (!inner) {
		return noStreamPaths;
	}
	const bound = resolveBoundIfOpen(rawType);
	if (bound.julType === 'stream') {
		return bound.finite
			? noStreamPaths
			: [[]];
	}
	if (bound.julType !== 'dictionaryLiteral') {
		return noStreamPaths;
	}
	let paths: StreamPath[] | undefined;
	for (const name in bound.FieldTypes) {
		getInfiniteStreamPaths(bound.FieldTypes[name]!, inner).forEach(path => {
			(paths ??= []).push([name, ...path]);
		});
	}
	return paths ?? noStreamPaths;
}

/** Kann ein Wert einen Stream enthalten, auch in einer Kollektion (`combine$(...sources)`)? */
export function mayContainStream(rawType: CompileTimeType, enclosingAliases: ReadonlySet<SymbolDefinition> = new Set()): boolean {
	const inner = enterAlias(rawType, enclosingAliases);
	if (!inner) {
		return false;
	}
	const bound = resolveBoundIfOpen(rawType);
	const partMayContainStream = (part: CompileTimeType) => mayContainStream(part, inner);
	switch (bound.julType) {
		case 'stream':
			return true;
		case 'list':
		case 'dictionary':
			return partMayContainStream(bound.ElementType);
		case 'tuple':
			return bound.ElementTypes.some(partMayContainStream);
		case 'dictionaryLiteral':
			return Object.values(bound.FieldTypes).some(partMayContainStream);
		case 'or':
		case 'and':
			return bound.ChoiceTypes.some(partMayContainStream);
		default:
			return false;
	}
}

/**
 * Für den Abstieg in einen Typ, der sich selbst enthalten kann. Das geht nur über einen Alias
 * (`Tree = [children: Or([] List(Tree))]`): undefined, wenn der Abstieg in diesem Alias schon steckt,
 * sein Inhalt wird dann bereits betrachtet. Verglichen wird das Symbol und nicht der Typ, denn eine
 * Typfunktion, die sich auf ein wachsendes Argument anwendet, ergibt immer neue Typen.
 */
function enterAlias(type: CompileTimeType, enclosingAliases: ReadonlySet<SymbolDefinition>): ReadonlySet<SymbolDefinition> | undefined {
	if (type.julType !== 'alias') {
		return enclosingAliases;
	}
	if (enclosingAliases.has(type.symbol)) {
		return undefined;
	}
	return new Set([...enclosingAliases, type.symbol]);
}

/**
 * Der Typ mit einem endlichen Stream an der Stelle von path. Passt der Typ nicht dazu, bleibt er
 * unverändert.
 */
export function withFiniteStream(rawType: CompileTimeType, path: StreamPath): CompileTimeType {
	const [fieldName, ...rest] = path;
	if (fieldName === undefined) {
		// Ist der Stream selbst ein Platzhalter (ein Parameter), bleibt auch sein Wertetyp einer
		// (TypeOf(x)/ValueType) und wird erst am Aufruf konkret.
		const stream = resolveAlias(containsPlaceholder(rawType)
			? describeCollectionByAccesses(rawType)
			: rawType);
		return stream.julType === 'stream' && !stream.finite
			? createCompileTimeStreamType(stream.ValueType, true)
			: rawType;
	}
	const record = resolveAlias(rawType);
	if (record.julType !== 'dictionaryLiteral') {
		return rawType;
	}
	const field = record.Fields[fieldName];
	if (!field) {
		return rawType;
	}
	const fieldType = withFiniteStream(field.type, rest);
	return fieldType === field.type
		? rawType
		: createCompileTimeDictionaryLiteralType(
			{ ...record.Fields, [fieldName]: { ...field, type: fieldType } },
			record.complete,
			record.declaration);
}

/**
 * Die Schranke ohne Alias, aufgelöst nur, wenn der Typ einen Platzhalter enthält: Die Fragen nach
 * Streams laufen über jeden Aufruf einer Datei, ein geschlossener Typ braucht dafür keinen Cache.
 */
function resolveBoundIfOpen(rawType: CompileTimeType): ResolvedType {
	return resolveAlias(containsPlaceholder(rawType)
		? upperBoundOf(rawType)
		: rawType);
}

/** Ist über die Werte nichts bekannt (Any)? */
export function isUntyped(rawType: CompileTimeType): boolean {
	return resolveAlias(upperBoundOf(rawType)).julType === 'any';
}

/** Die Gruppen einer Regex, undefined wenn sie nicht feststehen oder es keine Regex ist. */
export function getRegexGroups(rawType: CompileTimeType): readonly RegexGroup[] | undefined {
	const bound = resolveAlias(upperBoundOf(rawType));
	return bound.julType === 'regex'
		? bound.Groups
		: undefined;
}

/** Der Wert eines Boolean-Literals, undefined für jeden anderen Typ. */
export function getBooleanLiteralValue(rawType: CompileTimeType): boolean | undefined {
	const bound = resolveAlias(upperBoundOf(rawType));
	return bound.julType === 'booleanLiteral'
		? bound.value
		: undefined;
}

/** Ist jeder Wert eine Liste, ein Tupel oder Empty, lässt er sich also in eine Argumentliste spreaden? */
export function isSpreadableAsList(rawType: CompileTimeType): boolean {
	return isBoundSpreadableAsList(upperBoundOf(rawType));
}

function isBoundSpreadableAsList(bound: CompileTimeType): boolean {
	const type = resolveAlias(bound);
	switch (type.julType) {
		case 'tuple':
		case 'list':
		case 'empty':
		// Never hat keinen Wert, der keine Liste wäre.
		case 'never':
			return true;
		case 'or':
			return type.ChoiceTypes.every(isBoundSpreadableAsList);
		// Ein Wert des Schnitts liegt in jedem Operanden, eine Liste genügt.
		case 'and':
			return type.ChoiceTypes.some(isBoundSpreadableAsList);
		default:
			return false;
	}
}

/**
 * Wie canHaveFields, aber Empty zählt nicht mit: Aus Empty liest jeder Zugriff Empty, über den
 * Namen wie über die Position. Or([] List(X)) trägt also ebenso wenig benannte Felder wie List(X).
 */
export function canHaveFieldsBesideEmpty(rawType: CompileTimeType): boolean {
	return canBoundHaveFieldsBesideEmpty(upperBoundOf(rawType));
}

function canBoundHaveFieldsBesideEmpty(bound: CompileTimeType): boolean {
	const type = resolveAlias(bound);
	switch (type.julType) {
		case 'empty':
			return false;
		case 'or':
			return type.ChoiceTypes.some(canBoundHaveFieldsBesideEmpty);
		default:
			return canHaveFields(type);
	}
}

/**
 * Bezeichnet der Typ genau einen Wert? Ein Literal, eine Kollektion aus solchen Werten, oder die Länge einer Liste mit Längen-Term
 * (plus Konstante): Der Term gehört zu einem bestimmten, unveränderlichen Wert, seine Länge steht also
 * fest, auch wenn sie unbekannt ist. Eine Länge ohne Term gilt für jede Liste gleichen Typs. Ebenso
 * ein Dictionary mit Term: Seine Schlüssel stehen fest (hasField), auch wenn
 * es leer sein kann (dann hat es keine).
 */
export function isSingletonValue(rawType: CompileTimeType, visited: ReadonlySet<CompileTimeType> = new Set()): boolean {
	const type = resolveAlias(upperBoundOf(rawType));
	// Ein Typ, der sich selbst enthält, bezeichnet keinen einzelnen Wert.
	if (visited.has(type)) {
		return false;
	}
	const isSingletonPart = (part: CompileTimeType) => isSingletonValue(part, new Set([...visited, type]));
	switch (type.julType) {
		case 'booleanLiteral':
		case 'integerLiteral':
		case 'floatLiteral':
		case 'textLiteral':
		case 'fractionLiteral':
		case 'empty':
			return true;
		case 'tuple':
			return type.ElementTypes.every(isSingletonPart);
		case 'dictionaryLiteral':
			return type.complete
				&& !hasOptionalField(type)
				&& Object.values(type.Fields).every(field => isSingletonPart(field.type));
		case 'dictionary':
			return type.Keys !== undefined;
		case 'or': {
			const dictionaries = type.ChoiceTypes.map(resolveAlias).filter(choice => choice.julType !== 'empty');
			const first = dictionaries[0];
			return first?.julType === 'dictionary'
				&& first.Keys !== undefined
				&& dictionaries.every(choice => choice.julType === 'dictionary' && choice.Keys === first.Keys);
		}
		case 'lengthOf':
			return isLengthTermOf(type);
		default:
			return false;
	}
}

export function isLengthTermOf(type: CompileTimeLengthOfType): boolean {
	const source = resolveAlias(type.Source);
	return source.julType === 'list'
		&& source.Length !== undefined;
}

/**
 * true, wenn kein Wert dieses Typs eine Argumentliste sein kann. Auch ein Dictionary ist keine, benannte Argumente
 * sind eine Liste mit Beschriftung.
 * Empty gehört dazu (der Aufruf ohne Argumente) und fällt daher nicht darunter.
 * Im Zweifel false: nicht aufgelöste Typen und Never bleiben ungemeldet.
 */
export function isDefinitelyNotCollectionType(rawType: CompileTimeType): boolean {
	return isBoundDefinitelyNotCollection(upperBoundOf(rawType));
}

function isBoundDefinitelyNotCollection(bound: CompileTimeType): boolean {
	const type = resolveAlias(bound);
	switch (type.julType) {
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'dictionary':
		case 'dictionaryLiteral':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'function':
		case 'bound':
		case 'integer':
		case 'integerLiteral':
		case 'text':
		case 'textLiteral':
			return true;
		case 'or':
			// nur wenn keiner der Choices eine Kollektion sein kann
			return type.ChoiceTypes.every(isBoundDefinitelyNotCollection);
		default:
			// and bleibt bewusst draußen: ein unbewohnter Schnitt wäre sonst ein Fehler
			return false;
	}
}

/**
 * Kann dieser Typ überhaupt Positionen tragen?
 * Gegenstück zu canHaveFields, mit derselben Zweifelsregel.
 */
function canHaveIndexes(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'bound':
		case 'date':
		case 'dictionary':
		case 'dictionaryLiteral':
		case 'error':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'function':
		case 'integer':
		case 'integerLiteral':
		case 'keyOf':
		case 'lengthOf':
		case 'regex':
		case 'stream':
		case 'text':
		case 'textLiteral':
			return false;
		// Der Zugriff ist nur sicher, wenn ihn jeder Choice erlaubt. Ein Wert eines Schnitts liegt in jedem
		// Operanden, dort genügt einer ohne Positionen.
		case 'or':
		case 'and':
			return type.ChoiceTypes.every(canHaveIndexes);
		// Ein Typ als Wert: Positionen hat ein Tupeltyp, ein Listentyp nur seinen ElementType.
		case 'typeOf':
			return resolveAlias(type.value).julType !== 'list'
				&& canHaveIndexes(type.value);
		// Ein Wert, der das Prädikat erfüllt, liegt in dessen Obermenge.
		case 'predicate':
			return canHaveIndexes(type.UpperBound);
		// Ohne default, damit eine neue Typart hier eine Antwort bekommt.
		case 'access':
		case 'add':
		case 'any':
		case 'concat':
		case 'conditional':
		case 'empty':
		case 'floatResult':
		case 'indexRange':
		case 'invalid':
		case 'list':
		case 'mapElements':
		case 'never':
		case 'not':
		case 'parameterReference':
		case 'parameters':
		case 'subtract':
		case 'tuple':
		case 'type':
		case 'valueAsType':
		case 'withElementAt':
			return true;
	}
}

/**
 * Fehlt die Position index in jedem Wert nachweislich? notList: Die Art trägt keine Positionen, number: wie
 * notList, und jeder Wert ist eine Zahl, gemeint war also wohl eine Division (a/3), outOfRange:
 * Die Länge steht fest und reicht nicht. undefined: Die Position kann da sein.
 */
export function getIndexAbsence(rawSource: CompileTimeType, index: number): 'notList' | 'number' | 'outOfRange' | undefined {
	const bound = upperBoundOf(rawSource);
	if (dereferenceIndexFromObject(index, bound) !== undefined) {
		return undefined;
	}
	if (!canHaveIndexes(bound)) {
		return checkAssignability(bound, createNormalizedUnionType([builtinInteger, builtinFraction])).assignable === 'yes'
			? 'number'
			: 'notList';
	}
	return hasKnownLength(bound)
		? 'outOfRange'
		: undefined;
}

/**
 * Fehlt das Feld name in jedem Wert nachweislich? notDictionary: Die Art trägt keine Felder. typeProperty:
 * Die Feldmenge steht fest, name ist aber eine Eigenschaft des Typs (TypeOf(…)/name). missing: Die
 * Feldmenge steht fest, name fehlt. undefined: Das Feld kann da sein.
 */
export function getFieldAbsence(
	rawSource: CompileTimeType,
	name: string,
): 'notDictionary' | 'typeProperty' | 'missing' | undefined {
	const bound = upperBoundOf(rawSource);
	if (dereferenceNameFromObject(name, bound) !== undefined) {
		return undefined;
	}
	if (!canHaveFields(bound)) {
		return 'notDictionary';
	}
	if (!hasKnownFields(bound)) {
		return undefined;
	}
	return isTypePropertyOfValue(resolveAlias(bound).julType, name)
		? 'typeProperty'
		: 'missing';
}

/** Die kleinste und größte ganze Zahl eines Typs, beide inklusive, undefined = offen oder nicht ablesbar. */
export interface IntegerHull {
	min?: bigint;
	max?: bigint;
}

/**
 * Die Hülle der ganzen Zahlen eines Typs, für den Emitter und für offene Grenzen als Quelle: Anders als getIntegerRange auch mit Grenzen, deren
 * Wert selbst ein Typ mit Bereich ist (Not(GreaterInteger(length(values))) im Index von map), und mit Lücken
 * (Or(1 3) ergibt 1 bis 3). Die größte Länge einer Liste gibt das Target vor (maxLength), sie steht deshalb in
 * keinem Typ (undefined = nicht bekannt). Betrachtet nur die ganzen Zahlen des Typs: Der Aufrufer weiß schon, dass der Ausdruck ein
 * Integer ist.
 */
export function getIntegerHull(rawType: CompileTimeType, maxLength: bigint | undefined): IntegerHull {
	return getIntegerHullOfBound(upperBoundOf(rawType), maxLength, new Set());
}

function getIntegerHullOfBound(rawType: CompileTimeType, maxLength: bigint | undefined, visiting: Set<CompileTimeType>): IntegerHull {
	if (visiting.has(rawType)) {
		return {};
	}
	visiting.add(rawType);
	const bounds = getIntegerHullUnguarded(resolveAlias(rawType), maxLength, visiting);
	visiting.delete(rawType);
	return bounds;
}

function getIntegerHullUnguarded(type: CompileTimeType, maxLength: bigint | undefined, visiting: Set<CompileTimeType>): IntegerHull {
	switch (type.julType) {
		case 'integerLiteral':
			return { min: type.value, max: type.value };
		case 'bound': {
			if (type.Family !== 'integer') {
				return {};
			}
			// x > V ≥ m heißt x ≥ m + 1, x < V ≤ n heißt x ≤ n - 1.
			const valueBounds = getIntegerHullOfBound(type.Value, maxLength, visiting);
			return type.Relation === 'greater'
				? { min: addToHullEnd(valueBounds.min, 1n) }
				: { max: addToHullEnd(valueBounds.max, -1n) };
		}
		case 'not': {
			const source = resolveAlias(type.SourceType);
			if (isUnionType(source)) {
				return getIntegerHullOfConditions(getConditions(type), maxLength, visiting);
			}
			if (source.julType !== 'bound'
				|| source.Family !== 'integer') {
				return {};
			}
			const valueBounds = getIntegerHullOfBound(source.Value, maxLength, visiting);
			return source.Relation === 'greater'
				? { max: valueBounds.max }
				: { min: valueBounds.min };
		}
		case 'lengthOf':
			return { min: type.Offset, max: addToHullEnd(maxLength, type.Offset) };
		case 'and':
			return getIntegerHullOfConditions(getConditions(type), maxLength, visiting);
		case 'or': {
			let min: bigint | undefined;
			let max: bigint | undefined;
			let first = true;
			for (const choiceType of type.ChoiceTypes) {
				const choiceBounds = getIntegerHullOfBound(choiceType, maxLength, visiting);
				if (first) {
					min = choiceBounds.min;
					max = choiceBounds.max;
					first = false;
					continue;
				}
				min = min === undefined || choiceBounds.min === undefined
					? undefined
					: choiceBounds.min < min ? choiceBounds.min : min;
				max = max === undefined || choiceBounds.max === undefined
					? undefined
					: choiceBounds.max > max ? choiceBounds.max : max;
			}
			return { min: min, max: max };
		}
		// Ein Parameter oder eine offene Rechnung als Wert einer Grenze: über die Schranke.
		default: {
			const bound = resolveAlias(upperBoundOf(type));
			return bound === type
				? {}
				: getIntegerHullUnguarded(bound, maxLength, visiting);
		}
	}
}

function getIntegerHullOfConditions(conditions: readonly CompileTimeType[], maxLength: bigint | undefined, visiting: Set<CompileTimeType>): IntegerHull {
	const result: IntegerHull = {};
	for (const condition of conditions) {
		const bounds = getIntegerHullOfBound(condition, maxLength, visiting);
		if (bounds.min !== undefined
			&& (result.min === undefined || bounds.min > result.min)) {
			result.min = bounds.min;
		}
		if (bounds.max !== undefined
			&& (result.max === undefined || bounds.max < result.max)) {
			result.max = bounds.max;
		}
	}
	return result;
}

function addToHullEnd(bound: bigint | undefined, offset: bigint): bigint | undefined {
	return bound === undefined
		? undefined
		: bound + offset;
}

/**
 * Trifft head keinen Wert der Quelle, der nicht schon in caught liegt? Entschieden je Zweig der
 * Schranke: Jeder Zweig überlappt head nicht oder liegt ganz in caught. Nach [Empty] überlappt
 * Not(Integer) zwar noch Or([] Integer), aber nur im Empty, das schon abgefangen ist.
 */
export function missesUncaughtChoices(rawSource: CompileTimeType, head: CompileTimeType, caught: CompileTimeType): boolean {
	const choices = getResolvedChoices(upperBoundOf(rawSource));
	return choices.length > 1
		&& choices.every(choice =>
			typesOverlap(choice, head) === 'no'
			|| subtypeRelation(choice, caught) === 'yes');
}

/**
 * Die Schranke ohne Alias, mit der Marke. Für Werkzeuge, die die Gestalt eines Werts zeigen oder
 * durchsehen (Hover, Vervollständigung, Signaturhilfe), ohne daraus einen Typ zu speichern.
 */
export function getResolvedUpperBound(rawType: CompileTimeType): UpperBoundViewOf<ResolvedType> {
	return resolveAlias(upperBoundOf(rawType));
}

/**
 * Die Zweige der Schranke, je ohne Alias, Never weggelassen. Für eine Einteilung der möglichen Werte, aus
 * der kein Typ entsteht (die Laufzeittests des Branchings). Die Marke verhindert, dass ein Zweig als Typ
 * gespeichert oder Ziel einer Relation wird.
 */
export function getUpperBoundChoices(rawType: CompileTimeType): UpperBoundView[] {
	return getResolvedChoices(upperBoundOf(rawType))
		.filter(choice => choice.julType !== 'never') as UpperBoundView[];
}

/**
 * Der Typ, den ein Wert zur Laufzeit trägt, für die Zwischendarstellung (lowering/): Was für jeden Aufruf anders ist,
 * fehlt darin. Ein Verweis auf einen Parameter wird überall zu dessen Schranke, auch in der Signatur eines Funktionstyps
 * und dort ohne Rücksicht auf die Richtung (anders als upperBoundOf): Der Rumpf hat für alle Aufrufer nur eine Fassung.
 * Längen, Schlüssel und Bedingungen, die an ihnen hängen, fallen weg, ebenso die Namen der Parameter und die Reinheit.
 */
export function getErasedType(rawType: CompileTimeType): UpperBoundView {
	return erasedTypes.get(rawType) as UpperBoundView;
}

function eraseTypeUncached(rawType: CompileTimeType): CompileTimeType {
	const erase = (type: CompileTimeType): CompileTimeType => erasedTypes.get(type);
	if (isOperationType(rawType)) {
		const bound = upperBoundOf(rawType);
		return isOperationType(bound)
			? builtinAny
			: erase(bound);
	}
	switch (rawType.julType) {
		case 'parameterReference': {
			const bound = getParameterUpperBound(rawType);
			return bound
				? erase(bound)
				: builtinAny;
		}
		case 'function':
			return createCompileTimeFunctionType(
				erase(getOpenedParamsType(rawType)),
				erase(openWithVariables(rawType, rawType.ReturnType)),
				'unknown');
		case 'parameters': {
			const eraseParameter = ({ type }: Parameter): Parameter => ({ name: unnamedParameterName, type: type ? erase(type) : builtinAny });
			return createParametersType(rawType.singleNames.map(eraseParameter), rawType.rest && eraseParameter(rawType.rest));
		}
		case 'list':
			return createCompileTimeListType(erase(rawType.ElementType));
		case 'tuple':
			return createCompileTimeTupleType(rawType.ElementTypes.map(erase));
		case 'dictionary':
			return createCompileTimeDictionaryType(erase(rawType.ElementType), rawType.aliasName);
		case 'dictionaryLiteral': {
			const fields = mapFieldTypes(rawType.Fields, erase);
			return Object.keys(fields).every(name => fields[name]!.type === rawType.Fields[name]!.type)
				? rawType
				: createCompileTimeDictionaryLiteralType(fields, rawType.complete, rawType.declaration, rawType.aliasName);
		}
		case 'stream':
			return createCompileTimeStreamType(erase(rawType.ValueType), rawType.finite);
		case 'typeOf':
			return createCompileTimeTypeOfType(erase(rawType.value));
		case 'or': {
			const choices = rawType.ChoiceTypes.map(erase);
			return elementsEqual(choices, rawType.ChoiceTypes)
				? rawType
				: createNormalizedUnionType(choices);
		}
		case 'and': {
			const choices = rawType.ChoiceTypes.map(erase);
			if (elementsEqual(choices, rawType.ChoiceTypes)) {
				return rawType;
			}
			// Meist bleibt von einem Index bis zur Länge einer Liste nur ein Glied, das Normalisieren wäre dafür teuer.
			const [choice, ...others] = choices.filter(({ julType }) => julType !== 'any');
			return choice && !others.length
				? choice
				: createNormalizedIntersectionType(choices);
		}
		case 'not':
			// Ausgeschlossen ist nur, was für jeden Aufruf dasselbe ist.
			return erase(rawType.SourceType) === rawType.SourceType
				? rawType
				: builtinAny;
		case 'bound':
			if (erase(rawType.Value) === rawType.Value) {
				return rawType;
			}
			return rawType.Family === 'integer'
				? builtinInteger
				: builtinFloat;
		case 'lengthOf':
			return builtinInteger;
		case 'keyOf':
			return builtinText;
		case 'alias':
		case 'indexRange':
		case 'predicate':
			return upperBoundOf(rawType);
		default:
			return rawType;
	}
}

//#endregion Antworten über einen rohen Typ

/**
 * Die Schranken-Sicht als Ziel einer Relation. Verlässlich ist dann nur ein „passt nicht“, gewollt
 * ist das in fitsNoCaller, und für Warnungen und Meldungstexte in upperBoundsFit. Jeder weitere Aufruf ist eine bekannte Lücke: Er fragt
 * „passt für jeden Aufrufer?“ und meldet dann nur einen Teil der Fehler.
 */
function upperBoundAsTarget(view: UpperBoundView): NoUpperBoundView {
	return view as CompileTimeType;
}

const assignableResult: TypeAssignability = { assignable: 'yes' };

export function checkAssignability(
	sourceType: CompileTimeType,
	targetType: NoUpperBoundView,
): TypeAssignability {
	// Jeder Typ passt zu sich selbst, auch Any und Invalid.
	if (sourceType === targetType) {
		return assignableResult;
	}
	// Notbremse vor dem Stack Overflow. Nicht entschieden ist nicht „passt nicht“.
	if (typeComparisonDepth.isExhausted()) {
		return { assignable: 'unknown' };
	}
	// Die Länge einer Liste zählt nur, wenn das Ziel eine verlangt. Ohne sie trifft der Cache den
	// Vergleich derselben Liste ohne Länge, statt für jeden Pfad neu zu rechnen. Ebenso die Schlüssel
	// eines Dictionary.
	if (sourceType.julType === 'list'
		&& sourceType.Length !== undefined
		&& !hasValueTerm(targetType)) {
		return checkAssignability(createCompileTimeListType(sourceType.ElementType), targetType);
	}
	if (sourceType.julType === 'dictionary'
		&& sourceType.Keys !== undefined
		&& !hasValueTerm(targetType)) {
		return checkAssignability(createCompileTimeDictionaryType(sourceType.ElementType, sourceType.aliasName), targetType);
	}
	return assignabilityCache.get(sourceType, targetType);
}

function checkAssignabilityUncached(sourceType: CompileTimeType, targetType: CompileTimeType): TypeAssignability {
	typeComparisonDepth.take();
	try {
		const result = checkAssignabilityAtDepth(sourceType, targetType);
		// Eine leere Quelle liegt in jedem Typ, wie Never.
		return result.assignable === 'no' && isOpenCollectionWithoutValue(sourceType)
			? { assignable: 'yes' }
			: result;
	}
	finally {
		typeComparisonDepth.giveBack();
	}
}

/**
 * Eine Kollektion, die für keinen Aufrufer einen Wert hat, weil ein Element oder Pflichtfeld keinen hat:
 * List(And(x y)) mit x: Text und y: Integer. Ohne Platzhalter wäre sie schon beim Bauen zu Never geworden, mit
 * ihnen zeigen es erst die Schranken.
 */
function isOpenCollectionWithoutValue(rawType: CompileTimeType): boolean {
	if (!containsPlaceholder(rawType)) {
		return false;
	}
	const hasNoValue = (type: CompileTimeType) => type.julType === 'and'
		? containsPlaceholder(type) && upperBoundOf(type).julType === 'never'
		: isOpenCollectionWithoutValue(type);
	switch (rawType.julType) {
		case 'list':
		case 'dictionary':
			return hasNoValue(rawType.ElementType);
		case 'tuple':
			return rawType.ElementTypes.some(hasNoValue);
		case 'dictionaryLiteral':
			return Object.values(rawType.Fields).some(field => !field.optional && hasNoValue(field.type));
		default:
			return false;
	}
}

//#region Offene Quelle gegen offenes Ziel

/**
 * Ein Parameter als Quelle passt für jeden Aufrufer genau dann, wenn seine Schranke für jeden passt:
 * Ein Aufrufer kann jeden Wert der Schranke übergeben. `y` mit `y: TypeOf(x)` passt so auf `TypeOf(x)`,
 * mit `y: Integer` nicht. Zuerst wird die Schranke mit ihren Teilen als Zugriffe auf den Parameter
 * gelesen, denn die Elemente von `values` sind per Definition `TypeOf(values)/ElementType`.
 */
function isParameterAssignable(reference: ParameterReference, targetType: CompileTimeType): TypeAssignability {
	const bound = getParameterUpperBound(reference);
	if (!bound) {
		return { assignable: 'unknown' };
	}
	const boundByAccesses = describeBoundByAccesses(reference, bound);
	if (boundByAccesses !== bound
		&& checkAssignability(boundByAccesses, targetType).assignable === 'yes') {
		return { assignable: 'yes' };
	}
	return checkAssignability(bound, targetType);
}

/**
 * Ein Zugriff auf ein Feld oder eine Position als Quelle (`xs/1`, `d/a`, `getElement(xs i)`).
 * - Er passt, wenn er als Element seiner Kollektion passt (describeAccessAsElement) oder wenn seine
 *   deklarierte Schranke passt: `ys/1` mit `ys: List(TypeOf(xs)/ElementType)` ist ein Element von xs.
 * - Er passt nicht, wenn er bei festem Schlüssel fehlen kann und Empty nicht passt, oder wenn die Schranke nicht passt und das
 *   Ziel nichts nennt, was mit ihm zusammenhängt: Ein Aufrufer kann für `ys/1` jeden Wert der Schranke
 *   übergeben, unabhängig von `TypeOf(xs)`.
 * - Sonst fehlt eine Rechenregel: unbekannt.
 */
function isAccessAssignable(access: CompileTimeAccessType, targetType: CompileTimeType): TypeAssignability {
	const element = describeAccessAsElement(access);
	if (element) {
		if (checkAssignability(element, targetType).assignable === 'yes') {
			return { assignable: 'yes' };
		}
		// Ein offener Schlüssel kann an die Kollektion gebunden sein (length(xs)), dann fehlt nichts.
		if (typeof access.key !== 'object'
			&& getResolvedChoices(element).some(choice => choice.julType === 'empty')) {
			const emptyAssignability = checkAssignability(builtinEmpty, targetType);
			if (emptyAssignability.assignable === 'no') {
				return emptyAssignability;
			}
		}
	}
	const bound = getDeclaredUpperBound(access) ?? upperBoundOf(access);
	const boundAssignability = checkAssignability(bound, targetType);
	if (boundAssignability.assignable !== 'no') {
		return boundAssignability;
	}
	return mentionsRelatedValue(targetType, access) && !fitsNoCaller(access, targetType)
		? { assignable: 'unknown' }
		: getDefaultTypeError(access, targetType);
}

/**
 * Der Zugriff als Element seiner Kollektion: `xs/1` ist für eine Liste `TypeOf(xs)/ElementType`, `xs/2`
 * und das Feld eines Dictionarys `Or([] TypeOf(xs)/ElementType)`, denn sie können fehlen. Gerechnet wird
 * der Zugriff auf die Schranke der Quelle, mit dem Elementtyp an jeder Stelle. undefined, wenn die Quelle
 * keine Kollektion ist oder kein Element daraus gelesen wird.
 */
function describeAccessAsElement(access: CompileTimeAccessType): CompileTimeType | undefined {
	const { source, key } = access;
	if (isTypePropertyPath(access)) {
		return undefined;
	}
	const elementTypeOf = (collection: CompileTimeType) => createCompileTimeValueAsType(
		createCompileTimeAccessType(createCompileTimeTypeOfType(collection), 'ElementType'));
	// Ein verengter Wert (And(xs Not(Empty))) ist weiter der Wert von xs, sein Element eines von xs.
	const elementType = createNormalizedIntersectionType([
		elementTypeOf(source),
		...source.julType === 'and'
			? source.ChoiceTypes.filter(awaitsCallSite).map(elementTypeOf)
			: [],
	]);
	const collections: CompileTimeType[] = [];
	for (const choice of getResolvedChoices(upperBoundOf(source))) {
		const collection = withElementType(choice, elementType);
		if (!collection) {
			return undefined;
		}
		collections.push(collection);
	}
	const element = dereferenceNestedKeyFromObject(
		typeof key === 'object' ? upperBoundOf(key) : key,
		createNormalizedUnionType(collections));
	// Steht fest, dass das Element da ist (length(xs) als Position), entfällt das Empty für ein fehlendes.
	return element && typesOverlap(upperBoundOf(access), builtinEmpty) === 'no'
		? createNormalizedUnionType(getResolvedChoices(element).filter(choice => choice.julType !== 'empty'))
		: element;
}

/** Dieselbe Kollektion mit elementType an jeder Stelle, undefined für alles andere. */
function withElementType(collection: CompileTimeType, elementType: CompileTimeType): CompileTimeType | undefined {
	switch (collection.julType) {
		case 'empty':
			return collection;
		case 'list':
			return createCompileTimeListType(elementType, collection.Length);
		case 'dictionary':
			return createCompileTimeDictionaryType(elementType);
		case 'tuple':
			return createCompileTimeTupleType(collection.ElementTypes.map(() => elementType));
		case 'dictionaryLiteral':
			// Wie typePropertyAccess: Ein offener Record hat keinen Elementtyp, und ein Feld namens
			// ElementType geht ihm vor.
			return collection.complete && !getOwnField(collection.FieldTypes, 'ElementType')
				? createCompileTimeDictionaryLiteralType(mapFieldTypes(collection.Fields, () => elementType), true)
				: undefined;
		default:
			return undefined;
	}
}

/**
 * Nennt type einen Wert, der mit value zusammenhängt: denselben Pfad ab einem Parameter, einen Teil davon
 * oder etwas, wovon value ein Teil ist? `xs/1` hängt mit `TypeOf(xs)/ElementType` zusammen, nicht aber mit
 * `ys/1` oder `xs/2`. Ein Wert ohne Pfad kann mit allem zusammenhängen.
 */
function mentionsRelatedValue(type: CompileTimeType, value: CompileTimeType): boolean {
	const valuePath = getValuePath(value);
	const mentions = (part: CompileTimeType): boolean => {
		const path = getValuePath(part);
		if (path) {
			return !valuePath || arePathsRelated(path, valuePath);
		}
		let found = false;
		forEachChildType(part, child => {
			found ||= mentions(child);
		});
		return found;
	};
	return mentions(type);
}

interface ValuePath {
	readonly parameter: ParameterReference;
	readonly keys: readonly (string | number)[];
	/** Endet der Pfad vor dem Typ, etwa an einer Eigenschaft (ElementType) oder einem offenen Schlüssel? */
	readonly isPrefix: boolean;
}

/** Der Parameter und die Schlüssel bis zu einem Wert, soweit sie eine einzelne Stelle bezeichnen. */
function getValuePath(type: CompileTimeType): ValuePath | undefined {
	switch (type.julType) {
		case 'parameterReference':
			return { parameter: type, keys: [], isPrefix: false };
		case 'typeOf':
			return getValuePath(type.value);
		case 'valueAsType':
			return getValuePath(type.Source);
		case 'access': {
			const source = getValuePath(type.source);
			if (!source || source.isPrefix) {
				return source;
			}
			return typeof type.key === 'object' || !isValueKeyOfOpenType(type.key)
				? { ...source, isPrefix: true }
				: { ...source, keys: [...source.keys, type.key] };
		}
		default:
			return undefined;
	}
}

function arePathsRelated(first: ValuePath, second: ValuePath): boolean {
	const commonLength = Math.min(first.keys.length, second.keys.length);
	return typeEquals(first.parameter, second.parameter)
		&& first.keys.slice(0, commonLength).every((key, index) => key === second.keys[index]);
}

/**
 * Die Teile eines Werts mit Platzhalter (ein Parameter, ein Feld davon, eine Verengung darauf) als
 * Zugriffe auf genau diesen Wert: die Felder eines Records, die Positionen eines Tupels, der Elementtyp
 * einer Liste oder eines Dictionaries, der Werttyp eines Streams. Für den Spread in ein Literal und für
 * eine Aneinanderreihung als Quelle: `[...d b = 1]` mit `d: [a: Integer]` ist `[a: TypeOf(d)/a b: 1]`,
 * nicht `[a: Integer b: 1]`, und `[x ...ws]` mit `ws: List(Integer)` ist
 * `List(Or(TypeOf(x) TypeOf(ws)/ElementType))`. In einer Union behält jeder Zweig zusätzlich seinen
 * Teil (`And(TypeOf(d)/kind §x§)`), sonst lösten sich die Zugriffe zur Union aller Zweige auf, und die
 * Zweige ließen sich nicht mehr unterscheiden. Ein Teil, der in allen Zweigen gleich ist, braucht das
 * nicht, die Schranke seines Zugriffs ist genau dieser Teil. Ein Feld mit `?` behält seinen Typ
 * ebenfalls: Der Zugriff ergibt auch Empty, wenn es fehlt, das Feld selbst hat dann aber keinen Wert.
 * Was keine Kollektion ist, bleibt die Schranke.
 */
export function describeCollectionByAccesses(rawSource: CompileTimeType): CompileTimeType {
	const choices = getResolvedChoices(upperBoundOf(rawSource));
	if (choices.length === 1) {
		return describeCollectionChoiceByAccesses(rawSource, choices[0]!, new Set());
	}
	const differingKeys = getDifferingPartKeys(choices);
	return createNormalizedUnionType(choices.map(choiceType =>
		describeCollectionChoiceByAccesses(rawSource, choiceType, differingKeys)));
}

/** Die Zweige einer Union, auch hinter einem Alias auf eine weitere Union, jeder ohne Alias. */
function getResolvedChoices(type: CompileTimeType): CompileTimeType[] {
	const resolved = resolveAlias(type);
	return resolved.julType === 'or'
		? resolved.ChoiceTypes.flatMap(getResolvedChoices)
		: [resolved];
}

/** Ein Teil einer Kollektion: ein Feld, eine Position oder eine Eigenschaft ihres Typs. */
type CollectionPartKey =
	| `field:${string}`
	| `index:${number}`
	| 'ElementType'
	| 'ValueType';

/** Eine Kollektion, deren Teile feststehen. Empty hat keine Teile. */
type CollectionWithParts = Extract<CompileTimeType, {
	julType: 'dictionary' | 'dictionaryLiteral' | 'empty' | 'list' | 'stream' | 'tuple';
}>;

function hasCollectionParts(type: CompileTimeType): type is CollectionWithParts {
	switch (type.julType) {
		case 'dictionary':
		case 'dictionaryLiteral':
		case 'empty':
		case 'list':
		case 'stream':
		case 'tuple':
			return true;
		default:
			return false;
	}
}

function getCollectionParts(type: CollectionWithParts): Map<CollectionPartKey, CompileTimeType> {
	switch (type.julType) {
		case 'dictionaryLiteral':
			return new Map(Object.entries(type.FieldTypes).map(([name, fieldType]) =>
				[`field:${name}`, fieldType]));
		case 'tuple':
			return new Map(type.ElementTypes.map((elementType, index) =>
				[`index:${index + 1}`, elementType]));
		case 'list':
		case 'dictionary':
			return new Map([['ElementType', type.ElementType]]);
		case 'stream':
			return new Map([['ValueType', type.ValueType]]);
		case 'empty':
			return new Map();
	}
}

/**
 * Die Teile, die nicht in jedem Zweig gleich sind. Ist ein Zweig keine Kollektion, zählt jeder Teil
 * dazu, denn dann trägt auch dieser Zweig zur Schranke des Zugriffs bei. Empty trägt zum Elementtyp
 * und zum Werttyp nichts bei (Never), zu einem Feld oder einer Position dagegen sich selbst.
 */
function getDifferingPartKeys(choices: CompileTimeType[]): ReadonlySet<CollectionPartKey> | 'all' {
	const choiceParts: Map<CollectionPartKey, CompileTimeType>[] = [];
	let hasEmpty = false;
	for (const choice of choices) {
		if (!hasCollectionParts(choice)) {
			return 'all';
		}
		if (choice.julType === 'empty') {
			hasEmpty = true;
		} else {
			choiceParts.push(getCollectionParts(choice));
		}
	}
	const differing = new Set<CollectionPartKey>();
	const [first, ...rest] = choiceParts;
	for (const parts of choiceParts) {
		for (const key of parts.keys()) {
			const firstType = first!.get(key);
			if (!firstType
				|| (hasEmpty && key !== 'ElementType' && key !== 'ValueType')
				|| rest.some(other => {
					const otherType = other.get(key);
					return !otherType || !typeEquals(firstType, otherType);
				})) {
				differing.add(key);
			}
		}
	}
	return differing;
}

function describeCollectionChoiceByAccesses(
	rawSource: CompileTimeType,
	bound: CompileTimeType,
	differingKeys: ReadonlySet<CollectionPartKey> | 'all',
): CompileTimeType {
	if (!hasCollectionParts(bound)) {
		return bound;
	}
	const describePart = (
		key: CollectionPartKey,
		partType: CompileTimeType,
		access: CompileTimeType | undefined,
		optional: boolean = false,
	) => {
		if (!access) {
			return partType;
		}
		return optional || differingKeys === 'all' || differingKeys.has(key)
			? createNormalizedIntersectionType([access, partType])
			: access;
	};
	const typeProperty = (key: 'ElementType' | 'ValueType') => createCompileTimeValueAsType(
		createCompileTimeAccessType(createCompileTimeTypeOfType(rawSource), key));
	switch (bound.julType) {
		case 'dictionaryLiteral':
			return createCompileTimeDictionaryLiteralType(
				mapFieldTypes(bound.Fields, (fieldType, name) =>
					describePart(`field:${name}`, fieldType, dereferenceNameFromObject(name, rawSource), bound.Fields[name]!.optional)),
				bound.complete);
		case 'tuple':
			return createCompileTimeTupleType(bound.ElementTypes.map((elementType, index) =>
				describePart(`index:${index + 1}`, elementType, dereferenceIndexFromObject(index + 1, rawSource))));
		case 'list':
			return createCompileTimeListType(describePart('ElementType', bound.ElementType, typeProperty('ElementType')));
		case 'dictionary':
			return createCompileTimeDictionaryType(describePart('ElementType', bound.ElementType, typeProperty('ElementType')));
		case 'stream':
			return createCompileTimeStreamType(describePart('ValueType', bound.ValueType, typeProperty('ValueType')), bound.finite);
		case 'empty':
			return bound;
	}
}

/**
 * Die Schranke eines Parameters, ihre Teile als Zugriffe auf ihn: aus `Or([] List(Any))` für `values`
 * wird `Or([] List(TypeOf(values)/ElementType))`. Beschreibt denselben Wert genauer, denn ein Teil
 * des Werts ist genau der Zugriff darauf. Nur die Teile mit einem Zugriff über den Typ (ElementType,
 * ValueType), so wie ein Ziel sie schreibt.
 */
function describeBoundByAccesses(reference: ParameterReference, bound: CompileTimeType): CompileTimeType {
	const resolvedBound = resolveAlias(bound);
	const part = (key: string) => createCompileTimeValueAsType(
		createCompileTimeAccessType(createCompileTimeTypeOfType(reference), key));
	switch (resolvedBound.julType) {
		case 'or': {
			const choices = resolvedBound.ChoiceTypes.map(choiceType => describeBoundByAccesses(reference, choiceType));
			return elementsEqual(choices, resolvedBound.ChoiceTypes)
				? bound
				: createNormalizedUnionType(choices);
		}
		case 'list':
			return createCompileTimeListType(part('ElementType'));
		case 'dictionary':
			return createCompileTimeDictionaryType(part('ElementType'));
		case 'stream':
			return createCompileTimeStreamType(part('ValueType'), resolvedBound.finite);
		default:
			return bound;
	}
}

/**
 * Gegen einen offenen bedingten Typ: Er hat für jeden Aufrufer das Ergebnis des ersten Zweigs, den die
 * Operanden treffen. Die Quelle passt also, wenn sie in jedem Zweig auf dessen Ergebnis passt, unter
 * der Bedingung, dass dieser Zweig trifft: `=> a` gegen `TypeOf(a) :? [Integer] => Integer () => Fraction`
 * prüft `And(a Integer)` gegen Integer und `And(a Not(Integer))` gegen Fraction. Trifft kein Zweig, ist
 * der Typ Never. Die Bedingung des Zweigs kommt zu der hinzu, unter der schon geprüft wird (ein Arm
 * einer Verzweigung im Rumpf), so dass ein Ausschluss über mehrere Positionen einen Zweig unmöglich
 * machen kann.
 */
function checkAssignabilityToConditional(
	sourceType: CompileTimeType,
	targetType: CompileTimeConditionalType,
	condition: Condition,
): TypeAssignability {
	const operands = targetType.Operands;
	const heads = targetType.Branches.map(branch => branch.Head);
	const narrowings = getNarrowings(condition);
	const assignabilities: TypeAssignability[] = [];
	for (const [index, branch] of targetType.Branches.entries()) {
		assignabilities.push(checkAssignabilityUnder(sourceType, branch.Result, {
			hits: [...condition.hits, { operands: operands, head: branch.Head }],
			misses: [...condition.misses, ...heads.slice(0, index).map(head => ({ operands: operands, head: head }))],
		}));
		if (getGuardRelation({ operands: operands, head: branch.Head }, narrowings.constraints) === 'subset') {
			return joinTypeAssignabilities(assignabilities);
		}
	}
	assignabilities.push(checkAssignabilityUnder(sourceType, builtinNever, {
		hits: condition.hits,
		misses: [...condition.misses, ...heads.map(head => ({ operands: operands, head: head }))],
	}));
	return joinTypeAssignabilities(assignabilities);
}

/**
 * Wann ein Zweig trifft, der eines bedingten Typs oder ein Arm einer Verzweigung: Die Operanden treffen
 * seinen Kopf und keinen der Köpfe davor.
 */
export interface BranchCondition {
	readonly operands: readonly CompileTimeType[];
	readonly head: CompileTimeType;
	readonly previousHeads: readonly CompileTimeType[];
}

/** Ein Kopf über seine Operanden, die Bedingung eines einzelnen Zweigs ohne die Zweige davor. */
interface Guard {
	readonly operands: readonly CompileTimeType[];
	readonly head: CompileTimeType;
}

/**
 * Die Bedingung, unter der geprüft wird: Die Operanden jedes Treffers treffen seinen Kopf, die keines
 * Ausschlusses. Verschachtelt ein Arm im Rumpf und ein Zweig des Ziels, gehören beide dazu.
 */
interface Condition {
	readonly hits: readonly Guard[];
	readonly misses: readonly Guard[];
}

/**
 * Passt source für jeden Aufrufer, für den die Bedingung gilt, auf target? Siehe
 * checkAssignabilityUnder.
 */
export function checkAssignabilityUnderCondition(
	source: CompileTimeType,
	target: CompileTimeType,
	condition: BranchCondition,
): TypeAssignability {
	return checkAssignabilityUnder(source, target, {
		hits: [{ operands: condition.operands, head: condition.head }],
		misses: condition.previousHeads.map(head => ({ operands: condition.operands, head: head })),
	});
}

/**
 * Passt source für jeden Aufrufer, für den die Bedingung gilt, auf target? Dafür werden die Operanden,
 * die Parameter sind, in beiden Seiten mit den Köpfen der Treffer verengt und mit denen der Ausschlüsse
 * ausgeschlossen. Kann die Bedingung für keinen Aufrufer gelten, passt alles. Ein bedingtes Ziel wird
 * je Zweig unter der um ihn erweiterten Bedingung geprüft (checkAssignabilityToConditional). Geht eine
 * Bedingung über einen Operanden mit Platzhaltern verloren (er ist kein Parameter wie LengthOf(a), oder
 * ein Ausschluss schränkt mehrere Positionen ein und schließt deshalb nur ihre Kombination aus), ist die
 * Quelle dort größer als nötig, ein Nein beweist dann nichts. Ein Operand ohne Platzhalter (der Boolean
 * eines Vergleichs) kommt in keiner der beiden Seiten vor, seine Bedingung ändert nichts an der Antwort.
 */
function checkAssignabilityUnder(
	source: CompileTimeType,
	target: CompileTimeType,
	condition: Condition,
): TypeAssignability {
	const { constraints, isPrecise } = getNarrowings(condition);
	if (condition.hits.some(guard => getGuardRelation(guard, constraints) === 'disjoint')
		|| condition.misses.some(guard => getGuardRelation(guard, constraints) === 'subset')) {
		return { assignable: 'yes' };
	}
	const resolvedTarget = resolveAlias(target);
	if (resolvedTarget.julType === 'conditional') {
		return checkAssignabilityToConditional(source, resolvedTarget, condition);
	}
	const assignability = checkAssignability(
		narrowParameters(source, constraints),
		narrowParameters(target, constraints));
	return assignability.assignable === 'no' && !isPrecise
		? { assignable: 'unknown' }
		: assignability;
}

/** Die Einschränkungen eines Parameters, der als Operand in der Bedingung steht. */
interface ParameterConstraint {
	readonly parameter: ParameterReference;
	readonly types: CompileTimeType[];
}

/**
 * Die Verengungen, die sich aus der Bedingung je Parameter schreiben lassen: der Kopf eines Treffers an
 * jeder Position, ein Ausschluss nur, wenn er eine einzige Position einschränkt. Ein Ausschluss, den
 * die Operanden für keinen Aufrufer treffen, schließt nichts aus. isPrecise ist false, wenn ein Teil
 * der Bedingung keine Verengung wird (siehe checkAssignabilityUnder).
 */
function getNarrowings(condition: Condition): { constraints: ParameterConstraint[]; isPrecise: boolean; } {
	const constraints: ParameterConstraint[] = [];
	const constrain = (parameter: ParameterReference, type: CompileTimeType) => {
		const constraint = constraints.find(candidate => isSameParameter(candidate.parameter, parameter));
		if (constraint) {
			constraint.types.push(type);
		}
		else {
			constraints.push({ parameter: parameter, types: [type] });
		}
	};
	let isPrecise = true;
	for (const { operands, head } of condition.hits) {
		const patterns = getHeadPatterns(head, operands.length);
		if (!patterns) {
			isPrecise &&= !operands.some(containsPlaceholder);
			continue;
		}
		for (const [index, operand] of operands.entries()) {
			const pattern = patterns[index];
			if (!pattern) {
				continue;
			}
			if (isFreeParameter(operand)) {
				constrain(operand, pattern);
			}
			else if (containsPlaceholder(operand)) {
				isPrecise = false;
			}
		}
	}
	const hitConstraints = constraints.map(constraint => ({ ...constraint, types: [...constraint.types] }));
	for (const guard of condition.misses) {
		if (getGuardRelation(guard, hitConstraints) === 'disjoint') {
			continue;
		}
		const { operands } = guard;
		const patterns = getHeadPatterns(guard.head, operands.length);
		const constrainedIndexes = patterns
			? patterns.flatMap((pattern, index) => pattern ? [index] : [])
			: operands.map((_operand, index) => index);
		const constrainedIndex = constrainedIndexes[0]!;
		const constrainedOperand = operands[constrainedIndex]!;
		if (patterns
			&& constrainedIndexes.length === 1
			&& isFreeParameter(constrainedOperand)) {
			constrain(constrainedOperand, createCompileTimeComplementType(patterns[constrainedIndex]!));
		}
		else if (constrainedIndexes.some(index => containsPlaceholder(operands[index]!))) {
			isPrecise = false;
		}
	}
	return { constraints: constraints, isPrecise: isPrecise };
}

/** Wie die Operanden des Kopfs, mit den Einschränkungen verengt, für jeden Aufrufer zu ihm stehen. */
function getGuardRelation(guard: Guard, constraints: readonly ParameterConstraint[]): 'subset' | 'disjoint' | 'overlap' {
	return getBranchRelation(guard.operands.map(operand => narrowParameters(operand, constraints)), guard.head);
}

/** Wie die Operanden für jeden Aufrufer zum Kopf stehen, auf ihren exakten Formen. */
function getBranchRelation(rawOperands: readonly CompileTimeType[], head: CompileTimeType): 'subset' | 'disjoint' | 'overlap' {
	const operands = rawOperands.map(resolveValueTerms);
	const collection = operands.length
		? createCompileTimeTupleType(operands)
		: builtinEmpty;
	return getOperandsRelationToHead(
		operands,
		collection,
		traverseConditionalHead(head, computeRootContext),
		upperBoundsOverlap);
}

/**
 * Was ein Kopf je Operand verlangt, undefined an einer Position ohne Einschränkung. undefined als
 * Ganzes, wenn sich der Kopf nicht nach Positionen zerlegen lässt.
 */
function getHeadPatterns(head: CompileTimeType, operandCount: number): (CompileTimeType | undefined)[] | undefined {
	const resolvedHead = resolveAlias(head);
	const patternsOf = (types: (CompileTimeType | undefined)[]) =>
		Array.from({ length: operandCount }, (_, index) => {
			const pattern = types[index];
			return pattern && resolveAlias(pattern).julType !== 'any'
				? pattern
				: undefined;
		});
	if (resolvedHead.julType === 'any') {
		return patternsOf([]);
	}
	// Ohne Namen der Kopf eines bedingten Typs, mit Namen der eines Arms einer Verzweigung.
	if (isParametersType(resolvedHead)
		&& !resolvedHead.rest) {
		return patternsOf(resolvedHead.singleNames.map(parameter => parameter.type));
	}
	if (resolvedHead.julType === 'tuple'
		&& resolvedHead.ElementTypes.length === operandCount) {
		return patternsOf(resolvedHead.ElementTypes);
	}
	return undefined;
}

/** Ein Parameter der Funktion, deren Rumpf gerade geprüft wird, oder eine geöffnete Variable. */
function isFreeParameter(type: CompileTimeType): type is ParameterReference {
	return type.julType === 'parameterReference'
		&& type.depth === undefined
		&& !!type.functionRef;
}

function isSameParameter(first: ParameterReference, second: ParameterReference): boolean {
	return first.depth === second.depth
		&& first.functionRef === second.functionRef
		&& first.index === second.index;
}

/** Ersetzt jeden eingeschränkten Parameter durch seine Verengung um die Einschränkungen. */
function narrowParameters(type: CompileTimeType, constraints: readonly ParameterConstraint[]): CompileTimeType {
	if (!constraints.length) {
		return type;
	}
	return renameParameterReferences(
		type,
		summary => summary.free,
		reference => {
			const constraint = constraints.find(candidate => isSameParameter(candidate.parameter, reference));
			return constraint && createNormalizedIntersectionType([constraint.parameter, ...constraint.types]);
		});
}

//#endregion Offene Quelle gegen offenes Ziel

/**
 * Antwort auf eine Frage, die der Checker nicht immer entscheiden kann. Bewusst kein `boolean | undefined`:
 * Dort hieße `!x` „nein oder unbekannt“. Ein String muss mit dem Wert verglichen werden, den man meint.
 */
export type Ternary = 'yes' | 'no' | 'unknown';

export type TypeAssignability =
	| {
		assignable: 'no';
		error: TypeError;
	}
	| {
		assignable: 'yes' | 'unknown';
	}

function checkAssignabilityAtDepth(
	sourceType: CompileTimeType,
	targetType: CompileTimeType,
): TypeAssignability {
	checkerStats.assignabilityChecks++;
	// Ein schon gemeldeter Fehler soll nicht noch einmal gemeldet werden, auch nicht als unknown.
	if (targetType.julType === 'invalid'
		|| sourceType.julType === 'invalid') {
		return { assignable: 'yes' };
	}
	if (targetType.julType === 'any') {
		return { assignable: 'yes' };
	}
	if (sourceType.julType === 'any') {
		// Any ist unbekannt, nicht bewiesen. Ein schon gemeldeter Fehler ist Invalid und oben entschieden.
		return { assignable: 'unknown' };
	}
	if (sourceType === targetType) {
		return { assignable: 'yes' };
	}
	// Die leere Menge liegt in jedem Typ. Ein unmöglicher Typ soll dort gemeldet werden, wo er
	// entsteht, nicht an jeder Verwendung.
	if (sourceType.julType === 'never') {
		return { assignable: 'yes' };
	}
	// Der Alias ist reine Beschriftung: zugewiesen wird gegen den Typ dahinter, in beide Richtungen.
	// Liegt das Paar bereits auf dem Stack, gilt es als zuweisbar - bei rekursiven Typen ist das
	// die einzige Annahme, unter der der Vergleich überhaupt endet (TypeScripts "maybe stack").
	if (sourceType.julType === 'alias'
		|| targetType.julType === 'alias') {
		// Mit einer Anwendung (Tree(T)) beteiligt ist jede Seite bei jeder Auflösung ein neues Objekt,
		// auch die Union oder das Dictionary neben ihr: dann nur strukturell wiederzuerkennen. Sonst
		// genügt die Identität, das hält die vielen gewöhnlichen Alias-Vergleiche billig.
		const involvesApplication = isAliasApplication(sourceType) || isAliasApplication(targetType);
		if (aliasComparisonsInProgress.assumes(pair =>
			involvesApplication
				? typeEquals(pair.args, sourceType) && typeEquals(pair.target, targetType)
				: pair.args === sourceType && pair.target === targetType)) {
			// Koinduktiv: Findet der Vergleich sonst nirgends ein Nein, ist es eine Teilmenge. Das gilt,
			// weil ein Typ sich nur über ein Feld, eine Liste, ein Tuple, einen Stream oder eine
			// Funktion selbst enthalten darf (Circular type definition), nie direkt über Or oder And.
			return { assignable: 'yes' };
		}
		if (isSameAliasApplication(sourceType, targetType)) {
			return { assignable: 'yes' };
		}
		if (aliasComparisonsInProgress.isEmpty) {
			assignabilityExpansions.refill();
		}
		if (isAliasApplication(sourceType) || isAliasApplication(targetType)) {
			// Siehe maxAliasApplicationExpansions: im Zweifel zuweisbar, wie beim Stapel.
			if (assignabilityExpansions.isExhausted()) {
				return { assignable: 'unknown' };
			}
			assignabilityExpansions.take();
		}
		aliasComparisonsInProgress.push({ args: sourceType, target: targetType });
		try {
			return checkAssignability(
				sourceType.julType === 'alias' ? dereferenceAlias(sourceType) : sourceType,
				targetType.julType === 'alias' ? dereferenceAlias(targetType) : targetType);
		}
		finally {
			aliasComparisonsInProgress.pop();
		}
	}
	// Ein offener Typ als Ziel steht für das Argument eines beliebigen Aufrufers, nicht für seine
	// Schranke: Der Rumpf muss für jeden Aufruf stimmen. Hinein passt sicher derselbe offene Typ und
	// sicher nicht ein Typ ohne Platzhalter, denn der trifft nicht jedes Argument (5 gegen TypeOf(x)
	// mit x = 3). Ein Zugriff passt als Element seiner Kollektion (xs/1 gegen TypeOf(xs)/ElementType).
	// Dazwischen fehlt eine Rechenregel, etwa für TypeOf(xs)/ElementType gegen TypeOf(xs)/1:
	// unbekannt. Die Quelle dafür aufzulösen hieße, ihre Schranke mit dem offenen Ziel zu vergleichen,
	// und das sagt nichts. Nur And und Or werden weiter zerlegt, jeder Teil trifft dann selbst hierauf.
	if (isRigidType(targetType)) {
		if (typeEquals(sourceType, targetType)) {
			return { assignable: 'yes' };
		}
		if (targetType.julType === 'conditional') {
			const conditionalAssignability = checkAssignabilityToConditional(sourceType, targetType, { hits: [], misses: [] });
			return conditionalAssignability.assignable === 'no'
				? getDefaultTypeError(sourceType, targetType)
				: conditionalAssignability;
		}
		if (sourceType.julType === 'parameterReference') {
			const parameterAssignability = isParameterAssignable(sourceType, targetType);
			return parameterAssignability.assignable === 'no'
				? getDefaultTypeError(sourceType, targetType)
				: parameterAssignability;
		}
		if (sourceType.julType === 'access') {
			return isAccessAssignable(sourceType, targetType);
		}
		// Eine Aneinanderreihung wächst mit jedem ihrer Teile: Passt jeder in den an seiner Stelle, passt das Ganze.
		if (sourceType.julType === 'concat'
			&& targetType.julType === 'concat'
			&& sourceType.Sources.length === targetType.Sources.length
			&& sourceType.Sources.every((source, index) =>
				checkAssignability(source, targetType.Sources[index]!).assignable === 'yes')) {
			return { assignable: 'yes' };
		}
		if (!containsPlaceholder(sourceType)) {
			return getDefaultTypeError(sourceType, targetType);
		}
		if (sourceType.julType !== 'and'
			&& sourceType.julType !== 'or') {
			return { assignable: 'unknown' };
		}
	}
	// Ganze Zahlen zwischen zwei Grenzen passen genau dann, wenn beide Grenzen im target liegen.
	// Die Zerlegung unten geht über Or(T B) und verlangt dort einen einzelnen passenden Choice, das
	// scheitert schon an And(Integer Not(GreaterInteger(2))) gegen Not(GreaterInteger(3)).
	// Passt es nicht, liefert die Zerlegung die genauere Meldung, etwa gegen welchen Teil des targets.
	const fitsRange = integerRangeFits(sourceType, targetType);
	if (fitsRange === 'yes') {
		return { assignable: 'yes' };
	}
	if (fitsRange === 'no') {
		const structureAssignability = checkAssignabilityByStructure(sourceType, targetType);
		return structureAssignability.assignable === 'no'
			? structureAssignability
			: getDefaultTypeError(sourceType, targetType);
	}
	if (floatSetFits(sourceType, targetType) === 'yes'
		|| fitsLengthLimit(sourceType, targetType)) {
		return { assignable: 'yes' };
	}
	const structureAssignability = checkAssignabilityByStructure(sourceType, targetType);
	return structureAssignability.assignable !== 'yes'
		&& integerPartsFit(sourceType, targetType)
		? { assignable: 'yes' }
		: structureAssignability;
}

/**
 * Passen ganze Zahlen auf ein Or, das nur einen Teil von ihnen über Float beschreibt? LessInteger(-1) liegt in
 * Or(Not(LessFloat(1f)) LessFloat(0f)), aber in keinem Choice allein: Die Zahlen im sicheren Bereich sind Floats und
 * liegen im zweiten, die darunter im ersten. Deshalb wird jeder der beiden Teile für sich geprüft, und zwar gegen die
 * einzelnen Choices: Gegen das ganze Or zerlegte sich And(Integer Not(Float)) über sein Integer endlos weiter.
 * false heißt nur, dass diese Zerlegung es nicht zeigt.
 */
function integerPartsFit(sourceType: CompileTimeType, targetType: ResolvedType): boolean {
	// Die Quelle zuerst: Das Or kann viele Choices haben, und meist ist die Quelle keine ganze Zahl.
	if (!isUnionType(targetType)
		|| !isIntegerSet(sourceType)
		|| !targetType.ChoiceTypes.some(mentionsFloat)) {
		return false;
	}
	const floatPart = createNormalizedIntersectionType([sourceType, builtinFloat]);
	const otherPart = createNormalizedIntersectionType([sourceType, createCompileTimeComplementType(builtinFloat)]);
	// Liegt schon die ganze Quelle auf einer Seite, gibt es nichts zu zerlegen.
	if (floatPart.julType === 'never'
		|| otherPart.julType === 'never') {
		return false;
	}
	return [floatPart, otherPart].every(part =>
		targetType.ChoiceTypes.some(choice => checkAssignability(part, choice).assignable === 'yes'));
}

/** Ist jeder Wert des Typs eine ganze Zahl? */
function isIntegerSet(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	return type.julType === 'and'
		? type.ChoiceTypes.some(isIntegerSet)
		: getTypeFamily(type) === 'integer';
}

/** Ist der Typ ein Bereich von Floats oder schließt er einen aus? */
function mentionsFloat(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	return isComplementType(type)
		? getExcludedTypes(type).some(mentionsFloat)
		: type.julType === 'and'
			? type.ChoiceTypes.some(mentionsFloat)
			: getTypeFamily(type) === 'float';
}

/**
 * Liegen die ganzen Zahlen des Werts sicher im target?
 * Unbekannt, wenn einer der beiden Typen sich nicht als Integer-Bereich lesen lässt.
 */
function integerRangeFits(sourceType: CompileTimeType, targetType: CompileTimeType): Ternary {
	const sourceRange = getIntegerRange(sourceType);
	if (!sourceRange) {
		// Der Wert einer Grenze steht nicht fest (GreaterInteger(n)). Die Hülle enthält dann mehr Zahlen als
		// die Quelle: Liegt sie im target, liegt die Quelle darin, sonst ist nichts entschieden.
		if (!hasOpenIntegerBound(sourceType)) {
			return 'unknown';
		}
		const hullTarget = getIntegerRange(targetType);
		return hullTarget && liesInIntegerRange(getIntegerHull(sourceType, undefined), hullTarget)
			? 'yes'
			: 'unknown';
	}
	if (!sourceRange.isInteger) {
		return 'unknown';
	}
	const targetRange = getIntegerRange(targetType) ?? getIntegerRangeOfIntegerChoices(targetType);
	return targetRange
		? toTernary(liesInIntegerRange(sourceRange, targetRange))
		: 'unknown';
}

/** Enthält der Typ nur ganze Zahlen, begrenzt durch einen Wert, der nicht feststeht? */
function hasOpenIntegerBound(type: CompileTimeType): boolean {
	const resolved = resolveAlias(type);
	switch (resolved.julType) {
		case 'bound':
			return resolved.Family === 'integer'
				&& getExactBoundValue(resolved.Value).julType !== 'integerLiteral';
		case 'and':
			return resolved.ChoiceTypes.some(hasOpenIntegerBound);
		default:
			return false;
	}
}

function liesInIntegerRange({ min, max }: IntegerHull, target: IntegerHull): boolean {
	const isEmpty = min !== undefined
		&& max !== undefined
		&& min > max;
	const fitsMin = target.min === undefined
		|| (min !== undefined && min >= target.min);
	const fitsMax = target.max === undefined
		|| (max !== undefined && max <= target.max);
	return isEmpty || (fitsMin && fitsMax);
}

function checkAssignabilityByStructure(
	sourceType: Exclude<ResolvedType, { julType: 'any' | 'invalid'; }>,
	targetType: Exclude<ResolvedType, { julType: 'any' | 'invalid'; }>,
): TypeAssignability {
	// Ein Platzhalter als Quelle gegen eine offene Union: zuerst roh gegen jeden Zweig, denn x liegt in
	// Or(TypeOf(x) Integer), seine Schranke Text nicht. Passt kein Zweig allein, können
	// ihn mehrere zusammen abdecken: Mit der Schranke Or(A B) ist x die Vereinigung aus And(A x) und
	// And(B x), und jeder Teil darf in einem anderen Zweig liegen. Sonst entscheidet die Schranke gegen
	// die ganze Union. Gegen eine feste Union prüft die Schranke dieselben Zweige ohnehin.
	if (targetType.julType === 'or'
		&& containsPlaceholder(targetType)
		&& (sourceType.julType === 'parameterReference' || isOperationType(sourceType))) {
		const liesInOneChoice = (type: CompileTimeType) => targetType.ChoiceTypes.some(choiceType =>
			checkAssignability(type, choiceType).assignable === 'yes');
		if (liesInOneChoice(sourceType)) {
			return { assignable: 'yes' };
		}
		const bound = resolveAlias(upperBoundOf(sourceType));
		if (bound.julType === 'or'
			&& bound.ChoiceTypes.every(choiceType =>
				liesInOneChoice(createNormalizedIntersectionType([choiceType, sourceType])))) {
			return { assignable: 'yes' };
		}
		if (sourceType.julType === 'access') {
			return isAccessAssignable(sourceType, targetType);
		}
	}
	// Ebenso gegen ein offenes Not: x liegt in Not(And(Not(TypeOf(x)) Integer)), seine Schranke Integer nicht.
	if (targetType.julType === 'not'
		&& containsPlaceholder(targetType)
		&& (sourceType.julType === 'parameterReference' || isOperationType(sourceType))
		&& typesOverlap(sourceType, targetType.SourceType) === 'no') {
		return { assignable: 'yes' };
	}
	// Eine offene Rechnung als Quelle: beschrieben neu versuchen (describeOperationSource), denn ihre
	// Operanden können seither feststehen, sonst unbekannt. Gegen eine Parameterliste ist Concat
	// dagegen die Argumentkollektion mit Empfänger, siehe checkAssignabilityForParameters.
	if (isOperationType(sourceType)
		&& !(sourceType.julType === 'concat' && targetType.julType === 'parameters')) {
		const described = describeOperationSource(sourceType);
		if (described !== sourceType) {
			return checkAssignability(described, targetType);
		}
		return { assignable: 'unknown' };
	}
	switch (sourceType.julType) {
		case 'and': {
			// Gegen Not(B) können erst alle Choices zusammen B ausschließen: Zwischen 0 und 1 liegt keine
			// ganze Zahl, größer als 0 oder kleiner als 1 allein sagt das nicht. Vor der Zerlegung unten, sie
			// verlangt für die Teile eines Or in B je einen passenden Choice.
			if (targetType.julType === 'not'
				&& typesOverlap(sourceType, targetType.SourceType) === 'no') {
				return { assignable: 'yes' };
			}
			if (targetType.julType === 'and') {
				// Erst das target zerlegen, das ist exakt: der Wert muss zu jedem target Choice
				// passen. Sonst müsste ein einzelner args Choice für das ganze target reichen,
				// was z.B. And(Integer Or(1 §a§)) gegen And(Integer Not(0)) fälschlich ablehnt.
				break;
			}
			// Ein Not-Choice sagt als Quelle nichts Verlässliches (siehe case 'not'), passt also
			// fast immer und darf deshalb nicht als "passender Choice" zählen. Stattdessen exakt:
			// And(A Not(B)) liegt in T genau dann, wenn A in Or(T B) liegt.
			const complementChoices = sourceType.ChoiceTypes.filter(choiceType =>
				isComplementType(resolveAlias(choiceType)));
			if (complementChoices.length
				&& complementChoices.length < sourceType.ChoiceTypes.length) {
				// Passt der Wert als Ganzes in einen Choice eines Or-target, ist er zugewiesen. Das
				// verbreiterte target sieht das nicht: And(Integer Not(0)) gegen
				// Or(And(Integer Not(0)) Fraction) verlangte Integer in Or(And(Integer Not(0)) Fraction 0),
				// und dort deckt kein einzelner Choice ganz Integer ab.
				if (targetType.julType === 'or'
					&& targetType.ChoiceTypes.some(choiceType =>
						checkAssignability(sourceType, choiceType).assignable === 'yes')) {
					return { assignable: 'yes' };
				}
				const otherChoices = sourceType.ChoiceTypes.filter(choiceType =>
					!complementChoices.includes(choiceType));
				const excludedTypes = complementChoices.flatMap(choiceType =>
					getExcludedTypes(resolveAlias(choiceType) as CompileTimeComplementType));
				const widenedTarget = createNormalizedUnionType([targetType, ...excludedTypes]);
				const remainingType = otherChoices.length === 1
					? otherChoices[0]!
					: createCompileTimeIntersectionType(otherChoices);
				// Ein ausgeschlossenes Prädikat enthält sicher seine untere Schranke. Liegt A schon in
				// Or(T Untergrenze), liegt es erst recht in Or(T Prädikat): Not(check) mit
				// check = GreaterInteger(1) lässt höchstens 1 übrig. Scheitert das, beweist es nichts.
				if (excludedTypes.some(excluded => resolveAlias(excluded).julType === 'predicate')) {
					const lowerWidenedTarget = createNormalizedUnionType([
						targetType,
						...excludedTypes.map(excluded => {
							const excludedType = resolveAlias(excluded);
							return excludedType.julType === 'predicate'
								? excludedType.LowerBound
								: excludedType;
						}),
					]);
					if (checkAssignability(remainingType, lowerWidenedTarget).assignable === 'yes') {
						return { assignable: 'yes' };
					}
				}
				const remainingAssignability = checkAssignability(remainingType, widenedTarget);
				if (remainingAssignability.assignable === 'yes') {
					return remainingAssignability;
				}
				// Ist A ein Parameter mit einer Union als Schranke, verteilt erst die eingesetzte Schranke das Not auf ihre
				// Teile: And(x Not(0)) mit x: Or(Integer Text) wird zu Or(And(Integer Not(0)) Text), und jeder Teil darf in
				// einem anderen Choice liegen. Ein Nein der Schranke bewiese gegen ein offenes Ziel nichts.
				const boundType = upperBoundOf(sourceType);
				if (boundType !== sourceType
					&& checkAssignability(boundType, targetType).assignable === 'yes') {
					return { assignable: 'yes' };
				}
				if (remainingAssignability.assignable === 'no') {
					return getDefaultTypeError(sourceType, targetType);
				}
				// Liegt das target ganz im Ausgeschlossenen, passt kein Wert hinein, auch wenn A
				// unbekannt ist: And(Any Not(Integer)) gegen Integer.
				if (remainingAssignability.assignable === 'unknown') {
					if (subtypeRelation(targetType, createNormalizedUnionType(excludedTypes)) === 'yes') {
						return getDefaultTypeError(sourceType, targetType);
					}
				}
				return remainingAssignability;
			}
			// Es genügt, wenn ein args Choice zum target passt, denn der Wert erfüllt alle.
			const choiceAssignabilities = sourceType.ChoiceTypes.map(choiceType =>
				checkAssignability(choiceType, targetType));
			if (choiceAssignabilities.some(choiceAssignability => choiceAssignability.assignable === 'yes')) {
				return { assignable: 'yes' };
			}
			const subErrors = choiceAssignabilities.map(choiceAssignability =>
				choiceAssignability.assignable === 'no' ? choiceAssignability.error : undefined);
			// Kein einzelner choice reicht. Die Schnittmenge kann trotzdem passen, sichtbar
			// wird das aber erst nach dem Auflösen: And(value Not(Empty)) mit
			// value: Or([] Integer) ist Integer, kein einzelner choice sagt das.
			const dereferencedArgumentsType = upperBoundOf(sourceType);
			if (dereferencedArgumentsType !== sourceType) {
				const dereferencedAssignability = checkAssignability(dereferencedArgumentsType, targetType);
				// Ist ein choice unbekannt, beweist nur ein Ja der Schranken etwas. Gegen ein Or ebenso: Die
				// Schranken haben die Platzhalter verloren, ein Zweig des Or kann den Schnitt selbst nennen
				// (And(x Integer) in Or(Text And(x Integer))), unten wird das target zerlegt.
				if (dereferencedAssignability.assignable === 'yes'
					|| (subErrors.every(isDefined) && targetType.julType !== 'or')) {
					return dereferencedAssignability;
				}
				// Ein Platzhalter kann seine ganze Schranke sein: Ein Aufrufer kann ein Argument übergeben,
				// das sie ausschöpft (eine Funktion, die genau die Schranke liefert). Passt der Schnitt mit
				// den Schranken nachweislich nicht in ein festes Ziel und hat er einen Wert, passt er für
				// diesen Aufrufer nicht. Gegen ein offenes Ziel gilt das nicht, dessen Platzhalter wählt
				// derselbe Aufrufer mit.
				if (dereferencedAssignability.assignable === 'no'
					&& dereferencedArgumentsType.julType !== 'never'
					&& !containsPlaceholder(targetType)) {
					return dereferencedAssignability;
				}
			}
			if (subErrors.every(isDefined)) {
				// Bleibt auch nach dem Auflösen nichts übrig: das target selbst kann sich noch
				// zerlegen lassen (z.B. Or): And(Integer Not(0)) passt als GANZES zu
				// Or([] And(Integer Not(0))), obwohl weder Integer noch Not(0) allein passt.
				if (targetType.julType === 'or') {
					break;
				}
				// Choices, die sich zum selben Typ auflösen, liefern dieselbe Meldung. Sonst scheitert nicht ein
				// einzelner Teil, sondern der Schnitt.
				return {
					assignable: 'no',
					// TODO error struktur überdenken
					error: new TypeError(() => {
						const messages = new Set(subErrors.map(typeErrorToString));
						return messages.size === 1
							? [...messages][0]!
							: getDefaultTypeErrorMessage(sourceType, targetType);
					}),
				};
			}
			// Ein Zweig des Or kann den Schnitt als Ganzes nennen, auch wenn ein Teil allein unbekannt ist.
			return targetType.julType === 'or'
				&& targetType.ChoiceTypes.some(choiceType =>
					checkAssignability(sourceType, choiceType).assignable === 'yes')
				? { assignable: 'yes' }
				: { assignable: 'unknown' };
		}
		case 'lengthOf': {
			// Dieselbe Länge liegt in sich selbst, als PositiveInteger gelesen wäre das nur unbekannt.
			if (targetType.julType === 'lengthOf'
				&& typeEquals(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			// Erst das target zerlegen: Gegen einen Teil davon kann die Länge selbst etwas beweisen
			// (Not(GreaterInteger(length(xs)))), als PositiveInteger gelesen ginge das verloren.
			if (targetType.julType === 'and') {
				break;
			}
			if (targetType.julType === 'or'
				&& targetType.ChoiceTypes.some(choiceType =>
					checkAssignability(sourceType, choiceType).assignable === 'yes')) {
				return { assignable: 'yes' };
			}
			// Source ist nur dann garantiert schon der reine list-Zweig (nie Empty), wenn
			// getLengthFromType sie bereits aufgesplittet hat. Bei einer hier noch unaufgelösten
			// Source (z.B. parameterReference, weil argsType bewusst ungeprüft bleibt, siehe
			// Aufrufer) gilt das nicht automatisch - erst auflösen und ggf. neu aufsplitten,
			// bevor PositiveInteger unterstellt wird.
			const dereferencedSource = upperBoundOf(sourceType.Source);
			if (dereferencedSource !== sourceType.Source) {
				const dereferencedLength = shiftLength(getLengthFromType(dereferencedSource), sourceType.Offset);
				if (!typeEquals(dereferencedLength, sourceType)) {
					return checkAssignability(dereferencedLength, targetType);
				}
			}
			// Eine Länge ist mindestens 1, mit Abstand mindestens 1 + Offset.
			return checkAssignability(
				sourceType.Offset === 0n
					? CompileTimePositiveInteger
					: createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(sourceType.Offset)),
				targetType);
		}
		case 'not': {
			// Not(A) heißt "alles außer A" und liegt genau dann in T, wenn T alles außer A abdeckt.
			// Gegen ein Not als target: Not(A) liegt in Not(B), wenn B in A liegt. Not(GreaterInteger(3))
			// passt also nicht zu Not(GreaterInteger(2)), denn 3 wäre ausgeschlossen.
			switch (targetType.julType) {
				case 'not': {
					const sourceAssignability = checkAssignability(targetType.SourceType, sourceType.SourceType);
					return sourceAssignability.assignable === 'no'
						? getDefaultTypeError(sourceType, targetType)
						: sourceAssignability;
				}
				// Zerlegen: ein Choice wie Not(B) mit B in A kann das Ganze abdecken.
				case 'and':
				case 'or':
				case 'predicate':
					break;
				default:
					// Steht das target noch nicht fest, ist nichts entschieden. Jedes andere target
					// lässt Werte außerhalb von A aus, etwa Text bei Not(0) gegen Integer.
					return awaitsCallSite(targetType)
						? { assignable: 'unknown' }
						: getDefaultTypeError(sourceType, targetType);
			}
			break;
		}
		case 'or': {
			// alle args Choices müssen zum target passen
			const choiceAssignabilities = sourceType.ChoiceTypes.map(choiceType =>
				checkAssignability(choiceType, targetType));
			return joinTypeAssignabilities(choiceAssignabilities, true);
		}
		case 'parameterReference':
			return isParameterAssignable(sourceType, targetType);
		case 'predicate':
			switch (targetType.julType) {
				// Diese Ziele werden erst zerlegt, damit ein gleiches Prädikat darin gefunden wird.
				case 'and':
				case 'not':
				case 'or':
				case 'predicate':
					break;
				// Ein Wert, der das Prädikat erfüllt, liegt in der Obermenge.
				default:
					return checkAssignability(sourceType.UpperBound, targetType);
			}
			break;
		case 'keyOf':
			switch (targetType.julType) {
				// Erst zerlegen, damit dieselben Schlüssel darin gefunden werden.
				case 'and':
				case 'not':
				case 'predicate':
					break;
				// Ebenso, aber feste Namen können sich auf mehrere Choices verteilen.
				case 'or':
					if (getPossibleKeys(sourceType.Source) !== builtinText
						&& checkPossibleKeys(sourceType, targetType).assignable === 'yes') {
						return { assignable: 'yes' };
					}
					break;
				case 'keyOf':
					if (hasSameKeys(sourceType, targetType)) {
						return { assignable: 'yes' };
					}
					if (awaitsCallSite(sourceType)
						|| awaitsCallSite(targetType)) {
						return { assignable: 'unknown' };
					}
					return checkPossibleKeys(sourceType, targetType);
				default:
					return checkPossibleKeys(sourceType, targetType);
			}
			break;
		default:
			break;
	}
	// Eine offene Rechnung als Ziel steht noch nicht fest, nichts ist entschieden.
	if (isOperationType(targetType)) {
		return { assignable: 'unknown' };
	}
	// TODO generic types (customType, union/intersection, ...?)
	switch (targetType.julType) {
		case 'and': {
			// das arg muss zu allen target Choices passen
			const choiceAssignabilities = targetType.ChoiceTypes.map(choiceType =>
				checkAssignability(sourceType, choiceType));
			return joinTypeAssignabilities(choiceAssignabilities, true);
		}
		case 'blob':
			break;
		case 'boolean':
			switch (sourceType.julType) {
				case 'boolean':
					return { assignable: 'yes' };
				case 'booleanLiteral':
					return { assignable: 'yes' };
				default:
					break;
			}
			break;
		case 'booleanLiteral':
			if (typeEquals(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			break;
		case 'date':
			break;
		case 'dictionary': {
			const elementType = targetType.ElementType;
			switch (sourceType.julType) {
				case 'dictionary': {
					const subError = checkAssignability(sourceType.ElementType, elementType);
					return subError;
				}
				case 'dictionaryLiteral': {
					// TODO the field x is missing error?
					const fieldAssignabilities = map(
						sourceType.FieldTypes,
						(fieldType, fieldName) => checkAssignabilityForField(fieldName, elementType, fieldType),
					);
					return joinTypeAssignabilities(fieldAssignabilities, true);
				}
				default:
					// TODO type specific error?
					break;
			}
			break;
		}
		case 'dictionaryLiteral': {
			const fieldsAssignability = checkAssignabilityForDictionaryLiteral(sourceType, targetType.Fields, targetType.complete);
			if (!fieldsAssignability) {
				// Standardfehler
				break;
			}
			if (fieldsAssignability.assignable !== 'no') {
				return fieldsAssignability;
			}
			const error = fieldsAssignability.error;
			// targetType mit depth=1, damit z.B. GameBoard als kurzer Alias erscheint statt
			// voll ausgeschrieben (typeToString zeigt Aliase nur ab depth>0). sourceType
			// dagegen mit suppressAlias=true: sein aliasName ist der Name der Definition, die
			// den Wert hält (z.B. "newGameState"), kein Typname - der würde hier fälschlich
			// als Typ erscheinen, auch bei verschachtelten Feldern (Fund newBoard, s.o.).
			// Würde diese Kopfzeile selbst mehrzeilig rendern (z.B. weil ein Feld einen
			// größeren verschachtelten Typ enthält), trägt sie neben der folgenden
			// "Invalid value for field"-Kette nichts bei und lenkt vom eigentlichen Fehler ab
			// (Fund im echten yugioh-Fehlerbild, Session 2026-09-10) - dann fällt sie ganz weg.
			// Entscheidung anhand des tatsächlich gerenderten Textes, bevor er mit dem Detail
			// verklebt wird, statt den fertigen String später wieder aufzutrennen.
			return {
				assignable: 'no',
				error: new TypeError(() => {
					const header = `Can not assign ${typeToString(sourceType, 0, 0, true)} to ${typeToString(targetType, 0, 1)}.`;
					if (header.includes('\n')) {
						return error.getMessage();
					}
					return `${header}\n${indentLines(error.getMessage())}`;
				}),
			};
		}
		case 'empty':
			if (sourceType.julType === 'empty') {
				return { assignable: 'yes' };
			}
			break;
		case 'error':
			break;
		case 'regex':
			if (sourceType.julType === 'regex') {
				return isRegexAssignable(sourceType, targetType);
			}
			break;
		case 'float':
			switch (sourceType.julType) {
				case 'float':
					return { assignable: 'yes' };
				case 'floatLiteral':
					return { assignable: 'yes' };
				case 'bound':
					if (sourceType.Family === 'float') {
						return { assignable: 'yes' };
					}
					break;
				default:
					break;
			}
			break;
		case 'floatLiteral':
			if (typeEquals(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			break;
		case 'fraction':
			switch (sourceType.julType) {
				case 'fraction':
				case 'decimal':
				case 'fractionLiteral':
					return { assignable: 'yes' };
				default:
					break;
			}
			break;
		case 'decimal':
			if (sourceType.julType === 'decimal'
				|| (sourceType.julType === 'fractionLiteral' && isDecimalLiteral(sourceType))) {
				return { assignable: 'yes' };
			}
			break;
		case 'fractionLiteral':
			if (typeEquals(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			break;
		case 'function': {
			// TODO types als function interpretieren?
			if (!isFunctionType(sourceType)) {
				break;
			}
			// Kontravarianz: Funktionstyp-Subtyping dreht die Richtung bei Parametern um.
			// - Parameter: targetType.ParamsType muss Teilmenge von sourceType.ParamsType sein.
			//   Die übergebene Funktion muss also alles annehmen, was die Zielposition ihr
			//   übergibt. Wer weniger fordert, ist überall einsetzbar; wer mehr fordert, bekommt
			//   Werte, die er laut eigener Deklaration ablehnt.
			// - Return-Type: Normale Richtung (Kovarianz).
			//   sourceType.ReturnType muss Teilmenge von targetType.ReturnType sein,
			//   weil der Rückgabewert das erfüllen muss, was die Zielposition erwartet.
			// Beide Signaturen werden mit denselben Variablen geöffnet, eine je Parameter mit dem
			// Parametertyp des Ziels als Schranke. So bleibt erhalten, dass ein Rückgabetyp vom
			// Argument abhängt: (x: Integer) :> TypeOf(x) passt auf (x: Integer) :> Integer, aber
			// nicht umgekehrt.
			const needsOpening = hasOwnReferences(targetType) || hasOwnReferences(sourceType);
			const identity = needsOpening ? getOpeningIdentity(targetType) : undefined;
			const paramsAssignability = checkAssignability(
				identity ? identity.params.ParamsType : targetType.ParamsType,
				identity ? openWithIdentity(sourceType.ParamsType, identity) : sourceType.ParamsType);
			if (paramsAssignability.assignable === 'no') {
				return paramsAssignability;
			}
			const returnAssignability = identity
				? checkAssignability(
					openWithIdentity(sourceType.ReturnType, identity),
					openWithIdentity(targetType.ReturnType, identity))
				: checkAssignability(sourceType.ReturnType, targetType.ReturnType);
			if (returnAssignability.assignable === 'no') {
				// Ohne Beschriftung liesse sich nicht erkennen, dass die Meldung den Rückgabewert
				// betrifft, statt z.B. einen weiteren Parameter (siehe getParameterError).
				return {
					assignable: 'no',
					error: new TypeError(() =>
						`Invalid return value\n${indentLines(typeErrorToString(returnAssignability.error))}`),
				};
			}
			// -> sagt zu, dass der Aufruf rein ist. :> und ~> sagen nichts zu und nehmen jede Funktion.
			if (targetType.purity === 'pure'
				&& !isProvenPure(sourceType, targetType.ParamsType)) {
				return {
					assignable: 'no',
					error: new TypeError(() =>
						`Can not assign ${typeToString(sourceType, 0, 0, true)} to ${typeToString(targetType, 0, 1)}.\n${indentLines('The function is not proven to be pure.')}`),
				};
			}
			if (paramsAssignability.assignable === 'unknown'
				|| returnAssignability.assignable === 'unknown') {
				return { assignable: 'unknown' };
			}
			return { assignable: 'yes' };
		}
		// Grenzen mit bekanntem Wert haben integerRangeFits und floatSetFits schon entschieden.
		case 'bound': {
			const boundValue = targetType.Value;
			const literalFamily = targetType.Family === 'integer' ? 'integerLiteral' : 'floatLiteral';
			if (boundValue.julType !== literalFamily) {
				// Der Wert der Grenze steht nicht fest (GreaterInteger(add(a 1)): im Typ steht dafür sein
				// Typ oder ein Platzhalter). Ob eine Zahl der Familie darin liegt, ist nicht entscheidbar.
				// Eine Zahl einer anderen Familie oder ein Nicht-Zahl-Typ ist dagegen sicher nicht
				// zuweisbar.
				const isNumberOfFamily = targetType.Family === 'integer'
					? getIntegerRange(sourceType)?.isInteger
					: sourceType.julType === 'float'
					|| sourceType.julType === 'floatLiteral'
					|| (sourceType.julType === 'bound' && sourceType.Family === 'float');
				if (isNumberOfFamily) {
					return { assignable: 'unknown' };
				}
				break;
			}
			break;
		}
		case 'integer':
			switch (sourceType.julType) {
				case 'integer':
					return { assignable: 'yes' };
				case 'integerLiteral':
					return { assignable: 'yes' };
				case 'bound':
					if (sourceType.Family === 'integer') {
						return { assignable: 'yes' };
					}
					break;
				default:
					break;
			}
			break;
		case 'integerLiteral':
			if (typeEquals(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			break;
		case 'list': {
			const targetElementType = targetType.ElementType;
			// Eine Länge im Ziel verlangt denselben Wert: Eine andere Liste (oder ein Tupel) hat
			// nicht nachweislich diese Länge.
			if (targetType.Length !== undefined
				&& (sourceType.julType !== 'list'
					|| sourceType.Length !== targetType.Length)) {
				return getDefaultTypeError(sourceType, targetType);
			}
			switch (sourceType.julType) {
				case 'list': {
					const elementAssignability = checkAssignability(sourceType.ElementType, targetElementType);
					if (elementAssignability.assignable === 'no') {
						// Ohne Hülle stand der Element-Fehler roh neben anderen Or-Choice-Fehlern,
						// ohne erkennbaren Bezug zur umschliessenden Liste (Fund im echten
						// yugioh-Fehlerbild, Session 2026-09-10) - analog zum dictionaryLiteral-Fall.
						return {
							assignable: 'no',
							error: new TypeError(() =>
								`Can not assign ${typeToString(sourceType, 0, 0, true)} to ${typeToString(targetType, 0, 1)}.\n${indentLines(elementAssignability.error.getMessage())}`),
						};
					}
					return elementAssignability;
				}
				case 'tuple': {
					const elementAssignabilities = sourceType.ElementTypes.map(valueElement =>
						checkAssignability(valueElement, targetElementType));
					return joinTypeAssignabilities(elementAssignabilities);
				}
				default:
					break;
			}
			break;
		}
		case 'never':
			break;
		case 'not': {
			// Der Wert darf den SourceType nicht überlappen. Zuweisbarkeit genügt hier nicht:
			// Integer ist keine Teilmenge von 0, enthält 0 aber und ist damit unzulässig.
			const overlaps = typesOverlap(sourceType, targetType.SourceType);
			if (overlaps === 'yes') {
				return getDefaultTypeError(sourceType, targetType);
			}
			return { assignable: overlaps === 'no' ? 'yes' : 'unknown' };
		}
		case 'or': {
			// das arg muss zu mindestens einem target Choice passen
			const choiceAssignabilities = targetType.ChoiceTypes.map(choiceType =>
				checkAssignability(sourceType, choiceType));
			if (choiceAssignabilities.some(choiceAssignability => choiceAssignability.assignable === 'yes')) {
				return { assignable: 'yes' };
			}
			const subErrors = choiceAssignabilities.map(choiceAssignability =>
				choiceAssignability.assignable === 'no' ? choiceAssignability.error : undefined);
			if (subErrors.every(isDefined)) {
				if (sourceType.julType === 'boolean') {
					// Boolean passt zu keinem einzelnen Choice, kann aber trotzdem vollständig
					// abgedeckt sein, wenn die Choices zusammen sowohl true als auch false
					// treffen (z.B. Or(true false)) - Boolean hat nur diese zwei bewohnten
					// Werte. Bewusst nur hier und nicht generell für 'boolean' als
					// sourceType, damit der sehr viel häufigere Fall Boolean-gegen-Boolean/
					// Any keinen zusätzlichen Aufwand bekommt.
					const asLiteralUnion = createCompileTimeUnionType([
						createBooleanLiteral(true),
						createBooleanLiteral(false),
					]);
					return checkAssignability(asLiteralUnion, targetType);
				}
				// Best-Match statt Alle-Choices-Dump (TS/Flow-Vorbild, Fund im echten
				// yugioh-Fehlerbild, Session 2026-09-10): nur den strukturell nächsten Choice
				// (gleicher julType wie der Wert) vertiefen, statt jeden fehlgeschlagenen
				// Choice einzeln zu zeigen - sonst stehen triviale Fehler ("List ist kein
				// Empty") gleichberechtigt neben dem eigentlich relevanten. Der volle
				// Or-Zieltyp bleibt im Kopf sichtbar, damit die anderen Choices nicht aus der
				// Meldung verschwinden. Fallback (kein eindeutiger Kandidat): wie bisher alle
				// Choice-Fehler einzeln zeigen.
				const closestIndexes = targetType.ChoiceTypes
					.map((choiceType, index) => choiceType.julType === sourceType.julType ? index : -1)
					.filter(index => index !== -1);
				if (closestIndexes.length === 1) {
					const closestError = subErrors[closestIndexes[0]!]!;
					return {
						assignable: 'no',
						error: new TypeError(() =>
							`Can not assign ${typeToString(sourceType, 0, 0, true)} to ${typeToString(targetType, 0, 1)}.\n${indentLines(typeErrorToString(closestError))}`),
					};
				}
				return {
					assignable: 'no',
					// TODO error struktur überdenken
					error: new TypeError(() => subErrors.map(typeErrorToString).join('\n')),
				};
			}
			return { assignable: 'unknown' };
		}
		case 'parameters':
			return checkAssignabilityForParameters(sourceType, targetType);
		case 'parameterReference': {
			// TODO
			// const dereferenced = dereferenceArgumentType(null as any, targetType);
			// return checkAssignability(valueType, dereferenced ?? builtinAny);
			return { assignable: 'unknown' };
		}
		case 'stream': {
			if (!isStreamType(sourceType)) {
				break;
			}
			// FiniteStream fordert mehr als Stream: ein Stream ohne Zusage passt nicht.
			if (targetType.finite && !sourceType.finite) {
				break;
			}
			return checkAssignability(sourceType.ValueType, targetType.ValueType);
		}
		case 'text':
			switch (sourceType.julType) {
				case 'text':
					return { assignable: 'yes' };
				case 'textLiteral':
					return { assignable: 'yes' };
				default:
					break;
			}
			break;
		case 'textLiteral': {
			if (typeEquals(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			break;
		}
		case 'tuple':
			return checkAssignabilityForTuple(sourceType, targetType);
		case 'type':
			switch (sourceType.julType) {
				case 'boolean':
				case 'booleanLiteral':
				case 'bound':
				case 'empty':
				case 'float':
				case 'floatLiteral':
				case 'fraction':
				case 'decimal':
				case 'fractionLiteral':
				case 'integer':
				case 'integerLiteral':
				case 'text':
				case 'textLiteral':
				case 'type':
				case 'typeOf':
					return { assignable: 'yes' };
				case 'function':
					return checkAssignabilityForPredicateFunction(sourceType);
				// Ein Wert, der das Prädikat erfüllt, ist ein Typ, wenn seine Obermenge aus
				// Typen besteht.
				case 'predicate':
					return checkAssignability(sourceType.UpperBound, targetType);
				case 'tuple': {
					// alle ElementTypes müssen Typen sein
					const elementAssignabilities = sourceType.ElementTypes.map(elementType =>
						checkAssignability(elementType, targetType)).filter(isDefined);
					return joinTypeAssignabilities(elementAssignabilities);
				}
				// TODO check inner types rekursiv
				case 'dictionary':
				case 'dictionaryLiteral':
				case 'list':
					return { assignable: 'unknown' };
				default:
					// TODO type specific error?
					break;
			}
			break;
		// TODO
		case 'typeOf':
			break;
		case 'lengthOf': {
			// Eine noch offene Länge ist eine bestimmte, nur unbekannte Zahl, nicht jede ganze Zahl ab der
			// kleinsten Länge. Hinein passt sicher nur dieselbe Länge (oben bei der Quelle), sicher nicht,
			// was unter der kleinsten Länge liegt oder keine ganze Zahl ist.
			// Entsteht etwa aus length(values) in einem Parametertyp.
			const minimum = getMinimalLength(targetType) + targetType.Offset;
			const overlaps = typesOverlap(sourceType, createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(minimum - 1n)));
			return overlaps === 'no'
				? getDefaultTypeError(sourceType, targetType)
				: { assignable: 'unknown' };
		}
		case 'indexRange':
			// Nur als Schlüssel sinnvoll, nie als Zieltyp einer Zuweisung.
			return { assignable: 'unknown' };
		// Bei einem Dictionary beweist nur dieselbe Herkunft etwas (oben bei der Quelle). Ein beliebiger Text
		// verlangt eine Verengung, etwa mit hasField oder x ? [KeyOf(d)]. Bei Records genügt ein Feldname,
		// den jeder Wert hat.
		case 'keyOf': {
			if (awaitsCallSite(targetType)
				|| getLookupType(resolveAlias(targetType.Source)).julType === 'dictionary') {
				break;
			}
			return withDefaultTypeError(checkAssignability(sourceType, getCertainKeys(targetType.Source)), sourceType, targetType);
		}
		case 'predicate': {
			if (sourceType.julType === 'predicate'
				&& isSamePredicate(sourceType, targetType)) {
				return { assignable: 'yes' };
			}
			const folded = tryFoldPredicate(targetType, sourceType);
			if (folded === 'yes') {
				return { assignable: 'yes' };
			}
			if (folded === 'no') {
				break;
			}
			// Was das Prädikat für einen Wert in der Obermenge liefert, weiß der Checker nicht.
			// Das prüft die Laufzeit.
			if (checkAssignability(sourceType, targetType.UpperBound).assignable === 'no') {
				break;
			}
			return { assignable: 'unknown' };
		}
		default: {
			const assertNever: never = targetType;
			throw new Error(`Unexpected targetType.type: ${(assertNever as CompileTimeType).julType}`);
		}
	}
	return getDefaultTypeError(sourceType, targetType);
}

/** Ein Schlüssel ist einer der möglichen Texte, mehr ist über ihn nicht bekannt. */
function checkPossibleKeys(sourceType: CompileTimeKeyOfType, targetType: CompileTimeType): TypeAssignability {
	return withDefaultTypeError(checkAssignability(getPossibleKeys(sourceType.Source), targetType), sourceType, targetType);
}

/** Das Ergebnis einer Ersatzfrage, ein Fehler darin nennt die ursprünglichen Typen. */
function withDefaultTypeError(
	assignability: TypeAssignability,
	sourceType: CompileTimeType,
	targetType: CompileTimeType,
): TypeAssignability {
	return assignability.assignable === 'no'
		? getDefaultTypeError(sourceType, targetType)
		: assignability;
}

function getDefaultTypeError(sourceType: CompileTimeType, targetType: CompileTimeType): TypeAssignability {
	return {
		assignable: 'no',
		error: new TypeError(() => getDefaultTypeErrorMessage(sourceType, targetType)),
	}
}

function getDefaultTypeErrorMessage(sourceType: CompileTimeType, targetType: CompileTimeType): string {
	return `Can not assign ${typeToString(sourceType, 0, 0)} to ${typeToString(targetType, 0, 0)}.`;
}

/**
 * Taugt ein Wert dieses Typs als Prädikat in einem Typ? undefined, wenn er keine Funktion ist. Regel wie
 * bei checkAssignabilityForPredicateFunction.
 */
export function checkPredicateFunction(rawType: CompileTimeType): TypeAssignability | undefined {
	const bound = resolveAlias(upperBoundOf(rawType));
	return isFunctionType(bound)
		? checkAssignabilityForPredicateFunction(bound)
		: undefined;
}

/**
 * Jede Funktion ist als Typ zulässig, die true liefern kann und rein ist: Identität und Faltung
 * setzen voraus, dass sie für denselben Wert immer dasselbe liefert. Unbekannte Reinheit ist
 * keine Ablehnung, gefaltet wird dann nur nicht.
 */
function checkAssignabilityForPredicateFunction(functionType: CompileTimeFunctionType): TypeAssignability {
	if (functionType.purity === 'impure') {
		return {
			assignable: 'no',
			error: new TypeError('A predicate used as a type must be pure.'),
		};
	}
	if (fitsNoCaller(createBooleanLiteral(true), functionType.ReturnType)) {
		return {
			assignable: 'no',
			error: new TypeError('A predicate used as a type must be able to return true.')
		};
	}
	return { assignable: 'yes' };
}

/**
 * Liefert das Prädikat für diesen konstanten Wert true? Unbekannt, wenn es sich nicht ausrechnen
 * lässt: der Wert ist nicht konstant, die Funktion nicht rein oder nicht faltbar, oder das Budget
 * ist erschöpft. Ausgewertet wird nach derselben Regel wie zur Laufzeit.
 */
function tryFoldPredicate(predicate: CompileTimePredicateType, sourceType: CompileTimeType): Ternary {
	const functionType = predicate.FunctionType;
	if (functionType.purity !== 'pure') {
		return 'unknown';
	}
	const value = typeToConstantValue(sourceType);
	if (!value) {
		return 'unknown';
	}
	// Dasselbe Prädikat wird beim Normalisieren oft gegen dasselbe Literal geprüft, etwa jedes Glied
	// einer Union gegen jedes andere. Ohne Zwischenspeicher verbraucht das das Faltbudget, und
	// spätere Faltungen fallen aus. Unbekannt wird nicht gespeichert: das kann am Budget liegen.
	const valueKey = typeToString(sourceType, 0, 0);
	const cachedResults = predicateFoldCache.get(functionType);
	const cached = cachedResults?.get(valueKey);
	if (cached !== undefined) {
		return toTernary(cached);
	}
	const callable = tryBuildCallable(functionType);
	if (!callable) {
		return 'unknown';
	}
	checkerStats.foldableCall++;
	let result: boolean;
	try {
		result = _isOfType(value.value, callable as Parameters<typeof _isOfType>[1]);
	}
	catch {
		return 'unknown';
	}
	if (cachedResults) {
		cachedResults.set(valueKey, result);
	}
	else {
		predicateFoldCache.set(functionType, new Map([[valueKey, result]]));
	}
	return toTernary(result);
}

/** Ergebnis von tryFoldPredicate je Funktionstyp des Prädikats und konstantem Wert. */
const predicateFoldCache = new WeakMap<CompileTimeFunctionType, Map<string, boolean>>();

function checkAssignabilityForTuple(
	sourceType: CompileTimeType,
	targetType: CompileTimeTupleType,
): TypeAssignability {
	const targetElementTypes = targetType.ElementTypes;
	switch (sourceType.julType) {
		// Ein Tupeltyp ist geschlossen: Er hat genau so viele Elemente, wie er nennt, auch wo ein Element
		// Empty sein darf. Eine List kann jede Länge haben.
		case 'list':
			return {
				assignable: 'no',
				error: new TypeError(`Expected ${targetElementTypes.length} elements, but List can have any length.`)
			};
		case 'tuple':
			if (sourceType.ElementTypes.length !== targetElementTypes.length) {
				return {
					assignable: 'no',
					error: new TypeError(`Expected ${targetElementTypes.length} elements, but got ${sourceType.ElementTypes.length}.`)
				};
			}
			return checkAssignabilityForTupleArgAndTupleTarget(sourceType.ElementTypes, targetElementTypes);
		case 'parameters':
			// Gegenstück zu checkAssignabilityForParameters' case 'tuple': dort darf ein unbenanntes
			// Tuple-Pattern (`[Integer] => ...`) als Argument gegen einen benannten Parametertyp
			// bestehen, hier ist es umgekehrt - ein benannter Parametertyp (z.B. filter's
			// deklarierter predicate-Typ) tritt kontravariant als "sourceType" gegen ein
			// unbenanntes Tuple-Ziel an (z.B. ein als Prädikat übergebenes `[Integer] => true`).
			// TODO sourceType.rest berücksichtigen - kein aktueller Fall deklariert einen
			// Rest-Parameter an dieser Stelle.
			return checkAssignabilityForTupleArgAndTupleTarget(
				sourceType.singleNames.map(param => param.type ?? builtinAny),
				targetElementTypes,
			);
		default:
			return getDefaultTypeError(sourceType, targetType);
	}
}

function checkAssignabilityForTupleArgAndTupleTarget(
	argumentElementTypes: CompileTimeType[],
	targetElementTypes: CompileTimeType[],
): TypeAssignability {
	const elementAssignabilities = targetElementTypes.map((targetElementType, index) => {
		const valueElement = argumentElementTypes[index] ?? builtinEmpty;
		return checkAssignability(valueElement, targetElementType);
	});
	return joinTypeAssignabilities(elementAssignabilities);
}

/**
 * joined assignable :=
 * false, wenn mindestens 1 false
 * undefined, wenn kein false und mindestens 1 undefined
 * true, wenn alle true
 * keepDuplicateMessages: jede Meldung bleibt stehen, auch wenn zwei dieselbe liefern, etwa bei
 * Feldern, deren Name in der Meldung steht.
 */
export function joinTypeAssignabilities(typeAssignabilities: TypeAssignability[], keepDuplicateMessages = false): TypeAssignability {
	const errors = typeAssignabilities.filter(elementAssignability => elementAssignability.assignable === 'no');
	if (errors.length) {
		return {
			assignable: 'no',
			// TODO error struktur überdenken
			error: new TypeError(() => {
				const messages = errors.map(error => typeErrorToString(error.error));
				const uniqueMessages = keepDuplicateMessages ? messages : [...new Set(messages)];
				return uniqueMessages.join('\n');
			}),
		};
	}
	const hasUnkownAssignability = typeAssignabilities.some(typeAssignability => typeAssignability.assignable === 'unknown');
	if (hasUnkownAssignability) {
		return { assignable: 'unknown' };
	}
	else {
		return { assignable: 'yes' };
	}
}

/**
 * Die Felder des Werts gegen die Felder des Ziels. undefined, wenn der Wert kein Dictionary-Literal
 * ist: dann gilt der Standardfehler.
 */
function checkAssignabilityForDictionaryLiteral(
	sourceType: CompileTimeType,
	targetFields: CompileTimeFields,
	targetComplete: boolean,
): TypeAssignability | undefined {
	switch (sourceType.julType) {
		case 'dictionaryLiteral': {
			// Für ein fehlendes Feld gibt es keinen Wert zum Vergleichen - der erwartete Typ
			// steht bereits an der Zieltyp-Deklaration selbst, ihn hier zusätzlich auszuschreiben
			// ist reine Wiederholung (TypeScript/Rust/Elm/GHC tun das ebenfalls nicht). Fehlende
			// Feldnamen werden deshalb gesammelt und zu einer Zeile zusammengefasst, statt je
			// Feld eine eigene "Missing field X, expected Y."-Zeile zu erzeugen.
			const missingFieldNames: string[] = [];
			const mayBeMissingFieldNames: string[] = [];
			const fieldAssignabilities = map(
				targetFields,
				(targetField, fieldName): TypeAssignability => {
					const fieldType = targetField.type;
					const knownField = getOwnLiteralField(sourceType.Fields, fieldName);
					if (knownField === undefined) {
						if (!sourceType.complete) {
							// Unwissen ist keine Ablehnung: taucht das Feld in einem
							// unvollständigen Dictionary nicht auf, ist das kein Beweis, dass
							// es fehlt.
							return { assignable: 'unknown' };
						}
						if (targetField.optional) {
							// b?: X darf fehlen. Ein Pflichtfeld muss dastehen, auch wenn sein Typ Empty zulässt.
							return { assignable: 'yes' };
						}
						missingFieldNames.push(fieldName);
						return { assignable: 'yes' };
					}
					// Ein Feld, das im Wert fehlen darf, passt nicht auf ein Pflichtfeld.
					if (knownField.optional
						&& !targetField.optional) {
						mayBeMissingFieldNames.push(fieldName);
					}
					return checkAssignabilityForField(fieldName, fieldType, knownField.type);
				},
			);
			if (mayBeMissingFieldNames.length) {
				fieldAssignabilities.unshift({
					assignable: 'no',
					error: new TypeError(mayBeMissingFieldNames.length === 1
						? `Field '${mayBeMissingFieldNames[0]}' may be missing.`
						: `Fields may be missing: ${mayBeMissingFieldNames.map(fieldName => `'${fieldName}'`).join(', ')}.`),
				});
			}
			if (missingFieldNames.length) {
				fieldAssignabilities.unshift({
					assignable: 'no',
					error: new TypeError(missingFieldNames.length === 1
						? `Missing field '${missingFieldNames[0]}'.`
						: `Missing fields: ${missingFieldNames.map(fieldName => `'${fieldName}'`).join(', ')}.`),
				});
			}
			// Ein Record-Typ ist geschlossen: ein Feld, das er nicht nennt, passt nicht, auch nicht
			// mit dem Wert Empty. Zur Laufzeit legt `b = []` den Schlüssel an, equal unterscheidet
			// das von einem fehlenden Feld (yugioh Jul-Fund 48). Eine unvollständige Seite nennt nur
			// einen bewiesenen Fakt, dort ist das Zuviel unbekannt.
			if (targetComplete && sourceType.complete) {
				// Ein optionales Feld ohne möglichen Wert kann nur fehlen, es ist also nie zu viel.
				const surplusFieldNames = Object.keys(sourceType.Fields).filter(fieldName => {
					const field = sourceType.Fields[fieldName]!;
					return getOwnLiteralField(targetFields, fieldName) === undefined
						&& !(field.optional && getResolvedUpperBound(field.type).julType === 'never');
				});
				if (surplusFieldNames.length) {
					fieldAssignabilities.unshift({
						assignable: 'no',
						error: new TypeError(surplusFieldNames.length === 1
							? `Unexpected field '${surplusFieldNames[0]}'.`
							: `Unexpected fields: ${surplusFieldNames.map(fieldName => `'${fieldName}'`).join(', ')}.`),
					});
				}
			}
			return joinTypeAssignabilities(fieldAssignabilities, true);
		}
		default:
			// TODO type specific error?
			return undefined;
	}
}

function checkAssignabilityForField(
	fieldName: string,
	fieldTargetType: CompileTimeType,
	fieldValueType: CompileTimeType,
): TypeAssignability {
	const subAssignability = checkAssignability(fieldValueType, fieldTargetType);
	if (subAssignability.assignable === 'no') {
		// Feldname steht VOR der Erklärung, die er einleitet (TypeScript-Vorbild), nicht danach -
		// sonst müsste man beim Lesen den Feldnamen im Kopf der richtigen Ebene der Typ-Kette
		// zuordnen statt ihn direkt an der Stelle zu lesen, wo er hingehört. Eine Ebene tiefer
		// eingerückt, damit die Verschachtelungstiefe auch bei 3+ Ebenen sichtbar bleibt.
		return {
			assignable: 'no',
			error: new TypeError(() =>
				`Invalid value for field '${fieldName}'\n${indentLines(typeErrorToString(subAssignability.error))}`),
		};
	}
	return subAssignability;
}

/**
 * Pendant zu checkAssignabilityForField für positionale Funktionsargumente: ohne den Parameternamen
 * ist bei mehreren Argumenten/Überladungen nicht erkennbar, welches Argument betroffen ist
 * (Fund: JUL5050 nannte nur den Typkonflikt, nie die Parameterposition).
 */
function checkAssignabilityForParameter(
	parameterName: string,
	parameterTargetType: CompileTimeType,
	argumentType: CompileTimeType,
	/**
	 * 'type' beim kontravarianten Vergleich zweier Funktionstypen: dort steht die deklarierte
	 * Signatur zur Prüfung, kein Wert, der an den Parameter übergeben wird.
	 */
	subject: 'value' | 'type' = 'value',
): TypeAssignability {
	const subAssignability = checkAssignability(argumentType, parameterTargetType);
	if (subAssignability.assignable === 'no') {
		return {
			assignable: 'no',
			error: new TypeError(() =>
				`Invalid ${subject} for parameter '${parameterName}'\n${indentLines(typeErrorToString(subAssignability.error))}`)
		};
	}
	return subAssignability;
}

/**
 * Die Argumentkollektion eines Aufrufs gegen die Parameterliste. Ein Empfänger (a in a.f(b)) steckt
 * darin, siehe joinReceiver.
 */
function checkAssignabilityForParameters(
	rawArgumentsType: CompileTimeType,
	targetType: ParametersType,
): TypeAssignability {
	const { receiverType, argsType } = splitReceiver(rawArgumentsType);
	return checkAssignabilityForParametersWithLeading(receiverType, argsType, targetType);
}

/**
 * Wie checkAssignabilityForParameters, das führende Argument bindet den ersten Parameter, die
 * Kollektion beginnt dahinter.
 */
function checkAssignabilityForParametersWithLeading(
	leadingArgumentType: CompileTimeType | undefined,
	rawArgumentsType: CompileTimeType,
	targetType: ParametersType,
): TypeAssignability {
	const argumentsType = resolveAlias(rawArgumentsType);
	switch (argumentsType.julType) {
		case 'or': {
			const choiceAssignabilities = argumentsType.ChoiceTypes.map(choiceType =>
				checkAssignabilityForParametersWithLeading(leadingArgumentType, choiceType, targetType));
			return joinTypeAssignabilities(choiceAssignabilities, true);
		}
		case 'empty':
			return checkAssignabilityForParametersWithArguments(leadingArgumentType ? [leadingArgumentType] : [], targetType);
		case 'tuple':
			return checkAssignabilityForParametersWithArguments(
				leadingArgumentType
					? [leadingArgumentType, ...argumentsType.ElementTypes]
					: argumentsType.ElementTypes,
				targetType);
		// Die Länge ist unbekannt (entsteht durch einen Spread, dessen Quelle erst zur Laufzeit feststeht).
		case 'concat':
		case 'list':
			return checkAssignabilityForParametersByPosition(leadingArgumentType, argumentsType, targetType);
		case 'parameters': {
			// Parameter gegen Parameter tritt nur beim Vergleich zweier Funktionstypen auf, und
			// der ruft kontravariant auf: targetType ist die übergebene Funktion, argumentsType
			// die Signatur, die die Zielposition zusichert. Deshalb ist hier targetType das
			// "Got" und argumentsType das "expected".
			let index = 0;
			// Bewiesen nur, wenn jeder Parameter yes liefert.
			let isProven = true;
			const targetSingleNames = targetType.singleNames;
			const valueSingleNames = argumentsType.singleNames;
			const valueRest = argumentsType.rest;
			const valueRestType = valueRest?.type;
			const valueRestItemType: CompileTimeType | undefined = valueRest
				? asListType(valueRestType)?.ElementType ?? builtinAny
				: undefined;
			for (; index < targetSingleNames.length; index++) {
				const targetParameter = targetSingleNames[index]!;
				const targetParameterName = targetParameter.name;
				const targetParameterType = targetParameter.type;
				const valueParameter = valueSingleNames[index];
				const misplacedName = checkParameterName(targetParameterName, index, valueSingleNames);
				if (misplacedName) {
					return {
						assignable: 'no',
						error: misplacedName,
					};
				}
				const valueParameterType: CompileTimeType = valueParameter?.type ?? valueRestItemType ?? builtinAny;
				const assignability = targetParameterType
					? checkAssignabilityForParameter(targetParameterName, targetParameterType, valueParameterType, 'type')
					: undefined;
				if (assignability?.assignable === 'no') {
					// TODO collect inner errors
					return assignability;
				}
				isProven &&= !assignability || assignability.assignable === 'yes';
			}
			const targetRest = targetType.rest;
			const targetRestType = targetRest?.type;
			if (targetRestType) {
				// Gegen den Elementtyp prüfen, nicht gegen den Listentyp selbst: ein Rest-Parameter
				// `...args: List(Any)` nimmt je übrigem Parameter einen Wert vom Elementtyp
				// entgegen, nicht die ganze Liste.
				const targetRestItemType = asListType(targetRestType)?.ElementType ?? builtinAny;
				const remainingValueParameters = valueSingleNames.slice(index);
				for (const valueParameter of remainingValueParameters) {
					const valueParameterType = valueParameter.type ?? valueRestItemType ?? builtinAny;
					const assignability = checkAssignabilityForParameter(targetRest!.name, targetRestItemType, valueParameterType, 'type');
					if (assignability.assignable === 'no') {
						// TODO collect inner errors
						return assignability;
					}
					isProven &&= assignability.assignable === 'yes';
				}
			}
			return { assignable: isProven ? 'yes' : 'unknown' };
		}
		default: {
			// Eine noch offene Kollektion, etwa der Spread eines Parameters (...xs): ihre Teile als
			// Zugriffe darauf, sonst ist nichts entschieden.
			const described = isOperationType(argumentsType)
				? describeOperationSource(argumentsType)
				: hasOpenShape(argumentsType)
					? describeCollectionByAccesses(argumentsType)
					: argumentsType;
			if (described !== argumentsType) {
				return checkAssignabilityForParametersWithLeading(leadingArgumentType, described, targetType);
			}
			if (awaitsCallSite(argumentsType)
				|| argumentsType.julType === 'any') {
				return { assignable: 'unknown' };
			}
			return {
				assignable: 'no',
				error: new TypeError('checkAssignabilityForParameters not implemented yet for ' + argumentsType.julType)
			};
		}
	}
}

/**
 * Eine Funktion benennt ihre Parameter frei, es zählt die Position. Gehört der Name in der erwarteten Signatur aber zu
 * einer anderen Position, bekommt der Parameter einen anderen Wert, als er sagt: map((index) => …) liefert den Wert.
 * Der Typcheck sieht das nicht, wenn beide Typen passen. Ein Alias (index = value) sagt, dass es gewollt ist.
 */
function checkParameterName(
	name: string,
	index: number,
	expectedParameters: readonly Parameter[],
): TypeError | undefined {
	const expectedName = expectedParameters[index]?.name;
	if (expectedName === undefined
		|| expectedName === name
		// Eine Position ohne Namen (Kopf `[Integer] => …`) legt nur den Typ fest, ein verworfener Parameter liest nichts.
		|| name === unnamedParameterName
		|| name === discardName) {
		return undefined;
	}
	const expectedIndex = expectedParameters.findIndex(parameter => parameter.name === name);
	if (expectedIndex === -1) {
		return undefined;
	}
	const skipped = `${discardName} `.repeat(expectedIndex);
	return new TypeError(`Parameter ${index + 1} is named '${name}', but '${name}' is parameter ${expectedIndex + 1} here. Write '(${skipped}${name})' to use it, or '${name} = ${expectedName}' if you mean '${expectedName}'.`);
}

/**
 * Eine Argumentkollektion unbekannter Länge gegen die Parameterliste: Je Parameter zählt, was an seiner
 * Position stehen kann, mit Empty, wenn die Kollektion dort schon zu Ende sein kann. So füllen feste Argumente
 * vor einem Spread und das erste Element einer Liste ihre Parameter sicher.
 */
function checkAssignabilityForParametersByPosition(
	leadingArgumentType: CompileTimeType | undefined,
	argumentsType: ResolvedType,
	targetType: ParametersType,
): TypeAssignability {
	const { singleNames, rest } = targetType;
	const leadingCount = leadingArgumentType ? 1 : 0;
	// Bewiesen nur, wenn jeder Parameter yes liefert.
	let isProven = true;
	for (let index = 0; index < singleNames.length; index++) {
		const { name, type } = singleNames[index]!;
		if (!type) {
			continue;
		}
		const argumentType = leadingArgumentType && !index
			? leadingArgumentType
			: getArgumentFromCollection(argumentsType, index - leadingCount) ?? builtinEmpty;
		const assignability = checkAssignabilityForParameter(name, type, argumentType);
		if (assignability.assignable === 'no') {
			// TODO collect inner errors
			return assignability;
		}
		isProven &&= assignability.assignable === 'yes';
	}
	if (rest?.type) {
		// Ein führendes Argument, das kein einzelner Parameter aufnimmt, steht vorn im Rest.
		const remainingType = leadingArgumentType && !singleNames.length
			? concatFromTypes([createCompileTimeTupleType([leadingArgumentType]), argumentsType])
			: getArgumentsBehind(argumentsType, singleNames.length - leadingCount);
		const assignability = checkAssignabilityForParameter(rest.name, rest.type, remainingType);
		if (assignability.assignable === 'no') {
			// TODO collect inner errors
			return assignability;
		}
		isProven &&= assignability.assignable === 'yes';
	}
	return { assignable: isProven ? 'yes' : 'unknown' };
}

/** Was der Rest-Parameter bekommt. Ohne übrige Argumente ist er Empty wie jedes weggelassene Argument. */
function getRestArgumentType(remainingArguments: CompileTimeType[]): CompileTimeType {
	return remainingArguments.length
		? createCompileTimeTupleType(remainingArguments)
		: builtinEmpty;
}

function checkAssignabilityForParametersWithArguments(
	argumentTypes: CompileTimeType[],
	targetType: ParametersType,
): TypeAssignability {
	// Bewiesen nur, wenn jeder Parameter yes liefert.
	let isProven = true;
	const { singleNames, rest } = targetType;
	for (let index = 0; index < singleNames.length; index++) {
		const { name, type } = singleNames[index]!;
		if (!type) {
			continue;
		}
		const assignability = checkAssignabilityForParameter(name, type, argumentTypes[index] ?? builtinEmpty);
		if (assignability.assignable === 'no') {
			// TODO collect inner errors
			return assignability;
		}
		isProven &&= assignability.assignable === 'yes';
	}
	if (rest?.type) {
		const assignability = checkAssignabilityForParameter(
			rest.name,
			rest.type,
			getRestArgumentType(argumentTypes.slice(singleNames.length)));
		if (assignability.assignable === 'no') {
			// TODO collect inner errors
			return assignability;
		}
		isProven &&= assignability.assignable === 'yes';
	}
	return { assignable: isProven ? 'yes' : 'unknown' };
}

/**
 * Die Meldung entsteht erst bei getMessage und wird dann gemerkt. subtypeRelation und die Normalisierung
 * von Typen verwerfen die meisten Fehler und brauchen nur das Boolean - die Meldung vorab zu bauen
 * (typeToString) war dort der größte Posten im Check. Wer eine Meldung aus einer anderen
 * zusammensetzt, muss das ebenfalls im createMessage-Callback tun, sonst wird die innere sofort
 * gelesen. Klasse statt Objektliteral mit Getter: Es entstehen Millionen davon, ein Literal mit
 * Accessor ist in V8 deutlich teurer.
 */
class TypeError {
	private createMessage: (() => string) | undefined;
	private cachedMessage: string | undefined;

	constructor(message: string | (() => string)) {
		if (typeof message === 'string') {
			this.cachedMessage = message;
		}
		else {
			this.createMessage = message;
		}
	}

	getMessage(): string {
		if (this.createMessage) {
			this.cachedMessage = this.createMessage();
			this.createMessage = undefined;
		}
		return this.cachedMessage!;
	}
}

export function typeErrorToString(typeError: TypeError): string {
	return typeError.getMessage();
}

/**
 * Rückt jede Zeile eines mehrzeiligen Fehlertexts eine Ebene tiefer - für verschachtelte
 * Dictionary-Felder, damit die Tiefe beim Lesen sichtbar ist (TypeScript-Vorbild), statt nur
 * über die Abfolge von Typ-Mismatch/Feldname-Zeilen erschlossen werden zu müssen.
 */
function indentLines(text: string): string {
	return text.split('\n').map(line => `${indentUnit}${line}`).join('\n');
}

//#endregion TypeAssignability

//#region ToString

// TODO expand ReferenceType 1 level deep?
// suppressAlias unterdrückt aliasName in der gesamten Rekursion, nicht nur an der Aufrufstelle -
// nötig, um einen Wert zu beschreiben (der Alias ist dort immer nur der Name der Definition,
// die den Wert hält, nie ein echter Typname; siehe Fund newGameState/newBoard, Session 2026-09-10).
/** Der Name, bei einer Anwendung mit Argumenten: Tree(Integer). */
function aliasNameToString(alias: CompileTimeAliasType, indent: number): string {
	if (!alias.args) {
		return alias.name;
	}
	const args = resolveAlias(alias.args);
	const argTypes = args.julType === 'tuple'
		? args.ElementTypes
		: [args];
	// Die Argumente sind Typwerte (TypeOf(Integer)), angezeigt wird der Typ.
	const argsString = argTypes.map(arg => typeToString(readAsType(arg), indent, 1)).join(' ');
	return `${alias.name}(${argsString})`;
}

/** Der Name, unter dem die Grenze geschrieben wird, etwa GreaterInteger. */
function boundName(type: CompileTimeBoundType): string {
	const relation = type.Relation === 'greater' ? 'Greater' : 'Less';
	const family = type.Family === 'integer' ? 'Integer' : 'Float';
	return relation + family;
}

export function typeToString(type: CompileTimeType, indent: number, depth: number, suppressAlias = false): string {
	if (depth && type.aliasName && !suppressAlias) {
		return type.aliasName;
	}
	switch (type.julType) {
		case 'and':
			return `And${arrayTypeToString(type.ChoiceTypes, indent, depth + 1, suppressAlias, 'round')}`;
		case 'any':
			return 'Any';
		case 'invalid':
			return 'Invalid';
		case 'blob':
			return 'Blob';
		case 'boolean':
			return 'Boolean';
		case 'integerLiteral':
		case 'booleanLiteral':
			return type.value.toString();
		case 'date':
			return 'Date';
		case 'dictionary':
			return `Dictionary(${typeToString(type.ElementType, indent, depth + 1, suppressAlias)})`;
		case 'dictionaryLiteral':
			return dictionaryTypeToString(type.Fields, ': ', indent, depth + 1, suppressAlias);
		case 'empty':
			return 'Empty';
		case 'error':
			return 'Error';
		case 'regex':
			return regexTypeToString(type);
		case 'float':
			return 'Float';
		case 'floatLiteral':
			return type.value.toString() + 'f';
		case 'fraction':
			return 'Fraction';
		case 'decimal':
			return 'Decimal';
		case 'fractionLiteral':
			return _fractionToString(type);
		case 'function': {
			const paramsString = typeToString(type.ParamsType, indent, depth + 1, suppressAlias);
			const returnString = typeToString(type.ReturnType, indent, depth + 1, suppressAlias);
			const arrow = type.purity === 'pure'
				? '->'
				: type.purity === 'impure'
					? '~>'
					: ':>';
			return `${paramsString} ${arrow} ${returnString}`;
		}
		case 'bound':
			return `${boundName(type)}(${typeToString(type.Value, indent, depth + 1, suppressAlias)})`;
		case 'integer':
			return 'Integer';
		case 'lengthOf': {
			const length = `LengthOf(${typeToString(type.Source, indent, depth + 1, suppressAlias)})`;
			return type.Offset < 0n
				? `Subtract(${length} ${-type.Offset})`
				: type.Offset > 0n
					? `Add([${length} ${type.Offset}])`
					: length;
		}
		case 'keyOf': {
			// Mit Term der Name des Werts (KeyOf(allCardData)), sein Typ sagte nichts über die Herkunft.
			const keys = getKeysTerm(type);
			return keys?.name
				? `KeyOf(${keys.name})`
				: `KeyOf(${typeToString(type.Source, indent, depth + 1, suppressAlias)})`;
		}
		case 'list':
			return `List(${typeToString(type.ElementType, indent, depth + 1, suppressAlias)})`;
		case 'access':
			return `${typeToString(type.source, indent, depth + 1, suppressAlias)}/${typeof type.key === 'object'
				? typeToString(type.key, indent, depth + 1, suppressAlias)
				: type.key}`;
		case 'never':
			return 'Never';
		case 'not':
			return `Not(${typeToString(type.SourceType, indent, depth + 1, suppressAlias)})`;
		case 'or':
			return `Or${arrayTypeToString(type.origin ?? type.ChoiceTypes, indent, depth + 1, suppressAlias, 'round')}`;
		case 'parameters': {
			// Ein Kopf ohne Namen (`[Integer] => …`) erscheint wie das Listenliteral, aus dem er
			// entstanden ist, nicht als Parameterliste mit leeren Namen.
			if (isUnnamedParameters(type)) {
				return typeToString(
					createCompileTimeTupleType(type.singleNames.map(element => element.type ?? builtinAny)),
					indent,
					depth,
					suppressAlias);
			}
			const rest = type.rest;
			const multiline = type.singleNames.length + (rest ? 1 : 0) > 1;
			const newIndent = indent + 1;
			const elements = [
				...type.singleNames.map(element => {
					return `${element.name}${optionalTypeGuardToString(element.type, newIndent, depth + 1, suppressAlias)}`;
				}),
				...(rest
					? [`...${rest.name}${optionalTypeGuardToString(rest.type, newIndent, depth + 1, suppressAlias)}`]
					: []),
			];
			return bracketedExpressionToString(elements, multiline, indent, 'round');
		}
		case 'parameterReference':
			// Der Verweis steht für den Typ des Arguments, das Argument selbst als Typ ist valueAsType.
			return `TypeOf(${type.name})`;
		// Ein Wert als Typ zeigt sich, wie er geschrieben wird: ein nacktes T als T.
		case 'valueAsType':
			return type.Source.julType === 'parameterReference'
				? type.Source.name
				: typeToString(type.Source, indent, depth, suppressAlias);
		case 'stream':
			return `${type.finite ? 'FiniteStream' : 'Stream'}(${typeToString(type.ValueType, indent, depth + 1, suppressAlias)})`;
		case 'text':
			return 'Text';
		case 'textLiteral':
			return `§${type.value.replaceAll('§', '§§')}§`;
		case 'tuple':
			return arrayTypeToString(type.ElementTypes, indent, depth + 1, suppressAlias);
		case 'conditional': {
			const operands = type.Operands.map(operand => typeToString(operand, indent, depth + 1, suppressAlias));
			const branches = type.Branches.map(branch =>
				`${typeToString(branch.Head, indent, depth + 1, suppressAlias)} => ${typeToString(branch.Result, indent, depth + 1, suppressAlias)}`);
			const head = operands.length === 1
				? operands[0]
				: `(${operands.join(' ')})`;
			return `${head} :? [${branches.join(', ')}]`;
		}
		case 'withElementAt':
			return `WithElementAt(${typeToString(type.Source, indent, depth + 1, suppressAlias)} ${typeToString(type.Index, indent, depth + 1, suppressAlias)} ${typeToString(type.Value, indent, depth + 1, suppressAlias)})`;
		case 'indexRange':
			return `IndexRange(${typeToString(type.Start, indent, depth + 1, suppressAlias)} ${typeToString(type.End, indent, depth + 1, suppressAlias)})`;
		case 'mapElements':
			return `MapElements(${typeToString(type.Source, indent, depth + 1, suppressAlias)} ${typeToString(type.Callback, indent, depth + 1, suppressAlias)})`;
		case 'concat':
			return `Concat(${type.Sources.map(source => typeToString(source, indent, depth + 1, suppressAlias)).join(' ')})`;
		case 'add':
			return `Add(${typeToString(type.ArgsType, indent, depth + 1, suppressAlias)})`;
		case 'floatResult':
			return `FloatResult(§${type.Operation}§ ${type.Operands.map(operand => typeToString(operand, indent, depth + 1, suppressAlias)).join(' ')})`;
		case 'subtract':
			return `Subtract(${typeToString(type.MinuendType, indent, depth + 1, suppressAlias)} ${typeToString(type.SubtrahendType, indent, depth + 1, suppressAlias)})`;
		case 'type':
			return 'Type';
		case 'typeOf':
			// Ein Verweis auf den Typ eines Arguments zeigt sich schon selbst als TypeOf(x).
			return type.value.julType === 'parameterReference'
				? typeToString(type.value, indent, depth, suppressAlias)
				: `TypeOf(${typeToString(type.value, indent, depth, suppressAlias)})`;
		case 'alias':
			// Wie aliasName: ab depth > 0 nur der Name, die äußerste Ebene wird ausgeschrieben.
			// suppressAlias greift nicht - es zielt auf Namen von Wertdefinitionen, und ein
			// Alias-Knoten entsteht nur für Typdefinitionen.
			return depth
				? aliasNameToString(type, indent)
				: typeToString(dereferenceAlias(type), indent, depth, suppressAlias);
		case 'predicate':
			// Gezeigt wird, was in Typ-Position stand. Die Obermenge wäre falsch: isEven ist nicht
			// Integer.
			return type.name ?? typeToString(type.FunctionType, indent, depth + 1, suppressAlias);
		default: {
			const assertNever: never = type;
			throw new Error(`Unexpected BuiltInType ${(assertNever as CompileTimeType).julType}`);
		}
	}
}

function optionalTypeGuardToString(type: CompileTimeType | undefined, indent: number, depth: number, suppressAlias: boolean): string {
	return type
		? `: ${typeToString(type, indent, depth, suppressAlias)}`
		: '';
}

function arrayTypeToString(
	array: readonly CompileTimeType[],
	indent: number,
	depth: number,
	suppressAlias: boolean,
	kind: 'round' | 'square' = 'square',
): string {
	// Die Elemente werden für den mehrzeiligen Fall eingerückt gerendert, ob umgebrochen wird,
	// zeigt sich erst an ihrer Länge. Einzeilige Elemente hängen nicht vom Einzug ab.
	return bracketedExpressionToString(
		array.map(element =>
			typeToString(element, indent + 1, depth, suppressAlias)),
		false,
		indent,
		kind);
}

/**
 * Ob typeToString(dictionary) mehrzeilig rendert - auch genutzt, um vor dem Bauen einer
 * umhüllenden "Can not assign X to Y."-Fehlerzeile zu entscheiden, ob X selbst ausgeschrieben
 * werden würde (dann trägt die Hülle nichts bei, was die Feld-Kette nicht ohnehin zeigt).
 * Eine Quelle statt zweier, die auseinanderlaufen könnten.
 */
function hasMultipleFields(dictionary: object): boolean {
	return Object.keys(dictionary).length > 1;
}

function dictionaryTypeToString(
	dictionary: CompileTimeFields,
	nameSeparator: string,
	indent: number,
	depth: number,
	suppressAlias: boolean,
): string {
	const multiline = hasMultipleFields(dictionary);
	const allFields = map(
		dictionary,
		(field, key) => {
			return `${key}${field.optional ? '?' : ''}${nameSeparator}${typeToString(field.type, indent + 1, depth, suppressAlias)}`;
		});

	// Begrenzen bei zu vielen Feldern: zeige maxFieldsInTypeDump Felder, dann "and N more"
	let displayFields = allFields;
	if (allFields.length > maxFieldsInTypeDump) {
		displayFields = [
			...allFields.slice(0, maxFieldsInTypeDump),
			// Als JUL-Kommentar, damit das Syntax-Highlighting es nicht als Code darstellt
			`# and ${allFields.length - maxFieldsInTypeDump} more field${allFields.length - maxFieldsInTypeDump === 1 ? '' : 's'}`,
		];
	}

	return bracketedExpressionToString(
		displayFields,
		multiline,
		indent);
}

/**
 * @param kind Daten werden eckig geschrieben, Bindungsstellen (Parameterliste,
 * Argumentliste eines Typaufrufs wie Or/And) rund.
 */
function bracketedExpressionToString(
	elements: string[],
	forceMultiline: boolean,
	indent: number,
	kind: 'round' | 'square' = 'square',
): string {
	// Mehrzeilig, wenn erzwungen, wenn ein Element selbst umbricht oder wenn die Zeile zu lang würde.
	const multiline = forceMultiline
		|| elements.some(element => element.includes('\n'))
		|| elements.join(' ').length > maxLineWidth;
	// Dieselbe Einheit wie indentLines (indentUnit) - sonst mischen sich Tabs und Leerzeichen,
	// sobald dieser Dump in eine bereits eingerückte Fehlerkette eingebettet wird (Fund im
	// echten yugioh-Fehlerbild, Session 2026-09-10).
	const indentString = indentUnit.repeat(indent + 1);
	const openingBracketSeparator = multiline
		? '\n' + indentString
		: '';
	const elementSeparator = multiline
		? '\n' + indentString
		: ' ';
	const closingBracketSeparator = multiline
		? '\n' + indentUnit.repeat(indent)
		: '';
	const [opening, closing] = kind === 'round'
		? ['(', ')']
		: ['[', ']'];
	return `${opening}${openingBracketSeparator}${elements.join(elementSeparator)}${closingBracketSeparator}${closing}`;
}

//#endregion ToString
