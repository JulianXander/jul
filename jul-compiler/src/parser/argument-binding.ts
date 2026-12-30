import {
	ParseArgument,
	ParseArgumentList,
	ParseListValue,
	ParseNamedArgument,
	ParseSpreadValueExpression,
	ParseValueExpression,
} from '../syntax-tree.js';
import { getCheckedEscapableName } from './parser-utils.js';

// Welcher Parameter welches Argument bekommt. Die Argumentliste ist eine Liste, ein Name beschriftet ein Argument:
// - Ein Argument ohne Namen gehört zum nächsten Parameter nach dem vorherigen Argument.
// - Ein Name darf Parameter überspringen, aber nicht zurückgehen. Übersprungene Parameter sind Empty.
// - Der Empfänger vor dem Punkt belegt den ersten Parameter.
// Danach zählen nur noch Positionen, Checker und lowering rechnen nicht mit Namen.

/** Die Namen, unter denen eine Parameterliste Argumente annimmt, in deklarierter Reihenfolge (source ?? name). */
export interface ParameterNames {
	/** Ohne den Rest-Parameter */
	readonly singleNames: readonly string[];
	/** Er sammelt nur Positionen. Sein Name steht hier für die Meldung, im Aufruf ist er nicht erlaubt. */
	readonly restName: string | undefined;
}

/**
 * Ein Argument an seiner Position, undefined für einen übersprungenen Parameter (Empty) oder ein Argument, dessen Wert
 * beim Tippen noch fehlt.
 */
export type PositionedArgument = ParseListValue | undefined;

/** Warum ein Name keine Position bekommt */
export type ArgumentNameProblem =
	/** Einen Parameter dieses Namens gibt es nicht. */
	| 'unknown'
	/** Der Name des Rest-Parameters */
	| 'rest'
	/** Der Empfänger vor dem Punkt belegt den Parameter. */
	| 'boundByReceiver'
	/** Ein früheres Argument belegt den Parameter. */
	| 'alreadyBound'
	/** Der Parameter steht vor dem vorherigen Argument und ist noch frei. Das Argument bekommt ihn trotzdem. */
	| 'outOfOrder'
	/** Hinter einem Spread unbekannter Länge steht keine Position fest. */
	| 'afterSpread'
	/** Die Funktion nennt keine Parameternamen. */
	| 'unknownParameters';

interface Entry {
	readonly position: number;
	readonly value: PositionedArgument;
}

/**
 * Nimmt die Argumente eines Aufrufs der Reihe nach entgegen. Schrittweise, weil der Checker ein Argument mit dem Typ
 * seines Parameters inferiert und die Länge eines Spreads erst danach kennt.
 * Positionen zählen den Empfänger mit.
 */
export class ArgumentBinder {
	private readonly entries: Entry[] = [];
	/** Ab dem ersten Spread unbekannter Länge */
	private readonly openEnd: PositionedArgument[] = [];
	private nextPosition: number;
	/** Position des ersten Spreads unbekannter Länge */
	openSpreadPosition: number | undefined;

	constructor(
		private readonly parameterNames: ParameterNames | undefined,
		private readonly receiverCount: 0 | 1,
	) {
		this.nextPosition = receiverCount;
	}

	/** Liefert die Position, undefined hinter einem Spread unbekannter Länge. */
	addValue(value: ParseValueExpression): number | undefined {
		return this.add(value, 1);
	}

	/** length: undefined, wenn die Länge nicht feststeht */
	addSpread(spread: ParseSpreadValueExpression, length: number | undefined): void {
		if (length === undefined) {
			this.openSpreadPosition ??= this.nextPosition;
		}
		this.add(spread, length ?? 0);
	}

	/** Ohne position fällt das Argument weg. */
	addNamed(argument: ParseNamedArgument): { readonly position?: number; readonly problem?: ArgumentNameProblem; } {
		const { value } = argument;
		if (this.openSpreadPosition !== undefined) {
			return { problem: 'afterSpread' };
		}
		if (!this.parameterNames) {
			// Der Reihe nach ist hier die beste Annahme, damit die Argumente weiter geprüft werden.
			return { position: this.add(value, 1), problem: 'unknownParameters' };
		}
		const name = getCheckedEscapableName(argument.name);
		const { singleNames, restName } = this.parameterNames;
		const position = name === undefined
			? -1
			: singleNames.indexOf(name);
		if (position < 0) {
			return { problem: name !== undefined && name === restName ? 'rest' : 'unknown' };
		}
		if (position < this.receiverCount) {
			return { problem: 'boundByReceiver' };
		}
		if (position < this.nextPosition) {
			if (this.isBound(position)) {
				return { problem: 'alreadyBound' };
			}
			this.entries.push({ position: position, value: value });
			return { position: position, problem: 'outOfOrder' };
		}
		this.nextPosition = position;
		return { position: this.add(value, 1) };
	}

