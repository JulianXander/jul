import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import type { ParsedDocuments } from '../src/checker/checker.js';
import { compileC, getOwnMachine } from '../src/cli/native-build.js';
import { createNativeProgram } from '../src/emitter/c/native-program.js';
// Lädt die core-lib für den Checker
import '../src/project/node-host.js';
import { createInMemoryHost, loadFile } from '../src/project/project-loader.js';
import { parseFloat } from '../src/runtime/runtime.js';
import { createRandom } from '../src/test-util.js';

/**
 * Vergleicht, wie parseFloat zufällige Zahlen liest und wie sie als Text aussehen. Nativ steht beides in runtime.c, und Fehler darin zeigen
 * sich nur bei seltenen Werten: neben Zweierpotenzen, bei winzigen Zahlen und bei mehr Ziffern, als ein Float hat.
 */

export interface FloatDifference {
	readonly text: string;
	readonly expected: string;
	readonly actual: string;
}

const textsPerList = 200;

function createTexts(seed: number, count: number): string[] {
	const random = createRandom(seed);
	const int = (max: number): number => Math.floor(random() * (max + 1));
	const view = new DataView(new ArrayBuffer(8));
	const createFromBits = (exponent: number, high: number, low: number): number => {
		view.setUint32(0, (exponent << 20 | high) >>> 0);
		view.setUint32(4, low);
		return view.getFloat64(0);
	};
	const createDigits = (base: number, length: number): string => Array.from({ length: length }, () => int(base - 1).toString(base)).join('');
	const creators: (() => string)[] = [
		// Beliebige Bitmuster, auch winzige Zahlen (exponent 0)
		() => String(createFromBits(int(0x7FE), int(0xFFFFF), int(0xFFFFFFFF))),
		() => String(createFromBits(0, int(0xFFFFF), int(0xFFFFFFFF))),
		// Zweierpotenzen und ihre Nachbarn
		() => String(createFromBits(int(0x7FE), 0, int(2))),
		// Um die Grenzen, an denen die Schreibweise wechselt
		() => String(random() * 10 ** (int(30) - 8)),
		() => `${int(1) ? '-' : ''}${createDigits(10, 1 + int(25))}.${createDigits(10, int(25))}`,
		() => `${createDigits(10, 1 + int(20))}e${int(1) ? '-' : ''}${int(330)}`,
		() => `0x${createDigits(16, 1 + int(20))}`,
		() => `0o${createDigits(8, 1 + int(30))}`,
		() => `0b${createDigits(2, 1 + int(90))}`,
	];
	return Array.from({ length: count }, (_, index) => creators[index % creators.length]!());
}

export function compareFloats(seed: number, count: number, folderPath: string): FloatDifference[] {
	const texts = createTexts(seed, count);
	const lists = Array.from({ length: Math.ceil(count / textsPerList) }, (_, index) => texts.slice(index * textsPerList, (index + 1) * textsPerList));
	const code = [
		'show = (text: Text) =>',
		'\tvalue = parseFloat(text)',
		'\tvalue ?',
		'\t\t[Error] => value/message',
		'\t\t() => §§(value)§',
		'showAll = (texts: List(Text)) => texts.forEach((text = value) => log(show(text)))',
		...lists.map(list => `showAll([${list.map(text => `§${text}§`).join(' ')}])`),
	].join('\n');
	const documents: ParsedDocuments = {};
	loadFile('main.jul', documents, createInMemoryHost({ 'main.jul': code }));
	const native = createNativeProgram('main.jul', documents);
	if (native.type === 'errors') {
		throw new Error(native.errors.map(({ message }) => message).join('\n'));
	}
	mkdirSync(folderPath, { recursive: true });
	writeFileSync(join(folderPath, 'program.c'), native.c);
	const programPath = resolve(compileC(folderPath, getOwnMachine(), { checkLeaks: true, isOptimized: false }));
	const { stdout, stderr } = spawnSync(programPath, [], { encoding: 'utf8', timeout: 20000 });
	const lines = `${stdout}${stderr}`.split('\n');
	return texts.flatMap((text, index): FloatDifference[] => {
		const value = parseFloat(text);
		const expected = value instanceof Error
			? value.message
			: String(value);
		const actual = lines[index] ?? '';
		return expected === actual
			? []
			: [{ text: text, expected: expected, actual: actual }];
	});
}
