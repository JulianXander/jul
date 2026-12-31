export function isDefined<T>(value: T | undefined): value is T {
	return value !== undefined;
}

/**
 * JUL-Name → Name des JS-Exports im generierten Code bzw. in runtime.ts. Einzige Stelle, die
 * diese Abbildung kennt (Emitter und Checker teilen sie sich).
 */
export function escapeReservedJsVariableName(name: string): string {
	if (reservedJsNames.includes(name)) {
		return '_' + name;
	}
	return name;
}

const reservedJsNames: string[] = [
	'abstract',
	'arguments',
	'await',
	'abstract',
	'boolean',
	'break',
	'byte',
	'case',
	'catch',
	'case',
	'char',
	'case',
	'class',
	'const',
	'continue',
	'debugger',
	'default',
	'delete',
	'do',
	'double',
	'else',
	'enum',
	'eval',
	'export',
	'extends',
	'false',
	'final',
	'finally',
	'float',
	'for',
	'function',
	'goto',
	'if',
	'implements',
	'import',
	'in',
	'instanceof',
	'int',
	'interface',
	'let',
	'long',
	'native',
	'new',
	'null',
	'package',
	'private',
	'protected',
	'public',
	'return',
	'short',
	'static',
	'super',
	'switch',
	'synchronized',
	'this',
	'throw',
	'throws',
	'transient',
	'true',
	'try',
	'typeof',
	'var',
	'void',
	'volatile',
	'while',
	'with',
	'yield',

	'Blob',
	'Boolean',
	'Date',
	'Error',
	'Regex',
	'String',
	'Text',
];

export function getValueWithFallback<T>(value: T | null, fallback: T): T {
	return value === null
		? fallback
		: value;
}

//#region Array

export type NonEmptyArray<T> = [T, ...T[]];

export function isNonEmpty<T>(array: T[]): array is NonEmptyArray<T> {
	return !!array.length;
}

export function last<T>(array: NonEmptyArray<T>): T;
export function last<T>(array: ArrayLike<T>): T | undefined;
export function last<T>(array: ArrayLike<T>): T | undefined {
	return array[array.length - 1];
}

export function mapNonEmpty<T, U>(array: NonEmptyArray<T>, fn: (element: T) => U): NonEmptyArray<U> {
	return array.map(fn) as NonEmptyArray<U>;
}

export function toDictionary<T, U>(
	values: T[],
	getKey: (value: T) => string,
	getValue: (value: T) => U,
): { [key: string]: U; } {
	const dictionary: { [key: string]: U; } = {};
	values.forEach(oldValue => {
		const key = getKey(oldValue);
		const newValue = getValue(oldValue);
		dictionary[key] = newValue;
	});
	return dictionary;
}

export function elementsEqual(values1: readonly any[], values2: readonly any[]): boolean {
	if (values1.length !== values2.length) {
		return false;
	}
	for (let index = 0; index < values1.length; index++) {
		const value1 = values1[index];
		const value2 = values2[index];
		if (value1 !== value2) {
			return false;
		}
	}
	return true;
}

//#endregion Array

//#region Dictionary

export function forEach<T>(
	dictionary: { [key: string]: T; },
	iterator: (value: T, key: string) => void,
): void {
	for (const key in dictionary) {
		const element = dictionary[key]!;
		iterator(element, key);
	}
}

export function map<T, U>(
	dictionary: { [key: string]: T; },
	mapFn: (value: T, key: string) => U,
): U[] {
	const mapped: U[] = [];
	for (const key in dictionary) {
		const element = dictionary[key]!;
		mapped.push(mapFn(element, key));
	}
	return mapped;
}

export function mapDictionary<T, U>(
	dictionary: { [key: string]: T; },
	mapFn: (value: T, key: string) => U,
): { [key: string]: U; } {
	const mapped: { [key: string]: U; } = {};
	for (const key in dictionary) {
		const element = dictionary[key]!;
		mapped[key] = (mapFn(element, key));
	}
	return mapped;
}

export function fieldsEqual(values1: { [key: string]: any; }, values2: { [key: string]: any; }): boolean {
	if (Object.keys(values1).length !== Object.keys(values2).length) {
		return false;
	}
	for (const key in values1) {
		const value1 = values1[key];
		const value2 = values2[key];
		if (value1 !== value2) {
			return false;
		}
	}
	return true;
}

//#endregion Dictionary

// function mapFn<Args extends any[], Result1, Result2>(
// 	fn: (...args: Args) => Result1,
// 	transform: (result1: Result1) => Result2,
// ): (...args: Args) => Result2 {
// 	return (...args) => {
// 		const result1 = fn(...args);
// 		const result2 = transform(result1);
// 		return result2;
// 	};
// }

//#region Plattform

const jsPlatforms = ['node', 'browser'] as const;
const linuxPlatforms = ['linux/x64', 'linux/arm64'] as const;
const windowsPlatforms = ['windows/x64', 'windows/arm64'] as const;
const nativePlatforms = [...linuxPlatforms, ...windowsPlatforms] as const;
export const allPlatforms = [...jsPlatforms, ...nativePlatforms] as const;

