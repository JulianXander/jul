import type { BranchTest } from '../checker/branch-dispatch.js';
import type { AssertDescription } from '../runtime/runtime.js';
import type { CompileTimeType } from '../syntax-tree.js';

/**
 * Die Zwischendarstellung zwischen Checker und Backend: ein Baum aus Anweisungen und Ausdrücken, in dem die
 * Sprachlogik schon entschieden ist. Ein Backend wählt nur noch Schreibweise und Darstellung.
 *
 * - Ein Ausdruck enthält nie eine Anweisung, außer im Rumpf einer Funktion.
 * - Ausgewertet wird von links nach rechts, Operanden vor der Operation. Ausnahmen sind and und or (bis das Ergebnis
 *   feststeht), conditional (nur der gewählte Arm), assert (die Meldung nur, wenn die Bedingung verletzt ist) und
 *   lazyType (erst bei Bedarf).
 * - Eine Variable bekommt ihren Wert einmal, außer mit declare und bei den Parametern einer Funktion mit restart.
 * - Jeder Wert hat einen Typ, und oft verlangt seine Stelle einen anderen: Ein Integer kommt in eine Variable für
 *   Or(Integer Text). In JS ist das nichts. Ein Ziel, bei dem der Typ die Darstellung bestimmt, lässt die Wechsel vorher
 *   sichtbar machen (insert-conversions.ts).
 */

//#region Variablen

/** Verglichen wird das Objekt, nicht der Name. Namen im erzeugten Code vergibt das Backend. */
export interface IrVariable {
	/** undefined: ein Parameter, der nichts bindet */
	readonly name: string | undefined;
	/**
	 * false: name ist der Name aus dem JUL-Code, und keine sichtbare Variable heißt ebenso. true: Die Variable stammt
	 * vom Compiler, name sagt nur, wozu sie dient, und kommt mehrfach vor.
	 */
	readonly isGenerated: boolean;
	/** undefined wie bei IrExpression.type */
	readonly type: CompileTimeType | undefined;
}

//#endregion Variablen

//#region Anweisungen

/** 0-basiert, die Stelle im JUL-Code */
export interface IrPosition {
	readonly startRowIndex: number;
	readonly startColumnIndex: number;
}

export type IrStatement = {
	readonly position: IrPosition;
} & (
		| { readonly kind: 'define'; readonly variable: IrVariable; readonly value: IrExpression; }
		/** Eine Variable, die assign später ändert */
		| { readonly kind: 'declare'; readonly variable: IrVariable; readonly value: IrExpression; }
		| { readonly kind: 'assign'; readonly variable: IrVariable; readonly value: IrExpression; }
		/** Definiert variable: Der Rumpf weist sie auf jedem Weg zu, bevor er endet oder ihn ein leave verlässt. */
		| { readonly kind: 'compute'; readonly variable: IrVariable; readonly body: readonly IrStatement[]; }
		/** Beendet das umgebende compute dieser Variable */
		| { readonly kind: 'leave'; readonly variable: IrVariable; }
		| { readonly kind: 'if'; readonly condition: IrExpression; readonly body: readonly IrStatement[]; }
		| IrForEach
		/** Weiter mit dem nächsten Element der innersten Schleife */
		| { readonly kind: 'next'; }
		/** builder stammt aus listBuilder */
		| { readonly kind: 'append'; readonly builder: IrVariable; readonly value: IrExpression; }
		/** Setzt alle Parameter der Funktion zugleich neu und beginnt ihren Rumpf von vorn. Nicht in einem forEach. */
		| { readonly kind: 'restart'; readonly arguments: readonly IrExpression[]; }
		/** value ist eine Liste oder ein Dictionary. Aus einer Liste zählt die Position (0-basiert), sonst der Schlüssel. */
		| { readonly kind: 'destructure'; readonly value: IrExpression; readonly fields: readonly IrDestructuringField[]; }
		/** Nur auswerten, das Ergebnis nimmt niemand. */
		| { readonly kind: 'evaluate'; readonly value: IrExpression; }
		| { readonly kind: 'return'; readonly value: IrExpression; }
		/** Zählt für die Coverage, dass das Funktionsliteral mit dieser Id läuft. Siehe auch IrFunction.counterId. */
		| { readonly kind: 'count'; readonly counterId: number; }
	);

export interface IrForEach {
	readonly kind: 'forEach';
	/** Nicht Empty */
	readonly list: IrVariable;
	readonly element: IrVariable;
	/** 1-basiert */
	readonly index: IrVariable;
	readonly body: readonly IrStatement[];
}

export interface IrDestructuringField {
	readonly variable: IrVariable;
	readonly index: number;
	readonly key: string;
}

//#endregion Anweisungen

//#region Ausdrücke

