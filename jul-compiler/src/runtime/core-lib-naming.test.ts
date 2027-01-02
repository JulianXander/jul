import { expect } from 'chai';
import { readFileSync } from 'fs';
import { join } from 'path';

import { checkTypes } from '../checker/checker.js';
import { ErrorCode } from '../compiler-errors.js';
import { parseCode } from '../parser/parser.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { forEachChild, ParseParameterField, PositionedExpression } from '../syntax-tree.js';

// Die Regeln stehen in docs/naming.md. Hier stehen die Wortlisten und die Ausnahmen dazu.

//#region Listen

/** Das erste Wort eines Funktionsnamens */
const verbs = [
	'add', 'advance', 'aggregate', 'assert', 'combine', 'compare', 'complete', 'crash', 'create', 'delay', 'divide', 'draw',
	'escape', 'exists', 'filter', 'find', 'flat', 'flatten', 'for', 'get', 'has', 'import', 'join', 'map', 'match', 'multiply',
	'parse', 'push', 'remove', 'repeat', 'round', 'run', 'set', 'shuffle', 'slice', 'sort', 'split', 'start', 'subscribe',
	'subtract', 'take', 'test', 'to', 'write',
];

/** Funktionen, deren Name kein Verb ist: eine reine Ableitung oder ein Stream ohne Quelle, sonst mit Grund */
const nouns: { [name: string]: string; } = {
	blobRequest$: 'Stream ohne Quelle',
	completed$: 'Stream ohne Quelle',
	error: 'reine Ableitung aus der Meldung',
	interval$: 'Stream ohne Quelle',
	length: 'reine Ableitung',
	maxFloat: 'reine Ableitung',
	maxInteger: 'reine Ableitung',
	modulo: 'reine Ableitung',
	native: 'Anmerkung an einem Wert, kein Aufruf zur Laufzeit',
	range: 'reine Ableitung',
	textRequest$: 'Stream ohne Quelle',
};

/** Prädikate ohne is oder has: Sie stehen an der Stelle von Operatoren und Quantoren. */
const predicatesWithoutPrefix = ['all', 'and', 'equal', 'exists', 'greaterFloat', 'greaterInteger', 'not', 'or'];

/** Vergleiche und Verknüpfungen stehen an der Stelle von Operatoren, ihr erstes Wort ist kein Verb. */
const operators = ['all', 'and', 'equal', 'greaterFloat', 'greaterInteger', 'not', 'or'];

const forbiddenWords = ['args', 'cb', 'cfg', 'ctx', 'fn', 'idx', 'len', 'ms', 'num', 'opts', 'str'];

const callbackNames = ['callback', 'compare', 'getKey', 'getValue', 'listener', 'predicate', 'transform'];

//#endregion Listen

interface FunctionName {
	readonly name: string;
	/** Der Rückgabetyp, wie er geschrieben ist */
	readonly returnType: string;
}

interface Parameter {
	readonly name: string;
	readonly typeText: string;
	/** Nur bei einem Callback der Rückgabetyp */
	readonly callbackReturnType: string | undefined;
}

