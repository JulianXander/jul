import { _Fraction, _toBigInt, type JsonValue } from '../../runtime/runtime.js';
import { constantToC, type Program, textLiteralToC } from './ir-to-c.js';
import { type CValue, emptyValue } from './value-representation.js';

/**
 * Der Wert einer .json oder .yaml. Listen und Dictionaries stehen fertig im Programm: Entstünde jedes Teil erst beim Start, würde
 * main bei einer großen Datei riesig.
 */
export function dataToC(value: JsonValue, program: Program): CValue {
	switch (typeof value) {
		case 'undefined':
			return emptyValue;
		case 'boolean':
		case 'bigint':
		case 'number':
			return constantToC(value, program);
		case 'string':
			return textLiteralToC(value, program);
		case 'object': {
			if (value instanceof _Fraction) {
				return program.getFraction(_toBigInt(value.numerator), _toBigInt(value.denominator));
			}
			const isList = Array.isArray(value);
			const nameC = getCollectionName(value, program);
			const c = `${isList ? 'JUL_LIST' : 'JUL_DICTIONARY'}(${nameC})`;
			return { c: c, representation: isList ? 'list' : 'dictionary', owned: c };
		}
	}
}

/** Der Wert als Teil eines anderen, der schon beim Start da ist. C erlaubt dort keinen Aufruf. */
function partToC(value: JsonValue, program: Program): string {
	switch (typeof value) {
		case 'undefined':
			return 'JUL_STATIC_EMPTY';
		case 'boolean':
			return `JUL_STATIC_BOOLEAN(${value})`;
		case 'bigint':
		case 'number':
			return program.getStaticInteger(BigInt(value));
		case 'string':
			return `JUL_STATIC_TEXT(${program.getTextLiteral(value)})`;
		case 'object': {
			if (value instanceof _Fraction) {
				return `JUL_STATIC_FRACTION(${program.getFractionName(_toBigInt(value.numerator), _toBigInt(value.denominator))})`;
			}
			return `${Array.isArray(value) ? 'JUL_STATIC_LIST' : 'JUL_STATIC_DICTIONARY'}(${getCollectionName(value, program)})`;
		}
	}
}

/** Derselbe Wert steht nur einmal im Programm, auch wenn mehrere Dateien ihn importieren. */
function getCollectionName(value: JsonValue[] | { [key: string]: JsonValue; }, program: Program): string {
	const known = program.dataNames.get(value);
	if (known) {
		return known;
	}
	const partsC = Object.values(value).map(part => partToC(part, program)).join(', ');
	const nameC = program.createName('data');
	program.dataNames.set(value, nameC);
	program.data.push(Array.isArray(value)
		? `JUL_LIST_LITERAL(${nameC}, ${value.length}, ${partsC});`
		: `JUL_DICTIONARY_LITERAL(${nameC}, ${program.getShape(Object.keys(value))}, ${Object.keys(value).length}, ${partsC});`);
	return nameC;
}
