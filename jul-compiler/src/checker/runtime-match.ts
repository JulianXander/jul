import { CompileTimeType, ResolvedType } from '../syntax-tree.js';
import {
	getUpperBoundChoices,
	resolveAlias,
	subtypeRelation,
	upperBoundsOverlap,
} from './type-algebra.js';

/**
 * Was die Laufzeitprüfung eines Branch-Kopfs über einen Wert sagt. Sie sieht weniger als der Checker: ein
 * Stream ist für sie nur ein Stream und eine Funktion nur eine Funktion, ohne Werttyp, Ende und Signatur.
 */

/** Ein Teil des Kopfs, den die Laufzeit nicht prüft, und der Typ, der dort trotzdem ankommen kann. */
export interface UncheckedPart {
	readonly kind: 'stream' | 'function';
	readonly headType: CompileTimeType;
	readonly valueType: CompileTimeType;
}

/**
 * never: Kein Wert besteht die Prüfung.
 * exact: Jeder Wert, der sie besteht, gehört zum Kopf.
 * Sonst besteht sie auch ein Wert, der nicht zum Kopf gehört.
 */
export type RuntimeMatch = 'never' | 'exact' | UncheckedPart;

/**
 * Bei rekursiven Typen wiederholt sich dieselbe Frage, sie gilt dann als erfüllt. Eine Typfunktion, die sich
 * auf ein wachsendes Argument anwendet, fragt immer etwas Neues, dort begrenzt die Tiefe.
 */
const maxDepth = 50;

/** valueType: der Typ des Werts, headType: was der Kopf an dieser Stelle verlangt. */
export function getRuntimeMatch(valueType: CompileTimeType, headType: CompileTimeType): RuntimeMatch {
	return matchTypes(valueType, headType, []);
}

type OpenQuestions = readonly (readonly [valueType: CompileTimeType, headType: CompileTimeType])[];

function matchTypes(valueType: CompileTimeType, headType: CompileTimeType, openQuestions: OpenQuestions): RuntimeMatch {
	if (!hasUncheckedPart(headType)) {
		return upperBoundsOverlap(valueType, headType) === 'no'
			? 'never'
			: 'exact';
	}
	if (openQuestions.length >= maxDepth
		|| openQuestions.some(([value, head]) => value === valueType && head === headType)) {
		return 'exact';
	}
	const innerQuestions: OpenQuestions = [...openQuestions, [valueType, headType]];
	return combineAlternatives(getUpperBoundChoices(valueType).map(choice =>
		matchChoice(choice, headType, innerQuestions)));
}

function matchChoice(rawValueType: CompileTimeType, headType: CompileTimeType, openQuestions: OpenQuestions): RuntimeMatch {
	const valueType = resolveAlias(rawValueType);
	// Ein gemeldeter Fehler am Argument soll keinen Folgefehler am Kopf auslösen.
	if (valueType.julType === 'invalid'
		|| subtypeRelation(valueType, headType) === 'yes') {
		return 'exact';
	}
	const head = resolveAlias(headType);
	switch (head.julType) {
		case 'or':
			return combineAlternatives(head.ChoiceTypes.map(choice => matchTypes(valueType, choice, openQuestions)));
		case 'and':
			return combineParts(head.ChoiceTypes.map(choice => matchTypes(valueType, choice, openQuestions)));
		case 'not': {
			// Not trifft genau, was die Prüfung von X nicht besteht. Ist X nicht genau, fehlen Not Werte.
			const match = matchTypes(valueType, head.SourceType, openQuestions);
			return typeof match === 'string'
				? 'exact'
				: match;
		}
		case 'predicate':
			return matchTypes(valueType, head.UpperBound, openQuestions);
		default:
			break;
	}
	if (valueType.julType === 'and') {
		// Der Wert liegt in jedem Teil, einer reicht als Beweis.
		const matches = valueType.ChoiceTypes.map(choice => matchTypes(choice, headType, openQuestions));
		return matches.find(match => match === 'never')
			?? matches.find(match => match === 'exact')
			?? matches[0]!;
	}
	if (valueType.julType === 'predicate') {
		return matchTypes(valueType.UpperBound, headType, openQuestions);
	}
	switch (head.julType) {
		case 'stream':
			return valueType.julType === 'stream' || isUndetermined(valueType)
				? { kind: 'stream', headType: head, valueType: valueType }
				: 'never';
		case 'function':
			// Ein Typ als Wert kann eine Funktion sein (Typfunktion, Prädikat).
			return valueType.julType === 'function' || valueType.julType === 'type' || valueType.julType === 'typeOf' || isUndetermined(valueType)
				? { kind: 'function', headType: head, valueType: valueType }
				: 'never';
		case 'dictionaryLiteral':
			return matchRecord(valueType, head, openQuestions);
		case 'dictionary':
			switch (valueType.julType) {
				case 'dictionary':
					return ignoreNever(matchTypes(valueType.ElementType, head.ElementType, openQuestions));
				case 'dictionaryLiteral':
					return combineParts(Object.values(valueType.Fields).map(field => {
						const match = matchTypes(field.type, head.ElementType, openQuestions);
						return field.optional
							? ignoreNever(match)
							: match;
					}));
				default:
					return isUndetermined(valueType)
						? matchTypes(valueType, head.ElementType, openQuestions)
						: 'never';
			}
		case 'list':
			switch (valueType.julType) {
				case 'list':
					return matchTypes(valueType.ElementType, head.ElementType, openQuestions);
				case 'tuple':
					return combineParts(valueType.ElementTypes.map(element => matchTypes(element, head.ElementType, openQuestions)));
				default:
					return isUndetermined(valueType)
						? matchTypes(valueType, head.ElementType, openQuestions)
						: 'never';
			}
		case 'tuple':
			switch (valueType.julType) {
				case 'list':
					return combineParts(head.ElementTypes.map(element => matchTypes(valueType.ElementType, element, openQuestions)));
				case 'tuple':
					return valueType.ElementTypes.length === head.ElementTypes.length
						? combineParts(head.ElementTypes.map((element, index) =>
							matchTypes(valueType.ElementTypes[index]!, element, openQuestions)))
						: 'never';
				default:
					return isUndetermined(valueType)
						? combineParts(head.ElementTypes.map(element => matchTypes(valueType, element, openQuestions)))
						: 'never';
			}
		default:
			return 'exact';
	}
}

