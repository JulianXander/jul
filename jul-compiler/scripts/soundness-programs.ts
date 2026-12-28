import {
	builtinEmpty,
	CompileTimeType,
	createBooleanLiteral,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeTupleType,
	createFloatLiteral,
	createFractionLiteral,
	createIntegerLiteral,
	createTextLiteral,
	toRequiredFields,
} from '../src/syntax-tree.js';
import { divide } from '../src/runtime/runtime.js';
import { createRandom } from '../src/test-util.js';

/**
 * Erzeugt kleine JUL-Funktionen mit passenden Argumenten für den Soundness-Test (soundness-check.ts). Ein
 * Ausdruck wird nach seiner groben Art (Kind) gewählt, damit etwa die Hälfte der Programme fehlerfrei ist. Ob
 * er wirklich passt, entscheidet der Checker: Ein Programm mit Fehler wird verworfen.
 */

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

type ScalarKind = 'integer' | 'float' | 'rational' | 'text' | 'boolean' | 'empty';

type Kind =
	| { name: ScalarKind; }
	| { name: 'list'; element: Kind; positions?: Kind[]; }
	| { name: 'dictionary'; element: Kind; }
	| { name: 'record'; fields: { [name: string]: Kind; }; }
	| { name: 'or'; choices: GeneratedType[]; }
	;

interface Variable {
	/** Ein Name oder ein Pfad (`p/a`) */
	code: string;
	kind: Kind;
}

export interface GeneratedProgram {
	/** Kopfzeile und Rumpf getrennt, damit sich der Rumpf zeilenweise verkleinern lässt */
	head: string;
	body: string[];
	argumentSets: TypedValue[][];
}

//#endregion Typen

const integerKind: Kind = { name: 'integer' };
const floatKind: Kind = { name: 'float' };
const rationalKind: Kind = { name: 'rational' };
const textKind: Kind = { name: 'text' };
const booleanKind: Kind = { name: 'boolean' };
const scalarKinds = [integerKind, integerKind, floatKind, rationalKind, textKind, booleanKind];
const sampleTexts = ['', 'a', 'b', 'c', 'A', '12', '-3', 'x1', '1.5'];
const parameterNames = ['p', 'q', 'r'];

const accumulatorTypes: { [kind in ScalarKind]: string; } = {
	integer: 'Integer',
	float: 'Or(Float Error)',
	rational: 'Rational',
	text: 'Text',
	boolean: 'Boolean',
	empty: '[]',
};

function isScalarKind(kind: Kind): kind is Kind & { name: ScalarKind; } {
	return kind.name in accumulatorTypes;
}

const listOf = (element: Kind): Kind => ({ name: 'list', element: element });
const dictionaryOf = (element: Kind): Kind => ({ name: 'dictionary', element: element });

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
const emptyValue: TypedValue = { value: undefined, type: builtinEmpty };

