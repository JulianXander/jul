import { CompilerError, Positioned } from './compiler-errors.js';
import type { CheckResult } from './checker/check-result.js';
import type { JsonValue } from './runtime/runtime.js';
import { Extension, JsPlatform, NonEmptyArray } from './util.js';

export interface ParsedFile {
	filePath: string;
	extension: Extension;
	/**
	 * Der Baum aus dem Parser samt Symboltabellen und Parse-Fehlern. Nach dem Parsen unverändert:
	 * Was der Checker herausfindet, steht in checkResult.
	 */
	syntax: ParsedExpressions2;
	/**
	 * Zeilen des Quelltexts, nur bei .jul gezählt, sonst 0.
	 */
	lineCount: number;
	/**
	 * Wie viele Ids der Parser an Knoten vergeben hat, siehe PositionedExpressionBase.id.
	 */
	nodeCount: number;
	/**
	 * Wie viele Ids der Parser an Symbole vergeben hat, siehe SymbolDefinition.id.
	 */
	symbolCount: number;
	/**
	 * Wird vom checker gesetzt.
	 */
	checked?: ParsedExpressions2;
	/**
	 * Wird vom checker gesetzt: Typen und was an Aufrufen aufgelöst wurde, gelesen über die
	 * Zugriffe in checker/check-result.ts.
	 */
	checkResult?: CheckResult;
	/**
	 * Ob die Datei einen Wert hat: bei JUL ihr letzter Ausdruck, bei fremdem Code der default-Export.
	 * Dann liefert ein Import der Datei diesen Wert (value import), sonst ein Dictionary aller
	 * Definitionen (definitions import). Statisch bekannt, der Checker wählt danach den Typ, der
	 * Emitter des Importeurs bindet bei fremdem Code den default-Export.
	 */
	hasDefaultExport: boolean;
	/**
	 * Die Dateien, die mitgeladen werden, vom project-loader beim Laden gesetzt. Bei .jul aus imports, dazu
	 * die Implementierungen zu native (platforms), bei .ts/.js aus foreignImports: nur lokale Dateien, für
	 * alle Plattformen der Ziele zusammen. npm-Pakete werden aufgelöst, aber nicht geladen.
	 */
	dependencies?: ImportedDependency[];
	/**
	 * Nur bei .jul: die Importe, so wie sie im Code stehen. Aufgelöst werden sie im project-loader.
	 */
	imports?: JulImport[];
	/**
	 * Nur bei .jul, vom project-loader beim Laden gesetzt: der Pfad im Import → die Datei. Nur er löst Pfade
	 * auf, alle anderen lesen das Ergebnis hier. Ohne Eintrag gibt es die Bibliothek nicht, das steht in importErrors.
	 */
	importedFilePaths?: ReadonlyMap<string, string>;
	/**
	 * Nur bei .ts/.js: die Importe (import, export from, require, import()), so wie sie im Code
	 * stehen. Aufgelöst werden sie im project-loader, je Plattform.
	 */
	foreignImports?: ForeignImport[];
	/**
	 * Vom project-loader beim Laden gesetzt. Bei .jul: Importe aus einer Bibliothek, die es nicht oder nicht für jedes
	 * Ziel gibt. Bei .ts/.js: Importe, die sich für eine Plattform nicht auflösen oder nicht bündeln lassen.
	 */
	importErrors?: CompilerError[];
	/**
	 * Wird vom project-loader gesetzt, bei jedem Laden und Recheck neu: Abhängigkeiten, die es nicht
	 * gibt (fileNotFound), dazu importErrors. Kein Parse-Fehler, weil sich das ändert, ohne
	 * dass die Datei sich ändert.
	 */
	loadErrors?: CompilerError[];
	/**
	 * Die Pfade der Abhängigkeiten, zu denen loadErrors eine Meldung enthält. So unterscheidet der Checker
	 * einen gescheiterten Import von einer übersprungenen Datei, die kein Fehler ist.
	 */
	failedImports?: ReadonlySet<string>;
	/**
	 * Die Quelle ist größer als maxTypedFileSize (project-loader.ts): Der Importeur bekommt Any
	 * statt des Typs. Die Datei selbst wird trotzdem geladen, damit der Emitter sie hat.
	 */
	untyped?: boolean;
	/**
	 * Der Wert einer .json oder .yaml, daraus schreiben die Backends ihren Code. Fehlt, wenn sich die Datei nicht lesen ließ:
	 * undefined allein ist Empty.
	 */
	data?: { readonly value: JsonValue; };
}

/**
 * import: import und export from, auch import(). require: require() und import x = require().
 * Entscheidet über die Bedingung import bzw. require in exports einer package.json.
 */
export type ImportKind = 'import' | 'require';

/**
 * Ein Import in einer .ts/.js-Datei. source ist das Pfad-Literal.
 */
export interface ForeignImport {
	specifier: string;
	kind: ImportKind;
	source: Positioned;
}

/** Ein Import in einer .jul-Datei */
export interface JulImport {
	/** Wie er im Code steht */
	path: string;
	/** Das Pfad-Textliteral */
	source: Positioned;
}

export interface ImportedDependency {
	fullPath: string;
	/**
	 * Das Pfad-Textliteral im import - dort meldet der Loader, wenn die Datei fehlt.
	 */
	source: Positioned;
	/**
	 * Gesetzt, wenn die Datei die Definitionen mit native implementiert: für diese Ziele. Auf den
	 * übrigen gehört sie nicht zum Programm. Setzt der project-loader.
	 */
	platforms?: readonly JsPlatform[];
}

export interface ParsedExpressions2 extends ParsedExpressions {
	symbols: SymbolTable;
}

export interface ParsedExpressions {
	errors: CompilerError[];
	expressions?: ParseExpression[];
	/**
	 * Nur bei .jul: die Kommentare `#ignore JUL<nr>`, angewendet am Ende von checkTypes.
	 */
	ignoreComments?: IgnoreComment[];
	/**
	 * Nur bei .jul: die Zeilen des Quelltexts.
	 */
	lineCount?: number;
}

/**
 * `#ignore JUL<nr> erklärung`: unterdrückt Warnungen mit diesem Code, die in der nächsten
 * Zeile beginnen, die weder leer noch ein Kommentar ist.
 */
export interface IgnoreComment extends Positioned {
	/**
	 * undefined, wenn kein Code der Form JUL<nr> dasteht.
	 */
	code: number | undefined;
	/**
	 * undefined, wenn nach dem Kommentar keine Zeile mit Code mehr kommt.
	 */
	targetRowIndex: number | undefined;
}

export interface SymbolTable {
	[symbol: string]: SymbolDefinition;
}

/**
 * Ohne Prototyp, sonst findet eine Abfrage mit einem Namen wie toString oder constructor
 * Eigenschaften von Object.prototype statt eines Symbols.
 */
export function createSymbolTable(): SymbolTable {
	return Object.create(null);
}

export interface SymbolDefinition extends Positioned {
	readonly definition?: DefinitionExpression;
	readonly description?: string;
	/**
	 * undefined bei unvollständiger definition
	 */
	readonly typeExpression?: ParseValueExpression;
	/**
	 * Wird vom parser gesetzt (setParentsAndIds, setFileSymbolIds): je Datei dicht ab 0, getrennt von
	 * den Knoten-Ids. Index in die Symboltabellen des CheckResult, Typ, functionRef und Verwendung
	 * des Symbols stehen dort.
	 */
	id?: number;
	//#region FunctionParameter
	readonly functionParameterIndex?: number;
	//#endregion FunctionParameter
}

//#region ParseExpression

export type ParseExpression =
	| ParseDestructuringDefinition
	| ParseFieldBase
	| ParseSingleDefinition
	| ParseValueExpression
	;

export type ParseValueExpression =
	| ParseBranching
	| ParseTypeBranching
	| ParseFunctionLiteral
	| ParseFunctionTypeLiteral
	| SimpleExpression
	;

export type SimpleExpression =
	| BracketedExpression
	| NumberLiteral
	| ParseFunctionCall
	| ParseTextLiteral
	| ParseReference
	| ParseAccess
	;

export type DefinitionExpression =
	| ParseDestructuringField
	| ParseFieldBase
	| ParseParameterField
	| ParseSingleDefinition
	| ParseSingleDictionaryField
	| ParseSingleDictionaryTypeField
	;

export type PositionedExpression =
	| Index
	| Name
	| ParseDestructuringField
	| ParseDestructuringFields
	| ParseDictionaryField
	| ParseDictionaryTypeField
	| ParseExpression
	| ParseFieldBase
	| ParseArgumentList
	| ParseNamedArgument
	| ParseParameterField
	| ParseParameterFields
	;

export type TypedExpression =
	| ParseExpression
	| ParseArgumentList
	| ParseParameterFields
	| ParseParameterField
	;

export interface PositionedExpressionBase extends Positioned {
	/**
	 * Wird vom parser gesetzt.
	 */
	parent?: PositionedExpression;
	/**
	 * Wird vom parser gesetzt (setParentsAndIds): je Datei dicht ab 0, Index in die Tabellen des
	 * CheckResult.
	 */
	id?: number;
}

// TODO bei allen parseExpressions oder nur bei value expressions?
/**
 * Was der Checker über den Ausdruck herausfindet, steht im CheckResult (checker/check-result.ts).
 */
export interface ParseExpressionBase extends PositionedExpressionBase {
}

export interface ParseSpreadValueExpression extends PositionedExpressionBase {
	readonly type: 'spread';
	readonly value: ParseValueExpression;
}

export interface ParseSingleDefinition extends ParseExpressionBase {
	readonly type: 'definition';
	readonly description?: string;
	// TODO spread?
	readonly name: Name;
	readonly typeGuard?: ParseValueExpression;
	/**
	 * undefined bei unvollständiger Expression
	 */
	readonly value?: ParseValueExpression;
	/** Der Name ist im selben Scope schon definiert (JUL3200). Der Emitter lässt diese Definition weg. */
	repeatsName?: true;
}

export interface ParseDestructuringDefinition extends ParseExpressionBase {
	readonly type: 'destructuring';
	readonly fields: ParseDestructuringFields;
	/**
	 * undefined bei unvollständiger Expression
	 */
	readonly value?: ParseValueExpression;
}

export interface ParseDestructuringFields extends ParseExpressionBase {
	readonly type: 'destructuringFields';
	readonly fields: ParseDestructuringField[];
	/**
	 * Die Felder
	 */
	readonly symbols: SymbolTable;
}

export interface ParseDestructuringField extends ParseExpressionBase {
	readonly type: 'destructuringField';
	readonly description?: string;
	readonly name: Name;
	readonly typeGuard?: ParseValueExpression;
	readonly source?: Name;
	/** Der Name ist im selben Scope schon definiert (JUL3200). Der Emitter lässt diese Definition weg. */
	repeatsName?: true;
}

//#region Bracketed

export type BracketedExpression =
	| ParseEmptyLiteral
	| ParseUnknownObjectLiteral
	| ParseListLiteral
	| ParseDictionaryLiteral
	| ParseDictionaryTypeLiteral
	| ParseBindingExpression
	| ParseDataExpression
	;

export interface ParseEmptyLiteral extends ParseExpressionBase {
	readonly type: 'empty';
}

/**
 * ListLiteral oder DictionaryLiteral (abhängig vom Typ des gespreadeten Werts)
 */
export interface ParseUnknownObjectLiteral extends ParseExpressionBase {
	readonly type: 'object';
	/**
	 * niemals leeres array (stattdessen EmptyLiteral)
	 */
	readonly values: NonEmptyArray<ParseSpreadValueExpression>;
}

export interface ParseListLiteral extends ParseExpressionBase {
	readonly type: 'list';
	/**
	 * niemals leeres array (stattdessen EmptyLiteral)
	 */
	readonly values: NonEmptyArray<ParseListValue>;
}

export type ParseListValue =
	| ParseValueExpression
	| ParseSpreadValueExpression
	;

//#region Dictionary

export interface ParseDictionaryLiteral extends ParseExpressionBase {
	readonly type: 'dictionary';
	/**
	 * niemals leeres array (stattdessen EmptyLiteral)
	 */
	readonly fields: NonEmptyArray<ParseDictionaryField>;
	/**
	 * Die Felder
	 */
	readonly symbols: SymbolTable;
}

export type ParseDictionaryField =
	| ParseSingleDictionaryField
	| ParseSpreadValueExpression
	;

export interface ParseSingleDictionaryField extends PositionedExpressionBase {
	readonly type: 'singleDictionaryField';
	readonly description?: string;
	/**
	 * escapable
	 */
	readonly name: ParseValueExpression | Name;
	/**
	 * undefined bei unvollständiger Expression
	 */
	readonly value?: ParseValueExpression;
}

//#endregion Dictionary

//#region DictionaryType

export interface ParseDictionaryTypeLiteral extends ParseExpressionBase {
	readonly type: 'dictionaryType';
	/**
	 * niemals leeres array (stattdessen EmptyLiteral)
	 */
	readonly fields: NonEmptyArray<ParseDictionaryTypeField>;
	/**
	 * Die Felder
	 */
	readonly symbols: SymbolTable;
}

export type ParseDictionaryTypeField =
	| ParseSingleDictionaryTypeField
	| ParseSpreadValueExpression
	;

export interface ParseSingleDictionaryTypeField extends PositionedExpressionBase {
	readonly type: 'singleDictionaryTypeField';
	readonly description?: string;
	/**
	 * escapable
	 */
	readonly name: ParseValueExpression | Name;
	readonly typeGuard?: ParseValueExpression;
	/**
	 * `b?: X`: das Feld darf im Wert fehlen.
	 */
	readonly optional?: boolean;
}

//#endregion DictionaryType

