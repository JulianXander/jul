import { getValueKinds, type ValueKind } from '../../checker/branch-dispatch.js';
import { getErasedType, getUpperBoundChoices, upperBoundsFit } from '../../checker/type-algebra.js';
import { builtinFloat, type CompileTimeType, createCompileTimeBoundType, createIntegerLiteral } from '../../syntax-tree.js';
import { UnsupportedError } from './unsupported.js';

/**
 * Wie ein Wert in C liegt. Das entscheidet sein Typ:
 * - eine eigene, wenn jeder Wert des Typs dieselbe hat (Integer, Text …)
 * - tagged, wenn der Wert seine Darstellung selbst nennen muss (Or(Integer Text), Any). Eine ganze Zahl, die auch ein Float ist, nennt
 *   sich dort immer integer: 1 und 1f sind derselbe Wert. Auch ein Integer, dessen Typ über 64 Bit hinausreicht, liegt so.
 * - never: Einen solchen Wert gibt es nicht, das Programm kommt hier nicht an.
 */
export type Representation = UntaggedRepresentation | 'tagged' | 'never';
/** integer: ein Integer, der laut Typ in 64 Bit passt */
export type UntaggedRepresentation = 'empty' | 'boolean' | 'integer' | 'float' | 'fraction' | 'text' | 'list' | 'dictionary' | 'function' | 'stream' | 'error';

const cTypes: { readonly [representation in Representation]: string; } = {
	empty: 'JulEmpty',
	boolean: 'bool',
	integer: 'int64_t',
	float: 'double',
	fraction: 'JulFraction *',
	text: 'JulText *',
	list: 'JulList *',
	dictionary: 'JulDictionary *',
	function: 'JulFunction *',
	stream: 'JulStream *',
	error: 'JulError *',
	tagged: 'JulValue',
	never: 'void',
};

export function getRepresentation(type: CompileTimeType | undefined): Representation {
	if (!type) {
		throw new UnsupportedError('a value without a known type');
	}
	const representations = new Set(getUpperBoundChoices(getErasedType(type))
		.map(getChoiceRepresentation)
		.filter(representation => representation !== 'never'));
	const [representation, ...others] = representations;
	return !representation
		? 'never'
		: others.length
			? 'tagged'
			: representation;
}

/** Ist jeder Wert dieses Typs selbst ein Typ? */
export function isTypeOfTypes(type: CompileTimeType | undefined): boolean {
	const choices = type
		? getUpperBoundChoices(getErasedType(type))
		: [];
	return choices.length > 0
		&& choices.every(({ julType }) => julType === 'typeOf' || julType === 'type');
}

/** Was in beide Grenzen passt, ist ein Integer mit 64 Bit. */
const smallIntegerBounds: readonly CompileTimeType[] = [
	createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(-(2n ** 63n) - 1n)),
	createCompileTimeBoundType('less', 'integer', createIntegerLiteral(2n ** 63n)),
];

function getChoiceRepresentation(choice: CompileTimeType): Representation {
	const kinds = getValueKinds(choice);
	if (!kinds) {
		switch (choice.julType) {
			// Enthalten nur Werte, die das Programm erzeugen kann, und damit eine der übrigen Darstellungen.
			case 'any':
			case 'not':
			case 'and':
				return 'tagged';
			default:
				throw new UnsupportedError('a type as a value');
		}
	}
	if ((kinds.has('number') || kinds.has('largeInteger'))
		&& [...kinds].every(kind => kind === 'number' || kind === 'largeInteger')) {
		if (smallIntegerBounds.every(bound => upperBoundsFit(choice, bound))) {
			return 'integer';
		}
		return upperBoundsFit(choice, builtinFloat)
			? 'float'
			: 'tagged';
	}
	// Mehrere Arten ohne eine Union zu sein: ein Schnitt wie And(Or(Integer Text) Not(1))
	const representations = [...kinds].map(kind => {
		const representation = kindRepresentations[kind];
		if (!representation) {
			// Der Typ selbst kann seitenlang sein.
			throw new UnsupportedError(unsupportedKinds[kind]);
		}
		return representation;
	});
	return representations.length > 1
		? 'tagged'
		: representations[0] ?? 'never';
}

const kindRepresentations: { readonly [kind in ValueKind]?: UntaggedRepresentation; } = {
	empty: 'empty',
	boolean: 'boolean',
	text: 'text',
	list: 'list',
	dictionary: 'dictionary',
	function: 'function',
	stream: 'stream',
	error: 'error',
	number: 'float',
	largeInteger: 'integer',
	fraction: 'fraction',
};

const unsupportedKinds: { readonly [kind in ValueKind]: string; } = {
	empty: 'Empty',
	boolean: 'a Boolean',
	text: 'a Text',
	number: 'a number',
	largeInteger: 'an Integer',
	function: 'a function',
	list: 'a list',
	dictionary: 'a dictionary',
	stream: 'a stream',
	date: 'a date',
	blob: 'a blob',
	error: 'an Error',
	regex: 'a regex',
	fraction: 'a fraction',
};

