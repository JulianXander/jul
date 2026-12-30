import { getFileCheckResult, getTypeInfo } from '../../src/checker/check-result.js';
import { checkTypes, ParsedDocuments } from '../../src/checker/checker.js';
import { dereferenceArgumentTypesNested, openWithBounds, resolveAlias, typeToString } from '../../src/checker/type-algebra.js';
import { errorInfos } from '../../src/compiler-errors.js';
import { emitModule } from '../../src/emitter/js/emitter.js';
import { parseCode } from '../../src/parser/parser.js';
// Lädt die core-lib für den Checker
import '../../src/project/node-host.js';
import * as runtime from '../../src/runtime/runtime.js';
import { CompileTimeType, createCompileTimeTupleType, forEachChildType, ParseExpressionBase } from '../../src/syntax-tree.js';
import { standaloneModule } from '../../src/test-util.js';
import { findLoweringProblems } from '../emitted-js/lowering-check.js';
import { crashMessage, TypedValue } from './soundness-programs.js';

/**
 * Die Prüfung des Soundness-Tests: Ein Programm ohne Fehlermeldung ausführen und das Ergebnis gegen den
 * geprüften Typ halten. Genutzt von soundness.ts (Suche mit vielen Programmen) und soundness.test.ts (fester
 * Seed in der Suite). Hintergrund: docs/testnetz.md.
 */

//#region Wert gegen Typ

const runtimeTypes: { readonly [julType: string]: runtime.RuntimeType; } = {
	any: runtime.Any,
	blob: runtime._Blob,
	boolean: runtime._Boolean,
	date: runtime._Date,
	decimal: runtime.Decimal,
	empty: runtime.Empty,
	error: runtime._Error,
	float: runtime.Float,
	fraction: runtime.Fraction,
	integer: runtime.Integer,
	regex: runtime._Regex,
	text: runtime._Text,
	type: runtime.Type,
};

type Answer = boolean | undefined;

function every(answers: Answer[]): Answer {
	return answers.includes(false)
		? false
		: answers.includes(undefined)
			? undefined
			: true;
}

function negate(answer: Answer): Answer {
	return answer === undefined
		? undefined
		: !answer;
}

function isDictionary(value: unknown): value is { [key: string]: unknown; } {
	return typeof value === 'object'
		&& value !== null
		// Error, Regex, Bruch und Stream sind Objekte einer Klasse.
		&& Object.getPrototypeOf(value) === Object.prototype
		&& !(runtime._julTypeSymbol in value);
}

const anyStream = runtime.Stream(runtime.Any);

function isStream(value: unknown): value is Parameters<typeof runtime.getCurrentValue>[0] {
	return runtime._isOfType(value, anyStream);
}

/**
 * Liegt der Laufzeitwert in der Menge, die der Typ beschreibt? Liest den Typ des Checkers unmittelbar statt über
 * sein Laufzeitobjekt, weil nicht jeder Typ eines hat (Längen, offene Rechnungen). undefined: Der Wert allein
 * entscheidet es nicht, etwa bei der Signatur einer Funktion oder der Länge einer bestimmten Liste.
 */
