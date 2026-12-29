import { CompileTimeType, getIds } from '../syntax-tree.js';
import { checkerStats } from './checker-stats.js';

/**
 * Die Ergebnis-Caches der Typalgebra und alles, was ein Ergebnis vorläufig macht. Beides steht zusammen, damit
 * niemand daran denken muss: Ein Cache merkt sich nur geschlossene Ergebnisse, und wer Vorläufiges liest, bekommt
 * es nur über einen Baustein, der das selbst vermerkt (AssumptionStack, Allowance, getAliasSymbolType). Bei der
 * ParamsType einer FunctionIdentity erzwingt der Typ die Unterscheidung.
 */

//#region Vorläufiges

/**
 * Zählt, wann eine Berechnung etwas gelesen hat, das nicht in ihren Eingaben steht: die Annahme eines umgebenden
 * Vergleichs, eine erschöpfte Notbremse oder einen Typ, der gerade erst entsteht. Bleibt der Zähler während einer
 * Berechnung stehen, ist ihr Ergebnis geschlossen und darf nach ihren Eingaben gemerkt werden.
 */
let provisionalReads = 0;

/** Nur für Bausteine, die veränderlichen Zustand lesen. Wer Typen vergleicht oder baut, ruft das nie auf. */
export function recordProvisionalRead(): void {
	provisionalReads++;
}

/**
 * Paare, deren Vergleich gerade läuft. Trifft der Vergleich weiter innen auf dasselbe Paar, gilt es als
 * beantwortet (koinduktiv), sonst endete er bei rekursiven Typen nie. Die Annahme gilt nur innerhalb des
 * umgebenden Vergleichs.
 */
export class AssumptionStack<Pair> {
	private readonly pairs: Pair[] = [];

	get isEmpty(): boolean {
		return !this.pairs.length;
	}

	assumes(isSamePair: (pair: Pair) => boolean): boolean {
		if (!this.pairs.some(isSamePair)) {
			return false;
		}
		recordProvisionalRead();
		return true;
	}

	push(pair: Pair): void {
		this.pairs.push(pair);
	}

	pop(): void {
		this.pairs.pop();
	}
}

const allAllowances: Allowance[] = [];

/**
 * Ein begrenzter Vorrat als Notbremse: Tiefe, Zahl der Auflösungen, Schritte beim Falten. Ist er leer, hängt das
 * Ergebnis davon ab, wie viel vorher schon verbraucht wurde.
 */
export class Allowance {
	private remaining: number;

	constructor(private readonly initial: number) {
		this.remaining = initial;
		allAllowances.push(this);
	}

	isExhausted(): boolean {
		if (this.remaining > 0) {
			return false;
		}
		recordProvisionalRead();
		return true;
	}

	take(): void {
		this.remaining--;
	}

	giveBack(): void {
		this.remaining++;
	}

	refill(): void {
		this.remaining = this.initial;
	}
}

//#endregion Vorläufiges

//#region Caches

/** Beim Überlaufen wird geleert: Ein Cache ist nur Abkürzung. */
const maxCachedResults = 500_000;

const allCaches: { clear(): void; }[] = [];

/** Vergleicht zwei Ergebnisse eines Caches, nur für die Prüfung mit JUL_VERIFY_RESULT_CACHES. */
type IsSameResult<Value> = (first: Value, second: Value) => boolean;

/**
 * Ergebnisse je Paar von Typen, zweistufig nach den Ids. Ein einzelner Schlüssel aus beiden Ids läge
 * außerhalb des Smi-Bereichs, jeder Zugriff würde eine HeapNumber anlegen und das Hashing der Map verlangsamen.
 * Eine einzelne Id bleibt lange ein Smi (siehe nextTypeId).
 * Bei einem symmetrischen Paar (Gleichheit, Überlappung) gilt ein Eintrag für beide Richtungen.
 */
export class PairCache<Value extends {}> {
	private readonly rows = new Map<number, Map<number, Value>>();
	private size = 0;

	constructor(
		private readonly symmetric: boolean,
		private readonly compute: (first: CompileTimeType, second: CompileTimeType) => Value,
		private readonly isSame: IsSameResult<Value>,
	) {
		allCaches.push(this);
	}

	get(first: CompileTimeType, second: CompileTimeType): Value {
		const swap = this.symmetric && first.id > second.id;
		const rowId = swap ? second.id : first.id;
		const columnId = swap ? first.id : second.id;
		const cached = this.rows.get(rowId)?.get(columnId);
		if (cached !== undefined) {
			return cached;
		}
		const readsBefore = provisionalReads;
		const result = this.compute(first, second);
		if (provisionalReads === readsBefore) {
			this.set(rowId, columnId, result);
			if (isVerificationEnabled) {
				recordForVerification([first, second], result, () => this.compute(first, second), this.isSame);
			}
		}
		return result;
	}