/**
 * Runde Klammer: eine Bindungsstelle.
 * Wird je nach Folgetoken zu Parameterliste, Destructuring-Ziel oder Argumentliste.
 * Bleibt nur im Fehlerfall unaufgelöst im Baum stehen.
 */
export interface ParseBindingExpression extends ParseExpressionBase {
	readonly type: 'binding';
	readonly fields: ParseFieldBase[];
}

/**
 * Eckige Klammer: ein Datenliteral.
 * Wird zu List, Dictionary, DictionaryType, Empty oder UnknownObject aufgelöst.
 * Bleibt nur im Fehlerfall unaufgelöst im Baum stehen.
 */
export interface ParseDataExpression extends ParseExpressionBase {
	readonly type: 'data';
	readonly fields: ParseFieldBase[];
}

//#endregion Bracketed

export interface ParseBranching extends ParseExpressionBase {
	readonly type: 'branching';
	/** Die Argumente, gegen die die branches geprüft werden - wie die arguments eines Aufrufs, aber ohne Namen (JUL2504). */
	readonly args?: ParseArgumentList;
	/** Nicht auf Funktionen eingeengt: der checker meldet den Rest als branchIsNotFunction. */
	readonly branches: ParseValueExpression[];
}

/**
 * `:?`: wählt den Zweig nicht nach einem Wert, sondern danach, ob die Operanden als Typ Teilmenge
 * des Kopfs sind. Eigener Knoten, damit Narrowing und Prädikate von `?` hier nie greifen.
 */
export interface ParseTypeBranching extends ParseExpressionBase {
	readonly type: 'typeBranching';
	/** Die Operanden, wie die args von `?`. */
	readonly args?: ParseArgumentList;
	/** Nicht auf Funktionen eingeengt: der checker meldet den Rest als branchIsNotFunction. */
	readonly branches: ParseValueExpression[];
}

export interface ParseTextLiteral extends ParseExpressionBase {
	readonly type: 'text';
	readonly language?: string;
	readonly values: (TextToken | ParseValueExpression)[];
}

export interface TextToken {
	readonly type: 'textToken';
	readonly value: string;
}

//#region NumberLiteral

export type NumberLiteral =
	| IntegerLiteral
	| FloatLiteral
	| FractionLiteral
	;

export interface IntegerLiteral extends ParseExpressionBase {
	readonly type: 'integer';
	readonly value: bigint;
}

export interface FloatLiteral extends ParseExpressionBase {
	readonly type: 'float';
	readonly value: number;
}

export interface FractionLiteral extends ParseExpressionBase {
	readonly type: 'fraction';
	readonly numerator: bigint;
	readonly denominator: bigint;
}

//#endregion NumberLiteral

export interface ParseFieldBase extends ParseExpressionBase {
	readonly type: 'field';
	readonly description?: string;
	// TODO List/Dictionary
	// isList: boolean;
	/**
	 * spread/rest
	 */
	readonly spread: boolean;
	/**
	 * name/single value/definitionNames
	 */
	readonly name: ParseValueExpression;
	readonly typeGuard?: ParseValueExpression;
	/**
	 * `b?: X`, nur im Dictionary-Typ erlaubt
	 */
	readonly optional?: boolean;
	/**
	 * definition token ' = '
	 */
	readonly definition: boolean;
	/**
	 * source/assignedValue
	 */
	readonly assignedValue?: ParseValueExpression;
}

export interface ParseFunctionCall extends ParseExpressionBase {
	readonly type: 'functionCall';
	/**
	 * Nur bei InfixFunctionCall
	 */
	readonly prefixArgument?: SimpleExpression;
	readonly functionExpression?: SimpleExpression;
	/** undefined, wenn die Argumentliste beim Tippen noch fehlt */
	readonly arguments?: ParseArgumentList;
}

/**
 * Die Argumente eines Aufrufs oder einer Verzweigung, immer eine Liste: Ein Name beschriftet ein Argument, er macht
 * daraus kein Dictionary. Welcher Parameter welches Argument bekommt, sagt argument-binding.ts.
 */
export interface ParseArgumentList extends ParseExpressionBase {
	readonly type: 'arguments';
	readonly values: readonly ParseArgument[];
}

export type ParseArgument =
	| ParseListValue
	| ParseNamedArgument
	;

/** `name = value` in einer Argumentliste */
export interface ParseNamedArgument extends PositionedExpressionBase {
	readonly type: 'namedArgument';
	/**
	 * escapable
	 */
	readonly name: ParseValueExpression | Name;
	/**
	 * undefined bei unvollständiger Expression
	 */
	readonly value?: ParseValueExpression;
}

//#region FunctionLiteral

/** Der geschriebene Pfeil bzw. die daraus folgende Purity-Aussage. */
export type Purity =
	| 'unknown'  // :>
	| 'pure'     // ->
	| 'impure';  // ~>

/**
 * Purity am Typ: zusätzlich der bedingte Fall, den kein Pfeil direkt schreibt - rein, sofern die
 * übergebenen Funktionsargumente rein sind. Entsteht an der äußersten Signatur eines
 * native-Aufrufs mit :> und aus der Rumpf-Inferenz, wenn ein Rumpf nur deshalb
 * unentscheidbar ist, weil er eigene funktionswertige Parameter aufruft.
 */
export type TypePurity = Purity | 'pureIfArgsPure';

export interface ParseFunctionLiteral extends ParseExpressionBase {
	readonly type: 'functionLiteral';
	readonly params: SimpleExpression | ParseParameterFields;
	readonly returnType?: ParseValueExpression;
	readonly body: ParseExpression[];
	/**
	 * Die Variablen aus den Parametern sowie dem body.
	 */
	readonly symbols: SymbolTable;
	/**
	 * Der geschriebene Pfeil. Fehlt bei Funktionen ohne Rückgabetyp ((a) => a)
	 * und bei aus TypeScript importierten Funktionen.
	 */
	readonly arrow?: Purity;
	/**
	 * Nicht geschrieben, sondern der Rest eines Rumpfs hinter einem Branching als Anweisung: Der
	 * Parser hängt ihn als letzten, parameterlosen Branch an dieses Branching. Damit gilt für den
	 * Rest dasselbe wie für einen geschriebenen catchAll (Verengung, Rückgabetyp, Emission).
	 * Der Body steht an seiner Position im Quelltext, die Parameter sind leer und liegen in
	 * Spalte 0 der ersten Zeile des Rests, außerhalb des Rumpfs.
	 */
	readonly isRestOfBlock?: true;
}

/**
 * `_` bindet nichts: als Definition, Destructuring-Feld oder Parameter verwirft es den Wert. Es
 * steht in keiner Symboltabelle und lässt sich nicht lesen.
 */
export const discardName = '_';

export interface ParseParameterFields extends ParseExpressionBase {
	readonly type: 'parameters';
	readonly singleFields: ParseParameterField[];
	readonly rest?: ParseParameterField;
	readonly symbols: SymbolTable;
}

export interface ParseParameterField extends ParseExpressionBase {
	readonly type: 'parameter';
	readonly description?: string;
	readonly name: Name;
	readonly typeGuard?: ParseValueExpression;
	readonly source?: Name;
	/** Der Name ist im selben Scope schon definiert (JUL3200). Der Emitter lässt diese Definition weg. */
	repeatsName?: true;
}

export interface ParseFunctionTypeLiteral extends ParseExpressionBase {
	readonly type: 'functionTypeLiteral';
	readonly params: SimpleExpression | ParseParameterFields;
	readonly returnType: ParseValueExpression;
	readonly symbols: SymbolTable;
	readonly arrow?: Purity;
}

//#endregion FunctionLiteral

export interface ParseReference extends ParseExpressionBase {
	readonly type: 'reference';
	readonly name: Name;
}

export interface ParseAccess extends ParseExpressionBase {
	readonly type: 'access';
	readonly source: ParseValueExpression;
	/**
	 * undefined, bei unvollständiger expression
	 * escapable, bei field reference
	 */
	readonly key?: Name | ParseTextLiteral | Index;
}

export interface Name extends PositionedExpressionBase {
	readonly type: 'name';
	readonly name: string;
}

export interface Index extends PositionedExpressionBase {
	readonly type: 'index';
	/**
	 * Startet mit 1
	 */
	readonly name: number;
}

//#region forEachChild

/**
 * Die Symboltabelle des Knotens, falls er eine hat. Über type statt `'symbols' in`: Bei den vielen
 * Formen der Knoten ist die Abfrage einer Eigenschaft in einem Durchlauf über den ganzen Baum
 * messbar teurer.
 */
export function getNodeSymbols(expression: PositionedExpression): SymbolTable | undefined {
	switch (expression.type) {
		case 'destructuringFields':
		case 'dictionary':
		case 'dictionaryType':
		case 'functionLiteral':
		case 'functionTypeLiteral':
		case 'parameters':
			return expression.symbols;
		default:
			return undefined;
	}
}

/**
 * Die einzige Stelle, die weiß, welche Kinder ein Knoten hat. Ruft callback für jedes Kind in
 * Quelltextreihenfolge auf; liefert der callback etwas anderes als undefined, bricht die
 * Aufzählung ab und reicht den Wert durch.
 * Kinder werden einzeln übergeben und nicht als Array, weil die positionsbasierte Suche im
 * language server bei jedem Tastendruck läuft.
 */
export function forEachChild<T>(
	expression: PositionedExpression,
	callback: (child: PositionedExpression) => T | undefined,
): T | undefined {
	switch (expression.type) {
		case 'arguments':
		case 'list':
		case 'object':
			return forEachOf(expression.values, callback);
		case 'binding':
		case 'data':
		case 'destructuringFields':
		case 'dictionary':
		case 'dictionaryType':
			return forEachOf(expression.fields, callback);
		case 'branching':
		case 'typeBranching':
			return visit(expression.args, callback)
				?? forEachOf(expression.branches, callback);
		case 'definition':
			return visit(expression.name, callback)
				?? visit(expression.typeGuard, callback)
				?? visit(expression.value, callback);
		case 'destructuring':
			return visit(expression.fields, callback)
				?? visit(expression.value, callback);
		case 'destructuringField':
			return visit(expression.name, callback)
				?? visit(expression.typeGuard, callback)
				?? visit(expression.source, callback);
		case 'empty':
		case 'float':
		case 'fraction':
		case 'index':
		case 'integer':
		case 'name':
		case 'reference':
			return undefined;
		case 'field':
			return visit(expression.name, callback)
				?? visit(expression.typeGuard, callback)
				?? visit(expression.assignedValue, callback);
		case 'functionCall':
			return visit(expression.prefixArgument, callback)
				?? visit(expression.functionExpression, callback)
				?? visit(expression.arguments, callback);
		case 'functionLiteral':
			return visit(expression.params, callback)
				?? visit(expression.returnType, callback)
				?? forEachOf(expression.body, callback);
		case 'functionTypeLiteral':
			return visit(expression.params, callback)
				?? visit(expression.returnType, callback);
		case 'access':
			return visit(expression.source, callback)
				?? visit(expression.key, callback);
		case 'parameter':
			return visit(expression.name, callback)
				?? visit(expression.typeGuard, callback);
		case 'parameters':
			return forEachOf(expression.singleFields, callback)
				?? visit(expression.rest, callback);
		case 'namedArgument':
		case 'singleDictionaryField':
			return visit(expression.name, callback)
				?? visit(expression.value, callback);
		case 'singleDictionaryTypeField':
			return visit(expression.name, callback)
				?? visit(expression.typeGuard, callback);
		case 'spread':
			return visit(expression.value, callback);
		case 'text':
			return forEachOf(
				expression.values.filter((value): value is ParseValueExpression =>
					value.type !== 'textToken'),
				callback);
		default: {
			const assertNever: never = expression;
			throw new Error(`Unexpected expression.type: ${(assertNever as PositionedExpression).type}`);
		}
	}
}

function visit<T>(
	child: PositionedExpression | undefined,
	callback: (child: PositionedExpression) => T | undefined,
): T | undefined {
	return child && callback(child);
}

function forEachOf<T>(
	children: readonly PositionedExpression[],
	callback: (child: PositionedExpression) => T | undefined,
): T | undefined {
	for (let index = 0; index < children.length; index++) {
		const result = callback(children[index]!);
		if (result !== undefined) {
			return result;
		}
	}
	return undefined;
}

//#endregion forEachChild

//#endregion ParseExpression

//#region CompileTimeType

export interface TypeInfo {
	/**
	 * Der Typ mit intakten Platzhaltern (parameterReference, access).
	 * Für Prüfung und Anzeige die Antworten der Typalgebra über den rohen Typ nehmen
	 * (checkAssignability, upperBoundToString, getResolvedUpperBound …). Sie lösen die Platzhalter
	 * auf, werfen dabei aber Nicht-Auflösbares auf Any.
	 */
	type: NoUpperBoundView;
}

export interface CompileTimeDictionary { [key: string]: CompileTimeType; }

/**
 * Ein Feld eines Dictionary-Literal-Typs. optional: das Feld darf im Wert fehlen (`b?: X`), der Schlüssel
 * ist dann nicht vorhanden. Ein Feld ohne optional ist immer als Schlüssel da, auch mit Empty.
 */
export interface CompileTimeField {
	readonly type: CompileTimeType;
	readonly optional: boolean;
}

export interface CompileTimeFields { [key: string]: CompileTimeField; }

/**
 * Lauter Pflichtfelder aus Namen und Typen.
 */
export function toRequiredFields(fieldTypes: CompileTimeDictionary): CompileTimeFields {
	const fields: CompileTimeFields = {};
	for (const name in fieldTypes) {
		fields[name] = { type: fieldTypes[name]!, optional: false };
	}
	return fields;
}