function matchRecord(
	valueType: ResolvedType,
	head: Extract<ResolvedType, { julType: 'dictionaryLiteral'; }>,
	openQuestions: OpenQuestions,
): RuntimeMatch {
	if (valueType.julType === 'dictionary') {
		return combineParts(Object.values(head.Fields).map(headField => {
			const match = matchTypes(valueType.ElementType, headField.type, openQuestions);
			return headField.optional
				? ignoreNever(match)
				: match;
		}));
	}
	if (valueType.julType !== 'dictionaryLiteral') {
		// Über die Felder ist nichts bekannt, sie sind so unbestimmt wie der Wert.
		return isUndetermined(valueType)
			? combineParts(Object.values(head.Fields).map(headField => matchTypes(valueType, headField.type, openQuestions)))
			: 'never';
	}
	// Ein Record ist geschlossen: Ein Feld, das der Kopf nicht nennt, besteht seine Prüfung nicht.
	for (const name in valueType.Fields) {
		if (!Object.hasOwn(head.Fields, name)
			&& !valueType.Fields[name]!.optional) {
			return 'never';
		}
	}
	const matches: RuntimeMatch[] = [];
	for (const name in head.Fields) {
		const headField = head.Fields[name]!;
		const valueField = Object.hasOwn(valueType.Fields, name)
			? valueType.Fields[name]
			: undefined;
		if (!valueField) {
			if (!headField.optional && valueType.complete) {
				return 'never';
			}
			continue;
		}
		const match = matchTypes(valueField.type, headField.type, openQuestions);
		matches.push(valueField.optional && headField.optional
			? ignoreNever(match)
			: match);
	}
	return combineParts(matches);
}

/** Der Wert ist einer von mehreren Fällen: Einer, der nicht genau ist, reicht. */
function combineAlternatives(matches: RuntimeMatch[]): RuntimeMatch {
	return matches.find(match => typeof match !== 'string')
		?? matches.find(match => match === 'exact')
		?? 'never';
}

/** Der Wert muss jeden Teil bestehen: Einer, den er nie besteht, reicht. */
function combineParts(matches: RuntimeMatch[]): RuntimeMatch {
	return matches.find(match => match === 'never')
		?? matches.find(match => typeof match !== 'string')
		?? 'exact';
}

/** Für einen Teil, der auch fehlen darf: Ohne ihn besteht der Wert die Prüfung. */
function ignoreNever(match: RuntimeMatch): RuntimeMatch {
	return match === 'never'
		? 'exact'
		: match;
}

/** Der Typ lässt offen, von welcher Art der Wert ist. */
function isUndetermined(type: ResolvedType): boolean {
	return type.julType === 'any'
		|| type.julType === 'not';
}

//#region hasUncheckedPart

const uncheckedPartByType = new WeakMap<CompileTimeType, boolean>();

/** Verlangt der Kopf irgendwo etwas, das die Laufzeit nicht prüft? Bei den meisten Köpfen nicht. */
export function hasUncheckedPart(headType: CompileTimeType): boolean {
	const known = uncheckedPartByType.get(headType);
	if (known !== undefined) {
		return known;
	}
	const result = findUncheckedPart(headType, new Set());
	uncheckedPartByType.set(headType, result);
	return result;
}

function findUncheckedPart(rawType: CompileTimeType, enclosingAliases: Set<object>): boolean {
	if (rawType.julType === 'alias') {
		// Das Symbol und nicht der Typ: Eine Typfunktion mit wachsendem Argument ergibt immer neue Typen.
		if (enclosingAliases.has(rawType.symbol)) {
			return false;
		}
		enclosingAliases.add(rawType.symbol);
	}
	const type = resolveAlias(rawType);
	const isUnchecked = (part: CompileTimeType) => findUncheckedPart(part, enclosingAliases);
	switch (type.julType) {
		case 'stream':
			return type.finite
				|| resolveAlias(type.ValueType).julType !== 'any';
		case 'function':
			return true;
		case 'list':
		case 'dictionary':
			return isUnchecked(type.ElementType);
		case 'tuple':
			return type.ElementTypes.some(isUnchecked);
		case 'dictionaryLiteral':
			return Object.values(type.FieldTypes).some(isUnchecked);
		case 'or':
		case 'and':
			return type.ChoiceTypes.some(isUnchecked);
		case 'not':
			return isUnchecked(type.SourceType);
		case 'predicate':
			return isUnchecked(type.UpperBound);
		default:
			return false;
	}
}

//#endregion hasUncheckedPart
