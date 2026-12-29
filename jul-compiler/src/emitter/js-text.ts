import * as runtime from '../runtime/runtime.js';

/** Werte als JS-Literale. */

export const maxSafeBigInt = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Ein Integer-Literal in kanonischer Darstellung: number im sicheren Bereich, sonst bigint
 * (docs/integer-darstellung.md).
 */
export function integerToJs(value: bigint): string {
	return value <= maxSafeBigInt && value >= -maxSafeBigInt
		? `${value}`
		: `${value}n`;
}

export function fractionToJs(numerator: runtime.RuntimeInteger, denominator: runtime.RuntimeInteger): string {
	return `/*#__PURE__*/ new _Fraction(${integerToJs(runtime._toBigInt(numerator))}, ${integerToJs(runtime._toBigInt(denominator))})`;
}

/** Zeilenumbrüche beenden ein Regex-Literal, die Marker der Source Map stünden darin unmaskiert. */
// eslint-disable-next-line no-control-regex
const notInRegexLiteral = /[\n\r\u2028\u2029\u0001\u0002]/;

/**
 * Ein gültiges Pattern wird ein JS-Regex-Literal. Immer mit Flag u: Text ist eine Folge von Codepoints, ohne das
 * Flag passte . auf ein halbes Zeichen. Ein ungültiges (vom Checker gemeldet) wird new RegExp, als Literal wäre es
 * ein Syntaxfehler im ganzen Bundle.
 */
export function regexSourceToJs(source: string): string {
	try {
		new RegExp(source, 'u');
	}
	catch {
		return `new RegExp(${stringToJs(source)}, 'u')`;
	}
	if (notInRegexLiteral.test(source)) {
		return `new RegExp(${stringToJs(source)}, 'u')`;
	}
	return source
		? `/${escapeRegexLiteralSlashes(source)}/u`
		// Zwei Schrägstriche wären ein Kommentar
		: '/(?:)/u';
}

/**
 * Ein / außerhalb eines Escapes beendete das Literal. \/ ist überall ein Identitäts-Escape, auch mit Flag u und
 * auch in einer Zeichenklasse, und source bleibt gleich.
 */
function escapeRegexLiteralSlashes(source: string): string {
	let escaped = '';
	for (let index = 0; index < source.length; index++) {
		const character = source[index]!;
		if (character === '\\') {
			escaped += character + (source[index + 1] ?? '');
			index++;
			continue;
		}
		escaped += character === '/' ? '\\/' : character;
	}
	return escaped;
}

export function stringToJs(value: string): string {
	return `'${escapeStringForSingleQuoteJs(value)}'`;
}

/** ${ begänne eine Interpolation, und JS macht in einem Template aus einem Wagenrücklauf einen Zeilenumbruch. */
export function escapeStringForBacktickJs(value: string): string {
	return escapeSourceMapMarkers(value
		.replaceAll('\\', '\\\\')
		.replaceAll('`', '\\`')
		.replaceAll('${', '\\${')
		.replaceAll('\r', '\\r'));
}

function escapeStringForSingleQuoteJs(value: string): string {
	return escapeSourceMapMarkers(value
		.replaceAll('\\', '\\\\')
		.replaceAll('\'', '\\\'')
		.replaceAll('\n', '\\n')
		.replaceAll('\r', '\\r'));
}

/**
 * Die Steuerzeichen kommen in gültigem JS nur in String- und Template-Literalen vor, und deren
 * Inhalt escapen escapeStringForBacktickJs/escapeStringForSingleQuoteJs. Ein Markerzeichen im
 * erzeugten JS stammt also immer von sourcePositionMarkerJs.
 */
export const markerStart = '\u0001';
export const markerEnd = '\u0002';

/**
 * Nach dem Escapen der Backslashes, sonst würde der Backslash der Escape-Sequenz verdoppelt.
 */
function escapeSourceMapMarkers(escapedValue: string): string {
	return escapedValue
		.replaceAll(markerStart, '\\u0001')
		.replaceAll(markerEnd, '\\u0002');
}
