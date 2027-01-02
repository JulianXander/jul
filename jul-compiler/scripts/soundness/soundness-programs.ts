import {
	builtinEmpty,
	builtinError,
	builtinRegex,
	CompileTimeType,
	createBooleanLiteral,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeStreamType,
	createCompileTimeTupleType,
	createFloatLiteral,
	createFractionLiteral,
	createIntegerLiteral,
	createTextLiteral,
	toRequiredFields,
} from '../../src/syntax-tree.js';
import { getSymbolTypeInfo } from '../../src/checker/check-result.js';
import { builtInSymbols, coreLibCheckResult } from '../../src/checker/checker.js';
import { asParametersType, resolveAlias } from '../../src/checker/type-algebra.js';
import { completed$, divide } from '../../src/runtime/runtime.js';
import { createRandom } from '../../src/test-util.js';

/**
 * Erzeugt kleine JUL-Funktionen mit passenden Argumenten für den Soundness-Test (soundness-check.ts). Ein
 * Ausdruck wird nach seiner groben Art (Kind) gewählt, damit etwa die Hälfte der Programme fehlerfrei ist. Ob
 * er wirklich passt, entscheidet der Checker: Ein Programm mit Fehler wird verworfen.
 */

/** Die Meldung, mit der ein erzeugtes Programm gewollt abbricht. */
export const crashMessage = 'crash';
const crashCode = `crash(§${crashMessage}§)`;

//#region Typen

/** Ein Laufzeitwert und der Typ, der genau ihn beschreibt. */
export interface TypedValue {
	value: unknown;
	type: CompileTimeType;
}

/** Ein Typ als JUL-Code, mit einer Quelle für Werte, die ihn erfüllen. */
interface GeneratedType {
	code: string;
	kind: Kind;
	createValue: () => TypedValue;
}

type ScalarKind = 'integer' | 'float' | 'rational' | 'text' | 'boolean' | 'empty' | 'error' | 'regex';

type Kind =
	| { name: ScalarKind; }
	| { name: 'list'; element: Kind; positions?: Kind[]; }
	| { name: 'dictionary'; element: Kind; }
	| { name: 'record'; fields: { [name: string]: Kind; }; }
	| { name: 'or'; choices: GeneratedType[]; }
	| { name: 'stream'; value: Kind; }
	;

interface Variable {
	/** Ein Name oder ein Pfad (`p/a`) */
	code: string;
	kind: Kind;
}

interface ParameterNames {
	singleNames: string[];
}

/** Ein Prädikat, das vor `f` steht und darin als Typ, als Kopf und als Callback vorkommt */
interface Predicate {
	name: string;
	line: string;
	type: GeneratedType;
}

/** Eine Funktion, die vor `f` steht und darin aufgerufen wird */
interface Helper {
	result: Kind;
	lines: string[];
	writeCall: (createArgument: (kind: Kind) => string) => string;
}

export interface GeneratedProgram {
	/** Definitionen vor `f`, meist keine */
	helperLines: string[];
	/** Kopfzeile und Rumpf getrennt, damit sich der Rumpf zeilenweise verkleinern lässt */
	head: string;
	body: string[];
	/** Je Aufruf die Argumente der Reihe nach, die des Rest-Parameters einzeln */
	argumentSets: TypedValue[][];
}

export function programToCode({ helperLines, head, body }: GeneratedProgram): string {
	return [...helperLines, head, ...body.map(line => `\t${line}`)].join('\n');
}

//#endregion Typen

const integerKind: Kind = { name: 'integer' };
const floatKind: Kind = { name: 'float' };
const rationalKind: Kind = { name: 'rational' };
const textKind: Kind = { name: 'text' };
const booleanKind: Kind = { name: 'boolean' };
const errorKind: Kind = { name: 'error' };
const regexKind: Kind = { name: 'regex' };
const emptyKind: Kind = { name: 'empty' };
const scalarKinds = [integerKind, integerKind, integerKind, floatKind, floatKind, rationalKind, rationalKind, textKind, textKind, booleanKind, booleanKind, errorKind];
/** Die letzten beiden haben in JS-Literalen eine eigene Bedeutung. */
const sampleTexts = ['', 'a', 'b', 'c', 'A', '12', '-3', 'x1', '1.5', '${1}', '\\\'`'];
/** Mit Gruppen, die fehlen können, sich wiederholen, einen Namen haben oder in einem Lookahead stehen */
const samplePatterns = ['a', '', '(a)|(b)', '(?<x>a)(?<y>b)?', '(?<x>[0-9]+)', '^(.)(.)?$', '(a|(b))+', '(?:a)(b)*', '(?!(a))b', '(?=(a))a', '(?<x>a)|(?<y>[^a])', '((x)?1){0,2}'];
/** class ist in JS als Variable verboten, als Feld erlaubt. */
const fieldNames = ['a', 'class', 'c'];
const parameterNames = ['p', 'q', 'r'];

/** Skalare Typen ohne Einschränkung: Auf sie passt fast jeder Ausdruck ihrer Art. */
const plainTypeCodes = ['Integer', 'Float', 'Rational', 'Text', 'Boolean'];

const accumulatorTypes: { [kind in ScalarKind]: string; } = {
	integer: 'Integer',
	float: 'Or(Float Error)',
	rational: 'Rational',
	text: 'Text',
	boolean: 'Boolean',
	empty: '[]',
	error: 'Error',
	regex: 'Regex',
};

function isScalarKind(kind: Kind): kind is Kind & { name: ScalarKind; } {
	return kind.name in accumulatorTypes;
}

const listOf = (element: Kind): Kind => ({ name: 'list', element: element });
const dictionaryOf = (element: Kind): Kind => ({ name: 'dictionary', element: element });
const streamOf = (value: Kind): Kind => ({ name: 'stream', value: value });

//#region Werte

