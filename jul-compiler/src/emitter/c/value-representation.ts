import { getValueKinds, type ValueKind } from '../../checker/branch-dispatch.js';
import { getErasedType, getUpperBoundChoices, upperBoundsFit } from '../../checker/type-algebra.js';
import { builtinInteger, type CompileTimeType } from '../../syntax-tree.js';
import { UnsupportedError } from './unsupported.js';

/**
 * Wie ein Wert in C liegt. Das entscheidet sein Typ:
 * - eine eigene, wenn jeder Wert des Typs dieselbe hat (Integer, Text …)
 * - tagged, wenn der Wert seine Darstellung selbst nennen muss (Or(Integer Text), Any)
 * - never: Einen solchen Wert gibt es nicht, das Programm kommt hier nicht an.
 */
export type Representation = ScalarRepresentation | 'tagged' | 'never';
export type ScalarRepresentation = 'empty' | 'boolean' | 'integer' | 'text';

const cTypes: { readonly [representation in Representation]: string; } = {
	empty: 'JulEmpty',
	boolean: 'bool',
	integer: 'int64_t',
	text: 'const JulText *',
	tagged: 'JulValue',
	never: 'void',
};

export function getRepresentation(type: CompileTimeType | undefined): Representation {
	if (!type) {
		throw new UnsupportedError('a value without a known type');
	}
	const representations = new Set(getUpperBoundChoices(getErasedType(type)).map(getChoiceRepresentation));
	const [representation, ...others] = representations;
	return !representation
		? 'never'
		: others.length
			? 'tagged'
			: representation;
}

function getChoiceRepresentation(choice: CompileTimeType): ScalarRepresentation | 'tagged' {
	if (choice.julType === 'any') {
		// Enthält nur Werte, die das Programm erzeugen kann, und damit eine der übrigen Darstellungen.
		return 'tagged';
	}
	const kinds = getValueKinds(choice);
	const [kind] = kinds ?? [];
	switch (kind) {
		case 'empty':
		case 'boolean':
		case 'text':
			if (kinds!.size === 1) {
				return kind;
			}
			break;
		case 'number':
		case 'largeInteger':
			if (upperBoundsFit(choice, builtinInteger)) {
				return 'integer';
			}
			break;
	}
	// Der Typ selbst kann seitenlang sein.
	throw new UnsupportedError(kind
		? unsupportedKinds[kind]
		: 'a type as a value');
}

/** boolean, text und empty nur, wenn ein Typ sie mit anderem mischt, ohne eine Union zu sein */
const unsupportedKinds: { readonly [kind in ValueKind]: string; } = {
	empty: 'a mixed value',
	boolean: 'a mixed value',
	text: 'a mixed value',
	number: 'a Float',
	largeInteger: 'a mixed value',
	function: 'a function as a value',
	list: 'a list',
	dictionary: 'a dictionary',
	stream: 'a stream',
	date: 'a date',
	blob: 'a blob',
	error: 'an Error',
	regex: 'a regex',
	fraction: 'a fraction',
};

/** Ein Wert in C und wie er dort liegt */
export interface CValue {
	readonly c: string;
	readonly representation: Representation;
}

export const emptyValue: CValue = { c: 'JUL_EMPTY', representation: 'empty' };

export const tags: { readonly [representation in ScalarRepresentation]: string; } = {
	empty: 'JUL_TAG_EMPTY',
	boolean: 'JUL_TAG_BOOLEAN',
	integer: 'JUL_TAG_INTEGER',
	text: 'JUL_TAG_TEXT',
};

/** Den Wechsel erlaubt der Typ, er steht als convert im Programm. */
export function withRepresentation({ c, representation }: CValue, target: Representation): string {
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
	throw new Error(`representation ${representation} where ${target} is needed`);
}

export function declarationToC(representation: Representation, nameC: string): string {
	const cType = cTypes[representation];
	return `${cType}${cType.endsWith('*') ? '' : ' '}${nameC}`;
}