export function fitsType(value: unknown, rawType: CompileTimeType): boolean | undefined {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		// Kein Wert hat diesen Typ. Invalid darf nur entstehen, wo ein Fehler gemeldet ist.
		case 'never':
		case 'invalid':
			return false;
		case 'integerLiteral':
			return runtime._isInteger(value)
				&& runtime._toBigInt(value) === type.value;
		case 'booleanLiteral':
		case 'floatLiteral':
		case 'textLiteral':
			return value === type.value;
		case 'fractionLiteral':
			return value instanceof runtime._Fraction
				&& runtime._toBigInt(value.numerator) === type.numerator
				&& runtime._toBigInt(value.denominator) === type.denominator;
		case 'bound': {
			if (type.Family === 'integer' ? !runtime._isInteger(value) : !Number.isFinite(value)) {
				return false;
			}
			const bound = resolveAlias(type.Value);
			if (bound.julType !== 'integerLiteral' && bound.julType !== 'floatLiteral') {
				return undefined;
			}
			return type.Relation === 'greater'
				? value as number > bound.value
				: value as number < bound.value;
		}
		case 'list':
			return Array.isArray(value)
				&& value.length > 0
				&& every(value.map(element => fitsType(element, type.ElementType)));
		case 'tuple':
			return Array.isArray(value)
				&& value.length === type.ElementTypes.length
				&& every(value.map((element, index) => fitsType(element, type.ElementTypes[index]!)));
		case 'dictionary':
			return isDictionary(value)
				&& every(Object.values(value).map(field => fitsType(field, type.ElementType)));
		case 'dictionaryLiteral': {
			if (!isDictionary(value)) {
				return false;
			}
			const unknownField = type.complete
				? false
				: undefined;
			return every([
				...Object.entries(type.Fields).map(([name, field]) => Object.hasOwn(value, name)
					? fitsType(value[name], field.type)
					: field.optional || unknownField),
				...Object.keys(value)
					.filter(name => !Object.hasOwn(type.Fields, name))
					.map(() => unknownField),
			]);
		}
		case 'or':
			return negate(every(type.ChoiceTypes.map(choice => negate(fitsType(value, choice)))));
		case 'and':
			return every(type.ChoiceTypes.map(choice => fitsType(value, choice)));
		case 'not':
			return negate(fitsType(value, type.SourceType));
		case 'function':
			return typeof value === 'function'
				? undefined
				: false;
		// Der Wert, den er gerade hat, muss zum Werttyp passen. Was noch kommt, bleibt offen.
		case 'stream':
			return isStream(value)
				? every([fitsType(runtime.getCurrentValue(value), type.ValueType), undefined])
				: false;
		// Zwischen den Schranken entscheidet erst der Aufruf des Prädikats.
		case 'predicate':
			return fitsType(value, type.LowerBound) === true
				? true
				: fitsType(value, type.UpperBound) === false
					? false
					: undefined;
		case 'keyOf':
			return typeof value === 'string'
				? undefined
				: false;
		case 'lengthOf':
			return runtime._isInteger(value)
				? undefined
				: false;
		default: {
			const runtimeType = runtimeTypes[type.julType];
			return runtimeType === undefined
				? undefined
				: runtime._isOfType(value, runtimeType);
		}
	}
}

//#endregion Wert gegen Typ

/**
 * Steht im Typ irgendwo Any oder Invalid? Auf Any passt jeder Wert, der Vergleich mit dem Ergebnis sagt dort nichts
 * aus. Funktionen und Prädikate zählen nicht: Ein Parameter ohne Typ ist Any, ohne dass der Checker etwas verliert.
 */
function isVague(rawType: CompileTimeType): boolean {
	const type = resolveAlias(rawType);
	switch (type.julType) {
		case 'any':
		case 'invalid':
			return true;
		case 'function':
		case 'predicate':
			return false;
		default: {
			let result = false;
			forEachChildType(type, child => {
				result ||= isVague(child);
			});
			return result;
		}
	}
}

//#region Programm prüfen

export interface SoundnessFinding {
	/** wrongType: Das Ergebnis passt nicht zum Typ. vagueType: Der Rückgabetyp enthält Any oder Invalid, obwohl im Programm kein Any steht. incompleteIr: Ein Fund des Prüfers der Zwischendarstellung (verify-ir.ts). Sonst der Schritt, der eine Exception geworfen hat. */
	kind: 'wrongType' | 'vagueType' | 'incompleteIr' | 'checkThrows' | 'emitThrows' | 'runThrows';
	/** Meldung und oberste Stelle einer Exception, für das Gruppieren gleicher Ursachen */
	cause: string;
	detail: string;
}

export type SoundnessResult =
	/** Der Checker meldet einen Fehler, das Programm sagt nichts aus. */
	| { state: 'rejected'; }
	| { state: 'found'; finding: SoundnessFinding; }
	/** undecided: Aufrufe, deren Ergebnis sich nicht gegen den Typ prüfen ließ */
	| { state: 'sound'; calls: number; undecided: number; }
	;

function createExceptionFinding(kind: SoundnessFinding['kind'], error: unknown, call?: string): SoundnessResult {
	const [message = '', frame = ''] = (error instanceof Error && error.stack || String(error)).split('\n');
	return {
		state: 'found',
		finding: {
			kind: kind,
			cause: `${message.replace(/\d+/g, 'N')} ${kind === 'runThrows' ? '' : frame.trim()}`,
			detail: [call, message, frame.trim()].filter(Boolean).join('\n'),
		},
	};
}