/**
 * Nur die Typen der Felder, ohne das Optional-Kennzeichen.
 */
/**
 * Dieselben Felder mit neuen Typen, das Optional-Kennzeichen bleibt.
 */
export function mapFieldTypes(fields: CompileTimeFields, map: (type: CompileTimeType, name: string) => CompileTimeType): CompileTimeFields {
	const mapped: CompileTimeFields = {};
	for (const name in fields) {
		const field = fields[name]!;
		mapped[name] = { type: map(field.type, name), optional: field.optional };
	}
	return mapped;
}

export function toFieldTypes(fields: CompileTimeFields): CompileTimeDictionary {
	const fieldTypes: CompileTimeDictionary = {};
	for (const name in fields) {
		fieldTypes[name] = fields[name]!.type;
	}
	return fieldTypes;
}

/**
 * Nur ein eigenes Feld, damit ein Name wie constructor nicht über Object.prototype gefunden wird.
 */
export function getOwnField(fields: CompileTimeDictionary, name: string): CompileTimeType | undefined {
	return Object.hasOwn(fields, name) ? fields[name] : undefined;
}

/**
 * Nur ein eigenes Feld eines Dictionary-Literal-Typs, siehe getOwnField.
 */
export function getOwnLiteralField(fields: CompileTimeFields, name: string): CompileTimeField | undefined {
	return Object.hasOwn(fields, name) ? fields[name] : undefined;
}

export type CompileTimeCollection =
	| CompileTimeType[]
	| CompileTimeDictionary
	;

interface CompileTimeTypeBase {
	/**
	 * Der Name der Definition, unter der der Typ an dieser Stelle geschrieben wurde.
	 * Gilt pro Schreibstelle und wird beim Auflösen verworfen, wenn der Typ ein anderer wird.
	 */
	aliasName?: string;
	/**
	 * Woher die Struktur des Typs stammt. Bleibt über Auflösungen hinweg erhalten und ist die
	 * einzige Brücke vom Typ zurück zu Symbolen, Descriptions und Positionen.
	 */
	declaration?: TypeDeclaration;
	/**
	 * Gecachtes Ergebnis von awaitsCallSite: wartet dieser Typ als Ganzes noch auf den Aufrufort,
	 * ist er also noch nicht vergleichbar, übersetzbar oder normalisierbar? Das ist NICHT "enthält
	 * irgendwo einen Platzhalter": dictionaryLiteral, parameters und lengthOf setzen es bewusst auf
	 * false (als Ganzes verwendbar, auch mit offenen Feldern), ein alias erbt es nur aus seinen
	 * Argumenten. Ob das Einsetzen von Argumenten etwas ändern würde, beantwortet
	 * containsPlaceholder in type-algebra.ts, nicht dieses Flag.
	 * Pflichtfeld, damit der Compiler jede Konstruktionsstelle erzwingt - wer es vergisst, bekäme
	 * sonst still `undefined` und damit "verwendbar".
	 */
	awaitsCallSite: boolean;
	/**
	 * Eindeutige Nummer des Objekts, vergeben bei der Erzeugung (siehe internType). Strukturell
	 * gleiche Typen sind dasselbe Objekt und haben dieselbe Nummer, damit steht sie für den Typ
	 * als Schlüssel von Caches und Interning.
	 */
	readonly id: number;
}

export interface TypeDeclaration {
	expression: ParseDictionaryTypeLiteral | ParseDictionaryLiteral;
	/**
	 * Leerstring, wenn builtin.
	 */
	filePath: string;
	/**
	 * Das Prüfergebnis der Datei von expression: Der Typ wandert über Dateigrenzen, die Typen der
	 * Felder von expression stehen nur dort (docs/backlog/immutable-syntax-tree.md).
	 */
	result: CheckResult;
}

//#region Interning

/**
 * Strukturell gleiche Typen sind dasselbe Objekt: Wer einen Typ baut, bekommt einen vorhandenen
 * mit denselben Bestandteilen zurück. Damit greift die Prüfung auf Identität (===) überall,
 * ohne den Typbaum zu durchlaufen, und die Nummer (id) taugt als Schlüssel für Caches.
 * Zum Bestandteil zählt alles, was den Typ von einem anderen unterscheidet, auch Aliasname und
 * Herkunft (declaration): zwei Typen, die sich in der Anzeige unterscheiden, bleiben zwei Objekte.
 * Auch Funktionstypen: Ihre Signatur ist geschlossen, die Referenzen auf die eigenen Parameter hängen
 * an ihrer Lage, nicht an einem Objekt (siehe ParameterReference).
 * Korrektheit hängt nirgends an der Identität. Die Tabelle wird bei zu vielen Einträgen geleert
 * (ein Language Server läuft lange), danach entstehen gleiche Typen als neue Objekte, und
 * typeEquals entscheidet weiter strukturell.
 */
const maxInternedTypes = 500_000;
const internedTypes = new Map<string, CompileTimeType>();
const dictionaryLiterals = new Map<number, DictionaryLiteralEntry[]>();
const tupleTypes = new Map<number, CompileTimeTupleType[]>();
const functionTypes = new Map<number, CompileTimeFunctionType[]>();
/** Je Quelle die Zugriffe nach Name, Position und Typ-Schlüssel, ohne Schlüssel-String. */
const accessTypes = new Map<number, {
	byName: Map<string, CompileTimeAccessType>;
	byIndex: Map<number, CompileTimeAccessType>;
	byType: Map<number, CompileTimeAccessType>;
}>();
/** Kleine Nummern für Feld- und Aliasnamen, damit der Hash keine Strings durchlaufen muss. */
const nameIds = new Map<string, number>();

function getNameId(name: string): number {
	let id = nameIds.get(name);
	if (id === undefined) {
		id = nameIds.size + 1;
		nameIds.set(name, id);
	}
	return id;
}
/**
 * Beginnt nie von vorn: Eine Datei, die nicht neu geprüft wurde, behält ihre Typen über clearInternedTypes hinaus, eine
 * zweimal vergebene Id verwechselte sie in den Caches. Im Language Server wachsen die Ids deshalb über die ganze
 * Sitzung. Genau bleiben sie bis 2^53, jenseits des Smi-Bereichs wird die Prüfung nur langsamer.
 */
let nextTypeId = 1;

export function createTypeId(): number {
	return nextTypeId++;
}

function internType<T extends CompileTimeType>(key: string, create: (id: number) => T): T {
	const existing = internedTypes.get(key);
	if (existing) {
		return existing as T;
	}
	if (internedTypes.size >= maxInternedTypes) {
		internedTypes.clear();
	}
	const type = create(nextTypeId++);
	internedTypes.set(key, type);
	return type;
}

/**
 * Leert die Tabellen, damit sie nicht über die Prüfung hinaus wachsen: Ein Typ hält über sein
 * Symbol den Syntaxbaum seiner Datei, ein Language Server prüft ständig neu. Gleiche Typen aus
 * früheren Prüfungen bleiben gültig, sind aber nicht mehr dasselbe Objekt wie neu gebaute -
 * typeEquals entscheidet dann strukturell.
 */
export function clearInternedTypes(): void {
	internedTypes.clear();
	dictionaryLiterals.clear();
	tupleTypes.clear();
	functionTypes.clear();
	clearReferenceTables();
	accessTypes.clear();
	nameIds.clear();
	integerLiterals.clear();
	textLiterals.clear();
	// Danach entsteht für denselben Pfad ein neuer Term. Alte Typen verlieren damit nur den
	// Längenbeweis, nie die Soundness.
	pathLengthTerms.clear();
}

const objectIds = new WeakMap<object, number>();

/** Nummer eines Objekts, das selbst kein Typ ist (Herkunft, Symbol), für den Schlüssel eines Typs. */
function getObjectId(value: object | undefined): number {
	if (!value) {
		return 0;
	}
	let id = objectIds.get(value);
	if (id === undefined) {
		id = nextTypeId++;
		objectIds.set(value, id);
	}
	return id;
}

/** Schlüssel für eine Liste von Typen, Reihenfolge zählt. */
export function getIds(types: readonly CompileTimeType[]): string {
	let key = '';
	for (let index = 0; index < types.length; index++) {
		key += (index ? ',' : '') + types[index]!.id;
	}
	return key;
}

//#endregion Interning

declare const upperBoundView: unique symbol;
/**
 * Ein Typ, gegen die Schranken seiner Platzhalter aufgelöst (upperBoundOf). Als Quelle einer
 * Relation richtig, als Ziel nur zum Ausschließen (fitsNoCaller), gespeichert nie. Die Marke
 * existiert nur für TypeScript. Sie geht verloren, sobald aus der Sicht ein neuer Typ gebaut wird.
 */
export type UpperBoundViewOf<T extends CompileTimeType> = T & { readonly [upperBoundView]: true };
export type UpperBoundView = UpperBoundViewOf<CompileTimeType>;
/** Ein Typ, der keine Schranken-Sicht ist: Ziel einer Relation, gespeicherter Typ. */
export type NoUpperBoundView = CompileTimeType & { readonly [upperBoundView]?: never };

export type CompileTimeType =
	| NeverType
	| AnyType
	| InvalidType
	| EmptyType
	| BooleanLiteralType
	| IntegerLiteralType
	| FloatLiteralType
	| TextLiteralType
	| BooleanType
	| IntegerType
	| FloatType
	| TextType
	| DateType
	| BlobType
	| ErrorType
	| FractionType
	| DecimalType
	| FractionLiteralType
	| RegexType
	| TypeType
	| CompileTimeBoundType
	| CompileTimeLengthOfType
	| CompileTimeKeyOfType
	| CompileTimeWithElementAtType
	| CompileTimeConditionalType
	| CompileTimeIndexRangeType
	| CompileTimeMapElementsType
	| CompileTimeConcatType
	| CompileTimeAddType
	| CompileTimeSubtractType
	| CompileTimeFloatResultType
	| CompileTimeListType
	| CompileTimeTupleType
	| CompileTimeDictionaryType
	| CompileTimeDictionaryLiteralType
	| CompileTimeStreamType
	| CompileTimeFunctionType
	| CompileTimeIntersectionType
	| CompileTimeUnionType
	| CompileTimeComplementType
	| CompileTimePredicateType
	| CompileTimeTypeOfType
	| CompileTimeAccessType
	| ParameterReference
	| CompileTimeValueAsType
	| CompileTimeAliasType
	| ParametersType
	;

/**
 * Ein Typ, der garantiert kein Alias mehr ist.
 * Funktionen, die einen Typ strukturell untersuchen (Felder, Elemente, Choices, Überlappung),
 * deklarieren diesen Typ statt CompileTimeType - dann erzwingt der Compiler an jeder Aufrufstelle
 * ein resolveAlias, statt dass ein übersehener Alias still in einen default-Zweig fällt.
 * Vorbild: mypys ProperType.
 */
export type ResolvedType = Exclude<CompileTimeType, CompileTimeAliasType>;

/**
 * Eine offene Rechnung: die Anwendung einer Typoperation, die sich nicht ausrechnen ließ, meist weil
 * ein Operand noch auf den Aufrufort wartet. Am Aufruf werden die Operanden eingesetzt, und die
 * Operation wird neu ausgerechnet. Die Relationen behandeln alle Varianten in einem einzigen Fall,
 * siehe „Offene Typen“ in docs/typsystem.md.
 */
export type CompileTimeOperationType =
	| CompileTimeAccessType
	| CompileTimeAddType
	| CompileTimeSubtractType
	| CompileTimeFloatResultType
	| CompileTimeConcatType
	| CompileTimeMapElementsType
	| CompileTimeWithElementAtType
	| CompileTimeConditionalType
	| CompileTimeValueAsType
	;

export function isOperationType(type: CompileTimeType): type is CompileTimeOperationType {
	switch (type.julType) {
		case 'access':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'concat':
		case 'mapElements':
		case 'withElementAt':
		case 'conditional':
		case 'valueAsType':
			return true;
		default:
			return false;
	}
}

/**
 * Die Typen, aus denen eine offene Rechnung ausgerechnet wird. Bei einem bedingten Typ folgen auf die
 * Operanden Kopf und Ergebnis jedes Zweigs.
 */