/**
 * Eine Plattform, die JS ausführt. Nur auf ihr gibt es .ts, .js und npm-Pakete.
 */
export type JsPlatform = typeof jsPlatforms[number];

/**
 * System und Prozessor, auf denen ein natives Programm läuft. Gebaut werden kann es auf jedem anderen Rechner.
 */
export type NativePlatform = typeof nativePlatforms[number];

/**
 * Die Plattform eines Ziels, siehe targets in der jul-config.yaml.
 */
export type Platform = typeof allPlatforms[number];

export type NativeSystem = 'linux' | 'windows';
export type NativeProcessor = 'x64' | 'arm64';

/**
 * Namen für mehrere Plattformen, für Code, der auf jeder davon läuft. Ein Ziel nennt immer eine einzelne Plattform.
 * Die umfassendere steht vor denen, die sie enthält.
 */
export const platformCategories = {
	all: allPlatforms,
	js: jsPlatforms,
	native: nativePlatforms,
	linux: linuxPlatforms,
	windows: windowsPlatforms,
} as const satisfies { readonly [category: string]: readonly Platform[]; };

export type PlatformCategory = keyof typeof platformCategories;

/** Jede Plattform einmal */
export function expandPlatforms(names: readonly (Platform | PlatformCategory)[]): Platform[] {
	return [...new Set(names.flatMap((name): readonly Platform[] =>
		isPlatformCategory(name)
			? platformCategories[name]
			: [name]))];
}

export function isPlatformName(name: string): name is Platform | PlatformCategory {
	return isPlatformCategory(name)
		|| allPlatforms.some(platform => platform === name);
}

function isPlatformCategory(name: string): name is PlatformCategory {
	return Object.hasOwn(platformCategories, name);
}

/**
 * Für Meldungen: so kurz wie möglich, mit einer Oberkategorie statt aller ihrer Plattformen.
 */
export function formatPlatforms(platforms: readonly Platform[]): string {
	const remaining = new Set(platforms);
	const categories = Object.entries(platformCategories).filter(([, members]) => {
		const isComplete = members.every(member => remaining.has(member));
		if (isComplete) {
			members.forEach(member => remaining.delete(member));
		}
		return isComplete;
	});
	return [...categories.map(([category]) => category), ...remaining].join(', ');
}

export function isJsPlatform(platform: Platform): platform is JsPlatform {
	return platform === 'node'
		|| platform === 'browser';
}

export function isNativePlatform(platform: Platform): platform is NativePlatform {
	return !isJsPlatform(platform);
}

export function splitNativePlatform(platform: NativePlatform): { system: NativeSystem; processor: NativeProcessor; } {
	const [system, processor] = platform.split('/') as [NativeSystem, NativeProcessor];
	return { system: system, processor: processor };
}

/**
 * x.node.ts und x.browser.js laufen nur auf der Plattform in ihrem Namen, jede andere .ts/.js-Datei auf allen, die JS
 * ausführen. Der Name entscheidet und nicht der Importeur, sonst hinge die Prüfung einer Datei davon ab, wer sie zuerst lädt.
 */
export function runsOnPlatform(foreignFilePath: string, platform: JsPlatform): boolean {
	const namedPlatform = /\.(node|browser)\.[jt]s$/.exec(foreignFilePath)?.[1];
	return namedPlatform === undefined
		|| namedPlatform === platform;
}

//#endregion Plattform

//#region extension

export enum Extension {
	js = '.js',
	json = '.json',
	jul = '.jul',
	ts = '.ts',
	yaml = '.yaml',
}

export function isValidExtension(extension: string): extension is Extension {
	switch (extension) {
		case Extension.js:
		case Extension.json:
		case Extension.jul:
		case Extension.ts:
		case Extension.yaml:
			return true;
		default:
			return false;
	}
}

/**
 * .ts und .js: fremder Code, den JUL aufruft. Er läuft nur auf Zielen, die JS ausführen.
 */
export function isForeignExtension(extension: string): extension is Extension.ts | Extension.js {
	return extension === Extension.ts
		|| extension === Extension.js;
}

export function removeExtension(path: string): string {
	return path.replace(/\.[^/.]+$/, '');
}

export function changeExtension(
	path: string,
	/**
	 * inklusive . am Anfang
	 */
	newExtension: string,
): string {
	return removeExtension(path) + newExtension;
}

/**
 * Nur in solchen Dateien ist `test` erlaubt, und nur `jul test` lädt sie.
 */
export function isTestFilePath(path: string): boolean {
	return path.endsWith('.test.jul');
}

//#endregion extension

/** Negativ, wenn Position A vor B liegt, 0 bei derselben Position. */
export function comparePositions(rowA: number, columnA: number, rowB: number, columnB: number): number {
	return rowA === rowB
		? columnA - columnB
		: rowA - rowB;
}