	/** Liefert die Position, undefined, wenn sie nicht feststeht. getSpreadLength liefert undefined, wenn die Länge nicht feststeht. */
	addArgument(argument: ParseArgument, getSpreadLength: (spread: ParseSpreadValueExpression) => number | undefined): number | undefined {
		switch (argument.type) {
			case 'namedArgument':
				return this.addNamed(argument).position;
			case 'spread':
				this.addSpread(argument, getSpreadLength(argument));
				return undefined;
			default:
				return this.addValue(argument);
		}
	}

	/** Mit dem Empfänger, übersprungene Parameter zählen mit. Nur ohne offenen Spread. */
	get argumentCount(): number {
		return this.nextPosition;
	}

	/** Die Argumente ohne Empfänger, übersprungene Parameter als undefined. */
	getArguments(): PositionedArgument[] {
		const result: PositionedArgument[] = [];
		let position: number = this.receiverCount;
		for (const entry of this.entries.sort((first, second) => first.position - second.position)) {
			for (; position < entry.position; position++) {
				result.push(undefined);
			}
			result.push(entry.value);
			position = entry.position + this.getLength(entry);
		}
		return [...result, ...this.openEnd];
	}

	//#region intern

	private readonly spreadLengths = new Map<PositionedArgument, number>();

	private getLength(entry: Entry): number {
		return entry.value?.type === 'spread'
			? this.spreadLengths.get(entry.value)!
			: 1;
	}

	private isBound(position: number): boolean {
		return this.entries.some(entry =>
			entry.position <= position
			&& position < entry.position + this.getLength(entry));
	}

	private add(value: PositionedArgument, length: number): number | undefined {
		if (this.openSpreadPosition !== undefined) {
			this.openEnd.push(value);
			return undefined;
		}
		if (value?.type === 'spread') {
			this.spreadLengths.set(value, length);
		}
		const position = this.nextPosition;
		this.entries.push({ position: position, value: value });
		this.nextPosition += length;
		return position;
	}

	//#endregion intern
}

export function hasArgumentNames(args: ParseArgumentList): boolean {
	return args.values.some(value => value.type === 'namedArgument');
}

/** Der Ausdruck eines Arguments, ohne Name und Spread */
export function getArgumentValue(argument: ParseArgument): ParseValueExpression | undefined {
	return argument.type === 'namedArgument' || argument.type === 'spread'
		? argument.value
		: argument;
}

/**
 * Die Argumente, wenn die Parameternamen ohne Typprüfung feststehen (test, assert). Ein Spread hat hier keine bekannte
 * Länge.
 */
export function bindArguments(
	args: ParseArgumentList,
	parameterNames: ParameterNames,
	receiverCount: 0 | 1,
): PositionedArgument[] {
	const binder = new ArgumentBinder(parameterNames, receiverCount);
	args.values.forEach(argument => binder.addArgument(argument, () => undefined));
	return binder.getArguments();
}

//#region Literale ohne Namen

/** Ein Literal, das nur seinen Wert sagt und nicht, wofür er steht: `renderCard(state true)` */
export interface UnnamedLiteral {
	readonly literal: ParseValueExpression;
	/** So heißt der Parameter, der es bekommt. */
	readonly parameterName: string;
}

/**
 * Die Literale eines Aufrufs, vor die der Name ihres Parameters gehört. Bei nur einem Parameter erklärt die Funktion das
 * Literal, und im Rest-Parameter zählen Positionen.
 */
export function findUnnamedLiterals(
	args: ParseArgumentList,
	parameterNames: ParameterNames,
	receiverCount: 0 | 1,
	getSpreadLength: (spread: ParseSpreadValueExpression) => number | undefined,
): UnnamedLiteral[] {
	const { singleNames, restName } = parameterNames;
	const isOnlyParameter = singleNames.length + (restName === undefined ? 0 : 1) < 2;
	if (isOnlyParameter || !args.values.some(needsName)) {
		return [];
	}
	const binder = new ArgumentBinder(parameterNames, receiverCount);
	return args.values.flatMap(argument => {
		const position = binder.addArgument(argument, getSpreadLength);
		const parameterName = position === undefined
			? undefined
			: singleNames[position];
		// Der Kopf eines Funktionstyps ([Integer] :> Any) nennt keine Namen, und _ sagt so wenig wie das Literal.
		return parameterName && parameterName !== '_' && needsName(argument)
			? [{ literal: argument, parameterName: parameterName }]
			: [];
	});
}

/** Text erklärt sich meist selbst (§main§), true, false, [] und Zahlen nicht. */
function needsName(argument: ParseArgument): argument is ParseValueExpression {
	switch (argument.type) {
		case 'empty':
		case 'integer':
		case 'float':
		case 'fraction':
			return true;
		case 'reference':
			return argument.name.name === 'true'
				|| argument.name.name === 'false';
		default:
			return false;
	}
}

export interface TextInsertion {
	/** 0-basiert */
	readonly rowIndex: number;
	readonly columnIndex: number;
	readonly text: string;
}

/** Benennt das Literal, für den Quick Fix und das Migrationsskript. */
export function getNameInsertion({ literal, parameterName }: UnnamedLiteral): TextInsertion {
	return {
		rowIndex: literal.startRowIndex,
		columnIndex: literal.startColumnIndex,
		text: `${parameterName} = `,
	};
}

//#endregion Literale ohne Namen