	private set(rowId: number, columnId: number, value: Value): void {
		if (this.size >= maxCachedResults) {
			this.clear();
		}
		let row = this.rows.get(rowId);
		if (!row) {
			row = new Map();
			this.rows.set(rowId, row);
		}
		if (!row.has(columnId)) {
			this.size++;
		}
		row.set(columnId, value);
	}

	clear(): void {
		this.rows.clear();
		this.size = 0;
	}
}

abstract class KeyedCache<Input extends CompileTimeType | readonly CompileTimeType[], Key, Value extends {}> {
	private readonly results = new Map<Key, Value>();

	constructor(
		private readonly compute: (input: Input) => Value,
		private readonly isSame: IsSameResult<Value>,
	) {
		allCaches.push(this);
	}

	protected abstract getKey(input: Input): Key;

	get(input: Input): Value {
		const key = this.getKey(input);
		const cached = this.results.get(key);
		if (cached !== undefined) {
			return cached;
		}
		const readsBefore = provisionalReads;
		const result = this.compute(input);
		if (provisionalReads === readsBefore) {
			if (this.results.size >= maxCachedResults) {
				this.results.clear();
			}
			this.results.set(key, result);
			if (isVerificationEnabled) {
				recordForVerification(input, result, () => this.compute(input), this.isSame);
			}
		}
		return result;
	}

	clear(): void {
		this.results.clear();
	}
}

/** Ergebnisse je Typ. */
export class TypeCache<Input extends CompileTimeType, Value extends {}> extends KeyedCache<Input, number, Value> {
	protected getKey(type: Input): number {
		return type.id;
	}
}

/** Ergebnisse je Liste von Typen, etwa die Union ihrer Choices. */
export class TypeListCache<Value extends {}> extends KeyedCache<readonly CompileTimeType[], string, Value> {
	protected getKey(types: readonly CompileTimeType[]): string {
		return getIds(types);
	}
}

export function clearResultCaches(): void {
	allCaches.forEach(cache => cache.clear());
}

//#endregion Caches

//#region Prüfung der Caches

/**
 * Für die Tests: Jedes gemerkte Ergebnis wird vor dem Leeren und nach dem Test mit leeren Caches noch
 * einmal berechnet. Weicht es
 * ab, war es vorläufig und hätte nicht gemerkt werden dürfen. Nur mit JUL_VERIFY_RESULT_CACHES=1
 * (test-setup.mjs).
 */
const isVerificationEnabled = typeof process !== 'undefined'
	&& process.env.JUL_VERIFY_RESULT_CACHES === '1';

interface RememberedResult {
	input: CompileTimeType | readonly CompileTimeType[];
	result: unknown;
	isStillSame(): { same: boolean; recomputed: unknown; };
}

let rememberedResults: RememberedResult[] = [];
let isVerifying = false;

function recordForVerification<Value>(
	input: RememberedResult['input'],
	result: Value,
	compute: () => Value,
	isSame: IsSameResult<Value>,
): void {
	if (isVerifying) {
		return;
	}
	rememberedResults.push({
		input: input,
		result: result,
		isStillSame: () => {
			const recomputed = compute();
			return { same: isSame(recomputed, result), recomputed: recomputed };
		},
	});
}

/**
 * Berechnet alles seit dem letzten Aufruf Gemerkte neu und wirft beim ersten Unterschied. describe schreibt einen
 * Typ oder ein Ergebnis für die Meldung.
 */
export function verifyRememberedResults(describe: (value: unknown) => string): void {
	if (!rememberedResults.length) {
		return;
	}
	const remembered = rememberedResults;
	rememberedResults = [];
	const statsBefore = { ...checkerStats };
	clearResultCaches();
	isVerifying = true;
	try {
		for (const { input, result, isStillSame } of remembered) {
			allAllowances.forEach(allowance => allowance.refill());
			const { same, recomputed } = isStillSame();
			if (!same) {
				const inputs = (Array.isArray(input) ? input : [input]).map(describe).join(' | ');
				throw new Error(`Vorläufiges Ergebnis gemerkt für ${inputs}: ${describe(result)}, neu berechnet ${describe(recomputed)}`);
			}
		}
	}
	finally {
		isVerifying = false;
		Object.assign(checkerStats, statsBefore);
	}
}

//#endregion Prüfung der Caches
