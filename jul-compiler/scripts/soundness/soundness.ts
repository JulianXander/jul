import { createRandom } from '../../src/test-util.js';
import { checkSoundness, checkVariants, SoundnessFinding } from './soundness-check.js';
import { createProgramGenerator, GeneratedProgram, programToCode } from './soundness-programs.js';

/**
 * Sucht Programme, die der Checker ohne Fehler annimmt und die trotzdem ein Ergebnis liefern, das nicht zu ihrem
 * Typ passt, oder die beim Ausgeben oder Ausführen werfen. Dazu gleichwertige Umformungen solcher Programme, die er
 * ablehnt oder die etwas anderes liefern. Kein Test-Gate: In der Suite läuft dieselbe Prüfung
 * mit festem Seed (src/soundness.test.ts).
 * Aufruf: npm run soundness [-- --seed 42 --seconds 20]
 * Gleicher Seed, gleiche Programme. Je Ursache wird das kleinste gefundene Programm ausgegeben, Exit-Code 1 bei
 * Funden.
 */

function getNumber(name: string, defaultValue: number): number {
	const index = process.argv.indexOf(name);
	return index < 0
		? defaultValue
		: Number(process.argv[index + 1]);
}

//#region Verkleinern

/** Die Klammerausdrücke einer Zeile, je mit dem Namen des Aufgerufenen davor */
function getCalls(line: string): { start: number; end: number; }[] {
	const calls: { start: number; end: number; }[] = [];
	const open: number[] = [];
	for (let index = 0; index < line.length; index++) {
		const character = line[index]!;
		if (character === '(' || character === '[') {
			let start = index;
			while (start > 0 && /\w/.test(line[start - 1]!)) {
				start--;
			}
			open.push(start);
		}
		else if (character === ')' || character === ']') {
			const start = open.pop();
			if (start !== undefined) {
				calls.push({ start: start, end: index + 1 });
			}
		}
	}
	return calls;
}

/** Kleinere Rümpfe: ohne eine Zeile, oder mit einem Aufruf, ersetzt durch einen Teil davon oder ein Literal */
function* getSmallerBodies(body: string[]): Generator<string[]> {
	for (let index = 0; index < body.length; index++) {
		if (body.length > 1) {
			yield body.toSpliced(index, 1);
		}
	}
	for (let index = 0; index < body.length; index++) {
		const line = body[index]!;
		const calls = getCalls(line);
		for (const { start, end } of calls) {
			const inner = calls
				.filter(call => call.start > start && call.end < end)
				.map(call => line.slice(call.start, call.end));
			const references = line.slice(start, end).match(/\b[pqrd]\d?(\/\w+)*/g) ?? [];
			for (const replacement of [...inner, ...references, '1', '§a§', 'true', '[1]']) {
				if (replacement.length < end - start) {
					yield body.with(index, line.slice(0, start) + replacement + line.slice(end));
				}
			}
		}
	}
}

/** Kleinere Programme: ohne Hilfsfunktion oder mit kleinerem Rumpf */
function* getSmallerPrograms(program: GeneratedProgram): Generator<GeneratedProgram> {
	if (program.helperLines.length) {
		yield { ...program, helperLines: [] };
	}
	for (const body of getSmallerBodies(program.body)) {
		yield { ...program, body: body };
	}
}

const variantFindingKinds: readonly SoundnessFinding['kind'][] = ['rejectedVariant', 'differentVariant'];

/** Sucht nur die Umformungen ab, wenn der Fund aus einer stammt. Die Ursache bleibt dabei dieselbe. */
function findProblem({ argumentSets, ...program }: GeneratedProgram, previous: SoundnessFinding): SoundnessFinding | undefined {
	const code = programToCode({ argumentSets, ...program });
	if (variantFindingKinds.includes(previous.kind)) {
		const finding = checkVariants(code, argumentSets, variants => variants.filter(variant => variant.kind === previous.cause.split(' ')[0]));
		return finding?.cause === previous.cause
			? finding
			: undefined;
	}
	const result = checkSoundness(code, argumentSets);
	return result.state === 'found'
		? result.finding
		: undefined;
}

/**
 * Verkleinert das Programm, solange ein Fund gleicher Art bleibt. Die Ursache kann dabei wechseln, auch das ist
 * dann ein Fund.
 */
function shrink(program: GeneratedProgram, finding: SoundnessFinding): Found {
	let best: Found = { program: program, finding: finding };
	for (let isSmaller = true; isSmaller;) {
		isSmaller = false;
		for (const candidate of getSmallerPrograms(best.program)) {
			const smaller = findProblem(candidate, finding);
			if (smaller?.kind === finding.kind) {
				best = { program: candidate, finding: smaller };
				isSmaller = true;
				break;
			}
		}
	}
	return best;
}

//#endregion Verkleinern

interface Found {
	program: GeneratedProgram;
	finding: SoundnessFinding;
}

/** Bei einem falschen Typ die beteiligten Aufrufe und Operatoren, sonst die Exception */
function getSignature({ program, finding }: Found): string {
	const operations = [...program.helperLines.slice(1), ...program.body].join('\n').match(/\w+(?=\()|\/|\?|\.\.\./g) ?? [];
	return `${finding.kind} ${finding.cause || [...new Set(operations)].sort().join(' ')}`;
}

const seed = getNumber('--seed', Date.now() % 1000000);
const seconds = getNumber('--seconds', 20);
console.log(`Seed ${seed}, ${seconds} s`);
const createProgram = createProgramGenerator(seed);
const random = createRandom(seed);
/** So viele Umformungen je Programm, zufällig gewählt */
const variantCount = 2;
const groups = new Map<string, { count: number; smallest: Found; }>();
const start = performance.now();
let programs = 0;
let accepted = 0;
let calls = 0;
let undecided = 0;
let variantsChecked = 0;
while (performance.now() - start < seconds * 1000) {
	const program = createProgram();
	programs++;
	const result = checkSoundness(programToCode(program), program.argumentSets);
	if (result.state === 'rejected') {
		continue;
	}
	accepted++;
	let finding: SoundnessFinding | undefined;
	if (result.state === 'sound') {
		calls += result.calls;
		undecided += result.undecided;
		finding = checkVariants(programToCode(program), program.argumentSets, variants => {
			const selected = Array.from(
				{ length: Math.min(variantCount, variants.length) },
				() => variants[Math.floor(random() * variants.length)]!);
			variantsChecked += selected.length;
			return selected;
		});
		if (!finding) {
			continue;
		}
	}
	else {
		finding = result.finding;
	}
	const found = shrink(program, finding);
	const signature = getSignature(found);
	const group = groups.get(signature);
	groups.set(signature, {
		count: (group?.count ?? 0) + 1,
		smallest: group && programToCode(group.smallest.program).length <= programToCode(found.program).length
			? group.smallest
			: found,
	});
}
[...groups.values()]
	.sort((first, second) => second.count - first.count)
	.forEach(({ count, smallest: { program, finding } }) => {
		console.log(`\n${count}x ${finding.kind}\n${programToCode(program)}\n${finding.detail.replace(/^/gm, '  ')}`);
	});
console.log(`\n${programs} Programme, davon ${accepted} ohne Fehlermeldung, ${calls} Aufrufe geprüft, ${undecided} nicht entscheidbar, ${variantsChecked} Umformungen`);
console.log(`${groups.size} Ursachen gefunden`);
process.exitCode = groups.size
	? 1
	: 0;
