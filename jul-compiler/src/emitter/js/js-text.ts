import * as runtime from '../../runtime/runtime.js';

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

/** Zeilenumbrüche beenden ein Regex-Literal. */
const notInRegexLiteral = /[\n\r\u2028\u2029]/;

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
	return value
		.replaceAll('\\', '\\\\')
		.replaceAll('`', '\\`')
		.replaceAll('${', '\\${')
		.replaceAll('\r', '\\r');
}

function escapeStringForSingleQuoteJs(value: string): string {
	return value
		.replaceAll('\\', '\\\\')
		.replaceAll('\'', '\\\'')
		.replaceAll('\n', '\\n')
		.replaceAll('\r', '\\r');
}

/**
 * Das JS einer untypisierten .json-Datei, ohne Umweg über einen Syntaxbaum. Dieselben Werte wie
 * der Baum aus jsonValueToParsedExpressions: Integer kanonisch, Brüche als _Fraction, Dictionaries als
 * Objekte, null und leere Kollektionen als undefined. Die Runtime-Namen entstehen beim Erzeugen, das
 * JS danach zu durchsuchen wäre bei großen Dateien teuer.
 */
export function jsonValueToJs(value: runtime.JsonValue, moduleJs: string): { js: string; runtimeNames: string[]; } {
	const runtimeNames = new Set<string>();
	const js = `var ${moduleJs} = ${jsonValueToJsExpression(value, runtimeNames)};`;
	return { js: js, runtimeNames: [...runtimeNames] };
}

function jsonValueToJsExpression(value: runtime.JsonValue | null, runtimeNames: Set<string>): string {
	switch (typeof value) {
		case 'bigint':
			return integerToJs(value);
		case 'number':
			// _parseJson liefert ganze Zahlen im sicheren Bereich als number (kanonisch), nie einen Float
			return '' + value;
		case 'boolean':
			return '' + value;
		case 'string':
			// Ein JSON-String-Literal ist auch ein gültiges JS-Literal.
			return JSON.stringify(value);
		case 'object': {
			if (value === null) {
				return 'undefined';
			}
			if (Array.isArray(value)) {
				return `[${value.map(element => jsonValueToJsExpression(element, runtimeNames)).join(',')}]`;
			}
			if (value instanceof runtime._Fraction) {
				runtimeNames.add('_Fraction');
				return fractionToJs(value.numerator, value.denominator);
			}
			const fieldsJs = Object.entries(value).map(([key, fieldValue]) => {
				return `${JSON.stringify(key)}:${jsonValueToJsExpression(fieldValue, runtimeNames)}`;
			});
			return `{${fieldsJs.join(',')}}`;
		}
		case 'undefined':
			return 'undefined';
		default:
			throw new Error(`Unexpected jsonValue type: ${typeof value}`);
	}
}
