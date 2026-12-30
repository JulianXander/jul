import { CORE_SCHEMA, defineMappingTag, defineScalarTag, load, mapTag, NOT_RESOLVED, YAMLException } from 'js-yaml';

import { type CompilerError, ErrorCode } from '../compiler-errors.js';
import { _toCanonicalInteger, type JsonValue, normalizeRational } from '../runtime/runtime.js';

/**
 * Liest YAML 1.2 (Core Schema) mit denselben Werten wie _parseJson: Zahlen sind exakt, eine Dezimalzahl ist ein Bruch, null und leere
 * Kollektionen sind Empty.
 */
export function parseYaml(code: string): { type: 'value'; value: JsonValue; } | { type: 'error'; error: CompilerError; } {
	try {
		return { type: 'value', value: toJsonValue(load(code, { schema: exactSchema }), new Map()) };
	}
	catch (error) {
		if (error instanceof YAMLException) {
			return { type: 'error', error: createError(error.reason, error.mark?.line, error.mark?.column) };
		}
		if (error instanceof UnsupportedYamlError) {
			return { type: 'error', error: createError(error.message) };
		}
		throw error;
	}
}

/** YAML erlaubt es, JUL hat dafür keinen Wert. */
class UnsupportedYamlError extends Error { }

function createError(reason: string, rowIndex = 0, columnIndex = 0): CompilerError {
	return {
		code: ErrorCode.invalidYaml,
		message: `Invalid YAML. ${reason.charAt(0).toUpperCase()}${reason.slice(1)}`,
		startRowIndex: rowIndex,
		startColumnIndex: columnIndex,
		endRowIndex: rowIndex,
		endColumnIndex: columnIndex,
	};
}

//#region Zahlen

/** source: Als Schlüssel zählt der Text, 1.50 ist ein anderer als 1.5. */
class YamlNumber {
	constructor(
		readonly source: string,
		readonly value: JsonValue,
	) { }
}

const integerPattern = /^(?:[-+]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+)$/;
const decimalPattern = /^(?<sign>[-+]?)(?=\.?[0-9])(?<integer>[0-9]*)(?:\.(?<fraction>[0-9]*))?(?:[eE](?<exponent>[-+]?[0-9]+))?$/;
const specialPattern = /^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;

const integerTag = defineScalarTag('tag:yaml.org,2002:int', {
	implicit: true,
	implicitFirstChars: [...'-+0123456789'],
	resolve: source => integerPattern.test(source)
		? new YamlNumber(source, _toCanonicalInteger(parseInteger(source)))
		: NOT_RESOLVED,
	identify: () => false,
});

const decimalTag = defineScalarTag('tag:yaml.org,2002:float', {
	implicit: true,
	implicitFirstChars: [...'-+.0123456789'],
	resolve: source => {
		if (specialPattern.test(source)) {
			throw new UnsupportedYamlError(`The number ${source} has no value in JUL`);
		}
		const { sign, integer = '', fraction = '', exponent = '0' } = decimalPattern.exec(source)?.groups ?? {};
		if (sign === undefined) {
			return NOT_RESOLVED;
		}
		const digits = parseInteger(`${sign}${integer}${fraction}`);
		const decimalExponent = Number(exponent) - fraction.length;
		return new YamlNumber(source, decimalExponent < 0
			? normalizeRational(digits, 10n ** BigInt(-decimalExponent))
			: _toCanonicalInteger(digits * 10n ** BigInt(decimalExponent)));
	},
	identify: () => false,
});

/** BigInt liest kein Plus. */
function parseInteger(source: string): bigint {
	return BigInt(source.replace(/^\+/, ''));
}

//#endregion Zahlen

const exactMapTag = defineMappingTag(mapTag.tagName, {
	...mapTag,
	addPair: (container: Record<string, unknown>, key, value) => mapTag.addPair(container, getKey(key), value),
	has: (container: Record<string, unknown>, key) => mapTag.has(container, getKey(key)),
});

function getKey(key: unknown): unknown {
	return key instanceof YamlNumber
		? key.source
		: key;
}

const exactSchema = CORE_SCHEMA.withTags(integerTag, decimalTag, exactMapTag);

/** known: Hinter einem Verweis (*name) steht derselbe Wert. undefined, solange er noch entsteht. */
function toJsonValue(value: unknown, known: Map<object, { value: JsonValue; } | undefined>): JsonValue {
	if (value === null) {
		return undefined;
	}
	if (value instanceof YamlNumber) {
		return value.value;
	}
	if (typeof value !== 'object') {
		return value as JsonValue;
	}
	if (known.has(value)) {
		const result = known.get(value);
		if (!result) {
			throw new UnsupportedYamlError('A value contains itself');
		}
		return result.value;
	}
	known.set(value, undefined);
	const result = Array.isArray(value)
		? listToJsonValue(value, known)
		: dictionaryToJsonValue(value, known);
	known.set(value, { value: result });
	return result;
}

function listToJsonValue(elements: readonly unknown[], known: Parameters<typeof toJsonValue>[1]): JsonValue {
	return elements.length
		? elements.map(element => toJsonValue(element, known))
		: undefined;
}

function dictionaryToJsonValue(dictionary: object, known: Parameters<typeof toJsonValue>[1]): JsonValue {
	const fields = Object.entries(dictionary);
	return fields.length
		? Object.fromEntries(fields.map(([key, value]) => [key, toJsonValue(value, known)]))
		: undefined;
}
