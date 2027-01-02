import * as runtime from '../../src/runtime/runtime.js';
import { createRandom } from '../../src/test-util.js';
import { runNative } from './native-run.js';

/**
 * Rechnet nativ exakt mit zufälligen Integern und ihren Brüchen und vergleicht mit bigint und der JS-Runtime. Fehler im Übertrag oder in der geschätzten Stelle einer Division zeigen
 * sich nur bei seltenen Werten: Stellen aus lauter Nullen oder Einsen und Zahlen neben den Grenzen von 32, 53 und 64 Bit.
 */

export interface NumberDifference {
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
		// Als Nenner ergibt er einen der kleinsten Floats, die weniger Bits haben.
		() => createMagnitude(33 + int(1)),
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

function calculateFraction(first: bigint, second: bigint): unknown[] {
	const [dividend, divisor] = [first, second].map(runtime._toCanonicalInteger) as [runtime.RuntimeInteger, runtime.RuntimeInteger];
	const fraction = runtime.divide(dividend, divisor);
	const float = runtime.rationalToFloat(fraction);
	return [
		fraction,
		runtime.add(fraction, dividend),
		runtime.subtract(fraction, runtime.divide(1, 3)),
		runtime.multiply(fraction, fraction),
		runtime.divide(fraction, divisor),
		runtime.roundUp(fraction),
		float instanceof Error ? float.message : float,
	];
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
		...second ? calculateFraction(first, second) : ['-'],
	].join(' ');
}

export function compareNumbers(seed: number, count: number, folderPath: string): NumberDifference[] {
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
		'showRational = (value: Rational) :> Text =>',
		'\tfloat = rationalToFloat(value)',
		'\tfloat ?',
		'\t\t[Error] => float/message',
		'\t\t() => §§(float)§',
		'showFraction = (dividend: Integer divisor: Integer) :> Text =>',
		'\tdivisor ?',
		'\t\t[0] => §-§',
		'\t\t() =>',
		'\t\t\tfraction = dividend.divide(divisor)',
		'\t\t\t§§(fraction) §(fraction.add(dividend)) §(fraction.subtract(1/3)) §(fraction.multiply(fraction)) §(fraction.divide(divisor)) §(roundUp(fraction)) §(showRational(fraction))§',
		'showBoolean = (value: Boolean) :> Text =>',
		'\tvalue ?',
		'\t\t[true] => §true§',
		'\t\t() => §false§',
		'log = systemLog/write',
		'show = (first: Integer second: Integer) =>',
		'\tlog(',
		'\t\t§§(first.add(second)) §(first.subtract(second)) §(first.multiply(second)) §(rest(first second)) §(maxInteger(first second))§',
		'\t\tshowBoolean(first.greaterInteger(second))',
		'\t\tshowBoolean(first.equal(second))',
		'\t\tshowFloat(first)',
		'\t\tshowFraction(first second)',
		'\t)',
		'showAll = (pairs: List([Text Text])) => pairs.forEach((pair) => show(parse(pair/1) parse(pair/2)))',
		...Array.from({ length: Math.ceil(count / pairsPerList) }, (_, index) =>
			`showAll([${pairs.slice(index * pairsPerList, (index + 1) * pairsPerList).map(([first, second]) => `[§${first}§ §${second}§]`).join(' ')}])`),
	].join('\n');
	const lines = runNative(code, folderPath);
	return pairs.flatMap(([first, second], index): NumberDifference[] => {
		const expected = calculate(first, second);
		const actual = lines[index] ?? '';
		return expected === actual
			? []
			: [{ first: first, second: second, expected: expected, actual: actual }];
	});
}