function tupleValue(elements: TypedValue[]): TypedValue {
	return {
		value: elements.map(element => element.value),
		type: createCompileTimeTupleType(elements.map(element => element.type)),
	};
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
			() => ({ code: '[]', kind: { name: 'empty' }, createValue: () => emptyValue }),
		])();
	}

	function createType(depth: number): GeneratedType {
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
				const fields = ['a', 'b', 'c'].slice(0, 1 + int(2)).map((name, index) =>
					({ name: name, type: createInner(), isOptional: index > 0 && chance(0.25) }));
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
					createValue: () => recordValue(['a', 'b', 'c', 'x']
						.filter((_name, index) => !index || chance(0.5))
						.map(name => [name, element.createValue()])),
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

	//#endregion Parametertypen

	//#region Ausdrücke

	const createKind = (): Kind => {
		const wrap = random();
		const element = pick(scalarKinds);
		return wrap < 0.45
			? listOf(element)
			: wrap < 0.55
				? dictionaryOf(element)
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

	function findReference(variables: Variable[], kind: Kind): string | undefined {
		for (let attempt = 0; attempt < 8; attempt++) {
			const path = createPath(pick(variables));
			if (path.kind.name === kind.name
				|| (kind.name === 'rational' && path.kind.name === 'integer')) {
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
		if (depth <= 0 || chance(0.25)) {
			return (chance(0.85) ? findReference(variables, kind) : undefined) ?? createLiteral(kind);
		}
		const inner = (innerKind: Kind): string => createExpression(variables, innerKind, depth - 1);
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
			return `(${params}) => ${createExpression([...variables, ...own], result, depth - 1)}`;
		};
		const overElements = (element: Kind, result: Kind) => callback({ value: element, index: integerKind }, result);
		const overFields = (element: Kind, result: Kind) => callback({ value: element, key: textKind }, result);
		const element = kind.name === 'list' || kind.name === 'dictionary'
			? kind.element
			: kind;

		/** Aufrufe, die einen Wert beliebiger Art aus einer Kollektion holen */
		const selections = [
			() => `getElement(${inner(listOf(kind))} ${integer()})`,
			() => `lastElement(${inner(listOf(kind))})`,
			() => `findFirst(${inner(listOf(kind))} ${overElements(kind, booleanKind)})`,
			() => `findLast(${inner(listOf(kind))} ${overElements(kind, booleanKind)})`,
			() => `getField(${inner(dictionaryOf(kind))} ${text()})`,
			() => `findField(${inner(dictionaryOf(kind))} ${overFields(kind, booleanKind)})`,
			// Any als Akkumulatortyp macht jeden folgenden Zugriff unprüfbar, deshalb nur mit einem genauen Typ
			...isScalarKind(kind)
				? [() => `aggregate(${list()} ${accumulatorTypes[kind.name]} ${inner(kind)} ${callback({ accumulator: kind, value: source, index: integerKind }, kind)})`]
				: [],
		];
		const getConstructions = (): (() => string)[] => {
			switch (kind.name) {
				case 'integer':
					return [
						() => `add(${integer()} ${integer()})`,
						() => `subtract(${integer()} ${integer()})`,
						() => `multiply(${integer()} ${integer()})`,
						() => `modulo(${integer()} ${integer()})`,
						() => `roundUp(${rational()})`,
						() => `floatToInteger(${float()} ${pick(['§down§', '§up§', '§nearest§', '§towardZero§'])})`,
						() => `maxInteger(${integer()} ${integer()})`,
						() => `length(${list()})`,
						() => `length(${list()})`,
						() => `parseInteger(${text()})`,
						() => `findFirstIndex(${list()} ${overElements(source, booleanKind)})`,
						() => `findLastIndex(${list()} ${overElements(source, booleanKind)})`,
					];
				case 'float':
					return [
						() => `addFloat(${float()} ${float()})`,
						() => `subtractFloat(${float()} ${float()})`,
						() => `multiplyFloat(${float()} ${float()})`,
						() => `divideFloat(${float()} ${float()})`,
						() => `maxFloat(${float()} ${float()})`,
						() => `rationalToFloat(${rational()})`,
						() => `parseFloat(${text()})`,
					];
				case 'rational':
					return [
						() => `add(${rational()} ${rational()})`,
						() => `subtract(${rational()} ${rational()})`,
						() => `multiply(${rational()} ${rational()})`,
						() => `divide(${rational()} ${rational()})`,
					];
				case 'text':
					return [
						() => `combineTexts(${inner(listOf(textKind))} ${text()})`,
						() => `toLowerCase(${text()})`,
						() => `toJson(${inner(createKind())})`,
						() => `compareOrdinal(${text()} ${text()})`,
						() => `findKey(${dictionary()} ${overFields(source, booleanKind)})`,
						() => `§a(${text()})§`,
					];
				case 'boolean':
					return [
						() => `greaterInteger(${integer()} ${integer()})`,
						() => `greaterFloat(${float()} ${float()})`,
						() => `equal(${inner(source)} ${inner(source)})`,
						() => `deepEqual(${inner(source)} ${inner(source)})`,
						() => `not(${boolean()})`,
						() => `and(${boolean()} ${boolean()})`,
						() => `or(${boolean()} ${boolean()})`,
						() => `exists(${list()} ${overElements(source, booleanKind)})`,
						() => `all(${list()} ${overElements(source, booleanKind)})`,
						() => `hasField(${dictionary()} ${text()})`,
					];
				case 'list':
					return [
						() => `[${inner(element)} ${inner(element)}]`,
						() => `[...${inner(kind)} ${inner(element)}]`,
						() => `[${inner(element)} ...${inner(kind)}]`,
						() => `setElement(${inner(kind)} ${integer()} ${inner(element)})`,
						() => `map(${list()} ${overElements(source, element)})`,
						() => `filter(${inner(kind)} ${overElements(element, booleanKind)})`,
						() => `filterMap(${list()} ${overElements(source, element)})`,
						() => `flatten([${inner(kind)} ${inner(kind)}])`,
						() => `slice(${inner(kind)} ${integer()}${chance(0.6) ? ` ${integer()}` : ''})`,
						() => `toList(${inner(dictionaryOf(element))})`,
						() => `sort(${inner(kind)} (first second) => ${pick(['§less§', '§greater§', '§equal§'])})`,
						...element.name === 'integer'
							? [() => `range(${integer()} ${integer()})`]
							: [],
						...element.name === 'text'
							? [() => `splitText(${text()} ${text()})`]
							: [],
					];
				case 'dictionary':
					return [
						() => `setField(${inner(kind)} ${text()} ${inner(element)})`,
						() => `removeField(${inner(kind)} ${text()})`,
						() => `mapDictionary(${dictionary()} ${overFields(source, element)})`,
						() => `[...${inner(kind)} b = ${inner(element)}]`,
						() => `toDictionary(${list()} ${overElements(source, textKind)} ${overElements(source, element)})`,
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
		const head = choices.length && chance(0.75)
			? pick(choices)
			: createType(1);
		const isNegated = chance(0.2);
		const narrow = (kind: Kind | undefined): Variable[] => kind
			? [...variables.filter(variable => variable.code !== path.code), { code: path.code, kind: kind }]
			: variables;
		return [
			`${prefix}${path.code} ?`,
			`\t[${isNegated ? `Not(${head.code})` : head.code}] => ${createResult(isNegated ? variables : narrow(head.kind))}`,
			...isGuard
				? []
				: [`\t() => ${createResult(narrow(choices.find(choice => choice !== head)?.kind))}`],
		];
	}

	function createBody(parameters: Variable[]): string[] {
		const lines: string[] = [];
		const definitions: Variable[] = [];
		times(1 + int(2), index => {
			const variables = [...parameters, ...definitions];
			const kind = createKind();
			const name = `d${index}`;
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

	//#endregion Rumpf

	return () => {
		callbackParameterCount = 0;
		const parameters = times(1 + int(2), index => ({ code: parameterNames[index]!, type: createType(2) }));
		const body = createBody(parameters.map(parameter => ({ code: parameter.code, kind: parameter.type.kind })));
		allowsLargeNumbers = !body.some(line => line.includes('range('));
		return {
			head: `f = (${parameters.map(parameter => `${parameter.code}: ${parameter.type.code}`).join(' ')}) =>`,
			body: body,
			argumentSets: times(12, () => parameters.map(parameter => parameter.type.createValue())),
		};
	};
}
