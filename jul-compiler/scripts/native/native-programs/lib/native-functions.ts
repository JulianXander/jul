/** @pure */
export function nextState(state: bigint): bigint {
	return BigInt.asUintN(32, state * 1664525n + 1013904223n);
}

/** @pure */
export function half(value: number): number {
	return value / 2;
}

/** @pure */
export function cTextLength(text: string): bigint {
	return BigInt(new TextEncoder().encode(text).length);
}

/** @pure */
export function startsWith(text: string, prefix: string): boolean {
	return text.startsWith(prefix);
}

export function reverse(values: any[] | undefined): any[] | undefined {
	return values?.toReversed();
}

/** @pure */
export function split(text: string): { first: string; rest: string | undefined; } {
	return { first: text.slice(0, 1), rest: text.slice(1) || undefined };
}

export function applyTwice(start: bigint, change: (value: bigint) => bigint): bigint {
	return change(change(start));
}

/** @pure */
export function square(value: bigint): bigint {
	return value * value;
}

export function printTwice(text: string): void {
	console.log(text);
	console.log(text);
}

export function createCounter(start: bigint): () => bigint {
	let count = start;
	return () => count++;
}

export function getArgument(index: bigint): string | undefined {
	return process.argv[Number(index) + 1];
}