export function getOperands(type: CompileTimeOperationType): CompileTimeType[] {
	switch (type.julType) {
		case 'access':
			return typeof type.key === 'object'
				? [type.source, type.key]
				: [type.source];
		case 'add':
			return [type.ArgsType];
		case 'subtract':
			return [type.MinuendType, type.SubtrahendType];
		case 'floatResult':
			return type.Operands;
		case 'concat':
			return type.Sources;
		case 'mapElements':
			return [type.Source, type.Callback];
		case 'withElementAt':
			return [type.Source, type.Index, type.Value];
		case 'conditional':
			return [
				...type.Operands,
				...type.Branches.flatMap(branch => [branch.Head, branch.Result]),
			];
		case 'valueAsType':
			return [type.Source];
		default: {
			const assertNever: never = type;
			throw new Error('Unexpected julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Untertyp von allem, erfüllt jede Anforderung. Kein Wert hat diesen Typ; er entsteht z.B. als
 * Ergebnis von unerreichbarem Code oder eines leeren `Or`.
 */
export interface NeverType extends CompileTimeTypeBase {
	readonly julType: 'never';
}

/**
 * Übertyp von allem, stellt keine Anforderung. Jeder Wert erfüllt diesen Typ.
 */
export interface AnyType extends CompileTimeTypeBase {
	readonly julType: 'any';
}

/**
 * Ein Ausdruck, für den schon ein Fehler gemeldet ist. Anders als Any ist der Typ nicht unbekannt,
 * sondern ungültig: Er ist in jeder Zuweisung zulässig und macht jeden Typ, in dem er vorkommt,
 * ebenfalls ungültig, damit der Fehler keine Folgefehler erzeugt. Der Nutzer kann ihn nicht
 * schreiben.
 */
export interface InvalidType extends CompileTimeTypeBase {
	readonly julType: 'invalid';
}

//#region Primitive

/**
 * Eigener Typ, keine leere Kollektion - List/Tuple/Dictionary schließen ihn aus.
 */
interface EmptyType extends CompileTimeTypeBase {
	readonly julType: 'empty';
}

interface BooleanLiteralType extends CompileTimeTypeBase {
	julType: 'booleanLiteral';
	value: boolean;
}

interface FloatLiteralType extends CompileTimeTypeBase {
	julType: 'floatLiteral';
	value: number;
}

interface IntegerLiteralType extends CompileTimeTypeBase {
	julType: 'integerLiteral';
	value: bigint;
}

export interface TextLiteralType extends CompileTimeTypeBase {
	julType: 'textLiteral';
	value: string;
}

//#endregion Primitive

export interface BooleanType extends CompileTimeTypeBase {
	readonly julType: 'boolean';
}

export interface IntegerType extends CompileTimeTypeBase {
	readonly julType: 'integer';
}

export interface FloatType extends CompileTimeTypeBase {
	readonly julType: 'float';
}

export interface TextType extends CompileTimeTypeBase {
	readonly julType: 'text';
}

export interface DateType extends CompileTimeTypeBase {
	readonly julType: 'date';
}

export interface BlobType extends CompileTimeTypeBase {
	readonly julType: 'blob';
}

export interface ErrorType extends CompileTimeTypeBase {
	readonly julType: 'error';
}

/** Ein gekürzter Bruch, der keine ganze Zahl ist. */
export interface FractionType extends CompileTimeTypeBase {
	readonly julType: 'fraction';
}

/** Die Brüche mit exakter Dezimaldarstellung, eine Teilmenge von FractionType. */
export interface DecimalType extends CompileTimeTypeBase {
	readonly julType: 'decimal';
}

/** Genau ein Bruch, gekürzt: numerator und denominator teilerfremd, denominator größer als 1. */
export interface FractionLiteralType extends CompileTimeTypeBase {
	readonly julType: 'fractionLiteral';
	readonly numerator: bigint;
	readonly denominator: bigint;
}

export interface RegexGroup {
	readonly name?: string;
	/**
	 * Die Gruppe ist nicht sicher am Match beteiligt, ihr Capture kann Empty sein.
	 */
	readonly optional: boolean;
}

/**
 * Ein Regex-Pattern, zur Laufzeit ein RegExp mit Flag u. Die Captures leiten sich aus Groups ab
 * (NamedCaptures, UnnamedCaptures).
 */
export interface RegexType extends CompileTimeTypeBase {
	readonly julType: 'regex';
	/**
	 * In der Reihenfolge der öffnenden Klammern. undefined: allgemeiner Regex, Gruppen unbekannt.
	 */
	readonly Groups: readonly RegexGroup[] | undefined;
}

export interface TypeType extends CompileTimeTypeBase {
	readonly julType: 'type';
}

/**
 * Komplement/Negation von SourceType: erfüllt alles, was SourceType nicht erfüllt. Da sich das
 * nicht abschließend prüfen lässt, ist Not(X) beim Zuweisen wie Any permissiv – ein Fehler
 * entsteht nur, wenn der Wert nachweislich zwingend SourceType ist.
 */
export interface CompileTimeComplementType extends CompileTimeTypeBase {
	readonly julType: 'not';
	SourceType: CompileTimeType;
}

/** Not(Not(X)) ist X, Not(Any) ist Never und Not(Never) ist Any. */
export function createCompileTimeComplementType(SourceType: CompileTimeType): CompileTimeType {
	switch (SourceType.julType) {
		case 'not':
			return SourceType.SourceType;
		case 'any':
			return builtinNever;
		case 'never':
			return builtinAny;
		case 'and': {
			// Not(And(Any Not(X))) => X, so wie Not(Any) => Never.
			const excluded = getExcludedFromUnknown(SourceType);
			if (excluded) {
				return excluded;
			}
			break;
		}
		default:
			break;
	}
	return internType(`not:${SourceType.id}`, id => ({
		julType: 'not',
		SourceType: SourceType,
		awaitsCallSite: SourceType.awaitsCallSite,
		id: id,
	}));
}

/**
 * And(Any Not(X)): ein unbekannter Wert, der nur kein X ist, etwa nach dem Verengen eines Any. Er hat
 * dieselben Werte wie Not(X), bleibt aber nachgiebig wie Any. Any steht immer vorn.
 */
export function createUnknownWithout(complement: CompileTimeComplementType): CompileTimeType {
	return createCompileTimeIntersectionType([builtinAny, complement]);
}

/** X, wenn type And(Any Not(X)) ist, siehe createUnknownWithout. */
export function getExcludedFromUnknown(type: CompileTimeType): CompileTimeType | undefined {
	if (type.julType !== 'and'
		|| type.ChoiceTypes[0]?.julType !== 'any') {
		return undefined;
	}
	const complement = type.ChoiceTypes[1];
	return complement?.julType === 'not'
		? complement.SourceType
		: undefined;
}

/**
 * Ein Funktionswert in Typ-Position: die Menge der Werte, für die die Funktion true liefert.
 * Nicht zu verwechseln mit dem Funktionstyp, der die Menge der Funktionen mit einer Signatur
 * ist. Was die Funktion für einen Wert liefert, lässt sich im Allgemeinen nicht vorhersagen,
 * bekannt sind nur die beiden Schranken UpperBound ⊇ Prädikat ⊇ LowerBound.
 * Ist nicht gleich seiner Obermenge und wird deshalb nicht wie ein Alias aufgelöst: isEven
 * ist nicht Integer.
 */
export interface CompileTimePredicateType extends CompileTimeTypeBase {
	readonly julType: 'predicate';
	FunctionType: CompileTimeFunctionType;
	/** Werte, für die die Funktion true liefern kann: erster Parametertyp und predicate.ifTrue. */
	UpperBound: CompileTimeType;
	/** Werte, für die die Funktion nachweislich true liefert: predicate.excludedIfFalse. */
	LowerBound: CompileTimeType;
	/** Für die Anzeige: der Name, unter dem das Prädikat in Typ-Position geschrieben wurde. */
	name?: string;
}

export function createCompileTimePredicateType(
	FunctionType: CompileTimeFunctionType,
	UpperBound: CompileTimeType,
	LowerBound: CompileTimeType,
	name: string | undefined,
): CompileTimePredicateType {
	return internType(`pred:${FunctionType.id},${UpperBound.id},${LowerBound.id},${name ?? ''}`, id => ({
		julType: 'predicate',
		FunctionType: FunctionType,
		UpperBound: UpperBound,
		LowerBound: LowerBound,
		name: name,
		awaitsCallSite: FunctionType.awaitsCallSite,
		id: id,
	}));
}

/**
 * Menge aller Zahlen einer Familie, die größer bzw. kleiner als Value sind, beide strikt.
 * Entsteht aus GreaterInteger, LessInteger usw. Family steht im Namen und wird nicht aus Value
 * abgeleitet: bei GreaterInteger(count) ist count ein beliebiger Integer.
 * Was Relation und Family bedeuten, werten nur die Bereichssichten (getIntegerRange, getFloatSet) und getTypeFamily
 * aus, Vergleich und Ausgabe reichen sie nur durch. Sonst behandelt eine vergessene Unterscheidung
 * LessInteger still wie GreaterInteger.
 */
export interface CompileTimeBoundType extends CompileTimeTypeBase {
	readonly julType: 'bound';
	Relation: 'greater' | 'less';
	Family: 'integer' | 'float';
	Value: CompileTimeType;
}

export function createCompileTimeBoundType(
	Relation: CompileTimeBoundType['Relation'],
	Family: CompileTimeBoundType['Family'],
	Value: CompileTimeType,
): CompileTimeBoundType {
	return internType(`bound:${Relation},${Family},${Value.id}`, id => ({
		julType: 'bound',
		Relation: Relation,
		Family: Family,
		Value: Value,
		awaitsCallSite: Value.awaitsCallSite,
		id: id,
	}));
}

/**
 * Die Anzahl der Elemente von Source, solange Source nicht als Tuple/Empty feststeht (dort
 * faltet getLengthFromType direkt zu einem Literal). Trägt die Quelle weiter, damit ElementAt
 * erkennen kann, wenn ein Index exakt die Länge derselben Quelle ist - dann ist er nie außerhalb
 * des Bereichs. Überall sonst verhält sich lengthOf wie PositiveInteger/NonZeroInteger.
 */
export interface CompileTimeLengthOfType extends CompileTimeTypeBase {
	readonly julType: 'lengthOf';
	Source: CompileTimeType;
	/**
	 * Ein fester Abstand zur Länge: LengthOf(Source) + Offset, etwa -1 aus length(values).subtract(1)
	 * (docs/backlog/laengen-terme.md, Schritt 3).
	 */
	Offset: bigint;
}

export function createCompileTimeLengthOfType(Source: CompileTimeType, Offset = 0n): CompileTimeLengthOfType {
	return internType(Offset ? `len:${Source.id}:${Offset}` : `len:${Source.id}`, id => ({
		julType: 'lengthOf',
		Source: Source,
		Offset: Offset,
		// Die Länge selbst wartet nicht: sie ist immer ein Integer, egal wie offen die Quelle noch
		// ist. Wer die Quelle meint, prüft sie ausdrücklich.
		awaitsCallSite: false,
		id: id,
	}));
}

/**
 * Source, aber an Position Index steht Value. Bleibt stehen, solange Source oder Index noch
 * Platzhalter sind - erst mit festem Index lässt sich sagen, welche Position sich ändert.
 * Das Gegenstück zum lesenden Zugriff (docs/type-level-sequence-algebra.md).
 */
export interface CompileTimeWithElementAtType extends CompileTimeTypeBase {
	readonly julType: 'withElementAt';
	Source: CompileTimeType;
	Index: CompileTimeType;
	Value: CompileTimeType;
}

export function createCompileTimeWithElementAtType(
	Source: CompileTimeType,
	Index: CompileTimeType,
	Value: CompileTimeType,
): CompileTimeWithElementAtType {
	return internType(`wea:${Source.id},${Index.id},${Value.id}`, id => ({
		julType: 'withElementAt',
		Source: Source,
		Index: Index,
		Value: Value,
		awaitsCallSite: true,
		id: id,
	}));
}

/**
 * Bedingter Typ `(Operanden) :?`: die Union der Ergebnisse der Zweige, deren Kopf die Kollektion
 * der Operanden trifft. Entsteht nur, solange ein Operand noch Platzhalter enthält - sonst wird
 * sofort ausgewertet (createConditionalType im Checker). Die Operanden sind Wertemengen, keine
 * Typwerte, genauso Kopf und Ergebnis jedes Zweigs.
 */
export interface CompileTimeConditionalType extends CompileTimeTypeBase {
	readonly julType: 'conditional';
	Operands: CompileTimeType[];
	Branches: ConditionalTypeBranch[];
}

export interface ConditionalTypeBranch {
	Head: CompileTimeType;
	Result: CompileTimeType;
}

export function createCompileTimeConditionalType(
	Operands: CompileTimeType[],
	Branches: ConditionalTypeBranch[],
): CompileTimeConditionalType {
	const branchKey = Branches.map(branch => `${branch.Head.id}>${branch.Result.id}`).join(';');
	return internType(`cond:${getIds(Operands)}|${branchKey}`, id => ({
		julType: 'conditional',
		Operands: Operands,
		Branches: Branches,
		awaitsCallSite: true,
		id: id,
	}));
}

/**
 * Die Positionen Start bis End, beide inklusive, 1-basiert. End Empty heißt "bis zum Ende".
 * Nur als Schlüssel eines Zugriffs sinnvoll: dort wird daraus die Teilfolge der Quelle.
 */
export interface CompileTimeIndexRangeType extends CompileTimeTypeBase {
	readonly julType: 'indexRange';
	Start: CompileTimeType;
	End: CompileTimeType;
}

export function createCompileTimeIndexRangeType(
	Start: CompileTimeType,
	End: CompileTimeType,
): CompileTimeIndexRangeType {
	return internType(`range:${Start.id},${End.id}`, id => ({
		julType: 'indexRange',
		Start: Start,
		End: End,
		awaitsCallSite: Start.awaitsCallSite || End.awaitsCallSite,
		id: id,
	}));
}

/**
 * Source, jede Position abgebildet durch Callback: bei einem Tuple der Rückgabetyp des Callbacks
 * je Position, mit dem Element und seinem Index als Argumenten. Bleibt stehen, solange Source oder
 * Callback noch nicht feststehen.
 */
export interface CompileTimeMapElementsType extends CompileTimeTypeBase {
	readonly julType: 'mapElements';
	Source: CompileTimeType;
	Callback: CompileTimeType;
}

export function createCompileTimeMapElementsType(
	Source: CompileTimeType,
	Callback: CompileTimeType,
): CompileTimeMapElementsType {
	return internType(`map:${Source.id},${Callback.id}`, id => ({
		julType: 'mapElements',
		Source: Source,
		Callback: Callback,
		awaitsCallSite: true,
		id: id,
	}));
}

/**
 * Die Aneinanderreihung mehrerer Quellen. Sind alle Quellen konkrete Tupel, wird das Ergebnis
 * ein Tuple ihrer Aneinanderreihung. Enthält eine Quelle eine List, bleibt nur List(Union der
 * Elementtypen). Empty bleibt immer Empty.
 */
export interface CompileTimeConcatType extends CompileTimeTypeBase {
	readonly julType: 'concat';
	Sources: CompileTimeType[];
}

export function createCompileTimeConcatType(
	Sources: CompileTimeType[],
): CompileTimeConcatType {
	return internType(`concat:${getIds(Sources)}`, id => ({
		julType: 'concat',
		Sources: Sources,
		awaitsCallSite: Sources.some(s => s.awaitsCallSite),
		id: id,
	}));
}

/**
 * Die möglichen Summen der Integer-Argumente ArgsType (Tuple oder List). Bleibt nur stehen,
 * solange ArgsType noch Platzhalter enthält (siehe addFromTypes im Checker).
 */
export interface CompileTimeAddType extends CompileTimeTypeBase {
	readonly julType: 'add';
	ArgsType: CompileTimeType;
}

export function createCompileTimeAddType(ArgsType: CompileTimeType): CompileTimeAddType {
	return internType(`add:${ArgsType.id}`, id => ({
		julType: 'add',
		ArgsType: ArgsType,
		awaitsCallSite: true,
		id: id,
	}));
}

/**
 * Die möglichen Differenzen der Integer MinuendType und SubtrahendType. Bleibt nur stehen,
 * solange einer von beiden noch Platzhalter enthält (siehe subtractFromTypes im Checker).
 */
export interface CompileTimeSubtractType extends CompileTimeTypeBase {
	readonly julType: 'subtract';
	MinuendType: CompileTimeType;
	SubtrahendType: CompileTimeType;
}

export function createCompileTimeSubtractType(
	MinuendType: CompileTimeType,
	SubtrahendType: CompileTimeType,
): CompileTimeSubtractType {
	return internType(`sub:${MinuendType.id},${SubtrahendType.id}`, id => ({
		julType: 'subtract',
		MinuendType: MinuendType,
		SubtrahendType: SubtrahendType,
		awaitsCallSite: true,
		id: id,
	}));
}

/** Die Rechnungen, deren Ergebnis ein Float ist. */
export const floatOperations = ['add', 'subtract', 'multiply', 'divide', 'fromRational'] as const;
export type FloatOperation = typeof floatOperations[number];

/**
 * Der Ergebnistyp einer Float-Rechnung: Float, oder Or(Float Error), wenn sie überlaufen kann. add und
 * multiply haben als einzigen Operanden die Argumentkollektion. Bleibt nur stehen, solange ein
 * Operand noch Platzhalter enthält (siehe floatResultFromTypes im Checker).
 */
export interface CompileTimeFloatResultType extends CompileTimeTypeBase {
	readonly julType: 'floatResult';
	Operation: FloatOperation;
	Operands: CompileTimeType[];
}

export function createCompileTimeFloatResultType(
	Operation: FloatOperation,
	Operands: CompileTimeType[],
): CompileTimeFloatResultType {
	return internType(`float:${Operation},${getIds(Operands)}`, id => ({
		julType: 'floatResult',
		Operation: Operation,
		Operands: Operands,
		awaitsCallSite: true,
		id: id,
	}));
}

export interface CompileTimeDictionaryLiteralType extends CompileTimeTypeBase {
	readonly julType: 'dictionaryLiteral';
	Fields: CompileTimeFields;
	/**
	 * Name und Typ der Felder ohne das Optional-Kennzeichen, beim Erzeugen aus Fields abgeleitet. Für
	 * Stellen, die nur Typen lesen. Wer Felder kopiert oder mischt, braucht Fields, sonst geht das
	 * Kennzeichen verloren.
	 */
	readonly FieldTypes: CompileTimeDictionary;
	/**
	 * true: Fields ist die vollständige Feldliste, ein fehlendes Feld gibt es nachweisbar nicht
	 * (z.B. ein geschriebenes Dictionary-Literal).
	 * false: Fields nennt nur einen bewiesenen Fakt, über andere Felder ist nichts bekannt
	 * (z.B. ein Fakt aus der Verengung eines branches). Ein fehlendes Feld ist dann unbekannt,
	 * nicht Empty.
	 */
	readonly complete: boolean;
}

/**
 * Der Typ eines Dictionarys mit diesen Feldern. Hat ein Pflichtfeld keinen möglichen Wert, gibt es auch kein
 * Dictionary mit diesem Feld: [a: Never] ist Never.
 */
export function createCompileTimeDictionaryLiteralType(
	Fields: CompileTimeFields,
	complete: boolean,
	declaration?: TypeDeclaration,
	aliasName?: string,
): CompileTimeDictionaryLiteralType | NeverType {
	// Ein Hash aus den Ids statt eines Schlüssel-Strings: Große Dictionaries (Spielzustand, Daten aus
	// JSON) hätten bei jeder Erzeugung einen langen String gebaut und gehasht.
	let hash = (complete ? 1 : 2) + Math.imul(getObjectId(declaration), 0x9e3779b1);
	if (aliasName !== undefined) {
		hash = Math.imul(hash ^ getNameId(aliasName), 0x85ebca6b);
	}
	let fieldCount = 0;
	for (const name in Fields) {
		hash = Math.imul(hash ^ getNameId(name), 0x85ebca6b);
		const field = Fields[name]!;
		if (field.type.julType === 'never'
			&& !field.optional) {
			return builtinNever;
		}
		hash = Math.imul(hash ^ (field.optional ? ~field.type.id : field.type.id), 0xc2b2ae35);
		hash ^= hash >>> 15;
		fieldCount++;
	}
	const candidates = dictionaryLiterals.get(hash);
	if (candidates) {
		for (const candidate of candidates) {
			if (isSameDictionaryLiteral(candidate, Fields, fieldCount, complete, declaration, aliasName)) {
				return candidate.type;
			}
		}
	}
	if (dictionaryLiterals.size >= maxInternedTypes) {
		dictionaryLiterals.clear();
	}
	const type: CompileTimeDictionaryLiteralType = {
		julType: 'dictionaryLiteral',
		Fields: Fields,
		FieldTypes: toFieldTypes(Fields),
		complete: complete,
		declaration: declaration,
		aliasName: aliasName,
		// Felder zählen nicht mit: ein Dictionary ist als Ganzes zuweisbar, auch wenn einzelne
		// Feldtypen noch offen sind.
		awaitsCallSite: false,
		id: nextTypeId++,
	};
	const entry: DictionaryLiteralEntry = { type: type, fieldNames: Object.keys(Fields) };
	if (candidates) {
		candidates.push(entry);
	}
	else {
		dictionaryLiterals.set(hash, [entry]);
	}
	return type;
}

interface DictionaryLiteralEntry {
	type: CompileTimeDictionaryLiteralType;
	/** Die Reihenfolge der Felder gehört zum Typ (Anzeige, Ausgabe), der Vergleich prüft sie mit. */
	fieldNames: string[];
}

/** Treffer gleichen Hashs sind nicht zwingend gleich: Felder, Reihenfolge und Merkmale prüfen. */
function isSameDictionaryLiteral(
	entry: DictionaryLiteralEntry,
	Fields: CompileTimeFields,
	fieldCount: number,
	complete: boolean,
	declaration: TypeDeclaration | undefined,
	aliasName: string | undefined,
): boolean {
	const { type, fieldNames } = entry;
	if (type.complete !== complete
		|| type.declaration !== declaration
		|| type.aliasName !== aliasName
		|| fieldNames.length !== fieldCount) {
		return false;
	}
	let index = 0;
	for (const name in Fields) {
		if (fieldNames[index++] !== name
			|| type.Fields[name]!.type !== Fields[name]!.type
			|| type.Fields[name]!.optional !== Fields[name]!.optional) {
			return false;
		}
	}
	return true;
}

export interface CompileTimeDictionaryType extends CompileTimeTypeBase {
	readonly julType: 'dictionary';
	ElementType: CompileTimeType;
	/**
	 * Genau dieser Wert, wie der Längen-Term einer Liste: Nur ein Schlüssel
	 * vom Typ KeyOf desselben Terms ist beweisbar vorhanden. Fehlt er, ist über die Schlüssel nichts
	 * bekannt.
	 */
	Keys: LengthTerm | undefined;
}

export function createCompileTimeDictionaryType(
	ElementType: CompileTimeType,
	aliasName?: string,
	Keys?: LengthTerm,
): CompileTimeDictionaryType | NeverType {
	// Ein Dictionary ist nie leer: Ohne möglichen Wert gibt es auch kein Dictionary.
	if (ElementType.julType === 'never') {
		return builtinNever;
	}
	const keysKey = Keys ? `,${Keys.id}` : '';
	return internType(`dict:${ElementType.id},${aliasName === undefined ? '-' : aliasName.length + ':' + aliasName}${keysKey}`, id => ({
		julType: 'dictionary',
		ElementType: ElementType,
		aliasName: aliasName,
		Keys: Keys,
		awaitsCallSite: ElementType.awaitsCallSite,
		id: id,
	}));
}

/**
 * Die Schlüssel, die in Source vorhanden sind, auch mit leerem Wert (KeyOf).
 * Source ist ein Dictionary mit Term, ein Typ ohne bestimmten Wert (Aufrufergebnis, Record-Typ) oder
 * ein noch offener Typ (Parameter, Feldzugriff).
 */
export interface CompileTimeKeyOfType extends CompileTimeTypeBase {
	readonly julType: 'keyOf';
	Source: CompileTimeType;
	/**
	 * Ein frischer Term, wenn Source keinen bestimmten Wert bezeichnet: Zwei KeyOf(make()) meinen
	 * vielleicht verschiedene Werte und dürfen nicht als dieselben Schlüssel gelten, auch nicht als
	 * dasselbe internierte Objekt. Bei einem Dictionary mit Term steht er dort.
	 */
	Keys: LengthTerm | undefined;
}

export function createCompileTimeKeyOfType(Source: CompileTimeType, Keys?: LengthTerm): CompileTimeKeyOfType {
	return internType(Keys ? `keyOf:${Source.id}:${Keys.id}` : `keyOf:${Source.id}`, id => ({
		julType: 'keyOf',
		Source: Source,
		Keys: Keys,
		awaitsCallSite: Source.awaitsCallSite,
		id: id,
	}));
}

/**
 * Identität einer Funktion, deren Rumpf gerade geprüft wird oder deren Signatur gerade entsteht:
 * Freie parameterReference und Parameter-Symbole zeigen darauf. Trägt nur, was der Rumpf über die
 * Funktion lesen darf. Der fertige Funktionstyp kennt sie nicht mehr, seine Signatur ist geschlossen.
 * Die Traversierung öffnet Funktionstypen ebenfalls mit einer solchen Identität (siehe
 * getOpeningIdentity in type-algebra.ts).
 */
export interface FunctionIdentity {
	/** Marke, damit ein Funktionstyp nicht versehentlich als Identität durchgeht. */
	readonly isFunctionIdentity: true;
	params: FunctionIdentityParams;
}

/**
 * Die ParamsType einer Identität. Beim Prüfen eines Funktionsliterals steht sie erst nach den Parametern
 * fest (sealed). Bis dahin gibt es nur, was die Parameter davor schon hergeben, und was daraus gelesen
 * wird, ist vorläufig (recordProvisionalRead). Deshalb heißt der Typ dann anders: Wer ihn liest, muss
 * beide Fälle unterscheiden.
 */
export type FunctionIdentityParams =
	| SealedParams
	| { readonly sealed: false; readonly ParamsTypeSoFar: CompileTimeType; };

interface SealedParams {
	readonly sealed: true;
	readonly ParamsType: CompileTimeType;
}

export interface SealedFunctionIdentity extends FunctionIdentity {
	readonly params: SealedParams;
}

export function createFunctionIdentity(ParamsType: CompileTimeType): SealedFunctionIdentity {
	return { isFunctionIdentity: true, params: { sealed: true, ParamsType: ParamsType } };
}

/** Eine Identität, deren ParamsType noch entsteht. */
export function createUnsealedFunctionIdentity(ParamsTypeSoFar: CompileTimeType): FunctionIdentity {
	return { isFunctionIdentity: true, params: { sealed: false, ParamsTypeSoFar: ParamsTypeSoFar } };
}

/** Trägt die fertige ParamsType ein. Danach ändert sich die Identität nicht mehr. */
export function sealFunctionIdentity(identity: FunctionIdentity, ParamsType: CompileTimeType): SealedFunctionIdentity {
	identity.params = { sealed: true, ParamsType: ParamsType };
	return identity as SealedFunctionIdentity;
}

export interface CompileTimeFunctionType extends CompileTimeTypeBase {
	readonly julType: 'function';
	readonly ParamsType: CompileTimeType;
	readonly ReturnType: CompileTimeType;
	readonly purity: TypePurity;
	readonly predicate?: PredicateFacts;
	/**
	 * Nur bei einer native-Signatur mit Is(...) als Rückgabetyp. Getrennt von predicate, weil der
	 * Typ Platzhalter auf die eigenen Parameter enthält: Nur die Herleitung in getPredicateFacts setzt
	 * die Argumente eines Aufrufs ein, PredicateIfTrue würde sie gegen den falschen Aufruf auflösen.
	 */
	readonly contract?: PredicateContract;
	/**
	 * Nur bei Funktionsliteralen aus .jul-Dateien gesetzt (siehe 'functionLiteral' im Checker).
	 * Rückverweis für constant folding: von hier aus wird bei Bedarf emittiert und ausgewertet.
	 */
	readonly literal?: ParseFunctionLiteral;
	/**
	 * Genau dann gesetzt, wenn literal gesetzt ist: das Prüfergebnis der Datei, aus der literal
	 * stammt. Der Funktionstyp wandert über Dateigrenzen, die Typen im Rumpf des Literals stehen
	 * nur im Ergebnis seiner eigenen Datei (docs/backlog/immutable-syntax-tree.md).
	 */
	readonly literalResult?: CheckResult;
	/**
	 * Nur gesetzt, wenn literal gesetzt ist: der Rumpf enthält kein native-
	 * Literal (die Sicherheitsgrenze, siehe containsNativeLiteral im Checker), das Literal
	 * keinen Fehler, und es stammt nicht aus einer .ts/.js-Datei. Sagt allein noch nichts über die freien Referenzen des Rumpfs - die
	 * prüft der Auswerter je Aufrufstelle, weil sie von der jeweiligen Umgebung abhängen
	 * (constant-folding.ts, buildEnvironment).
	 */
	readonly foldable?: boolean;
	/**
	 * Nur gesetzt, wenn literal in einer anderen Funktion steht und ein Aufruf dieser Funktion mit
	 * konstanten Argumenten den Funktionstyp geliefert hat: woran die Parameter der umgebenden
	 * Funktionen gebunden sind. Ohne das wäre divisibleBy(5) nicht von divisibleBy(3) zu
	 * unterscheiden und nicht faltbar, denn beide teilen den deklarierten Rückgabetyp.
	 */
	readonly capturedArguments?: CapturedArguments;
}

export interface CapturedArguments {
	/** JS-Werte je Parametername, wie typeToConstantValue sie liefert. */
	values: { [name: string]: unknown; };
	/** Der Aufruf für die Anzeige, z.B. divisibleBy(5). */
	display: string;
}

/**
 * Was aus dem Ergebnis eines Prädikats folgt, je Richtung getrennt - beide Richtungen sind
 * verschiedene Mengen, keine Umkehrung voneinander (Typed Racket: φ⁺ | φ⁻).
 */
export interface PredicateFacts {
	/** true ⟹ der Wert liegt hierin. Obermenge, nur zum Schneiden im true-Zweig. */
	ifTrue: CompileTimeType;
	/** Werte hierin liefern nachweislich true. Untermenge, nur zum Abziehen im false-Zweig. */
	excludedIfFalse?: CompileTimeType;
}

/**
 * Was ein natives Builtin über einen seiner Parameter zusichert: true heißt, der Wert liegt in type,
 * false, dass er nicht darin liegt. Wird nicht gegen die Implementierung geprüft.
 */
export interface PredicateContract {
	argumentIndex: number;
	type: CompileTimeType;
}

/** Was ein Funktionstyp über seinen Wert festhält, nicht über seine Signatur. */
export type FunctionTypeFacts = Pick<CompileTimeFunctionType, 'predicate' | 'contract' | 'literal' | 'literalResult' | 'foldable' | 'capturedArguments'>;

/** Die Fakten von functionType für einen Neubau, bei dem sich die Signatur ändert. */
export function getFunctionTypeFacts(functionType: CompileTimeFunctionType): FunctionTypeFacts {
	return {
		predicate: functionType.predicate,
		contract: functionType.contract,
		literal: functionType.literal,
		literalResult: functionType.literalResult,
		foldable: functionType.foldable,
		capturedArguments: functionType.capturedArguments,
	};
}

/**
 * Alles, was den Funktionstyp ausmacht, wird hier gesetzt: er ist danach unveränderlich und wie jeder
 * andere Typ interniert. Das geht, weil seine Signatur geschlossen ist: Die Referenzen auf die eigenen
 * Parameter hängen an ihrer Lage (depth), nicht an einem Objekt. Ein Literal und seine Datei gehören
 * zum Schlüssel, denn an ihnen hängt die Faltung. Nur gesetzte Fakten werden übernommen, damit die
 * Objekte ohne sie nicht um leere Eigenschaften wachsen.
 */
export function createCompileTimeFunctionType(
	ParamsType: NoUpperBoundView,
	ReturnType: NoUpperBoundView,
	purity: TypePurity,
	aliasName?: string,
	extras?: FunctionTypeFacts,
): CompileTimeFunctionType {
	// Ein Hash aus den Ids statt eines Schlüssel-Strings, wie bei den Dictionary-Literalen: Funktionstypen
	// entstehen an jedem Aufruf neu (die Signatur am Aufruf).
	const predicate = extras?.predicate;
	const contract = extras?.contract;
	let hash = Math.imul(ParamsType.id, 0x9e3779b1) ^ ReturnType.id;
	hash = Math.imul(hash ^ purityHashes[purity], 0x85ebca6b);
	if (aliasName !== undefined) {
		hash = Math.imul(hash ^ getNameId(aliasName), 0x85ebca6b);
	}
	if (predicate) {
		hash = Math.imul(hash ^ predicate.ifTrue.id ^ (predicate.excludedIfFalse?.id ?? 0) << 7, 0xc2b2ae35);
	}
	if (contract) {
		hash = Math.imul(hash ^ contract.type.id ^ contract.argumentIndex << 7, 0xc2b2ae35);
	}
	if (extras?.literal) {
		hash = Math.imul(hash ^ (extras.literal.id ?? 0), 0xc2b2ae35);
	}
	// Auf 30 Bit, damit der Schlüssel ein Smi bleibt: Ein int32 außerhalb davon würde bei jedem Zugriff
	// als HeapNumber angelegt.
	hash = (hash ^ hash >>> 15) & 0x3fffffff;
	const candidates = functionTypes.get(hash);
	if (candidates) {
		for (const candidate of candidates) {
			if (isSameFunctionType(candidate, ParamsType, ReturnType, purity, aliasName, extras)) {
				return candidate;
			}
		}
	}
	if (functionTypes.size >= maxInternedTypes) {
		functionTypes.clear();
	}
	const type = createFunctionTypeObject(ParamsType, ReturnType, purity, aliasName, extras, nextTypeId++);
	if (candidates) {
		candidates.push(type);
	}
	else {
		functionTypes.set(hash, [type]);
	}
	return type;
}

const purityHashes: { [purity in TypePurity]: number } = {
	unknown: 1,
	pure: 2,
	impure: 3,
	pureIfArgsPure: 4,
};

function isSameFunctionType(
	candidate: CompileTimeFunctionType,
	ParamsType: CompileTimeType,
	ReturnType: CompileTimeType,
	purity: TypePurity,
	aliasName: string | undefined,
	extras: FunctionTypeFacts | undefined,
): boolean {
	if (candidate.ParamsType !== ParamsType
		|| candidate.ReturnType !== ReturnType
		|| candidate.purity !== purity
		|| candidate.aliasName !== aliasName
		|| candidate.literal !== extras?.literal
		|| candidate.literalResult !== extras?.literalResult
		|| candidate.foldable !== extras?.foldable
		|| candidate.capturedArguments !== extras?.capturedArguments) {
		return false;
	}
	const predicate = extras?.predicate;
	const candidatePredicate = candidate.predicate;
	if (predicate
		? !candidatePredicate
		|| candidatePredicate.ifTrue !== predicate.ifTrue
		|| candidatePredicate.excludedIfFalse !== predicate.excludedIfFalse
		: candidatePredicate) {
		return false;
	}
	const contract = extras?.contract;
	const candidateContract = candidate.contract;
	return contract
		? !!candidateContract
		&& candidateContract.type === contract.type
		&& candidateContract.argumentIndex === contract.argumentIndex
		: !candidateContract;
}

function createFunctionTypeObject(
	ParamsType: CompileTimeType,
	ReturnType: CompileTimeType,
	purity: TypePurity,
	aliasName: string | undefined,
	extras: FunctionTypeFacts | undefined,
	id: number,
): CompileTimeFunctionType {
	const functionType: Mutable<CompileTimeFunctionType> = {
		julType: 'function',
		ParamsType: ParamsType,
		ReturnType: ReturnType,
		purity: purity,
		aliasName: aliasName,
		awaitsCallSite: ParamsType.awaitsCallSite || ReturnType.awaitsCallSite,
		id: id,
	};
	if (extras?.predicate) {
		functionType.predicate = extras.predicate;
	}
	if (extras?.contract) {
		functionType.contract = extras.contract;
	}
	if (extras?.literal) {
		functionType.literal = extras.literal;
		functionType.literalResult = extras.literalResult;
	}
	if (extras?.foldable !== undefined) {
		functionType.foldable = extras.foldable;
	}
	if (extras?.capturedArguments) {
		functionType.capturedArguments = extras.capturedArguments;
	}
	return functionType;
}

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };

export interface CompileTimeIntersectionType extends CompileTimeTypeBase {
	readonly julType: 'and';
	ChoiceTypes: readonly CompileTimeType[];
}

export function createCompileTimeIntersectionType(ChoiceTypes: readonly CompileTimeType[]): CompileTimeIntersectionType {
	return internType(`and:${getIds(ChoiceTypes)}`, id => ({
		julType: 'and',
		ChoiceTypes: ChoiceTypes,
		awaitsCallSite: ChoiceTypes.some(t => t.awaitsCallSite),
		id: id,
	}));
}

export interface CompileTimeListType extends CompileTimeTypeBase {
	readonly julType: 'list';
	ElementType: CompileTimeType;
	/**
	 * Die Länge genau dieses Werts (docs/backlog/laengen-terme.md). Nur ein Index, der über
	 * dieselbe Länge gebildet ist, beweist eine Position. Fehlt sie, ist über die Länge nichts
	 * bekannt.
	 */
	Length: LengthTerm | undefined;
}

export function createCompileTimeListType(ElementType: CompileTimeType, Length?: LengthTerm): CompileTimeListType | NeverType {
	// Eine Liste ist nie leer: Ohne möglichen Wert gibt es auch keine Liste.
	if (ElementType.julType === 'never') {
		return builtinNever;
	}
	return internType(Length ? `list:${ElementType.id}:${Length.id}` : `list:${ElementType.id}`, id => ({
		julType: 'list',
		ElementType: ElementType,
		Length: Length,
		awaitsCallSite: ElementType.awaitsCallSite,
		id: id,
	}));
}

/**
 * Bezeichnet die Länge eines bestimmten Listenwerts: über den Pfad einer Bindung (Symbol und
 * Feldschlüssel, unveränderlich, also immer derselbe Wert) oder frisch für einen einzelnen Ausdruck.
 * Gleich sind zwei Terme nur als dasselbe Objekt.
 */
export interface LengthTerm {
	readonly id: number;
	/** Nur zur Anzeige und Fehlersuche. */
	readonly name: string;
	/**
	 * Der Pfad beginnt an einer Top-Level-Bindung: Er bezeichnet in jedem Aufruf denselben Wert und
	 * darf deshalb in einem abgeleiteten Rückgabetyp stehen bleiben (eraseValueTerms).
	 */
	readonly global?: true;
}

let nextLengthTermId = 1;
const pathLengthTerms = new Map<string, LengthTerm>();
/**
 * Die Terme der Top-Level-Bindungen (Datei und Name), getrennt von pathLengthTerms: Sie überstehen
 * clearInternedTypes. Sonst hätte eine schon geprüfte Datei nach dem Leeren einen anderen Term für
 * allCardData als eine danach geprüfte (jul test mit mehreren Wurzeln), und KeyOf(allCardData) passte
 * nicht mehr zu sich selbst. Ihre Zahl ist durch die Top-Level-Bindungen begrenzt.
 */
const namedPathTerms = new Map<string, LengthTerm>();

/**
 * Der Wert, den Symbol und Feldschlüssel bezeichnen: seine Länge bei einer Liste, seine Schlüssel
 * bei einem Dictionary. symbol ist bei einer Top-Level-Bindung ein Text aus Datei und Name.
 */
export function getPathLengthTerm(symbol: object | string, keys: (string | number)[], name: string, global?: boolean): LengthTerm {
	const isNamed = typeof symbol === 'string';
	const terms = isNamed
		? namedPathTerms
		: pathLengthTerms;
	const symbolId = isNamed
		? symbol
		: getObjectId(symbol);
	const key = keys.length
		? `${symbolId}/${keys.join('/')}`
		: `${symbolId}`;
	const existing = terms.get(key);
	if (existing) {
		return existing;
	}
	const term: LengthTerm = global
		? { id: nextLengthTermId++, name: name, global: true }
		: { id: nextLengthTermId++, name: name };
	terms.set(key, term);
	return term;
}

/** Eine Länge, die nur dieser eine Ausdruck hat. */
export function createFreshLengthTerm(name: string): LengthTerm {
	return { id: nextLengthTermId++, name: name };
}

export interface CompileTimeStreamType extends CompileTimeTypeBase {
	readonly julType: 'stream';
	ValueType: CompileTimeType;
	/**
	 * Geschrieben als FiniteStream(ValueType): Der Stream endet, der Empfänger muss ihn nicht
	 * beenden. Ohne das Merkmal sagt der Typ über das Ende nichts zu. Zur Laufzeit nicht prüfbar.
	 */
	finite: boolean;
}

export function createCompileTimeStreamType(ValueType: CompileTimeType, finite: boolean): CompileTimeStreamType {
	return internType(`stream:${ValueType.id},${finite ? 1 : 0}`, id => ({
		julType: 'stream',
		ValueType: ValueType,
		finite: finite,
		awaitsCallSite: ValueType.awaitsCallSite,
		id: id,
	}));
}

export interface CompileTimeTupleType extends CompileTimeTypeBase {
	readonly julType: 'tuple';
	// TODO nonEmpty?
	ElementTypes: CompileTimeType[];
}

export function createCompileTimeTupleType(ElementTypes: CompileTimeType[]): CompileTimeTupleType | NeverType {
	// Ohne möglichen Wert an einer Position gibt es auch kein Tupel.
	if (ElementTypes.some(elementType => elementType.julType === 'never')) {
		return builtinNever;
	}
	// Hash aus den Ids statt eines Schlüssel-Strings wie bei den Dictionary-Literalen: Tupel sind
	// häufig (jede Argumentliste) und oft lang, der String kostete Bau, Hash und Speicher.
	let hash = ElementTypes.length;
	for (const elementType of ElementTypes) {
		hash = Math.imul(hash ^ elementType.id, 0x9e3779b1);
		hash ^= hash >>> 15;
	}
	const candidates = tupleTypes.get(hash);
	if (candidates) {
		for (const candidate of candidates) {
			if (elementsIdentical(candidate.ElementTypes, ElementTypes)) {
				return candidate;
			}
		}
	}
	if (tupleTypes.size >= maxInternedTypes) {
		tupleTypes.clear();
	}
	const type: CompileTimeTupleType = {
		julType: 'tuple',
		ElementTypes: ElementTypes,
		awaitsCallSite: ElementTypes.some(t => t.awaitsCallSite),
		id: nextTypeId++,
	};
	if (candidates) {
		candidates.push(type);
	}
	else {
		tupleTypes.set(hash, [type]);
	}
	return type;
}

function elementsIdentical(first: readonly CompileTimeType[], second: readonly CompileTimeType[]): boolean {
	if (first.length !== second.length) {
		return false;
	}
	for (let index = 0; index < first.length; index++) {
		if (first[index] !== second[index]) {
			return false;
		}
	}
	return true;
}

export interface CompileTimeTypeOfType extends CompileTimeTypeBase {
	readonly julType: 'typeOf';
	value: CompileTimeType;
}

export function createCompileTimeTypeOfType(value: CompileTimeType): CompileTimeTypeOfType {
	return internType(`typeOf:${value.id}`, id => ({
		julType: 'typeOf',
		value: value,
		awaitsCallSite: value.awaitsCallSite,
		id: id,
	}));
}

export interface CompileTimeUnionType extends CompileTimeTypeBase {
	readonly julType: 'or';
	/**
	 * Flach: Ein Alias auf eine Union steht hier mit seinen Choices, nicht als Alias (siehe
	 * createNormalizedUnionType). Nur ein Alias, der beim Bilden nicht aufgelöst werden kann, bleibt
	 * stehen.
	 */
	ChoiceTypes: CompileTimeType[];
	/**
	 * Nur für die Anzeige: die Choices, wie sie geschrieben wurden, mit den aufgeklappten Aliasen
	 * statt ihrer Choices (`Or(Empty ZoneIndex)` statt `Or(Empty 1 2 3)`). Beschreibt dieselbe
	 * Wertemenge wie ChoiceTypes. Fehlt, wenn nichts aufgeklappt wurde.
	 */
	origin?: CompileTimeType[];
}

export function createCompileTimeUnionType(
	ChoiceTypes: CompileTimeType[],
	origin?: CompileTimeType[],
): CompileTimeUnionType {
	const originKey = origin ? `|${getIds(origin)}` : '';
	return internType(`or:${getIds(ChoiceTypes)}${originKey}`, id => ({
		julType: 'or',
		ChoiceTypes: ChoiceTypes,
		...(origin && { origin: origin }),
		awaitsCallSite: ChoiceTypes.some(t => t.awaitsCallSite),
		id: id,
	}));
}

/**
 * Ein Feld- oder Indexzugriff (source/key) auf einen offenen Typ, der sich noch nicht ausrechnen
 * ließ: TypeOf(values)/ElementType, x/name, xs/1. Eine offene Rechnung, kein Platzhalter: Am Aufruf
 * wird source eingesetzt und der Zugriff nachgeholt (operations.access). Im Syntaxbaum heißt der
 * Zugriff ParseAccess.
 */
export interface CompileTimeAccessType extends CompileTimeTypeBase {
	readonly julType: 'access';
	source: CompileTimeType;
	/**
	 * Literal, solange der Schlüssel geschrieben steht (a/2, a/name). Ein Typ, wenn er erst aus
	 * einem Argument folgt (ElementAt) und daher noch aufgelöst werden muss.
	 */
	key: string | number | CompileTimeType;
}

export function createCompileTimeAccessType(source: CompileTimeType, key: string | number | CompileTimeType): CompileTimeAccessType {
	// Verschachtelte Maps statt eines Schlüssel-Strings: Der Knoten entsteht bei jedem Feldzugriff auf
	// einen Platzhalter, der String kostete Bau, Hash und Speicher.
	let bySource = accessTypes.get(source.id);
	if (!bySource) {
		if (accessTypes.size >= maxInternedTypes) {
			accessTypes.clear();
		}
		bySource = { byName: new Map(), byIndex: new Map(), byType: new Map() };
		accessTypes.set(source.id, bySource);
	}
	const existing = typeof key === 'object'
		? bySource.byType.get(key.id)
		: typeof key === 'number'
			? bySource.byIndex.get(key)
			: bySource.byName.get(key);
	if (existing) {
		return existing;
	}
	const type: CompileTimeAccessType = {
		julType: 'access',
		source: source,
		key: key,
		// Der Knoten entsteht nur, wenn der Zugriff nicht gefaltet werden konnte - er wartet also
		// noch, unabhängig davon, wie aufgelöst Quelle und Schlüssel einzeln aussehen.
		awaitsCallSite: true,
		id: nextTypeId++,
	};
	if (typeof key === 'object') {
		bySource.byType.set(key.id, type);
	}
	else if (typeof key === 'number') {
		bySource.byIndex.set(key, type);
	}
	else {
		bySource.byName.set(key, type);
	}
	return type;
}

/**
 * Der Typ des Arguments, das ein Aufruf an diesen Parameter übergibt: TypeOf(x) im Rumpf. Das
 * Argument selbst als Typ gelesen (ein nacktes T) ist die offene Rechnung readAsType darauf.
 *
 * Eine Referenz ist frei oder gebunden. In
 * `getter2 = (value: Integer) :> (other: TypeOf(value)) :> TypeOf(other)` ist im inneren Funktionstyp
 * `TypeOf(other)` gebunden: Der Funktionstyp führt den Parameter selbst ein, eingesetzt wird erst beim
 * Aufruf dieses Funktionstyps. `TypeOf(value)` ist dort frei, es gehört zur umgebenden Funktion und
 * wird beim Aufruf von getter2 eingesetzt.
 * - Frei (functionRef gesetzt): Verweis über die Identität einer Funktion, solange deren Rumpf geprüft
 *   wird oder ihre Signatur noch entsteht.
 * - Gebunden (depth gesetzt): in einer fertigen Signatur. Ein Funktionstyp entsteht geschlossen, die
 *   Referenzen auf die eigenen Parameter sind darin gebunden (createClosedFunctionType in
 *   type-algebra.ts). Ihre Bedeutung hängt danach an der Lage im Typ, nicht an einem Objekt: Ein
 *   Neubau des Funktionstyps lässt sie gültig, das Einsetzen einer äußeren Funktion lässt sie
 *   unberührt, und Funktionstypen lassen sich internieren. Stichwort: locally nameless.
 *   Wer einen Teil einer Signatur ohne ihren Funktionstyp weiterverwendet, öffnet ihn (openWithBounds,
 *   openWithVariables), sonst trägt er lose Referenzen außerhalb ihres Binders.
 */
export interface ParameterReference extends CompileTimeTypeBase {
	readonly julType: 'parameterReference';
	readonly name: string;
	readonly index: number;
	/**
	 * Nur bei einer freien Referenz: die Funktion, zu der der Parameter gehört. Ohne Angabe ist sie
	 * unbekannt, der Parameter steht dann für Any.
	 */
	readonly functionRef?: FunctionIdentity;
	/**
	 * Nur bei einer gebundenen Referenz: Zahl der Funktionstypen zwischen der Referenz und ihrem
	 * Binder, 0 ist der innerste umgebende Funktionstyp. In `(a: Integer) :> (b: Integer) :> TypeOf(a)`
	 * hat `TypeOf(a)` die Tiefe 1. Der Typ des Parameters steht in der Parameterliste des Binders.
	 */
	readonly depth?: number;
}

/**
 * Ein Wert als Typ gelesen, solange der Wert noch auf den Aufruf wartet: `T` in `(T: Type v: T)`,
 * `TypeOf(xs)/ElementType` als Parametertyp. Am Aufruf wird readAsType auf das Eingesetzte angewendet.
 */
export interface CompileTimeValueAsType extends CompileTimeTypeBase {
	readonly julType: 'valueAsType';
	Source: CompileTimeType;
}

export function createCompileTimeValueAsType(Source: CompileTimeType): CompileTimeValueAsType {
	return internType(`valueAsType:${Source.id}`, id => ({
		julType: 'valueAsType',
		Source: Source,
		awaitsCallSite: Source.awaitsCallSite,
		id: id,
	}));
}

/**
 * Eine gebundene Referenz, siehe ParameterReference. Nur das Schließen und Öffnen erzeugt sie, beides
 * sehr oft: interniert über Maps statt über einen Schlüssel-String.
 */
export function createBoundParameterReference(name: string, index: number, depth: number): ParameterReference {
	const byIndex = getReferenceTable(boundReferences, depth, name);
	let reference = byIndex.get(index);
	if (!reference) {
		reference = {
			julType: 'parameterReference',
			name: name,
			index: index,
			depth: depth,
			awaitsCallSite: true,
			id: nextTypeId++,
		};
		byIndex.set(index, reference);
	}
	return reference;
}

/** Eine freie Referenz, siehe ParameterReference. Interniert wie die gebundenen. */
export function createParameterReference(name: string, index: number, functionRef?: FunctionIdentity): ParameterReference {
	const byIndex = getReferenceTable(freeReferences, functionRef, name);
	let reference = byIndex.get(index);
	if (!reference) {
		reference = {
			julType: 'parameterReference',
			name: name,
			index: index,
			functionRef: functionRef,
			awaitsCallSite: true,
			id: nextTypeId++,
		};
		byIndex.set(index, reference);
	}
	return reference;
}

type ReferenceTable<Owner> = Map<Owner, Map<string, Map<number, ParameterReference>>>;

/** Gebundene Referenzen nach Tiefe, Name und Index. */
const boundReferences: ReferenceTable<number> = new Map();
/** Freie Referenzen nach Funktion, Name und Index. */
const freeReferences: ReferenceTable<FunctionIdentity | undefined> = new Map();
let referenceTableSize = 0;

function getReferenceTable<Owner>(table: ReferenceTable<Owner>, owner: Owner, name: string): Map<number, ParameterReference> {
	let byName = table.get(owner);
	if (!byName) {
		if (referenceTableSize >= maxInternedTypes) {
			clearReferenceTables();
		}
		referenceTableSize++;
		byName = new Map();
		table.set(owner, byName);
	}
	let byIndex = byName.get(name);
	if (!byIndex) {
		byIndex = new Map();
		byName.set(name, byIndex);
	}
	return byIndex;
}

function clearReferenceTables(): void {
	boundReferences.clear();
	freeReferences.clear();
	referenceTableSize = 0;
}

/**
 * Ein Typ unter dem Namen, unter dem er an dieser Stelle geschrieben wurde.
 * Hält eine Symbolreferenz statt eines Typs - nur so ist eine Definition beschreibbar, die sich
 * selbst nennt: das Ziel wird erst beim Zugriff gelesen, wenn das Symbol fertig ist.
 */
export interface CompileTimeAliasType extends CompileTimeTypeBase {
	readonly julType: 'alias';
	name: string;
	symbol: SymbolDefinition;
	/**
	 * Das Ergebnis der Datei, zu der das Symbol gehört: Darin steht sein Typ. Der Alias wandert mit
	 * dem Typ in andere Dateien, wie literalResult bei CompileTimeFunctionType.
	 */
	symbolResult: CheckResult;
	/**
	 * Nur bei der Anwendung einer Typfunktion auf sich selbst (`Tree(T)` im Rumpf von Tree): die
	 * Argumente, mit denen der Rückgabetyp beim Auflösen berechnet wird.
	 */
	args?: CompileTimeType;
}

export function createCompileTimeAliasType(
	name: string,
	symbol: SymbolDefinition,
	symbolResult: CheckResult,
	args?: CompileTimeType,
): CompileTimeAliasType {
	// Mit dem Ergebnis im Schlüssel: Ein neuer Prüflauf derselben Datei liest den Typ des Symbols aus
	// seinem eigenen Ergebnis, nicht aus einem früheren.
	return internType(`alias:${name.length}:${name},${getObjectId(symbol)},${symbolResult.id},${args?.id ?? 0}`, id => ({
		julType: 'alias',
		name: name,
		symbol: symbol,
		symbolResult: symbolResult,
		args: args,
		// Ein Alias ist immer auflösbar, nur nicht sofort - anders als parameterReference, der auf
		// einen Aufrufort wartet, der nie kommen muss. Als unaufgelöst gemeldet würde er jeden
		// Konsumenten verteuern, ohne dass er je auf etwas wartet. Offene Argumente warten dagegen
		// sehr wohl auf den Aufruf der umgebenden Typfunktion.
		awaitsCallSite: args?.awaitsCallSite ?? false,
		id: id,
	}));
}

/**
 * Wird aktuell nur als CompileTimeType benutzt
 */
export interface ParametersType extends CompileTimeTypeBase {
	readonly julType: 'parameters';
	singleNames: Parameter[];
	rest?: Parameter;
}

export function createParametersType(singleNames: Parameter[], rest?: Parameter): ParametersType {
	const parameterKey = (parameter: Parameter | undefined) => parameter
		? `${parameter.name.length}:${parameter.name}=${parameter.type?.id ?? 0}`
		: '-';
	return internType(`params:${singleNames.map(parameterKey).join(';')}|${parameterKey(rest)}`, id => ({
		julType: 'parameters',
		singleNames: singleNames,
		rest: rest,
		// Eine Parameterliste steht als Ganzes fest; offene Parametertypen macht checkAssignability
		// einzeln permissiv (hasReliableTypeError).
		awaitsCallSite: false,
		id: id,
	}));
}

export interface Parameter {
	name: string;
	type?: CompileTimeType;
}

/**
 * Ruft callback für jeden direkt enthaltenen Typ auf, auch in Funktions- und Parametertypen.
 * Steigt nicht in das Ziel eines Alias ab (ein rekursiver Typ terminierte sonst nicht), nur in
 * seine Argumente, und nicht in die Funktion eines Prädikats (sie ist ein Wert, keine Typangabe).
 */
export function forEachChildType(type: CompileTimeType, callback: (child: CompileTimeType) => void): void {
	if (isOperationType(type)) {
		getOperands(type).forEach(callback);
		return;
	}
	switch (type.julType) {
		case 'any':
		case 'invalid':
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'empty':
		case 'error':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'never':
		case 'regex':
		case 'text':
		case 'textLiteral':
		case 'type':
		case 'parameterReference':
			return;
		case 'alias':
			if (type.args) {
				callback(type.args);
			}
			return;
		case 'and':
		case 'or':
			type.ChoiceTypes.forEach(callback);
			return;
		case 'dictionary':
		case 'list':
			callback(type.ElementType);
			return;
		case 'dictionaryLiteral':
			Object.values(type.FieldTypes).forEach(callback);
			return;
		case 'function':
			callback(type.ParamsType);
			callback(type.ReturnType);
			return;
		case 'bound':
			callback(type.Value);
			return;
		case 'lengthOf':
		case 'keyOf':
			callback(type.Source);
			return;
		case 'not':
			callback(type.SourceType);
			return;
		case 'parameters':
			type.singleNames.forEach(parameter => {
				if (parameter.type) {
					callback(parameter.type);
				}
			});
			if (type.rest?.type) {
				callback(type.rest.type);
			}
			return;
		case 'predicate':
			callback(type.UpperBound);
			callback(type.LowerBound);
			return;
		case 'indexRange':
			callback(type.Start);
			callback(type.End);
			return;
		case 'stream':
			callback(type.ValueType);
			return;
		case 'tuple':
			type.ElementTypes.forEach(callback);
			return;
		case 'typeOf':
			callback(type.value);
			return;
		default: {
			const assertNever: never = type;
			throw new Error('Unexpected julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

/**
 * Derselbe Typ mit anderen Kindern, rein strukturell: gebaut mit den rohen Konstruktoren, ohne zu
 * normalisieren oder zu falten. Für Umbenennungen (Schließen, Öffnen mit Variablen), die die Bedeutung
 * nicht ändern und deshalb keine semantische Frage an die Kinder stellen dürfen.
 * map bekommt mit binder = true die Teile einer Signatur (ParamsType, ReturnType), die unter dem Binder
 * des Funktionstyps stehen.
 */
export function mapChildTypes(
	type: CompileTimeType,
	map: (child: CompileTimeType, binder: boolean) => CompileTimeType,
): CompileTimeType {
	const plain = (child: CompileTimeType) => map(child, false);
	const mapAll = <Children extends readonly CompileTimeType[]>(children: Children): Children | CompileTimeType[] => {
		const mapped = children.map(plain);
		return mapped.every((child, index) => child === children[index]) ? children : mapped;
	};
	switch (type.julType) {
		case 'any':
		case 'invalid':
		case 'blob':
		case 'boolean':
		case 'booleanLiteral':
		case 'date':
		case 'empty':
		case 'error':
		case 'float':
		case 'floatLiteral':
		case 'fraction':
		case 'decimal':
		case 'fractionLiteral':
		case 'integer':
		case 'integerLiteral':
		case 'never':
		case 'regex':
		case 'text':
		case 'textLiteral':
		case 'type':
		case 'parameterReference':
			return type;
		case 'alias': {
			if (!type.args) {
				return type;
			}
			const args = plain(type.args);
			return args === type.args ? type : createCompileTimeAliasType(type.name, type.symbol, type.symbolResult, args);
		}
		case 'and': {
			const choices = mapAll(type.ChoiceTypes);
			return choices === type.ChoiceTypes ? type : createCompileTimeIntersectionType(choices);
		}
		case 'or': {
			const choices = mapAll(type.ChoiceTypes);
			return choices === type.ChoiceTypes ? type : createCompileTimeUnionType(choices, type.origin && mapAll(type.origin));
		}
		case 'dictionary': {
			const element = plain(type.ElementType);
			return element === type.ElementType ? type : createCompileTimeDictionaryType(element, type.aliasName, type.Keys);
		}
		case 'list': {
			const element = plain(type.ElementType);
			return element === type.ElementType ? type : createCompileTimeListType(element, type.Length);
		}
		case 'dictionaryLiteral': {
			let changed = false;
			const fields = mapFieldTypes(type.Fields, fieldType => {
				const mapped = plain(fieldType);
				changed ||= mapped !== fieldType;
				return mapped;
			});
			return changed ? createCompileTimeDictionaryLiteralType(fields, type.complete, type.declaration, type.aliasName) : type;
		}
		case 'function': {
			const paramsType = map(type.ParamsType, true);
			const returnType = map(type.ReturnType, true);
			return paramsType === type.ParamsType && returnType === type.ReturnType
				? type
				: createCompileTimeFunctionType(paramsType, returnType, type.purity, type.aliasName, getFunctionTypeFacts(type));
		}
		case 'bound': {
			const value = plain(type.Value);
			return value === type.Value ? type : createCompileTimeBoundType(type.Relation, type.Family, value);
		}
		case 'lengthOf': {
			const source = plain(type.Source);
			return source === type.Source ? type : createCompileTimeLengthOfType(source, type.Offset);
		}
		case 'keyOf': {
			const source = plain(type.Source);
			return source === type.Source ? type : createCompileTimeKeyOfType(source, type.Keys);
		}
		case 'not': {
			const source = plain(type.SourceType);
			return source === type.SourceType ? type : createCompileTimeComplementType(source);
		}
		case 'parameters': {
			let changed = false;
			const mapParameter = (parameter: Parameter): Parameter => {
				if (!parameter.type) {
					return parameter;
				}
				const mapped = plain(parameter.type);
				if (mapped === parameter.type) {
					return parameter;
				}
				changed = true;
				return { ...parameter, type: mapped };
			};
			const singleNames = type.singleNames.map(mapParameter);
			const rest = type.rest && mapParameter(type.rest);
			return changed ? createParametersType(singleNames, rest) : type;
		}
		case 'predicate': {
			const upper = plain(type.UpperBound);
			const lower = plain(type.LowerBound);
			return upper === type.UpperBound && lower === type.LowerBound
				? type
				: createCompileTimePredicateType(type.FunctionType, upper, lower, type.name);
		}
		case 'indexRange': {
			const start = plain(type.Start);
			const end = plain(type.End);
			return start === type.Start && end === type.End ? type : createCompileTimeIndexRangeType(start, end);
		}
		case 'stream': {
			const value = plain(type.ValueType);
			return value === type.ValueType ? type : createCompileTimeStreamType(value, type.finite);
		}
		case 'tuple': {
			const elements = mapAll(type.ElementTypes);
			return elements === type.ElementTypes ? type : createCompileTimeTupleType(elements);
		}
		case 'typeOf': {
			const value = plain(type.value);
			return value === type.value ? type : createCompileTimeTypeOfType(value);
		}
		case 'access': {
			const source = plain(type.source);
			const key = typeof type.key === 'object' ? plain(type.key) : type.key;
			return source === type.source && key === type.key ? type : createCompileTimeAccessType(source, key);
		}
		case 'add': {
			const args = plain(type.ArgsType);
			return args === type.ArgsType ? type : createCompileTimeAddType(args);
		}
		case 'subtract': {
			const minuend = plain(type.MinuendType);
			const subtrahend = plain(type.SubtrahendType);
			return minuend === type.MinuendType && subtrahend === type.SubtrahendType
				? type
				: createCompileTimeSubtractType(minuend, subtrahend);
		}
		case 'floatResult': {
			const operands = mapAll(type.Operands);
			return operands === type.Operands ? type : createCompileTimeFloatResultType(type.Operation, operands);
		}
		case 'concat': {
			const sources = mapAll(type.Sources);
			return sources === type.Sources ? type : createCompileTimeConcatType(sources);
		}
		case 'mapElements': {
			const source = plain(type.Source);
			const callback = plain(type.Callback);
			return source === type.Source && callback === type.Callback ? type : createCompileTimeMapElementsType(source, callback);
		}
		case 'withElementAt': {
			const source = plain(type.Source);
			const index = plain(type.Index);
			const value = plain(type.Value);
			return source === type.Source && index === type.Index && value === type.Value
				? type
				: createCompileTimeWithElementAtType(source, index, value);
		}
		case 'conditional': {
			const operands = mapAll(type.Operands);
			let changed = operands !== type.Operands;
			const branches = type.Branches.map(branch => {
				const head = plain(branch.Head);
				const result = plain(branch.Result);
				if (head === branch.Head && result === branch.Result) {
					return branch;
				}
				changed = true;
				return { Head: head, Result: result };
			});
			return changed ? createCompileTimeConditionalType(operands, branches) : type;
		}
		case 'valueAsType': {
			const source = plain(type.Source);
			return source === type.Source ? type : createCompileTimeValueAsType(source);
		}
		default: {
			const assertNever: never = type;
			throw new Error('Unexpected julType: ' + (assertNever as CompileTimeType).julType);
		}
	}
}

//#endregion CompileTimeType

//#region Blatt-Typ Factories - für O(1) Zugriff ohne Rekursion

/**
 * Gecachte Instanzen für häufig verwendete Blatt-Typen - alle haben awaitsCallSite: false
 */
export const builtinAny: AnyType = { julType: 'any', awaitsCallSite: false, id: createTypeId() };
export const builtinInvalid: InvalidType = { julType: 'invalid', awaitsCallSite: false, id: createTypeId() };
export const builtinNever: NeverType = { julType: 'never', awaitsCallSite: false, id: createTypeId() };
export const builtinEmpty: EmptyType = { julType: 'empty', awaitsCallSite: false, id: createTypeId() };
export const builtinBoolean: BooleanType = { julType: 'boolean', awaitsCallSite: false, id: createTypeId() };
export const builtinInteger: IntegerType = { julType: 'integer', awaitsCallSite: false, id: createTypeId() };
export const builtinFloat: FloatType = { julType: 'float', awaitsCallSite: false, id: createTypeId() };
export const builtinText: TextType = { julType: 'text', awaitsCallSite: false, id: createTypeId() };
export const builtinDate: DateType = { julType: 'date', awaitsCallSite: false, id: createTypeId() };
export const builtinBlob: BlobType = { julType: 'blob', awaitsCallSite: false, id: createTypeId() };
export const builtinType: TypeType = { julType: 'type', awaitsCallSite: false, id: createTypeId() };
export const builtinError: ErrorType = { julType: 'error', awaitsCallSite: false, id: createTypeId() };
export const builtinFraction: FractionType = { julType: 'fraction', awaitsCallSite: false, id: createTypeId() };
export const builtinDecimal: DecimalType = { julType: 'decimal', awaitsCallSite: false, id: createTypeId() };
export const builtinRegex: RegexType = { julType: 'regex', Groups: undefined, awaitsCallSite: false, id: createTypeId() };

export function createRegexType(groups: readonly RegexGroup[]): RegexType {
	// Jede Gruppe mit Trennzeichen, auch eine ohne Namen: sonst hätten [] und eine unbenannte Gruppe
	// denselben Schlüssel.
	const key = groups.map(group => `${group.optional ? '?' : '!'}${group.name ?? ''};`).join('');
	return internType(`regex:${key}`, id => ({ julType: 'regex', Groups: groups, awaitsCallSite: false, id: id }));
}

export function createBooleanLiteral(value: boolean): BooleanLiteralType {
	return internType(`boolean-literal:${value}`, id => ({ julType: 'booleanLiteral', value, awaitsCallSite: false, id: id }));
}

// Eigene Tabellen ohne zusammengesetzten Schlüssel: Die Literale sind zahlreich (Daten aus JSON), und ein
// langer Text als Schlüssel würde bei jeder Erzeugung neu gehasht.
const integerLiterals = new Map<bigint, IntegerLiteralType>();
const textLiterals = new Map<string, TextLiteralType>();

export function createIntegerLiteral(value: bigint): IntegerLiteralType {
	let literal = integerLiterals.get(value);
	if (!literal) {
		if (integerLiterals.size >= maxInternedTypes) {
			integerLiterals.clear();
		}
		literal = { julType: 'integerLiteral', value, awaitsCallSite: false, id: createTypeId() };
		integerLiterals.set(value, literal);
	}
	return literal;
}

export function createFloatLiteral(value: number): FloatLiteralType {
	return internType(`float-literal:${Object.is(value, -0) ? '-0' : value}`, id => ({ julType: 'floatLiteral', value, awaitsCallSite: false, id: id }));
}

/** Der Bruch muss gekürzt sein, wie ihn Parser und normalizeRational liefern. */
export function createFractionLiteral(numerator: bigint, denominator: bigint): FractionLiteralType {
	return internType(`fraction-literal:${numerator}/${denominator}`, id => ({
		julType: 'fractionLiteral',
		numerator: numerator,
		denominator: denominator,
		awaitsCallSite: false,
		id: id,
	}));
}

export function createTextLiteral(value: string): TextLiteralType {
	let literal = textLiterals.get(value);
	if (!literal) {
		if (textLiterals.size >= maxInternedTypes) {
			textLiterals.clear();
		}
		literal = { julType: 'textLiteral', value, awaitsCallSite: false, id: createTypeId() };
		textLiterals.set(value, literal);
	}
	return literal;
}

//#endregion Blatt-Typ Factories
