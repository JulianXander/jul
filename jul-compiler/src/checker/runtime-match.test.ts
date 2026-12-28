import {
	builtinInteger,
	builtinText,
	CompileTimeType,
	createCompileTimeComplementType,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeFunctionType,
	createCompileTimeListType,
	createCompileTimeStreamType,
	createCompileTimeTupleType,
	createParametersType,
	createTextLiteral,
	toRequiredFields,
} from '../syntax-tree.js';
import { _Function, _isOfType, _Text, Any, completed$, createStream, Integer, List, Not, Or, type RuntimeType, Stream } from '../runtime/runtime.js';
import { createPropertyCheck, createRandomPrimitives } from '../test-util.js';
import { getRuntimeMatch } from './runtime-match.js';
import { createNormalizedUnionType, typeToString } from './type-algebra.js';

/** Ein Typ für Checker und Laufzeit, dazu als Referenz, welche Werte wirklich zu ihm gehören. */
interface TypeCase {
	readonly type: CompileTimeType;
	readonly runtimeType: RuntimeType;
	readonly contains: (value: unknown) => boolean;
	readonly createValue: () => unknown;
}

/** Was die Laufzeit einem Stream oder einer Funktion nicht ansieht. */
interface HiddenType {
	readonly valueTypes: readonly string[];
	readonly finite: boolean;
}

function createRandomTypeCases(seed: number) {
	const { int, pick } = createRandomPrimitives(seed);
	const hiddenTypes = new WeakMap<object, HiddenType>();
	const valueTypes = { text: builtinText, integer: builtinInteger };
	const createHidden = (): { valueType: CompileTimeType; hidden: HiddenType; } => {
		const names = pick<readonly (keyof typeof valueTypes)[]>([['text'], ['integer'], ['text', 'integer']]);
		return {
			valueType: createNormalizedUnionType(names.map(name => valueTypes[name])),
			hidden: { valueTypes: names, finite: int(3) === 0 },
		};
	};
	const register = <T extends object>(value: T, hidden: HiddenType): T => {
		hiddenTypes.set(value, hidden);
		return value;
	};
	/** Kovariant, und ein endlicher Stream ist auch ein Stream. */
	const hasHiddenType = (value: unknown, expected: HiddenType): boolean => {
		const actual = hiddenTypes.get(value as object);
		return !!actual
			&& actual.valueTypes.every(name => expected.valueTypes.includes(name))
			&& (actual.finite || !expected.finite);
	};
	const isRecord = (value: unknown): value is Record<string, unknown> =>
		!!value
		&& typeof value === 'object'
		&& Object.getPrototypeOf(value) === Object.prototype;
	const leaves: (() => TypeCase)[] = [
		() => ({
			type: builtinText,
			runtimeType: _Text,
			contains: value => typeof value === 'string',
			createValue: () => pick(['a', 'b', 'c']),
		}),
		() => ({
			type: builtinInteger,
			runtimeType: Integer,
			contains: value => typeof value === 'number',
			createValue: () => int(5),
		}),
		() => {
			const text = pick(['a', 'b']);
			return {
				type: createTextLiteral(text),
				runtimeType: text,
				contains: value => value === text,
				createValue: () => text,
			};
		},
		() => {
			const { valueType, hidden } = createHidden();
			return {
				type: createCompileTimeStreamType(valueType, hidden.finite),
				runtimeType: Stream(Any),
				contains: value => typeof value === 'object' && hasHiddenType(value, hidden),
				createValue: () => register(
					hidden.finite
						? completed$(1) as object
						: createStream(Any, 1).value$,
					hidden),
			};
		},
		() => {
			const { valueType, hidden: { valueTypes: names } } = createHidden();
			const hidden = { valueTypes: names, finite: false };
			return {
				type: createCompileTimeFunctionType(createParametersType([]), valueType, 'pure'),
				runtimeType: _Function,
				contains: value => typeof value === 'function' && hasHiddenType(value, hidden),
				createValue: () => register(() => 1, hidden),
			};
		},
	];
	const nested = (depth: number, isHead: boolean): TypeCase => {
		const child = () => nested(depth - 1, isHead);
		const compounds: (() => TypeCase)[] = [
			() => {
				const cases = Object.fromEntries(pick([['a'], ['a', 'b'], ['b']]).map(name => [name, child()]));
				const map = <T>(getPart: (typeCase: TypeCase) => T) =>
					Object.fromEntries(Object.entries(cases).map(([name, typeCase]) => [name, getPart(typeCase)]));
				return {
					type: createCompileTimeDictionaryLiteralType(toRequiredFields(map(typeCase => typeCase.type)), true),
					runtimeType: map(typeCase => typeCase.runtimeType) as RuntimeType,
					contains: value => isRecord(value)
						&& Object.keys(value).length === Object.keys(cases).length
						&& Object.entries(cases).every(([name, typeCase]) => name in value && typeCase.contains(value[name])),
					createValue: () => map(typeCase => typeCase.createValue()),
				};
			},
			() => {
				const element = child();
				return {
					type: createCompileTimeListType(element.type),
					runtimeType: List(element.runtimeType),
					contains: value => Array.isArray(value) && value.every(element.contains),
					createValue: () => Array.from({ length: 1 + int(2) }, element.createValue),
				};
			},
			() => {
				const elements = Array.from({ length: 1 + int(2) }, child);
				return {
					type: createCompileTimeTupleType(elements.map(element => element.type)),
					runtimeType: elements.map(element => element.runtimeType),
					contains: value => Array.isArray(value)
						&& value.length === elements.length
						&& elements.every((element, index) => element.contains(value[index])),
					createValue: () => elements.map(element => element.createValue()),
				};
			},
			() => {
				const first = child();
				const second = child();
				// Zwei Streams fasst die Union zu einem mit weiterem Werttyp zusammen, die Referenz wäre dann enger.
				const choices = isStreamUnion(first.type) && isStreamUnion(second.type)
					? [first]
					: [first, second];
				return {
					type: createNormalizedUnionType(choices.map(choice => choice.type)),
					runtimeType: Or(...choices.map(choice => choice.runtimeType)),
					contains: value => choices.some(choice => choice.contains(value)),
					createValue: () => pick(choices).createValue(),
				};
			},
			// Nur im Kopf: Einen Wert aus dem Komplement zu ziehen, bräuchte es für den Argumenttyp.
			...(isHead
				? [() => {
					const source = child();
					return {
						type: createCompileTimeComplementType(source.type),
						runtimeType: Not(source.runtimeType),
						contains: (value: unknown) => !source.contains(value),
						createValue: () => undefined,
					};
				}]
				: []),
		];
		return depth === 0 || int(3) === 0
			? pick(leaves)()
			: pick(compounds)();
	};
	return {
		argument: () => nested(2, false),
		head: () => nested(2, true),
	};
}

