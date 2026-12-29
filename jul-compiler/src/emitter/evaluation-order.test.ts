import { createPropertyCheck, createRandomPrimitives } from '../test-util.js';
import { compileF, type JulFunction } from './emit-test-util.js';

/**
 * Reihenfolge der Auswertung an erzeugten Programmen: Verzweigungen, Listenschleifen, and/or und Aufrufe beliebig
 * verschachtelt. Jeder Teil weiß neben seinem Code selbst, was er ergibt und welche Aufrufe von `say` er dabei macht, von
 * links nach rechts und bedingte Teile nur bei Bedarf. Beispiele stehen in hoisting.test.ts.
 */

/** Die Werte der JUL-Namen */
type Environment = ReadonlyMap<string, number>;
type Say = (value: number | boolean) => void;

/** Ein Ausdruck mit dem, was er bei der Auswertung tut */
interface Part<T> {
	readonly lines: readonly string[];
	readonly evaluate: (environment: Environment, say: Say) => T;
}

interface Program {
	readonly code: string;
	readonly evaluate: (values: readonly number[]) => { result: number; said: (number | boolean)[]; };
}

const indent = (lines: readonly string[]): string[] => lines.map(line => `\t${line}`);

const callLines = (functionName: string, args: readonly (readonly string[])[]): string[] =>
	[`${functionName}(`, ...args.flatMap(indent), ')'];

const functionLines = (head: string, body: readonly string[]): string[] =>
	[`${head} =>`, ...indent(body)];

/** Der Kopf einer Verzweigung. Eine Verzweigung als Argument steht in einem Aufruf, ihre Zweige endeten sonst nicht. */
const askLines = (argument: readonly string[]): string[] => {
	const lines = argument.length === 1 || argument.at(-1) === ')'
		? argument
		: callLines('add', [argument, ['0']]);
	return [...lines.slice(0, -1), `${lines.at(-1)} ?`];
};