const integerValue = (value: number): TypedValue => ({ value: value, type: createIntegerLiteral(BigInt(value)) });
const floatValue = (value: number): TypedValue => ({ value: value, type: createFloatLiteral(value) });
const textValue = (value: string): TypedValue => ({ value: value, type: createTextLiteral(value) });
const booleanValue = (value: boolean): TypedValue => ({ value: value, type: createBooleanLiteral(value) });
/** Der Bruch muss gekürzt sein. */
const fractionValue = (numerator: number, denominator: number): TypedValue => ({
	value: divide(numerator, denominator),
	type: createFractionLiteral(BigInt(numerator), BigInt(denominator)),
});
const errorValue = (message: string): TypedValue => ({ value: new Error(message), type: builtinError });
const regexValue = (pattern: string): TypedValue => ({ value: new RegExp(pattern, 'u'), type: builtinRegex });
const emptyValue: TypedValue = { value: undefined, type: builtinEmpty };

function tupleValue(elements: TypedValue[]): TypedValue {
	return {
		value: elements.map(element => element.value),
		type: createCompileTimeTupleType(elements.map(element => element.type)),
	};
}

/** Ein beendeter Stream mit diesem Wert */
function streamValue({ value, type }: TypedValue): TypedValue {
	return { value: completed$(value), type: createCompileTimeStreamType(type, true) };
}

function recordValue(fields: [name: string, value: TypedValue][]): TypedValue {
	return {
		value: Object.fromEntries(fields.map(([name, field]) => [name, field.value])),
		type: createCompileTimeDictionaryLiteralType(
			toRequiredFields(Object.fromEntries(fields.map(([name, field]) => [name, field.type]))),
			true),
	};
}

//#endregion Werte

/** Die Parameternamen eines Builtins aus seiner Signatur in der core-lib */
function getBuiltinParameterNames(name: string): ParameterNames {
	const symbol = builtInSymbols[name];
	const type = symbol && getSymbolTypeInfo(coreLibCheckResult, symbol)?.type;
	const functionType = type && resolveAlias(type);
	const paramsType = functionType?.julType === 'function'
		? asParametersType(functionType.ParamsType)
		: undefined;
	if (!paramsType) {
		throw new Error(`${name} ist kein Builtin mit Parameterliste.`);
	}
	return {
		singleNames: paramsType.singleNames.map(parameter => parameter.name),
	};
}