export type IrExpression = {
	/** undefined nur in fehlerhaftem Code und bei Ausdrücken, die der Checker nicht bewertet (Typen von Parametern) */
	readonly type: CompileTimeType | undefined;
} & (
		/** undefined ist Empty, number ein Float */
		| { readonly kind: 'constant'; readonly value: undefined | boolean | bigint | number; }
		| { readonly kind: 'fraction'; readonly numerator: bigint; readonly denominator: bigint; }
		/** Teile der Reihe nach, ein Ausdruck wird als Text eingesetzt */
		| { readonly kind: 'text'; readonly parts: readonly (string | IrExpression)[]; }
		/** Das Pattern in Stücken, zwischen je zwei Stücken steht ein eingesetztes Pattern */
		| { readonly kind: 'regex'; readonly sources: readonly string[]; readonly patterns: readonly IrExpression[]; }
		| { readonly kind: 'variable'; readonly variable: IrVariable; }
		/** Derselbe Wert mit einem anderen Typ, nur in einem ConvertedIrModule */
		| { readonly kind: 'convert'; readonly value: IrExpression; }
		/** Eine Definition der core-lib */
		| { readonly kind: 'builtin'; readonly name: string; }
		/**
		 * Bei einem Builtin sind die Typen die des Aufrufs, nicht die seiner Signatur: Welche Fassung des Builtins dazu passt,
		 * wählt das Backend.
		 */
		| { readonly kind: 'call'; readonly callee: IrExpression; readonly arguments: readonly IrListElement[]; }
		/** Mindestens ein Operand, ausgewertet bis zum ersten false (and) bzw. true (or) */
		| { readonly kind: 'and' | 'or'; readonly operands: readonly IrExpression[]; }
		| { readonly kind: 'conditional'; readonly condition: IrExpression; readonly then: IrExpression; readonly else: IrExpression; }
		/** value ist eine Variable oder Konstante, ein Backend darf sie mehrmals nennen. */
		| { readonly kind: 'test'; readonly test: BranchTest; readonly value: IrExpression; }
		/** Der erste Zweig, dessen runtimeParameters zu den Argumenten passen, sonst der Fehler wie bei unmatched */
		| { readonly kind: 'match'; readonly arguments: IrExpression; readonly branches: readonly IrExpression[]; }
		/**
		 * Kein Zweig passt zu value: der Error, den eine Verzweigung dann liefert. Mit dem Typ Never kommt das Programm hier laut Checker
		 * nicht an.
		 */
		| { readonly kind: 'unmatched'; readonly value: IrExpression; }
		| { readonly kind: 'list'; readonly elements: readonly IrListElement[]; }
		| { readonly kind: 'dictionary'; readonly fields: readonly (IrField | IrSpread)[]; }
		/** Eine leere Liste, die append füllt */
		| { readonly kind: 'listBuilder'; }
		/** Die fertige Liste, Empty ohne Elemente. Danach folgt kein append mehr. */
		| { readonly kind: 'builtList'; readonly builder: IrVariable; }
		/** Nur Spreads: Ob eine Liste oder ein Dictionary entsteht, zeigen erst die Werte. */
		| { readonly kind: 'combine'; readonly values: readonly IrExpression[]; }
		| { readonly kind: 'field'; readonly source: IrExpression; readonly key: string; }
		/** index ist 1-basiert */
		| { readonly kind: 'element'; readonly source: IrExpression; readonly index: number; }
		| { readonly kind: 'function'; readonly function: IrFunction; }
		//#region Typen als Werte
		| { readonly kind: 'dictionaryType'; readonly fields: readonly (IrTypeField | IrSpread)[]; }
		/** Ein Funktionstyp. Zur Laufzeit unterscheiden sich die Signaturen nicht. */
		| { readonly kind: 'functionType'; }
		/** Ein Typ, der sich selbst enthält: value wird erst ausgewertet, wenn jemand hineinsieht. */
		| { readonly kind: 'lazyType'; readonly name: string; readonly value: IrExpression; }
		//#endregion Typen als Werte
		/**
		 * Was eine andere Datei liefert. exportName undefined: der Wert der Datei, ohne einen solchen alle ihre Definitionen.
		 * Nur auf oberster Ebene.
		 */
		| { readonly kind: 'import'; readonly path: string; readonly exportName: string | undefined; }
		/** Was die Implementierung für das Ziel unter diesem Namen liefert. Nur auf oberster Ebene. */
		| { readonly kind: 'native'; readonly name: string; }
		//#region Tests
		| { readonly kind: 'registerTest'; readonly position: IrPosition; readonly name: IrExpression; readonly callback: IrExpression; }
		/** callback trägt seine Parameterliste zur Laufzeit: Aus ihren Typen entstehen die Werte. */
		| {
			readonly kind: 'registerProperty';
			readonly position: IrPosition;
			readonly name: IrExpression;
			readonly callback: IrExpression;
			readonly settings: IrExpression | undefined;
		}
		| IrAssert
		/** Merkt den Wert für die Meldung des umgebenden assert. */
		| { readonly kind: 'record'; readonly id: number; readonly value: IrExpression; }
		/** value ist der Callback von exists oder all. Gemerkt wird bei jedem Aufruf der Index. */
		| { readonly kind: 'recordIndex'; readonly id: number; readonly value: IrExpression; }
		//#endregion Tests
		/**
		 * Messinstrument, zählt Kopien (value ist die Quelle) oder Vergleiche nach Wert (value ist der Aufruf von equal) an
		 * dieser Stelle.
		 */
		| { readonly kind: 'measured'; readonly measurement: 'copy' | 'comparison'; readonly site: string; readonly value: IrExpression; }
		/** Eine Lücke im fehlerhaften Code */
		| { readonly kind: 'missing'; }
	);