/**
 * Hat ein Wert dieser Darstellung eigenen Speicher (oder kann ihn haben)? Dann zählt der Wert, wie viele Stellen auf ihn verweisen.
 */
export function isCounted(representation: Representation): boolean {
	switch (representation) {
		case 'fraction':
		case 'text':
		case 'list':
		case 'dictionary':
		case 'function':
		case 'stream':
		case 'error':
		case 'tagged':
			return true;
		case 'empty':
		case 'boolean':
		case 'integer':
		case 'float':
		case 'never':
			return false;
	}
}

/** Ein Wert in C und wie er dort liegt */
export interface CValue {
	/** Der Wert, geliehen: Er gilt bis zum Ende des Blocks. Darf mehrmals dastehen. */
	readonly c: string;
	readonly representation: Representation;
	/** Derselbe Wert samt Verweis, wenn ihn sonst niemand mehr braucht. Darf nur einmal dastehen. */
	readonly owned?: string;
}

export const emptyValue: CValue = { c: 'JUL_EMPTY', representation: 'empty' };

export const tags: { readonly [representation in UntaggedRepresentation]: string; } = {
	empty: 'JUL_TAG_EMPTY',
	boolean: 'JUL_TAG_BOOLEAN',
	integer: 'JUL_TAG_INTEGER',
	float: 'JUL_TAG_FLOAT',
	fraction: 'JUL_TAG_FRACTION',
	text: 'JUL_TAG_TEXT',
	list: 'JUL_TAG_LIST',
	dictionary: 'JUL_TAG_DICTIONARY',
	function: 'JUL_TAG_FUNCTION',
	stream: 'JUL_TAG_STREAM',
	error: 'JUL_TAG_ERROR',
};

/** false: Kein Wert kann in beiden Darstellungen liegen. */
export function canChangeRepresentation(representation: Representation, target: Representation): boolean {
	return representation === target
		|| [representation, target].some(either => either === 'tagged' || either === 'never')
		|| (isNumber(representation) && isNumber(target));
}

function changeRepresentation(c: string, representation: Representation, target: Representation): string {
	if (representation === target) {
		return c;
	}
	if (target === 'never') {
		throw new Error(`no value of representation ${representation} is a Never`);
	}
	if (representation === 'never') {
		// Hierher kommt das Programm nicht, C verlangt trotzdem einen Wert.
		return `(${cTypes[target]}){0}`;
	}
	if (target === 'tagged') {
		return `jul_tag_${representation}(${c})`;
	}
	if (representation === 'tagged') {
		return `jul_untag_${target}(${c})`;
	}
	if (canChangeRepresentation(representation, target)) {
		// Eine ganze Zahl, die auch ein Float ist: Beide Typen lassen sie zu, je nach Typ liegt sie anders.
		return `jul_untag_${target}(jul_tag_${representation}(${c}))`;
	}
	throw new Error(`representation ${representation} where ${target} is needed`);
}

function isNumber(representation: Representation): boolean {
	return representation === 'integer' || representation === 'float';
}

/** Kann jeder Wert dieses Typs in einem Text stehen? */
export function canBePartOfText(type: CompileTimeType | undefined): boolean {
	const kinds = type && getValueKinds(getErasedType(type));
	return kinds !== undefined
		&& [...kinds].every(kind => kind === 'text' || kind === 'number' || kind === 'largeInteger' || kind === 'fraction');
}

/** Der geliehene Wert in einer anderen Darstellung. Den Wechsel erlaubt der Typ, er steht als convert im Programm. */
export function withRepresentation({ c, representation }: CValue, target: Representation): string {
	return changeRepresentation(c, representation, target);
}

/** Wie withRepresentation, aber mit einem eigenen Verweis: für alles, was den Wert behält (Variable, Ergebnis, Teil eines Werts). */
export function takeOwnership(value: CValue, target: Representation): string {
	const { c, representation, owned } = value;
	return owned === undefined || !isCounted(target)
		? isCounted(target) && isCounted(representation)
			? `jul_retain_${target}(${withRepresentation(value, target)})`
			: changeRepresentation(c, representation, target)
		: changeRepresentation(owned, representation, target);
}

/** Der Wert als convert */
export function convertTo(value: CValue, target: Representation): CValue {
	return value.representation === target
		? value
		: target === 'never'
			? { c: '', representation: 'never' }
			: {
				c: withRepresentation(value, target),
				representation: target,
				// Was keinen eigenen Speicher hat, hat auch in der neuen Darstellung keinen.
				...isCounted(target) && (value.owned !== undefined || !isCounted(value.representation))
					? { owned: takeOwnership(value, target) }
					: {},
			};
}

/** Ein Parameter oder eine globale Variable */
export function declarationToC(representation: Representation, nameC: string): string {
	const cType = cTypes[representation];
	return `${cType}${cType.endsWith('*') ? '' : ' '}${nameC}`;
}

/** Eine Variable in einem Block. Hat sie einen Verweis, gibt sie ihn am Ende des Blocks ab. */
export function ownedDeclarationToC(representation: Representation, nameC: string): string {
	return `${isCounted(representation) ? `JUL_OWNED(${representation}) ` : ''}${declarationToC(representation, nameC)}`;
}
