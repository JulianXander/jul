import { createNormalizedUnionType, type IntegerHull } from '../../checker/type-algebra.js';
import { builtinBoolean, builtinEmpty, builtinFloat, builtinInteger, builtinText } from '../../syntax-tree.js';
import { maxSafeBigInt } from './js-text.js';

/** Welche Builtins mit passenden Operandentypen ein JS-Operator werden. */

/** Zur Laufzeit kein Objekt und keine Funktion: Zwei Werte sind genau dann gleich, wenn === es sagt. */
export const primitiveType = createNormalizedUnionType([builtinEmpty, builtinBoolean, builtinText, builtinInteger, builtinFloat]);

export const floatArithmeticOperators: { readonly [functionName: string]: { operatorJs: '+' | '-' | '*' | '/'; maxOperands: number; } | undefined; } = {
	addFloat: { operatorJs: '+', maxOperands: Infinity },
	multiplyFloat: { operatorJs: '*', maxOperands: Infinity },
	subtractFloat: { operatorJs: '-', maxOperands: 2 },
	divideFloat: { operatorJs: '/', maxOperands: 2 },
};

/** Der Helfer der Runtime rechnet im sicheren Bereich mit number und weicht bei Überlauf auf bigint aus. */
export type IntegerHelper = '_addInteger' | '_subtractInteger' | '_multiplyInteger';

export const integerArithmeticOperators: { readonly [functionName: string]: { helperJs: IntegerHelper; minOperands: number; maxOperands: number; } | undefined; } = {
	add: { helperJs: '_addInteger', minOperands: 1, maxOperands: Infinity },
	multiply: { helperJs: '_multiplyInteger', minOperands: 1, maxOperands: Infinity },
	subtract: { helperJs: '_subtractInteger', minOperands: 2, maxOperands: 2 },
};

/** JS-Arrays und -Strings haben höchstens 2^32 - 1 Elemente. */
export const maxJsLength = 4294967295n;

/** Die Grenzen des Ergebnisses, undefined = offen (docs/integer-darstellung.md) */
export function getIntegerOperationBounds(helperJs: IntegerHelper, left: IntegerHull, right: IntegerHull): IntegerHull {
	switch (helperJs) {
		case '_addInteger':
			return {
				min: left.min !== undefined && right.min !== undefined ? left.min + right.min : undefined,
				max: left.max !== undefined && right.max !== undefined ? left.max + right.max : undefined,
			};
		case '_subtractInteger':
			return {
				min: left.min !== undefined && right.max !== undefined ? left.min - right.max : undefined,
				max: left.max !== undefined && right.min !== undefined ? left.max - right.min : undefined,
			};
		case '_multiplyInteger': {
			if (left.min === undefined
				|| left.max === undefined
				|| right.min === undefined
				|| right.max === undefined) {
				return {};
			}
			const products = [
				left.min * right.min,
				left.min * right.max,
				left.max * right.min,
				left.max * right.max,
			];
			return {
				min: products.reduce((first, second) => second < first ? second : first),
				max: products.reduce((first, second) => second > first ? second : first),
			};
		}
	}
}

export function isSafeIntegerHull(bounds: IntegerHull): boolean {
	return bounds.min !== undefined
		&& bounds.max !== undefined
		&& bounds.min >= -maxSafeBigInt
		&& bounds.max <= maxSafeBigInt;
}

/** Ein Produkt ist -0, wenn ein Faktor 0 und der andere negativ ist. Nur mit bekannten Grenzen aufrufen. */
export function mayProduceNegativeZero(left: IntegerHull, right: IntegerHull): boolean {
	const containsZero = (bounds: IntegerHull) => bounds.min! <= 0n && bounds.max! >= 0n;
	return (containsZero(left) && right.min! < 0n)
		|| (containsZero(right) && left.min! < 0n);
}