/** Bricht ab, wenn condition nicht gilt. Der Wert ist Empty. */
export interface IrAssert {
	readonly kind: 'assert';
	readonly position: IrPosition;
	readonly condition: IrExpression;
	/** So viele Werte merken sich record und recordIndex in condition, mit Ids ab 0. */
	readonly recordedCount: number;
	readonly message: IrExpression;
	/** Wie die Meldung die gemerkten Werte zeigt */
	readonly description: Omit<AssertDescription, 'message'>;
}

export interface IrSpread {
	readonly kind: 'spread';
	readonly value: IrExpression;
}

/** Der Spread einer Liste, Empty trägt nichts bei */
export type IrListElement = IrExpression | IrSpread;

export interface IrField {
	readonly kind: 'singleField';
	readonly key: string;
	readonly value: IrExpression;
}

export interface IrTypeField {
	readonly kind: 'singleField';
	readonly key: string;
	readonly value: IrExpression;
	/** Das Feld darf im Wert fehlen. */
	readonly optional: boolean;
}

//#endregion Ausdrücke

//#region Funktionen

export interface IrFunction {
	readonly parameters: readonly IrVariable[];
	readonly rest?: IrRestParameter;
	readonly body: readonly IrStatement[];
	/** Nur wenn die Laufzeit prüft, ob Argumente passen */
	readonly runtimeParameters?: IrRuntimeParameters;
	/** Name der Funktion, an die diese übergeben wird, für Stacktraces */
	readonly receiverName?: string;
	/** Der Rumpf enthält ein restart. */
	readonly isRepeated: boolean;
	/** Zählt für die Coverage jeden Aufruf, ein restart ist keiner. */
	readonly counterId?: number;
}

export interface IrRestParameter {
	readonly variable: IrVariable;
	/** Bleiben keine Argumente übrig, ist der Rest Empty statt einer leeren Liste. false: Das kommt nicht vor. */
	readonly mayBeEmpty: boolean;
}

/** Wogegen die Laufzeit Argumente prüft, etwa wenn die Funktion als Typ dient */
export type IrRuntimeParameters =
	| { readonly kind: 'parameters'; readonly single: readonly IrRuntimeParameter[]; readonly rest?: IrRuntimeParameter; }
	/** Ein Tupel: prüft die Positionen, die es nennt, weitere Argumente sind erlaubt. */
	| { readonly kind: 'positions'; readonly type: IrExpression; }
	/** Der Typ der ganzen Argumentkollektion */
	| { readonly kind: 'collection'; readonly type: IrExpression; };

export interface IrRuntimeParameter {
	readonly name: string;
	/** Der Name im Argument, wenn der Parameter umbenannt ist */
	readonly source?: string;
	readonly type?: IrExpression;
	/**
	 * Die früheren Parameter, von denen type abhängt, an ihrer Position, sonst undefined. Hängt er von einem ab, wird
	 * er für jeden Aufruf neu berechnet.
	 */
	readonly typeDependencies: readonly (IrVariable | undefined)[];
}

//#endregion Funktionen

export interface IrModule {
	/** Wie Meldungen von Tests die Datei nennen */
	readonly filePath: string;
	readonly statements: readonly IrStatement[];
	/** Eine Datei ohne Definitionen hat einen Wert statt Exporten. */
	readonly value?: { readonly position: IrPosition; readonly expression: IrExpression; };
	readonly exports: readonly IrVariable[];
	/** Mit Coverage die Ids aller Zähler, sonst undefined */
	readonly counterIds: readonly number[] | undefined;
}

/**
 * Ein Modul, in dem der Typ nur noch in convert wechselt: Wohin ein Wert kommt, legt einen Typ fest (value-types.ts), und
 * dort steht genau dieser. Das gilt für Variablen, Rückgaben, Argumente und Teile von Literalen. Gleich sind zwei Typen,
 * wenn der Wert zur Laufzeit denselben trägt (getErasedType). Der Wechsel geht vom Typ aus, mit dem der Wert entstanden
 * ist: In einem convert steht kein weiteres.
 *
 * Ohne convert wechselt er, wo ohnehin jedes Teil einzeln kopiert wird: bei einem Spread und beim Zerlegen (destructure).
 * Was nur gelesen wird (Bedingung, Operand, Quelle eines Zugriffs), behält seinen Typ.
 */
export interface ConvertedIrModule extends IrModule {
	readonly areConversionsExplicit: true;
}

/** Eine Funktion, die der Compiler selbst ausführt (Constant Folding) */
export interface IrFoldedFunction {
	/** Unter diesem Namen ruft sie sich selbst auf. */
	readonly variable: IrVariable;
	readonly function: IrFunction;
}