/** Ein Stream oder eine Union mit einem Stream als Zweig. */
function isStreamUnion(type: CompileTimeType): boolean {
	return type.julType === 'stream'
		|| (type.julType === 'or' && type.ChoiceTypes.some(isStreamUnion));
}

const expectForRandomTypeCases = createPropertyCheck(createRandomTypeCases, (typeCase: TypeCase) =>
	typeToString(typeCase.type, 0, 0));

describe('Eigenschaften der Köpfe, die die Laufzeit prüfen kann', () => {
	// Darauf verlässt sich der Checker: Im branch hat der Wert den Typ des Kopfs, danach nicht mehr.
	it('ein prüfbarer Kopf trifft zur Laufzeit genau die Werte, die zu ihm gehören', () => {
		expectForRandomTypeCases(values => {
			const argument = values.argument();
			const head = values.head();
			const match = getRuntimeMatch(argument.type, head.type);
			const value = argument.createValue();
			const matchesAtRuntime = _isOfType(value, head.runtimeType);
			switch (match) {
				case 'never':
					return !matchesAtRuntime;
				case 'exact':
					return matchesAtRuntime === head.contains(value);
				default:
					return true;
			}
		});
	});
	it('ein Kopf, den der Argumenttyp schon garantiert, ist prüfbar', () => {
		expectForRandomTypeCases(values => {
			const argument = values.argument();
			const other = values.argument();
			return getRuntimeMatch(argument.type, argument.type) === 'exact'
				&& getRuntimeMatch(argument.type, createNormalizedUnionType([argument.type, other.type])) === 'exact';
		});
	});
});
