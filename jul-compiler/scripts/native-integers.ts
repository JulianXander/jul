import { createRandom } from '../src/test-util.js';
import { runNative } from './native-run.js';

/**
 * Rechnet nativ mit zufälligen Integern und vergleicht mit bigint. Fehler im Übertrag oder in der geschätzten Stelle einer Division zeigen
 * sich nur bei seltenen Werten: Stellen aus lauter Nullen oder Einsen und Zahlen neben den Grenzen von 32, 53 und 64 Bit.
 */

export interface IntegerDifference {
	readonly first: bigint;
	readonly second: bigint;
	readonly expected: string;
	readonly actual: string;
}

const pairsPerList = 100;

function createPairs(seed: number, count: number): [bigint, bigint][] {
	const random = createRandom(seed);
	const int = (max: number): number => Math.floor(random() * (max + 1));
	const digits = [0n, 1n, 2n ** 31n - 1n, 2n ** 31n, 2n ** 32n - 2n, 2n ** 32n - 1n];
	const createDigit = (): bigint => int(1)
		? digits[int(digits.length - 1)]!
		: BigInt(int(2 ** 32 - 1));
	const createMagnitude = (length: number): bigint => Array.from({ length: length }, createDigit).reduce((value, digit) => value << 32n | digit, 0n);
	const creators: (() => bigint)[] = [
		() => createMagnitude(1 + int(5)),
		() => createMagnitude(1 + int(5)) >> BigInt(int(31)),
		// Neben den Grenzen von int32, Float, int64 und den Stellen dahinter
		() => 2n ** BigInt([31, 32, 53, 63, 64, 96, 128][int(6)]!) + BigInt(int(4) - 2),
		// Genau in der Mitte zwischen zwei Floats und daneben
		() => ((createMagnitude(2) >> 11n | 2n ** 52n) * 2n + 1n << BigInt(int(100))) + BigInt(int(2) - 1),
		// Der größte Float und was darüber liegt
		() => 2n ** 1024n - 2n ** 970n + BigInt(int(2) - 1),
		() => BigInt(int(20)),
	];
	const create = (): bigint => {
		// Die Grenze des Floats ist selten interessant und lang.
		const value = creators[int(int(9) ? 3 : creators.length - 1)]!();
		return int(1) ? -value : value;
	};
	return Array.from({ length: count }, () => {
		const first = create();
		const second = create();
		switch (int(9)) {
			case 0:
				return [first, first];
			case 1:
				return [first, -first];
			case 2:
				// Der Rest einer Division, die knapp nicht aufgeht
				return [first * second + BigInt(int(2) - 1), second];
			default:
				return [first, second];
		}
	});
}

function calculate(first: bigint, second: bigint): string {
	const float = Number(first);
	return [
		first + second,
		first - second,
		first * second,
		second && first % second,
		first > second ? first : second,
		first > second,
		first === second,
		Number.isFinite(float) ? float : 'Float overflow.',
		Number.isFinite(float) ? BigInt(float) : 0,
	].join(' ');
}

export function compareIntegers(seed: number, count: number, folderPath: string): IntegerDifference[] {
	const pairs = createPairs(seed, count);
	const code = [
		'parse = (text: Text) :> Integer =>',
		'\tvalue = parseInteger(text)',
		'\tvalue ?',
		'\t\t[Error] => crash(value/message)',
		'\t\t() => value',
		'rest = (dividend: Integer divisor: Integer) :> Integer =>',
		'\tdivisor ?',
		'\t\t[0] => 0',
		'\t\t() => dividend.modulo(divisor)',
		'showFloat = (value: Integer) :> Text =>',
		'\tfloat = rationalToFloat(value)',
		'\tfloat ?',
		'\t\t[Error] => §§(float/message) 0§',
		'\t\t() => §§(float) §(floatToInteger(float §nearest§))§',
		'showBoolean = (value: Boolean) :> Text =>',
		'\tvalue ?',
		'\t\t[true] => §true§',
		'\t\t() => §false§',
		'show = (first: Integer second: Integer) =>',
		'\tlog(',
		'\t\t§§(first.add(second)) §(first.subtract(second)) §(first.multiply(second)) §(rest(first second)) §(maxInteger(first second))§',
		'\t\tshowBoolean(first.greaterInteger(second))',
		'\t\tshowBoolean(first.equal(second))',
		'\t\tshowFloat(first)',
		'\t)',
		'showAll = (pairs: List([Text Text])) => pairs.forEach((pair = value) => show(parse(pair/1) parse(pair/2)))',
		...Array.from({ length: Math.ceil(count / pairsPerList) }, (_, index) =>
			`showAll([${pairs.slice(index * pairsPerList, (index + 1) * pairsPerList).map(([first, second]) => `[§${first}§ §${second}§]`).join(' ')}])`),
	].join('\n');
	const lines = runNative(code, folderPath);
	return pairs.flatMap(([first, second], index): IntegerDifference[] => {
		const expected = calculate(first, second);
		const actual = lines[index] ?? '';
		return expected === actual
			? []
			: [{ first: first, second: second, expected: expected, actual: actual }];
	});
}
