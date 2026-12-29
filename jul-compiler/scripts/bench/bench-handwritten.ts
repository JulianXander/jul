import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, resolve } from 'path';
import { pathToFileURL } from 'url';

import { BenchCase, benchCases, compileFixture, getCaseFunction, verify } from './bench-runtime-cases.js';

/**
 * Vergleicht das erzeugte JS einiger Fixtures von bench-runtime mit handgeschriebenem JS, in zwei Fassungen:
 * - immutable: dieselbe Rechnung mit denselben unveränderlichen Werten, wie man sie in JS schreibt (some, filter,
 *   Spread). Der Abstand zu JUL ist, was der Compiler kostet.
 * - fast: so schnell wie möglich, Schleifen ohne Zwischenwerte. Die Eingabe bleibt auch hier unverändert, weil
 *   jeder Aufruf dieselbe bekommt. Der Abstand zu JUL ist, was Sprache und Compiler zusammen kosten.
 * Kein Teil des Protokolls: Die Zahlen stehen mit Datum in docs/sprachvergleich.md.
 * Aufruf: npx tsx scripts/bench/bench-handwritten.ts
 */

type Lists = { values: number[]; searched: number[]; };
type Limited = { limit: number; values: number[]; };
type Cards = number[] | undefined;
interface Board {
	hand: Cards;
	grave: Cards;
	mainDeck: Cards;
	extraDeck: Cards;
	banished: Cards;
	field: number | undefined;
	turn: number;
}
type BoardInput = { boards: Board[]; removed: number[]; };

//#region immutable

const sumHelper = (countdown: number, sum: number): number =>
	countdown === 0
		? sum
		: sumHelper(countdown - 1, sum + countdown);

const emptyToUndefined = (cards: number[]): Cards => cards.length ? cards : undefined;

const removeFromZone = (cards: Cards, removed: number[]): Cards =>
	cards && removed.some(card => cards.includes(card))
		? emptyToUndefined(cards.filter(card => !removed.includes(card)))
		: cards;

const removeFromBoard = (board: Board, removed: number[]): Board => ({
	...board,
	hand: removeFromZone(board.hand, removed),
	grave: removeFromZone(board.grave, removed),
	mainDeck: removeFromZone(board.mainDeck, removed),
	extraDeck: removeFromZone(board.extraDeck, removed),
	banished: removeFromZone(board.banished, removed),
	field: board.field !== undefined && removed.includes(board.field) ? undefined : board.field,
});

//#endregion immutable

//#region fast

function contains(values: number[], element: number): boolean {
	for (let index = 0; index < values.length; index++) {
		if (values[index] === element) {
			return true;
		}
	}
	return false;
}

function containsAny(values: number[], searched: number[]): boolean {
	for (let index = 0; index < searched.length; index++) {
		if (contains(values, searched[index]!)) {
			return true;
		}
	}
	return false;
}

function removeFromZoneFast(cards: Cards, removed: number[]): Cards {
	if (!cards
		|| !containsAny(cards, removed)) {
		return cards;
	}
	const result: number[] = [];
	for (let index = 0; index < cards.length; index++) {
		const card = cards[index]!;
		if (!contains(removed, card)) {
			result.push(card);
		}
	}
	return result.length
		? result
		: undefined;
}

function removeFromBoardFast(board: Board, removed: number[]): Board {
	return {
		hand: removeFromZoneFast(board.hand, removed),
		grave: removeFromZoneFast(board.grave, removed),
		mainDeck: removeFromZoneFast(board.mainDeck, removed),
		extraDeck: removeFromZoneFast(board.extraDeck, removed),
		banished: removeFromZoneFast(board.banished, removed),
		field: board.field !== undefined && contains(removed, board.field) ? undefined : board.field,
		turn: board.turn,
	};
}

//#endregion fast