export function createProgramGenerator(seed: number): () => GeneratedProgram {
	const random = createRandom(seed);
	const int = (max: number): number => Math.floor(random() * (max + 1));
	const chance = (probability: number): boolean => random() < probability;
	const pick = <T>(items: readonly T[]): T => items[int(items.length - 1)]!;
	const times = <T>(count: number, create: (index: number) => T): T[] =>
		Array.from({ length: count }, (_, index) => create(index));

	/**
	 * Große Zahlen kommen nur vor, wenn im Programm keine Liste so lang werden kann wie ihr Wert (range).
	 * Gelesen beim Erzeugen der Werte, also nach dem Rumpf.
	 */
	let allowsLargeNumbers = true;
	/** Fortlaufende Nummer für die Parameter der Callbacks, Überdecken ist in JUL ein Fehler. */
	let callbackParameterCount = 0;
	/** Die Hilfsfunktion des Programms, in ihrem eigenen Rumpf noch nicht gesetzt */
	let helper: Helper | undefined;
	let predicate: Predicate | undefined;

	//#region Parametertypen

	function createInteger(isAllowed: (value: number) => boolean): TypedValue {
		for (; ;) {
			const value = allowsLargeNumbers && chance(0.05)
				? pick([Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 1000])
				: int(9) - 3;
			if (isAllowed(value)) {
				return integerValue(value);
			}
		}
	}

	function createScalarType(): GeneratedType {
		if (predicate && chance(0.3)) {
			return predicate.type;
		}
		return pick<() => GeneratedType>([
			() => ({ code: 'Integer', kind: integerKind, createValue: () => createInteger(() => true) }),
			() => ({ code: 'Integer', kind: integerKind, createValue: () => createInteger(() => true) }),
			() => ({ code: 'PositiveInteger', kind: integerKind, createValue: () => createInteger(value => value > 0) }),
			() => ({ code: 'PositiveInteger', kind: integerKind, createValue: () => createInteger(value => value > 0) }),
			() => ({ code: 'NonZeroInteger', kind: integerKind, createValue: () => createInteger(value => value !== 0) }),
			() => {
				const bound = int(6) - 3;
				return { code: `GreaterInteger(${bound})`, kind: integerKind, createValue: () => createInteger(value => value > bound) };
			},
			() => {
				const end = int(6);
				return {
					code: `And(GreaterInteger(${end - 4}) LessInteger(${end}))`,
					kind: integerKind,
					createValue: () => integerValue(end - 1 - int(2)),
				};
			},
			() => {
				const first = int(3);
				const second = first + 1 + int(2);
				return { code: `Or(${first} ${second})`, kind: integerKind, createValue: () => integerValue(pick([first, second])) };
			},
			() => ({ code: 'Float', kind: floatKind, createValue: () => floatValue(pick([0, 1, 2, -1, 0.5, -1.5, 3, ...(allowsLargeNumbers ? [1e308] : [])])) }),
			() => ({ code: 'Decimal', kind: rationalKind, createValue: () => fractionValue(...pick<[number, number]>([[1, 2], [-3, 2], [5, 4]])) }),
			() => ({
				code: 'Rational',
				kind: rationalKind,
				createValue: () => chance(0.3)
					? integerValue(int(4) - 1)
					: fractionValue(...pick<[number, number]>([[1, 2], [1, 3], [-2, 3]])),
			}),
			() => ({ code: 'Text', kind: textKind, createValue: () => textValue(pick(sampleTexts)) }),
			() => ({ code: 'Or(§a§ §b§)', kind: textKind, createValue: () => textValue(pick(['a', 'b'])) }),
			() => ({ code: 'Boolean', kind: booleanKind, createValue: () => booleanValue(chance(0.5)) }),
			() => ({ code: '[]', kind: emptyKind, createValue: () => emptyValue }),
			() => ({ code: 'Error', kind: errorKind, createValue: () => errorValue(pick(sampleTexts)) }),
			() => chance(0.5)
				? { code: 'Regex', kind: regexKind, createValue: () => regexValue(pick(samplePatterns)) }
				: { code: 'Error', kind: errorKind, createValue: () => errorValue(pick(sampleTexts)) },
		])();
	}

	/** Derselbe Typ, der auch Empty sein darf, das Idiom für einen Wert, der fehlen kann */
	function createOptionalType(type: GeneratedType): GeneratedType {
		const emptyType: GeneratedType = { code: '[]', kind: emptyKind, createValue: () => emptyValue };
		const choices = [emptyType, type];
		return {
			code: `Or(${choices.map(choice => choice.code).join(' ')})`,
			kind: { name: 'or', choices: choices },
			createValue: () => pick(choices).createValue(),
		};
	}

	function createType(depth: number): GeneratedType {
		if (chance(0.12)) {
			return createOptionalType(createRequiredType(depth));
		}
		return createRequiredType(depth);
	}

	function createRequiredType(depth: number): GeneratedType {
		if (!depth || chance(0.4)) {
			return createScalarType();
		}
		const createInner = () => createType(depth - 1);
		const createList = (): GeneratedType => {
			const element = createInner();
			return {
				code: `List(${element.code})`,
				kind: listOf(element.kind),
				createValue: () => tupleValue(times(1 + int(3), element.createValue)),
			};
		};
		return pick<() => GeneratedType>([
			createList,
			createList,
			() => {
				const elements = times(1 + int(2), createInner);
				return {
					code: `[${elements.map(element => element.code).join(' ')}]`,
					kind: { name: 'list', element: pick(elements).kind, positions: elements.map(element => element.kind) },
					createValue: () => tupleValue(elements.map(element => element.createValue())),
				};
			},
			() => {
				const fields = fieldNames.slice(0, 1 + int(2)).map((name, index) =>
					({ name: name, type: createInner(), isOptional: index > 0 && chance(0.4) }));
				return {
					code: `[${fields.map(field => `${field.name}${field.isOptional ? '?' : ''}: ${field.type.code}`).join(' ')}]`,
					kind: { name: 'record', fields: Object.fromEntries(fields.map(field => [field.name, field.type.kind])) },
					createValue: () => recordValue(fields
						.filter(field => !field.isOptional || chance(0.5))
						.map(field => [field.name, field.type.createValue()])),
				};
			},
			() => {
				const element = createInner();
				return {
					code: `Dictionary(${element.code})`,
					kind: dictionaryOf(element.kind),
					createValue: () => recordValue([...fieldNames, 'x']
						.filter((_name, index) => !index || chance(0.5))
						.map(name => [name, element.createValue()])),
				};
			},
			() => {
				const value = createInner();
				return {
					code: `${pick(['Stream', 'FiniteStream'])}(${value.code})`,
					kind: streamOf(value.kind),
					createValue: () => streamValue(value.createValue()),
				};
			},
			() => {
				const choices = [createInner(), createInner()];
				return {
					code: `Or(${choices.map(choice => choice.code).join(' ')})`,
					kind: { name: 'or', choices: choices },
					createValue: () => pick(choices).createValue(),
				};
			},
		])();
	}

	/** Der Typ eines Rest-Parameters mit Elementen dieses Typs. Meist darf er Empty sein, sonst fehlt ein Element nie. */
	function createRestType(element: GeneratedType): GeneratedType & { createElements: () => TypedValue[]; } {
		const createElements = (minimum: number) => times(minimum + int(3 - minimum), element.createValue);
		const listType: GeneratedType = {
			code: `List(${element.code})`,
			kind: listOf(element.kind),
			createValue: () => tupleValue(createElements(1)),
		};
		if (chance(0.2)) {
			return { ...listType, createElements: () => createElements(1) };
		}
		return { ...createOptionalType(listType), createElements: () => createElements(0) };
	}

	function createPlainType(): GeneratedType {
		for (; ;) {
			const type = createScalarType();
			if (plainTypeCodes.includes(type.code)) {
				return type;
			}
		}
	}

	//#endregion Parametertypen

	//#region Aufrufe

	/**
	 * Ein Aufruf, meist positional, sonst mit Namen an einigen Argumenten, auch hinter einem Empfänger. Was über die
	 * einzelnen Parameter hinausgeht, sammelt der Rest.
	 */
	function writeCall(functionName: string, { singleNames }: ParameterNames, args: string[]): string {
		// Nur wo der Ausdruck ohne Klammern als Empfänger taugt
		const hasReceiver = singleNames.length > 0
			&& args.length > 0
			&& /^[a-z[]/.test(args[0]!)
			&& chance(0.3);
		if (chance(0.7)) {
			return hasReceiver
				? `${args[0]!}.${functionName}(${args.slice(1).join(' ')})`
				: `${functionName}(${args.join(' ')})`;
		}
		const written: string[] = [];
		let isNameRequired = false;
		for (let index = hasReceiver ? 1 : 0; index < args.length; index++) {
			const arg = args[index]!;
			const name = singleNames[index];
			if (name === undefined || arg.startsWith('...')) {
				written.push(arg);
				continue;
			}
			// Übersprungen ist ein Parameter Empty, wenn dahinter ein Name steht.
			if (arg === '[]' && index + 1 < singleNames.length && args[index + 1]?.startsWith('...') === false && chance(0.5)) {
				isNameRequired = true;
				continue;
			}
			written.push(isNameRequired || chance(0.6)
				? `${name} = ${arg}`
				: arg);
			isNameRequired = false;
		}
		return `${hasReceiver ? `${args[0]!}.` : ''}${functionName}(${written.join(' ')})`;
	}

	const call = (functionName: string, ...args: string[]): string =>
		// Ein weggelassenes Argument ist Empty.
		writeCall(functionName, getBuiltinParameterNames(functionName), chance(0.03) ? args.slice(0, -1) : args);

	//#endregion Aufrufe

	//#region Ausdrücke

	const createKind = (): Kind => {
		const wrap = random();
		const element = pick(scalarKinds);
		return wrap < 0.42
			? listOf(element)
			: wrap < 0.52
				? dictionaryOf(element)
				: wrap < 0.57
					? streamOf(element)
					: element;
	};

	/** Die Variable selbst oder ein Zugriff auf eines ihrer Felder oder Elemente. */
	function createPath(variable: Variable): Variable {
		let { code, kind } = variable;
		while (chance(0.35)) {
			switch (kind.name) {
				case 'record': {
					const name = pick(Object.keys(kind.fields));
					code += `/${name}`;
					kind = kind.fields[name]!;
					break;
				}
				case 'list': {
					const index = int(kind.positions ? kind.positions.length - 1 : 2);
					code += `/${index + 1}`;
					kind = kind.positions?.[index] ?? kind.element;
					break;
				}
				default:
					return { code: code, kind: kind };
			}
		}
		return { code: code, kind: kind };
	}

	/** Passt ein Ausdruck der einen Art meist an eine Stelle für die andere? */
	function fitsKind(source: Kind, target: Kind): boolean {
		switch (source.name) {
			case 'or':
				// Angenommen wird es, wo die Stelle jeden Fall zulässt. Bei einer Liste ist das für Empty die Regel.
				return target.name === 'or'
					|| (chance(target.name === 'list' ? 0.9 : 0.25) && source.choices.some(choice => fitsKind(choice.kind, target)));
			// Auch mit Feldern, die fehlen können
			case 'record':
				return target.name === 'record'
					|| target.name === 'dictionary';
			case 'integer':
				return target.name === 'integer'
					|| target.name === 'rational';
			default:
				return source.name === target.name;
		}
	}

	function findReference(variables: Variable[], kind: Kind): string | undefined {
		for (let attempt = 0; variables.length && attempt < 8; attempt++) {
			const path = createPath(pick(variables));
			if (fitsKind(path.kind, kind)) {
				return path.code;
			}
		}
		return undefined;
	}

	function createLiteral(kind: Kind): string {
		switch (kind.name) {
			case 'integer':
				return String(int(5) - 1);
			case 'float':
				return pick(['0f', '1f', '2.5f', '-1f']);
			case 'rational':
				return pick(['0.5', '1.25', '2', '0']);
			case 'text':
				return `§${pick(sampleTexts)}§`;
			case 'boolean':
				return pick(['true', 'false']);
			case 'empty':
				return '[]';
			case 'error':
				return `error(§${pick(sampleTexts)}§)`;
			case 'regex':
				return `regex§${pick(samplePatterns)}§`;
			case 'stream':
				return `completed$(${createLiteral(kind.value)})`;
			case 'list':
				return `[${times(1 + int(2), () => createLiteral(kind.element)).join(' ')}]`;
			case 'dictionary':
				return `[a = ${createLiteral(kind.element)}]`;
			case 'record':
				return `[${Object.entries(kind.fields).map(([name, field]) => `${name} = ${createLiteral(field)}`).join(' ')}]`;
			case 'or':
				return createLiteral(pick(kind.choices).kind);
			default: {
				const assertNever: never = kind;
				throw new Error(`Unexpected kind ${(assertNever as Kind).name}`);
			}
		}
	}

	function createExpression(variables: Variable[], kind: Kind, depth: number): string {
		// An jeder Stelle kann auch Empty stehen, wie zur Laufzeit für ein fehlendes Argument.
		if (chance(0.02)) {
			return '[]';
		}
		if (depth <= 0 || chance(0.25)) {
			return (chance(0.85) ? findReference(variables, kind) : undefined) ?? createLiteral(kind);
		}
		const inner = (innerKind: Kind): string => createExpression(variables, innerKind, depth - 1);
		if (helper?.result.name === kind.name
			&& chance(0.4)) {
			return helper.writeCall(inner);
		}
		const integer = () => inner(integerKind);
		const float = () => inner(floatKind);
		const rational = () => inner(rationalKind);
		const text = () => inner(textKind);
		const boolean = () => inner(booleanKind);
		/** Die Elementart einer Quelle, die nicht vom Ergebnis abhängt */
		const source = pick(scalarKinds);
		const list = () => inner(listOf(source));
		const dictionary = () => inner(dictionaryOf(source));
		const callback = (parameters: { [name: string]: Kind; }, result: Kind): string => {
			const names = Object.keys(parameters);
			const own = names.slice(0, 1 + int(names.length - 1)).map(name => ({
				source: name,
				code: `${name}${++callbackParameterCount}`,
				kind: parameters[name]!,
			}));
			const params = own.map(parameter => `${parameter.code} = ${parameter.source}`).join(' ');
			// Mit einem Rest wird aus dem Aufruf keine Schleife, die Laufzeit ruft den Callback auf.
			const rest = chance(0.25)
				? ` ...rest${++callbackParameterCount}`
				: '';
			return `(${params}${rest}) => ${createExpression([...variables, ...own], result, depth - 1)}`;
		};
		/** Prüft der Callback einen Wert, kann es auch das Prädikat selbst sein. */
		const overValues = (element: Kind, second: { [name: string]: Kind; }, result: Kind) =>
			result.name === 'boolean' && predicate?.type.kind.name === element.name && chance(0.5)
				? predicate.name
				: callback({ value: element, ...second }, result);
		const overElements = (element: Kind, result: Kind) => overValues(element, { index: integerKind }, result);
		const overFields = (element: Kind, result: Kind) => overValues(element, { key: textKind }, result);
		const element = kind.name === 'list' || kind.name === 'dictionary'
			? kind.element
			: kind;

		/** Aufrufe, die einen Wert beliebiger Art aus einer Kollektion holen */
		const selections = [
			() => call('getElement', inner(listOf(kind)), integer()),
			() => call('lastElement', inner(listOf(kind))),
			() => call('findFirst', inner(listOf(kind)), overElements(kind, booleanKind)),
			() => call('findLast', inner(listOf(kind)), overElements(kind, booleanKind)),
			() => call('getField', inner(dictionaryOf(kind)), text()),
			() => call('findField', inner(dictionaryOf(kind)), overFields(kind, booleanKind)),
			() => call('getCurrentValue', inner(streamOf(kind))),
			// Any als Akkumulatortyp macht jeden folgenden Zugriff unprüfbar, deshalb nur mit einem genauen Typ
			...isScalarKind(kind)
				? [() => call('aggregate', list(), accumulatorTypes[kind.name], inner(kind), callback({ accumulator: kind, value: source, index: integerKind }, kind))]
				: [],
		];
		const getStreamFold = (folded: Kind): (() => string)[] => isScalarKind(folded)
			? [() => call('aggregate$', inner(streamOf(source)), accumulatorTypes[folded.name], inner(folded), callback({ accumulator: folded, value: source }, folded))]
			: [];
		const getConstructions = (): (() => string)[] => {
			switch (kind.name) {
				case 'integer':
					return [
						() => call('add', integer(), integer()),
						() => `${call('drawRandomInteger', integer(), pick(['1', '6', '100', '123456789012345678901234567890']))}/value`,
						() => call('subtract', integer(), integer()),
						() => call('multiply', integer(), integer()),
						() => call('modulo', integer(), integer()),
						() => call('roundUp', rational()),
						() => call('floatToInteger', float(), pick(['§down§', '§up§', '§nearest§', '§towardZero§'])),
						() => call('maxInteger', integer(), integer()),
						() => call('length', list()),
						() => call('length', list()),
						() => call('parseInteger', text()),
						() => call('findFirstIndex', list(), overElements(source, booleanKind)),
						() => call('findLastIndex', list(), overElements(source, booleanKind)),
					];
				case 'float':
					return [
						() => call('addFloat', float(), float()),
						() => call('subtractFloat', float(), float()),
						() => call('multiplyFloat', float(), float()),
						() => call('divideFloat', float(), float()),
						() => call('maxFloat', float(), float()),
						() => call('rationalToFloat', rational()),
						() => call('parseFloat', text()),
					];
				case 'rational':
					return [
						() => call('add', rational(), rational()),
						() => call('subtract', rational(), rational()),
						() => call('multiply', rational(), rational()),
						() => call('divide', rational(), rational()),
					];
				case 'text':
					return [
						() => call('combineTexts', inner(listOf(textKind)), text()),
						() => call('toLowerCase', text()),
						() => call('toJson', inner(createKind())),
						() => call('compareOrdinal', text(), text()),
						() => call('findKey', dictionary(), overFields(source, booleanKind)),
						() => `§a(${text()})§`,
						() => `${text()}.matchRegex(${inner(regexKind)})/unnamedCaptures/${1 + int(2)}`,
						() => `${text()}.matchRegex(regex§(?<x>a)(?<y>b)?§)/namedCaptures/${pick(['x', 'y'])}`,
						() => {
							const source = findReference(variables, errorKind);
							return source === undefined
								? text()
								: `${source}/message`;
						},
					];
				case 'boolean':
					return [
						() => call('greaterInteger', integer(), integer()),
						() => call('greaterFloat', float(), float()),
						() => call('equal', inner(source), inner(source)),
						() => call('not', boolean()),
						() => call('and', boolean(), boolean()),
						() => call('or', boolean(), boolean()),
						() => call('exists', list(), overElements(source, booleanKind)),
						() => call('all', list(), overElements(source, booleanKind)),
						() => call('hasField', dictionary(), text()),
					];
				case 'list':
					return [
						() => `[${inner(element)} ${inner(element)}]`,
						() => `[...${inner(kind)} ${inner(element)}]`,
						() => `[${inner(element)} ...${inner(kind)}]`,
						() => call('setElement', inner(kind), integer(), inner(element)),
						() => `${call('shuffle', inner(kind), integer())}/shuffled`,
						() => call('map', list(), overElements(source, element)),
						() => call('filter', inner(kind), overElements(element, booleanKind)),
						() => call('filterMap', list(), overElements(source, element)),
						() => call('flatten', `[${inner(kind)} ${inner(kind)}]`),
						() => call('slice', inner(kind), integer(), ...chance(0.6) ? [integer()] : []),
						() => call('toList', inner(dictionaryOf(element))),
						() => call('sort', inner(kind), `(first second) => ${pick(['§less§', '§greater§', '§equal§'])}`),
						...element.name === 'integer'
							? [() => call('range', integer(), integer())]
							: [],
						...element.name === 'text'
							? [
								() => call('splitText', text(), text()),
								() => `${text()}.matchRegex(${inner(regexKind)})/unnamedCaptures`,
							]
							: [],
					];
				case 'dictionary':
					return [
						() => call('setField', inner(kind), text(), inner(element)),
						() => call('removeField', inner(kind), text()),
						() => call('mapDictionary', dictionary(), overFields(source, element)),
						() => `[...${inner(kind)} class = ${inner(element)}]`,
						() => `[...${inner(kind)} ...${inner(kind)}]`,
						() => `[a = ${inner(element)} ...${inner(kind)}]`,
						() => call('toDictionary', list(), overElements(source, textKind), overElements(source, element)),
					];
				case 'error':
					return [
						() => call('error', text()),
						() => call('parseInteger', text()),
					];
				case 'regex':
					return [
						() => createLiteral(kind),
						() => call('parseRegex', text()),
						() => call('escapeRegex', text()),
					];
				case 'stream':
					return [
						() => call('completed$', inner(kind.value)),
						() => call('completed$', inner(kind.value)),
						() => call('map$', inner(streamOf(source)), callback({ value: source }, kind.value)),
						() => call(pick(['flatMergeMap$', 'flatSwitchMap$']), inner(streamOf(source)), callback({ value: source }, kind)),
						() => call('take$', inner(kind), String(1 + int(2))),
						() => call('takeUntil$', inner(kind), inner(streamOf(source))),
						...kind.value.name === 'list'
							? []
							: [() => call('combine$', inner(kind), inner(streamOf(source)))],
						...getStreamFold(kind.value),
					];
				case 'empty':
				case 'record':
				case 'or':
					return [() => findReference(variables, kind) ?? createLiteral(kind)];
				default: {
					const assertNever: never = kind;
					throw new Error(`Unexpected kind ${(assertNever as Kind).name}`);
				}
			}
		};
		return pick(chance(0.25)
			? selections
			: getConstructions())();
	}

	//#endregion Ausdrücke

	//#region Rumpf

	/** Die Fälle eines Typs, geschachtelte Or flach. Leer, wenn der Typ keine Union ist. */
	function getChoices(kind: Kind): GeneratedType[] {
		return kind.name === 'or'
			? kind.choices.flatMap(choice => choice.kind.name === 'or' ? getChoices(choice.kind) : [choice])
			: [];
	}

	/**
	 * Ein branching über einem Parameter (oder einem Pfad darauf) mit einem Typ als Kopf, oder über einem
	 * Boolean mit true/false. Mit isGuard fehlt der zweite Zweig, die folgenden Zeilen sind dann der Rest.
	 */
	function createBranching(
		prefix: string,
		parameters: Variable[],
		variables: Variable[],
		createResult: (variables: Variable[]) => string,
		isGuard: boolean,
	): string[] {
		if (chance(0.45)) {
			const head = chance(0.5);
			return [
				`${prefix}${createExpression(variables, booleanKind, 2)} ?`,
				`\t[${head}] => ${createResult(variables)}`,
				...isGuard
					? []
					: [`\t[${!head}] => ${createResult(variables)}`],
			];
		}
		const path = createPath(pick(parameters));
		const choices = getChoices(path.kind);
		// Ein abbrechender Zweig fehlt im Ergebnistyp, der andere muss dann allein stimmen.
		const crashingBranch = chance(0.15) ? pick(['head', 'rest']) : undefined;
		const head = choices.length && chance(0.75)
			? pick(choices)
			: createType(1);
		const isNegated = chance(0.2);
		const narrow = (kind: Kind | undefined): Variable[] => kind
			// Oft allein, damit der Zweig sie auch liest. Passt der Kopf nicht zum Wert, ist sie dort Never.
			? [
				...chance(0.4) ? [] : variables.filter(variable => variable.code !== path.code),
				{ code: path.code, kind: kind },
			]
			: variables;
		return [
			`${prefix}${path.code} ?`,
			`\t[${isNegated ? `Not(${head.code})` : head.code}] => ${crashingBranch === 'head' ? crashCode : createResult(isNegated ? variables : narrow(head.kind))}`,
			...isGuard
				? []
				: [`\t() => ${crashingBranch === 'rest' ? crashCode : createResult(narrow(choices.find(choice => choice !== head)?.kind))}`],
		];
	}

	/** Das Destructuring einer Variablen mit bekannten Feldern oder Positionen. undefined, wenn es keine gibt. */
	function createDestructuring(prefix: string, variables: Variable[]): { line: string; variables: Variable[]; } | undefined {
		const sources = variables.flatMap(({ code, kind }) => {
			if (kind.name === 'record') {
				return [{ code: code, elements: Object.entries(kind.fields).map(([name, field]) => ({ source: ` = ${name}`, kind: field })) }];
			}
			return kind.name === 'list' && kind.positions
				? [{ code: code, elements: kind.positions.map(element => ({ source: '', kind: element })) }]
				: [];
		});
		if (!sources.length) {
			return undefined;
		}
		const { code, elements } = pick(sources);
		const names = elements.map((_element, index) => `${prefix}e${index}`);
		return {
			line: `(${elements.map((element, index) => names[index]! + element.source).join(' ')}) = ${code}`,
			variables: elements.map((element, index) => ({ code: names[index]!, kind: element.kind })),
		};
	}

	/**
	 * Ein Stream, in den nach dem Ableiten noch Werte kommen. Sein Werttyp ist geschrieben, die Ableitung und die
	 * Werte sind erzeugt. Gelesen wird mit etwas Glück auch, nachdem er beendet ist.
	 */
	function createStreamLines(prefix: string, variables: Variable[]): { lines: string[]; definitions: Variable[]; } {
		const type = createPlainType();
		const target = pick(scalarKinds);
		const source: Variable = { code: `${prefix}s/value$`, kind: streamOf(type.kind) };
		const derived: Variable = { code: `${prefix}t`, kind: streamOf(target) };
		const createValue = () => createExpression(variables, type.kind, 1);
		const accumulatorName = `accumulator${++callbackParameterCount}`;
		const createStep = () =>
			`(${accumulatorName} value${++callbackParameterCount}) => ${createExpression([...variables, { code: accumulatorName, kind: target }, { code: `value${callbackParameterCount}`, kind: type.kind }], target, 1)}`;
		const callbackName = `value${++callbackParameterCount}`;
		const createResult = (result: Kind) =>
			`(${callbackName}${chance(0.3) ? ' = value' : ''}) => ${createExpression([...variables, { code: callbackName, kind: type.kind }], result, 1)}`;
		const [derivation, derivedKind] = pick<() => [string, Kind]>([
			() => [call('map$', source.code, createResult(target)), target],
			() => [call('aggregate$', source.code, accumulatorTypes[target.name], createExpression(variables, target, 1), createStep()), target],
			() => [call(pick(['flatMergeMap$', 'flatSwitchMap$']), source.code, createResult(derived.kind)), target],
			() => [call('combine$', source.code, createExpression(variables, derived.kind, 1)), listOf(target)],
			() => [call('take$', source.code, String(1 + int(2))), type.kind],
			() => [call('takeUntil$', source.code, createExpression(variables, derived.kind, 1)), type.kind],
		])();
		const pushes = times(int(3), () => `${prefix}s/push(${createValue()})`);
		return {
			lines: [
				`${prefix}s = createStream(${type.code} ${createValue()})`,
				`${prefix}t = ${derivation}`,
				...pushes,
				...chance(0.3) ? [`${source.code}.complete()`] : [],
				`${prefix}u = ${derived.code}.getCurrentValue()`,
				`${prefix}v = ${source.code}.getCurrentValue()`,
			],
			definitions: [{ code: `${prefix}u`, kind: derivedKind }, { code: `${prefix}v`, kind: type.kind }],
		};
	}

	function createBody(parameters: Variable[]): string[] {
		const lines: string[] = [];
		const definitions: Variable[] = [];
		if (helper) {
			// Sonst kommt die Hilfsfunktion in den meisten Programmen nicht vor.
			lines.push(`h = ${helper.writeCall(kind => createExpression(parameters, kind, 1))}`);
			definitions.push({ code: 'h', kind: helper.result });
		}
		times(1 + int(2), index => {
			const variables = [...parameters, ...definitions];
			const kind = createKind();
			const name = `d${index}`;
			if (chance(0.07)) {
				const stream = createStreamLines(name, variables);
				lines.push(...stream.lines);
				definitions.push(...stream.definitions);
				return;
			}
			if (chance(0.15)) {
				const destructuring = createDestructuring(name, variables);
				if (destructuring) {
					lines.push(destructuring.line);
					definitions.push(...destructuring.variables);
					return;
				}
			}
			if (chance(0.35)) {
				lines.push(...createBranching(`${name} = `, parameters, variables, own => createExpression(own, kind, 1), false));
			}
			else if (chance(0.25)) {
				lines.push(...createBranching('', parameters, variables, own => createExpression(own, kind, 1 + int(1)), true));
				return;
			}
			else {
				lines.push(`${name} = ${createExpression(variables, kind, 1 + int(2))}`);
			}
			definitions.push({ code: name, kind: kind });
		});
		// Alle Definitionen im Ergebnis, damit jeder Zwischenwert geprüft wird
		lines.push(definitions.length
			? `[${definitions.map(definition => definition.code).join(' ')}]`
			: createExpression(parameters, createKind(), 2));
		return lines;
	}

	/** `g` mit einem Rest-Parameter, über den der Rumpf verzweigt oder rechnet */
	function createRestHelper(): Helper {
		const singleTypes = times(int(1), createPlainType);
		const element = createPlainType();
		const restType = createRestType(element);
		const result = pick(scalarKinds);
		const singleNames = singleTypes.map((_type, index) => `s${index}`);
		const rest: Variable = { code: 'rest', kind: restType.kind };
		const variables = [...singleTypes.map((type, index) => ({ code: singleNames[index]!, kind: type.kind })), rest];
		const createResult = (own: Variable[]) => createExpression(own, result, 1);
		const body = pick([
			() => [
				'rest ?',
				`\t[[]] => ${createResult(variables.slice(0, -1))}`,
				`\t() => ${createResult([...variables.slice(0, -1), { code: rest.code, kind: listOf(element.kind) }])}`,
			],
			() => createBranching('', [rest], variables, createResult, false),
			() => [createExpression(variables, result, 2)],
		])();
		const singlesCode = singleTypes.map((type, index) => `${singleNames[index]!}: ${type.code} `).join('');
		return {
			result: result,
			lines: [`g = (${singlesCode}...${rest.code}: ${restType.code}) =>`, ...body.map(line => `\t${line}`)],
			writeCall: createArgument => writeCall('g', { singleNames: singleNames }, [
				...singleTypes.map(type => createArgument(type.kind)),
				...chance(0.3)
					? [`...${createArgument(listOf(element.kind))}`]
					: times(int(2), () => createArgument(element.kind)),
			]),
		};
	}

	/**
	 * `g`, das einen seiner Parameter zurückgibt: Der Rückgabetyp hängt vom Argument ab. Aufgerufen meist mit
	 * einem Spread, der auch zu kurz oder zu lang sein kann, deshalb darf jeder Parameter Empty sein.
	 */
	function createSelectingHelper(): Helper {
		const element = createPlainType();
		const singleNames = times(1 + int(2), index => `s${index}`);
		const typeCode = pick(['Any', `Or([] ${element.code})`]);
		const selected = pick(singleNames);
		const createSpread = (createArgument: (kind: Kind) => string) => `...${createArgument(listOf(element.kind))}`;
		return {
			result: element.kind,
			lines: [`g = (${singleNames.map(name => `${name}: ${typeCode}`).join(' ')}) => ${selected}`],
			writeCall: createArgument => chance(0.2)
				? writeCall('g', { singleNames: singleNames }, singleNames.map(() => createArgument(element.kind)))
				: `g(${[
					...times(int(singleNames.length - 1), () => createArgument(element.kind)),
					...times(1 + int(1), () => createSpread(createArgument)),
				].join(' ')})`,
		};
	}

	/**
	 * `g`, das mehrere seiner Parameter zurückgibt, als Paar oder je nach Zweig. Beide sind Pflicht, auch ein Spread
	 * muss sie sicher füllen.
	 */
	function createPairHelper(): Helper {
		const element = createPlainType();
		const typeCode = pick(['Any', element.code]);
		const [result, body] = pick<[Kind, string[]]>([
			[listOf(element.kind), ['[s0 s1]']],
			[listOf(element.kind), ['[s1 s0 s1]']],
			[dictionaryOf(element.kind), ['[a = s0 class = s1]']],
			[element.kind, ['s0 ?', `\t[${element.code}] => s0`, '\t() => s1']],
			[element.kind, ['s0.equal(s1) ?', '\t[true] => s0', '\t[false] => s1']],
		]);
		return {
			result: result,
			lines: [`g = (s0: ${typeCode} s1: ${typeCode}) =>`, ...body.map(line => `\t${line}`)],
			writeCall: createArgument => {
				const single = () => createArgument(element.kind);
				if (chance(0.7)) {
					return writeCall('g', { singleNames: ['s0', 's1'] }, [single(), single()]);
				}
				const spread = () => `...${createArgument(listOf(element.kind))}`;
				const args = pick([
					() => [single(), single(), spread()],
					() => [single(), spread()],
					() => [spread(), single()],
					() => [spread(), spread()],
				])();
				return !args[0]!.startsWith('...') && /^[a-z[]/.test(args[0]!) && chance(0.5)
					? `${args[0]!}.g(${args.slice(1).join(' ')})`
					: `g(${args.join(' ')})`;
			},
		};
	}

	/** `g` mit einem Typ, der sich selbst enthält, als Parametertyp oder als Kopf eines branches */
	function createRecursiveHelper(): Helper {
		const leaf = createPlainType();
		const [container, wrap] = pick<[string, (element: Kind) => Kind]>([['List', listOf], ['Dictionary', dictionaryOf]]);
		const [parameterCode, headCode] = pick([['Any', 'Tree'], ['Tree', leaf.code], ['Tree', `${container}(Tree)`]]);
		return {
			result: booleanKind,
			lines: [
				`Tree = Or(${leaf.code} ${container}(Tree))`,
				`g = (s0: ${parameterCode}) =>`,
				'\ts0 ?',
				`\t\t[${headCode}] => true`,
				'\t\t() => false',
			],
			writeCall: createArgument => writeCall('g', { singleNames: ['s0'] }, [
				createArgument(pick([leaf.kind, wrap(leaf.kind), wrap(wrap(leaf.kind))])),
			]),
		};
	}

	/** Neben jeder Bedingung in JUL dieselbe in JS, sie wählt die Werte des Typs aus. */
	function createPredicate(): Predicate {
		const limit = int(4) - 1;
		const [code, isMatch] = pick<[string, (value: number) => boolean]>([
			[`value.greaterInteger(${limit})`, value => value > limit],
			[`value.equal(${limit})`, value => value === limit],
			[`value.equal(${limit}).not()`, value => value !== limit],
			['value.modulo(2).equal(0)', value => value % 2 === 0],
			[`value.greaterInteger(${limit}).and(value.equal(${limit + 2}).not())`, value => value > limit && value !== limit + 2],
			[`value.equal(${limit}).or(value.greaterInteger(${limit + 1}))`, value => value === limit || value > limit + 1],
		]);
		const [textCode, isTextMatch] = pick<[string, (value: string) => boolean]>([
			['value.equal(§a§)', value => value === 'a'],
			['value.equal(§a§).not()', value => value !== 'a'],
			['value.equal(§a§).or(value.equal(§b§))', value => value === 'a' || value === 'b'],
			['value.toLowerCase().equal(value)', value => value.toLowerCase() === value],
		]);
		const isInteger = chance(0.6);
		return {
			name: 'isGood',
			line: isInteger
				? `isGood = (value: Integer) => ${code}`
				: `isGood = (value: Text) => ${textCode}`,
			type: {
				code: 'isGood',
				kind: isInteger ? integerKind : textKind,
				createValue: () => isInteger
					? createInteger(isMatch)
					: textValue(pick(sampleTexts.filter(isTextMatch))),
			},
		};
	}

	/**
	 * `g`, in dem ein Parametertyp einen früheren Parameter nennt: über einen Typparameter oder im Kopf eines
	 * branches, der erst mit dem Wert des früheren entscheidet.
	 */
	function createDependentHelper(): Helper {
		if (chance(0.4)) {
			const type = createPlainType();
			return {
				result: type.kind,
				lines: ['g = (T: Type s0: T) => s0'],
				writeCall: createArgument => writeCall('g', { singleNames: ['T', 's0'] }, [type.code, createArgument(type.kind)]),
			};
		}
		const limit = pick(['GreaterInteger(m)', 'LessInteger(m)', 'Not(GreaterInteger(m))', 'Or(m 1)']);
		const [head, results] = pick<[string, string[]]>([
			[`(m: Integer n: ${limit})`, ['m', 'n', 'n.subtract(m)']],
			[`(m: Integer ...others: List(${limit}))`, ['m', 'others/1', 'others.length()']],
			// Für den Rest bleibt nichts übrig.
			['(m: Integer n: Integer ...others: Or([] List(Integer)))', ['m', 'n', 'add(m n 1)']],
		]);
		return {
			result: integerKind,
			lines: [
				'g = (s0: Integer s1: Integer) =>',
				'\t(s0 s1) ?',
				`\t\t${head} => ${pick(results)}`,
				`\t\t() => ${pick(['s0', 's1', '0'])}`,
			],
			writeCall: createArgument => writeCall('g', { singleNames: ['s0', 's1'] }, [createArgument(integerKind), createArgument(integerKind)]),
		};
	}

	//#endregion Rumpf

	return () => {
		callbackParameterCount = 0;
		helper = undefined;
		predicate = undefined;
		predicate = chance(0.2)
			? createPredicate()
			: undefined;
		helper = chance(0.3)
			? pick([createRestHelper, createSelectingHelper, createDependentHelper, createPairHelper, createRecursiveHelper])()
			: undefined;
		const parameters = times(1 + int(2), index => ({ code: parameterNames[index]!, type: createType(2) }));
		const rest = chance(0.2)
			? { code: 'rest', type: createRestType(createType(1)) }
			: undefined;
		// Mit Rest-Parameter fällt der letzte einzelne weg, auch der einzige.
		if (rest) {
			parameters.pop();
		}
		const body = createBody([...parameters, ...rest ? [rest] : []]
			.map(parameter => ({ code: parameter.code, kind: parameter.type.kind })));
		const helperLines = [...predicate ? [predicate.line] : [], ...helper?.lines ?? []];
		allowsLargeNumbers = ![...helperLines, ...body].some(line => line.includes('range('));
		const params = [
			...parameters.map(parameter => `${parameter.code}: ${parameter.type.code}`),
			...rest ? [`...${rest.code}: ${rest.type.code}`] : [],
		];
		return {
			helperLines: helperLines,
			head: `f = (${params.join(' ')}) =>`,
			body: body,
			argumentSets: times(12, () => [
				...parameters.map(parameter => parameter.type.createValue()),
				...rest?.type.createElements() ?? [],
			]),
		};
	};
}
