import type { IrPosition } from '../../lowering/ir.js';

/**
 * Zuordnung einer Stelle im erzeugten JS zu einer Stelle im Quelltext, alles 0-basiert.
 */
export interface SourceMapping {
	generatedLine: number;
	generatedColumn: number;
	sourceLine: number;
	sourceColumn: number;
}

/**
 * JS als Baum aus Textstücken. Einrückung und Stellen für die Source Map ergeben sich erst beim Ausgeben, wer JS
 * zusammensetzt, muss die Tiefe nicht kennen.
 */
export type Js =
	| string
	| readonly Js[]
	/** Zeilenumbruch mit der aktuellen Einrückung. Ein \n in einem Textstück bleibt dagegen, wie es ist (Template). */
	| { readonly kind: 'line'; }
	| { readonly kind: 'indent'; readonly content: Js; }
	/** Was folgt, stammt von dieser Stelle im JUL-Code. */
	| { readonly kind: 'position'; readonly position: IrPosition; };

export const line: Js = { kind: 'line' };

export function indent(content: Js): Js {
	return { kind: 'indent', content: content };
}

export function join(parts: readonly Js[], separator: Js): Js {
	return parts.flatMap((part, index) => index
		? [separator, part]
		: [part]);
}

/** Jede Anweisung auf ihrer Zeile, eingerückt in geschweiften Klammern */
export function block(statements: readonly Js[]): Js {
	return ['{', indent(statements.map(statement => [line, statement])), line, '}'];
}

/** Ein Element bleibt in der Zeile, mehrere stehen untereinander. */
export function commaSeparated(elements: readonly Js[]): Js {
	return elements.length > 1
		? [indent(elements.map(element => [line, element, ','])), line]
		: elements;
}

/** Das erste Zeichen, undefined bei leerem JS */
export function getFirstCharacter(js: Js): string | undefined {
	if (typeof js === 'string') {
		return js[0];
	}
	if ('kind' in js) {
		switch (js.kind) {
			case 'line':
				return '\n';
			case 'indent':
				return getFirstCharacter(js.content);
			case 'position':
				return undefined;
		}
	}
	for (const part of js) {
		const character = getFirstCharacter(part);
		if (character !== undefined) {
			return character;
		}
	}
	return undefined;
}

export function printJs(js: Js): { js: string; mappings: SourceMapping[]; } {
	const chunks: string[] = [];
	const mappings: SourceMapping[] = [];
	let generatedLine = 0;
	let generatedColumn = 0;
	const print = (part: Js, depth: number): void => {
		if (typeof part === 'string') {
			chunks.push(part);
			const lastNewline = part.lastIndexOf('\n');
			if (lastNewline < 0) {
				generatedColumn += part.length;
				return;
			}
			generatedLine += part.split('\n').length - 1;
			generatedColumn = part.length - lastNewline - 1;
			return;
		}
		if (!('kind' in part)) {
			part.forEach(inner => print(inner, depth));
			return;
		}
		switch (part.kind) {
			case 'line':
				chunks.push('\n' + '\t'.repeat(depth));
				generatedLine++;
				generatedColumn = depth;
				return;
			case 'indent':
				print(part.content, depth + 1);
				return;
			case 'position':
				mappings.push({
					generatedLine: generatedLine,
					generatedColumn: generatedColumn,
					sourceLine: part.position.startRowIndex,
					sourceColumn: part.position.startColumnIndex,
				});
				return;
		}
	};
	print(js, 0);
	return { js: chunks.join(''), mappings: mappings };
}
