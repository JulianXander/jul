import { inspect } from 'util';

import { expect } from 'chai';

import { CheckResult, getTypeInfo } from './checker/check-result.js';
import type { ParsedDocuments } from './checker/checker.js';
import { errorInfos, Positioned } from './compiler-errors.js';
import type { BundleEmitOptions } from './emitter/emitter.js';
import { forEachChild, ParseExpressionBase, PositionedExpression } from './syntax-tree.js';

/**
 * Ein Modul ohne Importe, wie es im Bundle unter $$m0 stünde. Ein Test führt sein JS mit der
 * Runtime als Parametern aus und liefert am Ende $$m0.
 */
export const standaloneModule: BundleEmitOptions = {
	moduleJs: '$$m0',
	getImportedModule: () => undefined,
};

// eslint-disable-next-line no-control-regex
const ansiPattern = /\x1b\[[0-9;]*m/g;

/**
 * Entfernt die Farbcodes der Konsolenausgabe, damit ein Test den sichtbaren Text vergleicht.
 */
export function stripAnsi(text: string): string {
	return text.replace(ansiPattern, '');
}

/**
 * Macht aus einer Prüffunktion einen Test-Helfer, der Fehler an der Aufrufstelle meldet, wie
 * t.Helper() in Go. Scheitert eine Prüfung im Helfer, beginnt der Stack beim Aufrufer - der
 * oberste Frame im Testoutput ist dann die Zeile des Falls, nicht die expect-Zeile im Helfer.
 */
export function reportAtCaller<A extends unknown[]>(helper: (...args: A) => void): (...args: A) => void {
	const wrapped = (...args: A): void => {
		try {
			helper(...args);
		}
		catch (error) {
			if (error instanceof Error) {
				Error.captureStackTrace(error, wrapped);
			}
			throw error;
		}
	};
	return wrapped;
}

/** Liegt die Position außerhalb der Datei, sagt das Ergebnis, was daran nicht stimmt. */
export function getPositionProblem(position: Positioned, rows: string[]): string | undefined {
	const { startRowIndex, startColumnIndex, endRowIndex, endColumnIndex } = position;
	// Ein Ende darf am Anfang der Zeile hinter der Datei stehen (Ende ist exklusiv, z.B. bei `() ?`)
	const endsAfterFile = endRowIndex === rows.length && endColumnIndex === 0;
	if (startRowIndex < 0 || startRowIndex >= rows.length || (endRowIndex >= rows.length && !endsAfterFile)) {
		return 'Zeile außerhalb der Datei';
	}
	if (startColumnIndex < 0 || startColumnIndex > rows[startRowIndex]!.length
		|| (!endsAfterFile && endColumnIndex > rows[endRowIndex]!.length)) {
		return 'Spalte außerhalb der Zeile';
	}
	if (startRowIndex > endRowIndex
		|| (startRowIndex === endRowIndex && startColumnIndex > endColumnIndex)) {
		return 'Ende vor Anfang';
	}
	return undefined;
}

/** mulberry32: Zufall mit festem Seed, damit jeder Lauf dieselben Werte prüft. */
export function createRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let mixed = state;
		mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
	};
}

/**
 * Zufällige Grundwerte für Property-Tests, Randwerte eingeschlossen. Derselbe Seed liefert dieselbe Folge.
 */
export function createRandomPrimitives(seed: number) {
	const random = createRandom(seed);
	const int = (max: number): number => Math.floor(random() * (max + 1));
	const pick = <T>(items: readonly T[]): T => items[int(items.length - 1)]!;
	const edgeFloats = [0, 1, Number.MIN_VALUE, Number.MAX_VALUE, Number.MAX_SAFE_INTEGER].flatMap(value => [value, -value]);
	/**
	 * Randwerte, gemischt mit Werten, deren Exponent gleichmäßig über den ganzen Bereich verteilt ist.
	 * Gleichverteilte Werte aus [0, 1) liefen nie über.
	 */
	const float = (): number => int(3)
		? pick([1, -1]) * (1 + random()) * 2 ** (int(2097) - 1074)
		: pick(edgeFloats);
	return { int, pick, float };
}

/**
 * Der Seed der Property-Tests. In der Suite ist er fest, `npm run properties` setzt neue. useCount zählt die
 * Prüfungen, daran erkennt das Skript, welche Tests eine Eigenschaft prüfen.
 */
export const propertyRun = { seed: 42, useCount: 0 };

type RandomValues = { readonly [name: string]: (...args: never[]) => unknown; };

/**
 * Liefert einen Helfer, der eine Eigenschaft für viele zufällige Werte prüft. Seed, Runde und die gezogenen
 * Werte stehen in der Meldung. copies liefert dieselbe Folge noch einmal, je Wert ein gleich gebautes, eigenes
 * Exemplar.
 */
export function createPropertyCheck<T extends RandomValues>(
	createValues: (seed: number) => T,
	formatValue: (value: never) => string = value => inspect(value, { depth: null }),
) {
	return reportAtCaller((check: (values: T, copies: T) => boolean) => {
		const { seed } = propertyRun;
		propertyRun.useCount++;
		let drawnValues: unknown[] = [];
		const values = Object.fromEntries(Object.entries(createValues(seed)).map(([name, createValue]) =>
			[name, (...args: never[]) => {
				const value = createValue(...args);
				drawnValues.push(value);
				return value;
			}])) as unknown as T;
		const copies = createValues(seed);
		for (let round = 0; round < 500; round++) {
			drawnValues = [];
			if (!check(values, copies)) {
				const formattedValues = drawnValues.map(value => `\n  ${formatValue(value as never).replace(/\s+/g, ' ')}`);
				expect.fail(`Seed ${seed}, Runde ${round}, Werte:${formattedValues.join('')}`);
			}
		}
	});
}

/**
 * Prüft die Herkunftsregel von Invalid: Der Typ entsteht nur, wo schon ein Fehler gemeldet ist.
 * Liefert die Positionen (datei:zeile:spalte, 1-basiert) aller Ausdrücke mit Typ Invalid, wenn in
 * keiner der geprüften Dateien ein Fehler mit Schweregrad error steht. Der Fehler darf in einer
 * anderen Datei stehen, weil ein Import den Typ in die importierende Datei trägt.
 */
export function findInvalidWithoutError(documents: ParsedDocuments): string[] {
	const files = Object.values(documents).filter(file => file.checked);
	const hasError = files.some(file => file.checked!.errors.some(error => errorInfos[error.code].severity === 'error'));
	if (hasError) {
		return [];
	}
	const positions: string[] = [];
	const visit = (checkResult: CheckResult, filePath: string, expression: PositionedExpression): undefined => {
		const typeInfo = getTypeInfo(checkResult, expression as ParseExpressionBase);
		if (typeInfo?.type.julType === 'invalid') {
			positions.push(`${filePath}:${expression.startRowIndex + 1}:${expression.startColumnIndex + 1}`);
		}
		forEachChild(expression, child => visit(checkResult, filePath, child));
		return undefined;
	};
	files.forEach(file => {
		file.checked!.expressions?.forEach(expression => visit(file.checkResult!, file.filePath, expression));
	});
	return positions;
}