function collectNames(code: string): { functions: FunctionName[]; parameters: Parameter[]; names: string[]; } {
	const parsed = parseCode(code, 'core-lib.jul');
	const rows = code.split('\n');
	const getText = ({ startRowIndex, startColumnIndex, endRowIndex, endColumnIndex }: PositionedExpression): string =>
		startRowIndex === endRowIndex
			? rows[startRowIndex]!.slice(startColumnIndex, endColumnIndex)
			: [
				rows[startRowIndex]!.slice(startColumnIndex),
				...rows.slice(startRowIndex + 1, endRowIndex),
				rows[endRowIndex]!.slice(0, endColumnIndex),
			].join(' ').trim();
	const functions: FunctionName[] = [];
	const parameters: Parameter[] = [];
	const names: string[] = [];
	const addFunction = (name: string, type: PositionedExpression | undefined): void => {
		if (type?.type === 'functionTypeLiteral' || type?.type === 'functionLiteral') {
			functions.push({ name: name, returnType: type.returnType ? getText(type.returnType) : '' });
		}
	};
	const addParameter = ({ name: { name }, typeGuard }: ParseParameterField): void => {
		names.push(name);
		parameters.push({
			name: name,
			typeText: typeGuard ? getText(typeGuard) : '',
			callbackReturnType: typeGuard?.type === 'functionTypeLiteral'
				? getText(typeGuard.returnType)
				: undefined,
		});
	};
	const visit = (expression: PositionedExpression): undefined => {
		switch (expression.type) {
			case 'definition': {
				const { name: { name }, value } = expression;
				names.push(name);
				const nativeType = value?.type === 'functionCall'
					&& value.functionExpression?.type === 'reference'
					&& value.functionExpression.name.name === 'native'
					? value.arguments?.values[0]
					: value;
				addFunction(name, nativeType as PositionedExpression | undefined);
				break;
			}
			case 'singleDictionaryTypeField': {
				const name = expression.name.type === 'name' || expression.name.type === 'reference'
					? getText(expression.name)
					: undefined;
				if (name) {
					names.push(name);
					addFunction(name, expression.typeGuard);
				}
				break;
			}
			case 'parameters':
				expression.singleFields.forEach(addParameter);
				if (expression.rest) {
					addParameter(expression.rest);
				}
				break;
			default:
				break;
		}
		forEachChild(expression, visit);
		return undefined;
	};
	parsed.syntax.expressions!.forEach(visit);
	return { functions: functions, parameters: parameters, names: names };
}

