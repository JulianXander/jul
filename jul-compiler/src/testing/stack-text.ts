/**
 * So lange Gruppen von Zeilen erkennt collapseStack als Wiederholung.
 */
const maxRepeatedGroupLength = 50;

/**
 * Fasst aufeinanderfolgende Wiederholungen in einem Stacktrace zusammen, sonst hat eine Endlosrekursion
 * tausende gleiche Zeilen. Auch Gruppen: Läuft die Rekursion über einen Callback, wiederholen sich die Funktion,
 * map und der Callback gemeinsam.
 */
export function collapseStack(stack: string): string {
	const rows = stack.split('\n');
	const collapsed: string[] = [];
	let index = 0;
	while (index < rows.length) {
		const { groupLength, repeatCount } = findRepetition(rows, index);
		// Eine einzelne doppelte Zeile ist so kurz wie der Hinweis auf sie.
		if (groupLength * repeatCount <= 1) {
			collapsed.push(rows[index]!);
			index++;
			continue;
		}
		const groupText = groupLength === 1
			? 'row'
			: `${groupLength} rows`;
		collapsed.push(
			...rows.slice(index, index + groupLength),
			`    … previous ${groupText} repeated ${repeatCount} more ${repeatCount === 1 ? 'time' : 'times'}`);
		index += groupLength * (repeatCount + 1);
	}
	return collapsed.join('\n');
}

/**
 * Die Gruppe ab start, deren Wiederholungen die meisten Zeilen einnehmen, bei Gleichstand die kürzeste.
 */
function findRepetition(rows: readonly string[], start: number): { groupLength: number; repeatCount: number; } {
	let best = { groupLength: 0, repeatCount: 0 };
	for (let groupLength = 1; groupLength <= maxRepeatedGroupLength; groupLength++) {
		let end = start + groupLength;
		while (end < rows.length && rows[end] === rows[end - groupLength]) {
			end++;
		}
		const repeatCount = Math.floor((end - start) / groupLength) - 1;
		if (groupLength * repeatCount > best.groupLength * best.repeatCount) {
			best = { groupLength: groupLength, repeatCount: repeatCount };
		}
	}
	return best;
}
