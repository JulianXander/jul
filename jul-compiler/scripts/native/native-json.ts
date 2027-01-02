import { _parseJson, toJson } from '../../src/runtime/runtime.js';
import { createRandom } from '../../src/test-util.js';
import { runNative } from './native-run.js';

/**
 * Liest nativ zufällige JSON-Texte und schreibt das Ergebnis wieder als JSON, verglichen mit der JS-Runtime. Gut die Hälfte der Texte ist
 * verändert und damit meist ungültig, dann zählt der Text des Fehlers.
 */

export interface JsonDifference {
	readonly text: string;
	readonly expected: string;
	readonly actual: string;
}

function createTexts(seed: number, count: number): string[] {
	const random = createRandom(seed);
	const int = (max: number): number => Math.floor(random() * (max + 1));
	const pick = <T>(values: readonly T[]): T => values[int(values.length - 1)]!;
	const repeat = (max: number, create: () => string, separator = ''): string => Array.from({ length: int(max) }, create).join(separator);
	const createSpace = (): string => int(3)
		? ''
		: pick([' ', '\n', '\t', '\r', ' \n ']);
	const createDigits = (): string => pick(['0', '1', '9', '10', '9007199254740992', `${1 + int(9)}${repeat(40, () => String(int(9)))}`]);
	const createNumber = (): string => [
		pick(['', '-']),
		createDigits(),
		int(2) ? '' : `.${repeat(3, () => '0')}${createDigits()}`,
		int(2) ? '' : `${pick(['e', 'E'])}${pick(['', '+', '-'])}${pick(['0', '3', '007', '25', '10000', '10001', '99999999999999999999'])}`,
	].join('');
	const characters = ['a', 'B', '1', ' ', '/', 'ä', '€', '\uffff', '😀', '\x7f', '\\"', '\\\\', '\\/', '\\b', '\\f', '\\n', '\\r', '\\t', '\\u0000', '\\u001F', '\\u00e4', '\\u20AC', '\\uD83D\\uDE00'];
	const createText = (): string => `"${repeat(6, () => pick(characters))}"`;
	const createItem = (depth: number): string => `${createSpace()}${createValue(depth)}${createSpace()}`;
	const createValue = (depth: number): string => {
		switch (int(depth ? 7 : 3)) {
			case 0:
				return pick(['null', 'true', 'false']);
			case 1:
				return createNumber();
			case 2:
			case 3:
				return createText();
			case 4:
			case 5:
				return `[${repeat(4, () => createItem(depth - 1), ',')}]`;
			default:
				// Kurze Schlüssel kommen auch doppelt vor.
				return `{${repeat(int(9) ? 5 : 40, () => `${createSpace()}${int(1) ? createText() : pick(['"a"', '"b"', '"__proto__"', '"10"', '"9"'])}${createSpace()}:${createItem(depth - 1)}`, ',')}}`;
		}
	};
	const inserted = ['"', '\\', '\\u', '\\ud83d', '\\ude00', '\\q', '\\😀', '😀', ',', ':', '[', ']', '{', '}', '-', '.', 'e', '0', '1', 'n', 't', ' ', '\n', '\u0001', '\u0000', '\u00a0'];
	/** Schneidet ab, löscht oder fügt ein, nie mitten in einem Zeichen. */
	const change = (text: string): string => {
		const parts = Array.from(text);
		const index = int(parts.length);
		return [
			...parts.slice(0, index),
			...pick([
				[],
				parts.slice(index + 1 + int(2)),
				[pick(inserted), ...parts.slice(index)],
				[pick(inserted), ...parts.slice(index + 1)],
			]),
		].join('');
	};
	return Array.from({ length: count }, (_, index) => {
		const text = createItem(3);
		return index % 2
			? change(text)
			: text;
	});
}

export function compareJson(seed: number, count: number, folderPath: string): JsonDifference[] {
	const texts = createTexts(seed, count);
	const code = [
		'texts = import(§./texts.json§ List(Text))',
		'show = (json: Text) :> Text =>',
		'\tparsed = parseJson(json)',
		'\tparsed ?',
		// Der Fehler nennt Zeichen des Texts, als JSON bleibt er in einer Zeile.
		'\t\t[Error] => §Error §(toJson(parsed/message))§',
		'\t\t() => toJson(parsed)',
		'log = systemLog/write',
		'texts.forEach((text) => log(show(text)))',
	].join('\n');
	const lines = runNative(code, folderPath, { 'texts.json': JSON.stringify(texts) });
	return texts.flatMap((text, index): JsonDifference[] => {
		const parsed = _parseJson(text);
		const expected = parsed instanceof Error
			? `Error ${JSON.stringify(parsed.message)}`
			: toJson(parsed as any) as string;
		const actual = lines[index] ?? '';
		return expected === actual
			? []
			: [{ text: text, expected: expected, actual: actual }];
	});
}