function createProgramFactory(seed: number): () => Program {
	const { int, pick } = createRandomPrimitives(seed);
	let nameCount = 0;
	const createName = (): string => `v${nameCount++}`;

	const createLeaf = (names: readonly string[]): Part<number> => {
		if (names.length && int(2) === 0) {
			const name = pick(names);
			return { lines: [name], evaluate: environment => environment.get(name)! };
		}
		const value = int(2);
		return {
			lines: [`say(${value})`],
			evaluate: (_, say) => {
				say(value);
				return value;
			},
		};
	};

	const createInteger = (depth: number, names: readonly string[]): Part<number> => {
		if (!depth) {
			return createLeaf(names);
		}
		switch (int(3)) {
			case 0: {
				const operands = Array.from({ length: 2 + int(1) }, () => createInteger(depth - 1, names));
				return {
					lines: callLines('add', operands.map(({ lines }) => lines)),
					evaluate: (environment, say) => operands
						.map(({ evaluate }) => evaluate(environment, say))
						.reduce((sum, value) => sum + value),
				};
			}
			case 1: {
				const argument = createInteger(int(depth - 1), names);
				const headValue = int(2);
				const matching = createBody(depth - 1, names);
				const name = createName();
				const bindsName = int(1) === 0;
				const other = createBody(depth - 1, bindsName ? [...names, name] : names);
				return {
					lines: [
						...askLines(argument.lines),
						...indent(functionLines(`[${headValue}]`, matching.lines)),
						...indent(functionLines(bindsName ? `(${name})` : '()', other.lines)),
					],
					evaluate: (environment, say) => {
						const value = argument.evaluate(environment, say);
						return value === headValue
							? matching.evaluate(environment, say)
							: other.evaluate(new Map([...environment, [name, value]]), say);
					},
				};
			}
			case 2: {
				const condition = createBoolean(depth - 1, names);
				const thenPart = createBody(depth - 1, names);
				const elsePart = createBody(depth - 1, names);
				return {
					lines: [
						...askLines(condition.lines),
						...indent(functionLines('[true]', thenPart.lines)),
						...indent(functionLines('[false]', elsePart.lines)),
					],
					evaluate: (environment, say) => condition.evaluate(environment, say)
						? thenPart.evaluate(environment, say)
						: elsePart.evaluate(environment, say),
				};
			}
			default: {
				const list = createList(depth - 1, names);
				const initial = createInteger(depth - 1, names);
				const [sumName, valueName] = [createName(), createName()];
				const step = createBody(depth - 1, [...names, sumName, valueName]);
				return {
					lines: callLines('aggregate', [list.lines, ['Integer'], initial.lines, functionLines(`(${sumName} = accumulator ${valueName} = value)`, step.lines)]),
					evaluate: (environment, say) => list.evaluate(environment, say).reduce(
						(sum, value) => step.evaluate(new Map([...environment, [sumName, sum], [valueName, value]]), say),
						initial.evaluate(environment, say)),
				};
			}
		}
	};

	/** Die Liste selbst oder ein Aufruf, der sie liefert */
	const createList = (depth: number, names: readonly string[]): Part<readonly number[]> => {
		if (int(1)) {
			return { lines: ['xs'], evaluate: () => listValues };
		}
		const argument = createInteger(depth, names);
		return {
			lines: callLines('getList', [argument.lines]),
			evaluate: (environment, say) => {
				argument.evaluate(environment, say);
				say(listMark);
				return listValues;
			},
		};
	};

	/** Ein Rumpf, manchmal mit einer Definition vor dem Ergebnis */
	const createBody = (depth: number, names: readonly string[]): Part<number> => {
		if (int(2)) {
			return createInteger(depth, names);
		}
		const name = createName();
		const value = createInteger(depth, names);
		const result = createInteger(depth, [...names, name]);
		return {
			lines: value.lines.length > 1
				? [`${name} = ${value.lines[0]}`, ...value.lines.slice(1), ...result.lines]
				: [`${name} = ${value.lines[0]}`, ...result.lines],
			evaluate: (environment, say) =>
				result.evaluate(new Map([...environment, [name, value.evaluate(environment, say)]]), say),
		};
	};

	const createBoolean = (depth: number, names: readonly string[]): Part<boolean> => {
		if (!depth) {
			const value = int(1) === 0;
			return {
				lines: [`sayBoolean(${value})`],
				evaluate: (_, say) => {
					say(value);
					return value;
				},
			};
		}
		switch (int(3)) {
			case 0: {
				const [left, right] = [createInteger(depth - 1, names), createInteger(depth - 1, names)];
				return {
					lines: callLines('equal', [left.lines, right.lines]),
					evaluate: (environment, say) => left.evaluate(environment, say) === right.evaluate(environment, say),
				};
			}
			case 1: {
				const list = createList(depth - 1, names);
				const value = createInteger(depth - 1, names);
				const name = createName();
				const comparison = createInteger(depth - 1, [...names, name]);
				const functionName = pick(['exists', 'all'] as const);
				return {
					lines: callLines(functionName, [list.lines, functionLines(`(${name} = value)`, callLines('equal', [value.lines, comparison.lines]))]),
					evaluate: (environment, say) => list.evaluate(environment, say)[functionName === 'exists' ? 'some' : 'every'](element => {
						const inner = new Map([...environment, [name, element]]);
						return value.evaluate(inner, say) === comparison.evaluate(inner, say);
					}),
				};
			}
			default: {
				const operands = Array.from({ length: 2 + int(1) }, () => createBoolean(depth - 1, names));
				const isAnd = int(1) === 0;
				return {
					lines: callLines(isAnd ? 'and' : 'or', operands.map(({ lines }) => lines)),
					evaluate: (environment, say) => isAnd
						? operands.every(({ evaluate }) => evaluate(environment, say))
						: operands.some(({ evaluate }) => evaluate(environment, say)),
				};
			}
		}
	};

	return () => {
		nameCount = 0;
		const body = createBody(1 + int(2), ['x']);
		return {
			code: [
				'f = (say: (value: Integer) :> Integer sayBoolean: (value: Boolean) :> Boolean getList: (value: Integer) :> List(Integer) xs: List(Integer) x: Integer) =>',
				...indent(body.lines),
			].join('\n'),
			evaluate: ([x]) => {
				const said: (number | boolean)[] = [];
				return { result: body.evaluate(new Map([['x', x!]]), value => said.push(value)), said: said };
			},
		};
	};
}

const listValues = [1, 2];
/** Was der Aufruf von getList meldet */
const listMark = -1;

function runF(f: JulFunction, x: number): unknown {
	const said: unknown[] = [];
	const say = (value: unknown): unknown => {
		said.push(value);
		return value;
	};
	const getList = (): readonly number[] => {
		say(listMark);
		return listValues;
	};
	return { result: f(say, say, getList, listValues, x), said: said };
}

const checkProperty = createPropertyCheck(seed => ({ program: createProgramFactory(seed) }), ({ code }: Program) => code, 100);

describe('Reihenfolge der Auswertung', () => {
	it('direkt emittiert und über die Zwischendarstellung wie geschrieben', () => {
		checkProperty(({ program }) => {
			const { code, evaluate } = program();
			const { direct, lowered } = compileF(code);
			return [0, 1].every(x => {
				const expected = JSON.stringify(evaluate([x]));
				return JSON.stringify(runF(direct.f, x)) === expected
					&& JSON.stringify(runF(lowered.f, x)) === expected;
			});
		});
	});
});