export function valueToText(value: unknown): string {
	switch (typeof value) {
		case 'undefined':
			return '[]';
		case 'string':
			return `§${value}§`;
		case 'object':
			if (value instanceof Error) {
				return `Error(${value.message})`;
			}
			if (value instanceof runtime._Fraction) {
				return `${value.numerator}/${value.denominator}`;
			}
			if (value instanceof RegExp) {
				return `regex§${value.source}§`;
			}
			if (isStream(value)) {
				return `completed$(${valueToText(runtime.getCurrentValue(value))})`;
			}
			return Array.isArray(value)
				? `[${value.map(valueToText).join(' ')}]`
				: `[${Object.entries(value ?? {}).map(([name, field]) => `${name} = ${valueToText(field)}`).join(' ')}]`;
		default:
			return String(value);
	}
}

const runtimeNames = Object.keys(runtime);
const runtimeValues = Object.values(runtime);

/**
 * Prüft code, führt die zuletzt definierte Funktion `f` mit jedem Satz Argumente aus und vergleicht. Verglichen
 * wird mit dem Rückgabetyp, in den die Typen genau dieser Argumente eingesetzt sind, das ist die schärfste
 * Aussage, die der Typ über den Aufruf macht.
 */
export function checkSoundness(code: string, argumentSets: TypedValue[][]): SoundnessResult {
	const parsed = parseCode(code, 'soundness.jul');
	const documents: ParsedDocuments = { [parsed.filePath]: parsed };
	try {
		checkTypes(parsed, documents);
	}
	catch (error) {
		return createExceptionFinding('checkThrows', error);
	}
	const errors = [...parsed.syntax.errors, ...parsed.checked?.errors ?? []];
	if (errors.some(error => errorInfos[error.code].severity === 'error')) {
		return { state: 'rejected' };
	}
	const expressions = parsed.syntax.expressions!;
	const checkResult = getFileCheckResult(parsed);
	const functionType = getTypeInfo(checkResult, expressions.at(-1) as ParseExpressionBase)?.type;
	if (functionType?.julType !== 'function') {
		throw new Error('Die letzte Definition ist keine Funktion.');
	}
	let f: (...args: unknown[]) => unknown;
	try {
		// Für das native Ziel wäre ein Wert mit dem falschen Typ ein falscher Speicherzugriff.
		const [problem] = findLoweringProblems(parsed, code);
		if (problem !== undefined) {
			return { state: 'found', finding: { kind: 'incompleteIr', cause: problem.replace(/\d+/g, 'N'), detail: problem } };
		}
		const { js } = emitModule(checkResult, expressions, standaloneModule);
		f = new Function(...runtimeNames, `${js}\nreturn $$m0.f;`)(...runtimeValues);
	}
	catch (error) {
		return createExceptionFinding('emitThrows', error);
	}
	let calls = 0;
	let undecided = 0;
	for (const typedArguments of argumentSets) {
		const values = typedArguments.map(argument => argument.value);
		const call = `f(${values.map(valueToText).join(' ')})`;
		let result: unknown;
		try {
			result = f(...values);
		}
		catch (error) {
			// Ein gewollter Abbruch liefert keinen Wert, den der Typ beschreiben müsste.
			if (error instanceof Error && error.message === crashMessage) {
				continue;
			}
			return createExceptionFinding('runThrows', error, call);
		}
		calls++;
		const argumentsType = createCompileTimeTupleType(typedArguments.map(argument => argument.type));
		const resultType = dereferenceArgumentTypesNested(functionType, argumentsType, functionType.ReturnType);
		const answer = fitsType(result, resultType);
		if (answer === false) {
			return {
				state: 'found',
				finding: {
					kind: 'wrongType',
					cause: '',
					detail: `${call} = ${valueToText(result)}\nTyp des Aufrufs: ${typeToString(resultType, 0, 0)}\nRückgabetyp: ${typeToString(functionType.ReturnType, 0, 0)}`,
				},
			};
		}
		if (answer === undefined) {
			undecided++;
		}
	}
	const returnType = openWithBounds(functionType, functionType.ReturnType);
	if (!/\bAny\b/.test(code)
		&& isVague(returnType)) {
		return {
			state: 'found',
			finding: {
				kind: 'vagueType',
				cause: '',
				detail: `Rückgabetyp: ${typeToString(returnType, 0, 0)}`,
			},
		};
	}
	return { state: 'sound', calls: calls, undecided: undecided };
}

//#endregion Programm prüfen