const getWords = (name: string): string[] => name.replace(/\$$/, '').split(/(?=[A-Z])/).map(word => word.toLowerCase());
const isTypeName = (name: string): boolean => /^[A-Z]/.test(name);
const returnsBoolean = (returnType: string): boolean => /^(Boolean$|Is\()/.test(returnType);

/** Je Regel die Verstöße in code, als Funktion, damit jede Regel einen Gegentest hat. */
const rules = {
	verb: (code: string) => collectNames(code).functions
		.filter(({ name }) => !isTypeName(name)
			&& !(name in nouns)
			&& !operators.includes(name)
			&& !verbs.includes(getWords(name)[0]!))
		.map(({ name }) => name),
	promise: (code: string) => collectNames(code).functions
		.filter(({ name, returnType }) => {
			switch (isTypeName(name) ? undefined : getWords(name)[0]) {
				case 'is':
				case 'has':
					return !returnsBoolean(returnType);
				case 'find':
					return !returnType.includes('[]');
				case 'parse':
					return !returnType.includes('Error');
				default:
					return false;
			}
		})
		.map(({ name }) => name),
	predicate: (code: string) => collectNames(code).functions
		.filter(({ name, returnType }) => !isTypeName(name)
			&& returnsBoolean(returnType)
			&& !['is', 'has'].includes(getWords(name)[0]!)
			&& !predicatesWithoutPrefix.includes(name))
		.map(({ name }) => name),
	typeParameter: (code: string) => collectNames(code).parameters
		.filter(({ name, typeText, callbackReturnType }) => !callbackReturnType
			&& isTypeName(name) !== /\bType\b/.test(typeText))
		.map(({ name }) => name),
	streamCallback: (code: string) => collectNames(code).parameters
		.filter(({ name, callbackReturnType }) => callbackReturnType !== undefined
			&& name.endsWith('$') !== /^(Finite)?Stream\(/.test(callbackReturnType))
		.map(({ name }) => name),
	abbreviation: (code: string) => [...new Set(collectNames(code).names
		.filter(name => getWords(name).some(word => forbiddenWords.includes(word))))],
	callback: (code: string) => [...new Set(collectNames(code).parameters
		.filter(({ name, callbackReturnType }) => callbackReturnType !== undefined
			&& !callbackNames.includes(name.replace(/\$$/, '')))
		.map(({ name }) => name))],
	conversion: (code: string) => collectNames(code).functions
		.filter(({ name }) => /[a-z]To[A-Z]/.test(name))
		.map(({ name }) => name),
};

describe('Namen in core-lib.jul', () => {
	const coreLibPath = join(import.meta.dirname, 'core-lib.jul');
	const coreLib = readFileSync(coreLibPath, 'utf8');
	function getWarnings(code: ErrorCode): string[] {
		const parsed = parseCode(coreLib, coreLibPath);
		checkTypes(parsed, {});
		return parsed.checked!.errors
			.filter(error => error.code === code)
			.map(error => `${error.startRowIndex + 1}: ${error.message}`);
	}

	it('Typen beginnen groß, Werte klein', () => {
		expect(getWarnings(ErrorCode.namingCase)).to.deep.equal([]);
	});
	it('$ genau bei Streams', () => {
		expect(getWarnings(ErrorCode.streamSuffix)).to.deep.equal([]);
	});
	it('$ an einem Callback nach seinem Rückgabetyp', () => {
		expect(rules.streamCallback(coreLib)).to.deep.equal([]);
	});
	it('Parameter mit Typ in PascalCase, sonst camelCase', () => {
		expect(rules.typeParameter(coreLib)).to.deep.equal([]);
	});
	it('eine Funktion heißt nach einem Verb der Liste', () => {
		expect(rules.verb(coreLib)).to.deep.equal([]);
	});
	it('ein Verb hält seine Zusage', () => {
		expect(rules.promise(coreLib)).to.deep.equal([]);
	});
	it('ein Prädikat beginnt mit is oder has', () => {
		expect(rules.predicate(coreLib)).to.deep.equal([]);
	});
	it('keine Abkürzungen', () => {
		expect(rules.abbreviation(coreLib)).to.deep.equal([]);
	});
	it('ein Callback heißt nach seiner Rolle', () => {
		expect(rules.callback(coreLib)).to.deep.equal([]);
	});
	it('to nennt nur das Ziel', () => {
		expect(rules.conversion(coreLib)).to.deep.equal([]);
	});
	it('jede Ausnahme steht noch für eine Definition', () => {
		const { functions } = collectNames(coreLib);
		const existing = new Set(functions.map(({ name }) => name));
		const outdated = [...Object.keys(nouns), ...predicatesWithoutPrefix, ...operators]
			.filter(name => !existing.has(name));
		expect(outdated).to.deep.equal([]);
	});

	describe('Gegenproben', () => {
		it('unbekanntes Verb', () => {
			expect(rules.verb('lastElement = native((values: Any) -> Any)')).to.deep.equal(['lastElement']);
		});
		it('gebrochene Zusage, auch in einem Feld eines Records', () => {
			expect(rules.promise('T = [findX: () -> Any]\nparseX = native((text: Text) -> Any)')).to.deep.equal(['findX', 'parseX']);
		});
		it('Prädikat ohne is', () => {
			expect(rules.predicate('empty = native((value: Any) -> Boolean)')).to.deep.equal(['empty']);
		});
		it('Typparameter klein, Wertparameter groß', () => {
			expect(rules.typeParameter('f = native((element: Type Index: Integer) -> Any)')).to.deep.equal(['element', 'Index']);
		});
		it('$ an einem Callback ohne Stream', () => {
			expect(rules.streamCallback('f = native((transform$: () :> Any) -> Any)')).to.deep.equal(['transform$']);
		});
		it('Abkürzung', () => {
			expect(rules.abbreviation('f = native((delayMs: Float ...args: List(Any)) -> Any)')).to.deep.equal(['delayMs', 'args']);
		});
		it('Callback mit eigenem Namen', () => {
			expect(rules.callback('f = native((iteratee: () ~> []) -> Any)')).to.deep.equal(['iteratee']);
		});
		it('to mit Quelle', () => {
			expect(rules.conversion('floatToInteger = native((value: Float) -> Integer)')).to.deep.equal(['floatToInteger']);
		});
	});
});
