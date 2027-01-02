import { createRandom } from '../../src/test-util.js';
import { comparePrograms, createComparedProgram, type GeneratedDifference } from './native-generated.js';

/**
 * Vergleicht zufällige Programme mit Streams nativ und in JS: Quellen, daraus abgeleitete Streams, Listener, die andere Streams
 * beenden oder in sie schreiben, und eine Folge von Schreiben, Abfragen und Beenden.
 * Kein Programm schreibt in einen beendeten Stream, jeder Abbruch ist deshalb ein Fehler, auch wenn beide Ziele ihn haben.
 */

function createStreamProgram(random: () => number): string {
	const int = (max: number): number => Math.floor(random() * (max + 1));
	const pick = <T>(values: readonly T[]): T => values[int(values.length - 1)]!;
	const lines: string[] = ['log = systemLog/write'];
	const add = (...added: string[]): void => {
		lines.push(...added);
	};
	const sourceCount = 1 + int(2);
	/** Alle Streams, jeder mit Werten vom Typ Integer */
	const streams: string[] = [];
	/** Die Nummern der Quellen, die noch laufen */
	const openSources: number[] = [];
	for (let index = 1; index <= sourceCount; index++) {
		add(`(source${index}$ = value$ push${index} = push) = createStream(Integer ${int(3)})`);
		streams.push(`source${index}$`);
		openSources.push(index);
	}
	const derive = (): void => {
		const name = `derived${lines.length}$`;
		const source = pick(streams);
		const operation = int(7);
		switch (operation) {
			case 0:
				add(`${name} = ${source}.map$((number) => add(number 1))`);
				break;
			case 1:
				// Verschiedene Werte der Quelle ergeben hier oft denselben.
				add(`${name} = ${source}.map$((number) => modulo(number 2))`);
				break;
			case 2:
				add(`${name} = combine$(${source} ${pick(streams)}).map$((numbers) => add(numbers/1 multiply(10 numbers/2)))`);
				break;
			case 3:
				add(`${name} = ${source}.take$(${1 + int(2)})`);
				break;
			case 4:
				add(`${name} = ${source}.takeUntil$(${pick(streams)})`);
				break;
			case 5:
				add(`${name} = ${source}.aggregate$(Integer ${int(3)} (sum number) => modulo(add(sum number) 100))`);
				break;
			default:
				add(
					`choose${lines.length} = (value: Integer) =>`,
					'\tequal(modulo(value 2) 0) ?',
					`\t\t[true] => ${pick(streams)}`,
					`\t\t() => ${pick(streams)}`,
				);
				add(`${name} = ${source}.${operation === 6 ? 'flatMergeMap$' : 'flatSwitchMap$'}(choose${lines.length - 4})`);
				break;
		}
		streams.push(name);
	};
	const listen = (): void => {
		const stream = pick(streams);
		const label = `§${stream} ${lines.length}§`;
		const derived = streams.slice(sourceCount);
		if (derived.length && !int(2)) {
			add(
				`${stream}.subscribe(`,
				'\t(number) =>',
				'\t\tnumber ?',
				`\t\t\t[${int(3)}] => complete(${pick(derived)})`,
				`\t\t\t() => log(${label} number)`,
				')',
			);
			return;
		}
		add(`${stream}.subscribe((number) => log(${label} number))`);
	};
	/** Ein Schreiben löst ein weiteres aus. Die zweite Quelle bleibt dafür offen, und nur die erste schreibt: So endet es sicher. */
	const isForwarding = sourceCount > 1 && !int(2);
	if (isForwarding) {
		add('source1$.subscribe((number) => push2(add(number 1)))');
	}
	const stepCount = 6 + int(18);
	for (let step = 0; step < stepCount; step++) {
		const kind = int(9);
		if (kind < 3) {
			derive();
		}
		else if (kind < 5) {
			listen();
		}
		else if (kind < 8 && openSources.length) {
			add(`push${pick(openSources)}(${int(4)})`);
		}
		else if (kind === 8) {
			add(`log(getCurrentValue(${pick(streams)}))`);
		}
		else {
			const index = int(streams.length - 1);
			if (index < sourceCount) {
				if (isForwarding && index === 1) {
					continue;
				}
				const position = openSources.indexOf(index + 1);
				if (position >= 0) {
					openSources.splice(position, 1);
				}
			}
			add(`complete(${streams[index]})`);
		}
	}
	streams.forEach(stream => {
		add(`log(§${stream}§ getCurrentValue(${stream}))`);
	});
	return lines.join('\n');
}

export function compareStreams(seed: number, count: number, folderPath: string): GeneratedDifference[] {
	const random = createRandom(seed);
	const programs = Array.from({ length: count }, () => {
		const code = createStreamProgram(random);
		const { program, exception, errors } = createComparedProgram(code);
		if (!program) {
			throw exception ?? new Error(`${errors.join('\n')}\n${code}`);
		}
		return program;
	});
	const aborted = programs
		.filter(({ expected }) => /^Error: /m.test(expected))
		.map(({ code, expected }): GeneratedDifference => ({ code: code, expected: expected, actual: 'kein Abbruch, das Programm schreibt nie in einen beendeten Stream' }));
	return [...aborted, ...comparePrograms(programs, folderPath)];
}
