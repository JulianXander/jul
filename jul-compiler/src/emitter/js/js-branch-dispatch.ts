import type { BranchTest, LiteralValue, ValueKind } from '../../checker/branch-dispatch.js';
import { integerToJs, stringToJs } from './js-text.js';

/**
 * Der Test, ob ein Wert zu einem Zweig passt, als JS. argumentJs ist ein Name oder Literal und darf mehrmals dastehen. Das
 * Ergebnis bindet mindestens so stark wie ||. useRuntimeName bekommt jeden Namen, den der Test aus der Runtime braucht.
 */
export function branchTestToJs(test: BranchTest, argumentJs: string, useRuntimeName: (name: string) => string): string {
	switch (test.kind) {
		case 'always':
			return 'true';
		case 'never':
			return 'false';
		case 'valueKind':
			return valueKindTestToJs(test.kinds, test.otherKinds, argumentJs, useRuntimeName);
		case 'literal':
			return `${argumentJs} === ${literalValueToJs(test.value)}`;
		case 'literals':
			return test.values
				.map(value => `${argumentJs} === ${literalValueToJs(value)}`)
				.join(' || ');
		case 'field':
			return test.values
				.map(value => `${argumentJs}?.[${stringToJs(test.name)}] === ${literalValueToJs(value)}`)
				.join(' || ');
		case 'bound': {
			const compareJs = `${argumentJs} ${test.relation === 'greater' ? '>' : '<'} ${literalValueToJs(test.value)}`;
			if (!test.guarded) {
				return compareJs;
			}
			// Ohne Test der Art wäre der Vergleich falsch: '5' > 1 ist in JS true.
			const numberTestJs = test.family === 'integer'
				? `(${singleKindTestToJs('number', argumentJs, false, useRuntimeName)} || ${singleKindTestToJs('largeInteger', argumentJs, false, useRuntimeName)})`
				: singleKindTestToJs('number', argumentJs, false, useRuntimeName);
			return `(${numberTestJs} && ${compareJs})`;
		}
		case 'not':
			return `!(${branchTestToJs(test.test, argumentJs, useRuntimeName)})`;
		default: {
			const assertNever: never = test;
			throw new Error(`Unexpected BranchTest ${(assertNever as BranchTest).kind}`);
		}
	}
}

/**
 * Getestet wird die billigere Seite: die gesuchten Arten direkt oder die übrigen verneint. Bei Gleichstand die
 * gesuchten, das liest sich wie der branch selbst.
 */
function valueKindTestToJs(kinds: ValueKind[], otherKinds: ValueKind[], argumentJs: string, useRuntimeName: (name: string) => string): string {
	return getKindsCost(kinds) <= getKindsCost(otherKinds)
		? kinds.map(kind => singleKindTestToJs(kind, argumentJs, false, useRuntimeName)).join(' || ')
		: otherKinds.map(kind => singleKindTestToJs(kind, argumentJs, true, useRuntimeName)).join(' && ');
}

function getKindsCost(kinds: ValueKind[]): number {
	return kinds.reduce((sum, kind) => sum + getKindCost(kind), 0);
}

function getKindCost(kind: ValueKind): number {
	switch (kind) {
		case 'empty':
			return 0;
		case 'boolean':
		case 'number':
		case 'largeInteger':
		case 'text':
		case 'function':
			return 1;
		case 'list':
		case 'date':
		case 'blob':
		case 'error':
		case 'regex':
		case 'fraction':
		case 'stream':
			return 2;
		case 'dictionary':
			// Kein einzelner Vergleich: Auch Array, Date, Error usw. sind Objekte. Die andere Seite hat immer einen.
			return Infinity;
		default: {
			const assertNever: never = kind;
			throw new Error(`Unexpected ValueKind ${assertNever}`);
		}
	}
}

/** Was typeof für die Art liefert */
const valueKindTypeofs = {
	boolean: 'boolean',
	number: 'number',
	largeInteger: 'bigint',
	text: 'string',
	function: 'function',
};

const valueKindClasses = {
	date: 'Date',
	blob: 'Blob',
	error: 'Error',
	regex: 'RegExp',
	fraction: '_Fraction',
};

function singleKindTestToJs(kind: ValueKind, argumentJs: string, negated: boolean, useRuntimeName: (name: string) => string): string {
	switch (kind) {
		case 'empty':
			return `${argumentJs} ${negated ? '!==' : '==='} undefined`;
		case 'boolean':
		case 'number':
		case 'largeInteger':
		case 'text':
		case 'function':
			return `typeof ${argumentJs} ${negated ? '!==' : '==='} '${valueKindTypeofs[kind]}'`;
		case 'list':
			return `${negated ? '!' : ''}Array.isArray(${argumentJs})`;
		case 'stream':
			return `${negated ? '!' : ''}${useRuntimeName('_isStream')}(${argumentJs})`;
		case 'date':
		case 'blob':
		case 'error':
		case 'regex':
		case 'fraction': {
			const classJs = kind === 'fraction'
				? useRuntimeName(valueKindClasses.fraction)
				: valueKindClasses[kind];
			const instanceTestJs = `${argumentJs} instanceof ${classJs}`;
			return negated
				? `!(${instanceTestJs})`
				: instanceTestJs;
		}
		case 'dictionary':
			throw new Error('no single test for dictionary');
		default: {
			const assertNever: never = kind;
			throw new Error(`Unexpected ValueKind ${assertNever}`);
		}
	}
}

function literalValueToJs(value: LiteralValue | undefined): string {
	switch (typeof value) {
		case 'bigint':
			return integerToJs(value);
		case 'string':
			return stringToJs(value);
		case 'undefined':
			return 'undefined';
		default:
			return String(value);
	}
}