const handwritten: { [label: string]: { immutable: Function; fast: Function; }; } = {
	'recursion/sumTo': {
		immutable: (n: number) => sumHelper(n, 0),
		fast: (n: number) => {
			let sum = 0;
			for (let value = n; value > 0; value--) {
				sum += value;
			}
			return sum;
		},
	},
	'board-update/removeCards': {
		immutable: ({ boards, removed }: BoardInput) => boards
			.map(board => removeFromBoard(board, removed))
			.reduce((sum, board) => sum + (board.mainDeck?.length ?? 0), 0),
		fast: ({ boards, removed }: BoardInput) => {
			let sum = 0;
			for (let index = 0; index < boards.length; index++) {
				sum += removeFromBoardFast(boards[index]!, removed).mainDeck?.length ?? 0;
			}
			return sum;
		},
	},
	'list-search/hasAnyOf': {
		immutable: ({ values, searched }: Lists) => values.some(value => searched.includes(value)),
		fast: ({ values, searched }: Lists) => {
			for (let index = 0; index < values.length; index++) {
				if (contains(searched, values[index]!)) {
					return true;
				}
			}
			return false;
		},
	},
	'callbacks/countSmall': {
		immutable: ({ limit, values }: Limited) =>
			values.filter(value => value > limit).map(value => value + limit).length,
		fast: ({ limit, values }: Limited) => {
			let count = 0;
			for (let index = 0; index < values.length; index++) {
				if (values[index]! > limit) {
					count++;
				}
			}
			return count;
		},
	},
	'callbacks/sumWithIndex': {
		immutable: (values: number[]) => values.reduce((sum, value, index) => sum + value + index + 1, 0),
		fast: (values: number[]) => {
			let sum = 0;
			for (let index = 0; index < values.length; index++) {
				sum += values[index]! + index + 1;
			}
			return sum;
		},
	},
	'record-update/nextTwice': {
		immutable: (state: any) => {
			const first = { ...state, turn: state.turn + 1 };
			const second = { ...first, life1: first.life1 - 100 };
			return second.life1;
		},
		fast: (state: any) => {
			const next = { ...state };
			next.turn++;
			next.life1 -= 100;
			return next.life1;
		},
	},
};

const roundCount = 15;
const warmupCount = 3;
const normCalls = 1_000_000;

function measureOnce({ inputs, expected, calls }: BenchCase, fn: Function): number {
	let mismatches = 0;
	const start = performance.now();
	for (let call = 0; call < calls; call++) {
		const index = call % inputs.length;
		if (fn(inputs[index]) !== expected[index]) {
			mismatches++;
		}
	}
	const duration = performance.now() - start;
	if (mismatches) {
		throw new Error(`${mismatches} falsche Ergebnisse`);
	}
	return duration * normCalls / calls;
}

const median = (values: number[]): number => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

const runtimeUrl = pathToFileURL(resolve(import.meta.dirname, '../../src/runtime/runtime.ts')).href;
const outFolder = mkdtempSync(join(tmpdir(), 'jul-bench-handwritten-'));
try {
	console.log(`ms je ${normCalls} Aufrufe, Median aus ${roundCount} abwechselnden Durchläufen`);
	for (const [label, { immutable, fast }] of Object.entries(handwritten)) {
		const benchCase = benchCases.find(({ file, functionName }) =>
			`${basename(file, '.jul')}/${functionName}` === label);
		if (!benchCase) {
			throw new Error(`${label}: kein Fall in bench-runtime-cases.ts`);
		}
		const { js, runtimeNames } = compileFixture(benchCase.file);
		const outPath = join(outFolder, `${label.replace('/', '-')}.mjs`);
		writeFileSync(outPath, `import { ${runtimeNames.join(', ')} } from '${runtimeUrl}';\n${js}\nexport default $$m0;`);
		const jul = getCaseFunction(benchCase, (await import(pathToFileURL(outPath).href)).default);
		const variants = [jul, immutable, fast];
		variants.forEach(fn => verify(benchCase, fn));
		const durations: number[][] = variants.map(() => []);
		for (let round = 0; round < warmupCount + roundCount; round++) {
			variants.forEach((fn, index) => {
				const duration = measureOnce(benchCase, fn);
				if (round >= warmupCount) {
					durations[index]!.push(duration);
				}
			});
		}
		const [julMedian, immutableMedian, fastMedian] = durations.map(median) as [number, number, number];
		console.log(`${label.padEnd(26)} JUL ${julMedian.toFixed(1).padStart(8)}`
			+ `  immutable ${immutableMedian.toFixed(1).padStart(8)} (JUL ×${(julMedian / immutableMedian).toFixed(2)})`
			+ `  fast ${fastMedian.toFixed(1).padStart(8)} (JUL ×${(julMedian / fastMedian).toFixed(2)})`);
	}
}
finally {
	rmSync(outFolder, { recursive: true, force: true });
}
