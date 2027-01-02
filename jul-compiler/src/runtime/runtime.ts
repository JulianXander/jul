// Enthält Laufzeit helper sowie core-lib builtins

//#region helper
let processId = 1;

export interface Params {
	/**
	 * Ein Typ-Kopf (`Any => …`, `Pair => …`): beschreibt die ganze Argumentkollektion.
	 */
	type?: RuntimeType;
	/**
	 * Ein Kopf aus Positionen (`[Integer] => …`): eine Parameterliste ohne Namen. Prüft die
	 * Argumente der Reihe nach, lässt weitere zu und bindet nichts.
	 */
	head?: RuntimeType[];
	singleNames?: (ParamType & {
		name: string;
		source?: string;
	})[];
	rest?: ParamType & {
		name: string;
	};
}

interface ParamType {
	type?: RuntimeType;
	/**
	 * Statt type, wenn der Typ einen früheren Parameter nennt (`(m: Integer n: GreaterInteger(m))`). Er steht erst
	 * mit den Argumenten fest, values sind die der Parameter davor.
	 */
	getType?: (values: any[]) => RuntimeType;
}

function isOfParamType(value: any, param: ParamType, previousValues: any[]): boolean {
	if (param.getType) {
		return _isOfType(value, param.getType(previousValues));
	}
	return !param.type || _isOfType(value, param.type);
}

type JulFunction = Function & { params: Params; };

//#region internals

export function _branch(args: readonly any[] | undefined, ...branches: JulFunction[]) {
	for (const branch of branches) {
		const assignedParams = tryAssignArgs(branch.params, args);
		if (assignedParams) {
			return branch(...assignedParams);
		}
	}
	return _noBranchMatched(args);
}

/**
 * Bricht ab, weil ein branching keinen branch trifft. Der Checker meldet einen offenen Fall, gebaut wird trotzdem.
 * Eigener Helper, weil der Emitter bei statisch unterscheidbaren branches ohne _branch auskommt und den
 * Fall selbst emittiert.
 */
export function _noBranchMatched(args: unknown): never {
	throw new Error(`${args} did not match any branch`);
}

/**
 * Schleifen statt filter, concat und Object.assign mit Spread: Die beiden Spreads laufen in V8 über
 * einen langsamen generischen Pfad (bench-runtime list-concat).
 */
export function _combineObject(...parts: (Collection | undefined)[]): Collection | undefined {
	let firstIndex = 0;
	while (firstIndex < parts.length && parts[firstIndex] === undefined) {
		firstIndex++;
	}
	const firstPart = parts[firstIndex];
	if (firstPart === undefined) {
		return;
	}
	if (Array.isArray(firstPart)) {
		const combined: RuntimeType[] = [];
		for (let partIndex = firstIndex; partIndex < parts.length; partIndex++) {
			const part = parts[partIndex] as RuntimeType[] | undefined;
			if (part !== undefined) {
				for (let index = 0; index < part.length; index++) {
					combined.push(part[index]);
				}
			}
		}
		return combined;
	}
	// Der Spread des ersten Teils übernimmt dessen Form und ist schneller als Object.assign in ein leeres Objekt
	const combined = { ...firstPart };
	for (let partIndex = firstIndex + 1; partIndex < parts.length; partIndex++) {
		const part = parts[partIndex];
		if (part !== undefined) {
			// So schnell wie Object.assign, das bei __proto__ den Prototyp setzte
			for (const key in part) {
				setOwnField(combined as RuntimeDictionary, key, (part as RuntimeDictionary)[key]);
			}
		}
	}
	return combined;
}

/**
 * Behält den Typ von fn: Builtins sind als `export const x = _createFunction(...)` definiert und
 * werden in der Runtime selbst mit ihrer eigentlichen Signatur aufgerufen.
 */
export function _createFunction<F extends Function>(fn: F, params: Params): F & JulFunction {
	const julFn = fn as F & JulFunction;
	julFn.params = params;
	return julFn;
}

//#endregion internals

/**
 * Schreibt ein Feld, dessen Name erst zur Laufzeit feststeht. Eine Zuweisung an __proto__ setzte den Prototyp statt
 * eines Felds.
 */
function setOwnField(target: { [key: string]: unknown; }, key: string, value: unknown): void {
	if (key === '__proto__') {
		Object.defineProperty(target, key, {
			value: value,
			writable: true,
			enumerable: true,
			configurable: true,
		});
	}
	else {
		target[key] = value;
	}
}

//#region check type

/**
 * Erfüllt value den Typ? Für den Checker, der ein Prädikat für einen konstanten Wert faltet und
 * dabei dieselbe Regel braucht wie die Laufzeit.
 */
export function _isOfType(value: any, type: RuntimeType): boolean {
	switch (typeof type) {
		case 'bigint':
		case 'boolean':
		case 'number':
		case 'string':
		case 'undefined':
			if (value === type) {
				return true;
			}
			break;
		case 'object': {
			if (type === null) {
				if (value === null) {
					return true;
				}
				break;
			}
			if (Array.isArray(type)) {
				return isTupleOfType(value, type);
			}
			if (_julTypeSymbol in type) {
				switch (type[_julTypeSymbol]) {
					case 'any':
						return true;
					case 'empty':
						if (value === undefined) {
							return true;
						}
						break;
					case 'boolean':
						if (typeof value === 'boolean') {
							return true;
						}
						break;
					case 'integer':
						// Kanonisch: number im sicheren Bereich, sonst bigint (docs/integer-darstellung.md)
						if (_isInteger(value)) {
							return true;
						}
						break;
					case 'float':
						// Eine ganzzahlige number erfüllt auch Float: Zur Laufzeit sind 2 und 2.0 nicht zu unterscheiden.
						// NaN und ±Infinity (aus JavaScript) sind kein Float.
						if (Number.isFinite(value)) {
							return true;
						}
						break;
					case 'bound':
						if ((type.Family === 'integer' ? _isInteger(value) : Number.isFinite(value))
							&& (type.Relation === 'greater' ? value > type.Value : value < type.Value)) {
							return true;
						}
						break;
					case 'text':
						if (typeof value === 'string') {
							return true;
						}
						break;
					case 'date':
						if (value instanceof Date) {
							return true;
						}
						break;
					case 'blob':
						if (value instanceof Blob) {
							return true;
						}
						break;
					case 'error':
						if (value instanceof Error) {
							return true;
						}
						break;
					case 'regex':
						if (value instanceof RegExp) {
							return true;
						}
						break;
					case 'fraction':
						if (value instanceof _Fraction) {
							return true;
						}
						break;
					case 'decimal':
						if (value instanceof _Fraction
							&& _getDecimalPlaces(_toBigInt(value.denominator)) !== undefined) {
							return true;
						}
						break;
					case 'dictionary': {
						if (!isDictionary(value)) {
							return false;
						}
						const elementType = type.ElementType;
						if (elementType === Any) {
							return true;
						}
						for (const key in value) {
							const elementValue = value[key];
							if (!_isOfType(elementValue, elementType)) {
								return false;
							}
						}
						return true;
					}
					case 'dictionaryLiteral':
						return isDictionaryLiteralOfType(value, type.Fields);
					case 'optionalField':
						return _isOfType(value, type.Type);
					case 'list': {
						if (!Array.isArray(value)) {
							return false;
						}
						if (!value.length) {
							return false;
						}
						const elementType = type.ElementType;
						if (elementType === Any) {
							return true;
						}
						for (let index = 0; index < value.length; index++) {
							const elementValue = value[index];
							if (!_isOfType(elementValue, elementType)) {
								return false;
							}
						}
						return true;
					}
					case 'tuple':
						return isTupleOfType(value, type.ElementTypes);
					case 'stream':
						if (value instanceof StreamClass) {
							return true;
						}
						break;
					case 'function':
						if (typeof value === 'function') {
							return true;
						}
						break;
					case 'type': {
						const valueType = typeof value;
						switch (valueType) {
							case 'bigint':
							case 'boolean':
							case 'function':
							case 'number':
							case 'string':
							case 'undefined':
								return true;
							case 'object':
								if (value !== null
									&& (_julTypeSymbol in value
										|| value instanceof _Fraction)) {
									return true;
								}
								break;
							case 'symbol':
								break;
							default: {
								const assertNever: never = valueType;
								throw new Error(`Unexpected type ${assertNever}`);
							}
						}
						break;
					}
					case 'and':
						for (const coiceType of type.ChoiceTypes) {
							if (!_isOfType(value, coiceType)) {
								return false;
							}
						}
						return true;
					case 'or':
						for (const coiceType of type.ChoiceTypes) {
							if (_isOfType(value, coiceType)) {
								return true;
							}
						}
						return false;
					case 'not':
						if (!_isOfType(value, type.SourceType)) {
							return true;
						}
						break;
					case 'typeOf':
						if (isEqual(value, type.value)) {
							return true;
						}
						break;
					case 'keyOf': {
						// Wie bei einem Pflichtfeld zählt der Schlüssel, nicht der Wert darunter.
						const dictionary = type.dictionary;
						if (typeof value === 'string'
							&& isDictionary(dictionary)
							&& Object.hasOwn(dictionary, value)) {
							return true;
						}
						break;
					}
					// Selten, deshalb zuletzt: die Prüfung ist der heißeste Pfad der Runtime.
					case 'lazy':
						return _isOfType(value, type.getType());
					default: {
						const assertNever: never = type;
						throw new Error(`Unexpected BuiltInType ${(assertNever as BuiltInType)[_julTypeSymbol]}`);
					}
				}
				break;
			}
			if (type instanceof _Fraction) {
				return isEqual(value, type);
			}
			// Dictionary
			return isDictionaryLiteralOfType(value, type);
		}
		case 'function':
			// Ein Prädikat: erfüllt ist es nur bei genau true, nicht bei jedem truthy Ergebnis wie
			// dem Error eines nicht erschöpfenden branchings. Eine JUL-Funktion bekommt den Wert über
			// ihre Parameterbindung wie in _branch, damit ihre Parametertypen mitzählen und ein
			// Typ-Kopf wie [Integer] => true das Argument überhaupt bekommt. Passt der Wert nicht auf
			// die Parameter, ist das Prädikat nicht erfüllt.
			if ('params' in type) {
				const predicate = type as JulFunction;
				const assignedParams = tryAssignArgs(predicate.params, [value]);
				if (assignedParams
					&& predicate(...assignedParams) === true) {
					return true;
				}
				break;
			}
			if (type(value) === true) {
				return true;
			}
			break;
		default: {
			const assertNever: never = type;
			throw new Error(`Unexpected type ${typeof assertNever}`);
		}
	}
	return false;
}

/**
 * Ein Tupeltyp ist geschlossen: Passt nur ein Array mit genau so vielen Elementen. Ein Kopf aus
 * Positionen (isHeadOfTypes) lässt dagegen weitere Elemente zu.
 */
function isTupleOfType(value: any, elementTypes: RuntimeType[]): boolean {
	return Array.isArray(value)
		&& value.length === elementTypes.length
		&& isHeadOfTypes(value, elementTypes);
}

/**
 * Passt value auf die Positionen eines Kopfs? Ein Array mit mindestens so vielen Elementen, von
 * denen die ersten den Typen entsprechen. Weitere Elemente bleiben ungeprüft.
 */
function isHeadOfTypes(value: any, elementTypes: RuntimeType[]): boolean {
	if (!Array.isArray(value)) {
		return false;
	}
	if (value.length < elementTypes.length) {
		return false;
	}
	for (let index = 0; index < elementTypes.length; index++) {
		const elementType = elementTypes[index];
		const elementValue = value[index];
		if (!_isOfType(elementValue, elementType)) {
			return false;
		}
	}
	return true;
}

function isDictionaryLiteralOfType(value: any, fieldTypes: RuntimeDictionary): boolean {
	if (!isDictionary(value)) {
		return false;
	}
	for (const key in fieldTypes) {
		let elementType = fieldTypes[key];
		if (_isOptionalFieldType(elementType)) {
			// Ein fehlender Schlüssel passt, ein vorhandener muss zum Typ passen (auch mit Empty).
			if (!(key in value)) {
				continue;
			}
			elementType = elementType.Type;
		}
		else if (!(key in value)) {
			// Ein Pflichtfeld steht als Schlüssel da, auch wenn sein Typ Empty zulässt.
			return false;
		}
		const elementValue = value[key];
		if (!_isOfType(elementValue, elementType)) {
			return false;
		}
	}
	// Ein Record-Typ ist geschlossen: ein weiterer Schlüssel passt nicht, auch nicht mit Empty
	// (wie im Checker, `Unexpected field`; equal unterscheidet ihn von einem fehlenden).
	for (const key in value) {
		if (!Object.hasOwn(fieldTypes, key)) {
			return false;
		}
	}
	return true;
}

export function _isOptionalFieldType(type: unknown): type is OptionalFieldType {
	return typeof type === 'object'
		&& type !== null
		&& (type as { [_julTypeSymbol]?: string; })[_julTypeSymbol] === 'optionalField';
}

/** Vom Emitter genutzt, um branches zu unterscheiden. */
export function _isStream(value: unknown): boolean {
	return value instanceof StreamClass;
}

/**
 * Ein Objekt ohne eigene Art in JUL. Das Objekt einer Klasse aus TypeScript gehört dazu.
 */
function isDictionary(value: unknown): value is RuntimeDictionary {
	if (typeof value !== 'object'
		|| value === null
		|| _julTypeSymbol in value) {
		return false;
	}
	// Der Prototyp zuerst: Fast alle Werte sind einfache Objekte, die Klassen einzeln zu prüfen ist teurer.
	return Object.getPrototypeOf(value) === Object.prototype
		|| !(Array.isArray(value)
			|| value instanceof Error
			|| value instanceof _Fraction
			|| value instanceof Date
			|| value instanceof RegExp
			|| value instanceof Blob
			|| value instanceof StreamClass);
}

//#endregion check type

//#region assert

/** Ein verletztes assert mit der Stelle des Aufrufs (1-basiert). */
export interface AssertionViolation {
	/**
	 * Die geworfene Exception, für ihren Stacktrace.
	 */
	error: Error;
	/** Die fertige Meldung samt Zwischenwerten, ohne die Stelle. */
	text: string;
	file: string;
	row: number;
	column: number;
}

/**
 * Was der Emitter über ein assert mitgibt. Ausgewertet nur im Fehlerfall. Eine Zahl steht für den Wert,
 * den die Bedingung unter dieser Id gemerkt hat. Ohne line und tree ist die Bedingung selbst der einzige
 * Wert, und der ist false.
 */
export interface AssertDescription {
	message: string;
	/**
	 * Der Aufruf in einer Zeile, seine Texte und Werte aneinandergehängt: `['equal(', 0, ' 4)']`.
	 */
	line?: (string | number)[];
	/**
	 * Quelltext und Tiefe je Ausdruck, von außen nach innen. Vorn die Bedingung, dahinter der Ausdruck mit
	 * Id 0, der mit Id 1 usw.
	 */
	tree?: [text: string, depth: number][];
	/**
	 * Aufrufe von equal, deren Unterschiede die Meldung zeigt, wenn sie false ergaben: Id des Aufrufs (-1 für
	 * die Bedingung selbst) und seiner beiden Operanden.
	 */
	comparisons?: [callId: number, firstId: number, secondId: number][];
	/**
	 * Aufrufe von exists und all, deren entscheidenden Eintrag die Meldung nennt: Id des Aufrufs (-1 für die
	 * Bedingung selbst), das Ergebnis, bei dem es ihn gibt, Id der Liste und Id des zuletzt geprüften Index.
	 */
	entries?: [callId: number, decidingResult: boolean, valuesId: number, indexId: number][];
	/**
	 * Der Quelltext der Bedingung, für line mit Unterschieden: Dann stehen in der Zeile die Ausdrücke statt der
	 * langen Werte.
	 */
	source?: string;
}

/**
 * Der erste Bruch seit dem letzten _takeAssertionViolation. Fängt JS-Code die Exception ab, geht er
 * so nicht verloren.
 */
let pendingAssertionViolation: AssertionViolation | undefined;

/**
 * assert unter checkAssertions. Die Bedingung merkt sich mit record ihre Zwischenwerte und bekommt sie
 * unverändert zurück, so wird nichts doppelt ausgewertet. Die Werte gehören zu diesem einen Aufruf, ein
 * assert in einer aufgerufenen Funktion hat eigene.
 */
export function _assert(
	condition: (record: (id: number, value: unknown) => unknown) => unknown,
	describe: () => AssertDescription,
	file: string,
	row: number,
	column: number,
): void {
	const values: unknown[] = [];
	if (condition((id, value) => values[id] = value)) {
		return;
	}
	const { message, line, tree, comparisons = [], entries = [], source } = describe();
	const lineDifferences = line
		? getLineDifferences(comparisons, values)
		: [];
	const lineText = line
		? `: ${lineDifferences.length ? source : assertLineToString(line, values)} returned false${getDecidingEntryText(-1, false, entries, values)}`
		: '';
	const headText = `assert failed: ${message}${lineText}`;
	const detailRows = tree
		? getAssertTreeRows(tree, comparisons, entries, values)
		: getDifferenceRows(lineDifferences, 1);
	const detailText = detailRows.map(row => `\n${row}`).join('');
	const error = new Error(`${headText} (${file}:${row}:${column})${detailText}`);
	pendingAssertionViolation ??= { text: headText + detailText, file: file, row: row, column: column, error: error };
	throw error;
}

/**
 * Legt sich in der Bedingung eines assert um den Callback von exists und all und merkt sich den Index jedes
 * Aufrufs. Übrig bleibt der letzte, bei dem die Funktion aufgehört hat.
 */
export function _recordIndex(
	record: (id: number, value: unknown) => unknown,
	id: number,
	predicate: (value: unknown, index: number) => unknown,
): (value: unknown, index: number) => unknown {
	return (value, index) => {
		record(id, index);
		return predicate(value, index);
	};
}

/**
 * `, entry 2: 8` hinter dem Ergebnis eines exists oder all, leer, wenn kein einzelner Eintrag es entschieden hat.
 */
function getDecidingEntryText(
	callId: number,
	result: unknown,
	entries: NonNullable<AssertDescription['entries']>,
	values: unknown[],
): string {
	const entry = entries.find(([entryCallId, decidingResult]) => entryCallId === callId && decidingResult === result);
	if (!entry) {
		return '';
	}
	const [, , valuesId, indexId] = entry;
	const index = values[indexId] as number;
	return `, entry ${index}: ${_shortValueToString((values[valuesId] as unknown[])[index - 1])}`;
}

/**
 * Bis zu dieser Länge beider Werte zusammen sieht man den Unterschied in der Zeile selbst.
 */
const maxInlineComparisonLength = 80;

/**
 * In einer Zeile steht höchstens die Bedingung selbst als equal.
 */
function getLineDifferences(comparisons: NonNullable<AssertDescription['comparisons']>, values: unknown[]): Difference[] {
	const comparison = comparisons.find(([callId]) => callId === -1);
	if (!comparison) {
		return [];
	}
	const [, firstId, secondId] = comparison;
	const first = values[firstId];
	const second = values[secondId];
	return valueToString(first, maxInlineComparisonLength).length + valueToString(second, maxInlineComparisonLength).length > maxInlineComparisonLength
		? getDifferences(first, second)
		: [];
}

function assertLineToString(line: (string | number)[], values: unknown[]): string {
	return line.map(part => typeof part === 'string'
		? part
		: assertValueToString(part, values)).join('');
}

/**
 * Bis zu dieser Breite stehen die Werte im Baum untereinander. Ein längerer Ausdruck rückt nur seinen
 * eigenen Wert weiter nach rechts.
 */
const maxAssertTreeColumn = 80;

/**
 * Die Bedingung und ihre Zwischenwerte, je Zeile `ausdruck  →  wert`, eingerückt nach Tiefe. Was unter
 * einem nicht ausgewerteten Ausdruck steht, fehlt. Direkt unter einem equal stehen seine Unterschiede.
 */
function getAssertTreeRows(
	tree: [text: string, depth: number][],
	comparisons: NonNullable<AssertDescription['comparisons']>,
	entries: NonNullable<AssertDescription['entries']>,
	values: unknown[],
): string[] {
	const rows: { text: string; valueText: string; differenceRows: string[]; }[] = [];
	let skippedDepth = Infinity;
	tree.forEach(([text, depth], index) => {
		if (depth > skippedDepth) {
			return;
		}
		const id = index - 1;
		skippedDepth = index && !(id in values)
			? depth
			: Infinity;
		const comparison = !index || values[id] === false
			? comparisons.find(([callId]) => callId === id)
			: undefined;
		rows.push({
			text: '  '.repeat(depth + 1) + text,
			valueText: index
				? assertValueToString(id, values) + getDecidingEntryText(id, values[id], entries, values)
				: 'false' + getDecidingEntryText(id, false, entries, values),
			differenceRows: comparison
				? getDifferenceRows(getDifferences(values[comparison[1]], values[comparison[2]]), depth + 2)
				: [],
		});
	});
	const width = Math.max(...rows.map(row => row.text.length).filter(length => length <= maxAssertTreeColumn), 0);
	return rows.flatMap(row => [`${row.text.padEnd(width)}  →  ${row.valueText}`, ...row.differenceRows]);
}

/**
 * and und or brechen früh ab, ein Teil der Bedingung kann also ohne Wert sein. Empty ist dagegen ein Wert.
 */
function assertValueToString(id: number, values: unknown[]): string {
	return id in values
		? _shortValueToString(values[id])
		: '<not evaluated>';
}

/**
 * Liefert den Bruch seit dem letzten Aufruf und setzt ihn zurück. Für die Test-Runtime.
 */
export function _takeAssertionViolation(): AssertionViolation | undefined {
	const violation = pendingAssertionViolation;
	pendingAssertionViolation = undefined;
	return violation;
}

//#endregion assert

//#region Laufzeitwerte als Text

/**
 * Höchstlänge eines Werts oder Quelltexts in der Meldung eines verletzten assert: Geprüft werden oft ganze Spielzustände.
 */
const maxViolationTextLength = 200;

export function _shortenViolationText(text: string): string {
	return text.length > maxViolationTextLength
		? text.slice(0, maxViolationTextLength) + '…'
		: text;
}

export function _shortValueToString(value: unknown): string {
	return _shortenViolationText(valueToString(value, maxViolationTextLength));
}

/**
 * Laufzeitwert in JUL-Schreibweise, einzeilig. Für Skalare genügt _typeToString, weil Literale in
 * JUL auch Typen sind. Kollektionen, Funktionen und Objekte wie Date würde _typeToString dagegen
 * als Typ lesen.
 * @param maxLength Ein längerer Text hört irgendwo dahinter auf, was fehlt, wird nicht gelesen. Bis maxLength stimmt
 * er mit dem ganzen Text überein.
 */
export function valueToString(value: unknown, maxLength: number = Infinity): string {
	if (typeof value === 'function') {
		return 'Function';
	}
	if (value instanceof Error) {
		return `Error(${valueToString(value.message, maxLength)})`;
	}
	if (value instanceof Date) {
		return value.toISOString();
	}
	if (value instanceof RegExp) {
		return `regex§${value.source.replaceAll('§', '§§')}§`;
	}
	if (value instanceof Blob) {
		return 'Blob';
	}
	if (value instanceof StreamClass) {
		return 'Stream';
	}
	if (value instanceof _Fraction) {
		return _fractionToString(value);
	}
	if (Array.isArray(value)) {
		return entriesToString(value, maxLength, valueToString);
	}
	if (typeof value === 'object'
		&& value !== null
		&& !(_julTypeSymbol in value)) {
		return entriesToString(getSortedKeys(value), maxLength, (key, remainingLength) =>
			`${key} = ${valueToString((value as { [key: string]: unknown; })[key], remainingLength)}`);
	}
	return _typeToString(value as RuntimeType);
}

/** Zu maxLength siehe valueToString. */
function entriesToString<T>(entries: T[], maxLength: number, entryToString: (entry: T, maxLength: number) => string): string {
	let text = '[';
	for (let index = 0; index < entries.length && text.length <= maxLength; index++) {
		text += (index ? ' ' : '') + entryToString(entries[index]!, maxLength - text.length);
	}
	return text + ']';
}

//#region Unterschiede zweier Werte

/**
 * Eine Stelle, an der sich zwei Werte unterscheiden. Ein Text ist undefined, wenn es die Stelle auf dieser Seite
 * nicht gibt (Empty ist dagegen ein Wert).
 */
interface Difference {
	path: string;
	firstText: string | undefined;
	secondText: string | undefined;
}

const maxDifferenceRows = 10;

function getDifferenceRows(differences: Difference[], indent: number): string[] {
	const indentText = '  '.repeat(indent);
	const shown = differences.slice(0, maxDifferenceRows);
	const width = Math.max(...shown.map(({ path }) => path.length + 1).filter(length => length <= maxAssertTreeColumn), 0);
	const rows = shown.map(({ path, firstText, secondText }) =>
		`${indentText}${path && `${path}:`.padEnd(width) + '  '}${firstText ?? '<missing>'}  ≠  ${secondText ?? '<missing>'}`);
	return differences.length > shown.length
		? [...rows, `${indentText}… and ${differences.length - shown.length} more`]
		: rows;
}

/**
 * Wo sich zwei Werte nach equal unterscheiden, mit Pfad in JUL-Schreibweise (`2/to`). Zwei Texte haben keinen
 * Pfad, bei ihnen zählt die Stelle im Text, wenn sie nicht ohnehin am Anfang liegt. Sonst leer, wenn schon die
 * Werte selbst verschiedener Art oder keine Kollektionen sind: Dann gibt es keine Stelle darin zu nennen.
 */
function getDifferences(first: unknown, second: unknown): Difference[] {
	const differences: Difference[] = [];
	addDifferences(first, second, '', differences);
	return differences.filter(({ path }) => path || getSkippedTextLength(first, second));
}

function addDifferences(first: any, second: any, path: string, differences: Difference[]): void {
	if (first === second) {
		return;
	}
	const pathPrefix = path && `${path}/`;
	if (Array.isArray(first) && Array.isArray(second)) {
		addListDifferences(first, second, pathPrefix, differences);
		return;
	}
	if (isDictionary(first) && isDictionary(second)) {
		const countBefore = differences.length;
		getSortedKeys({ ...first, ...second }).forEach(key => {
			addEntryDifferences(first, second, key, pathPrefix + fieldNameToString(key), differences);
		});
		// Zwei Objekte einer fremden Klasse können verschieden sein, ohne dass ein Feld es zeigt.
		if (differences.length === countBefore && !isEqual(first, second)) {
			differences.push({ path: path, firstText: classNameOrValueToString(first), secondText: classNameOrValueToString(second) });
		}
		return;
	}
	if (!isEqual(first, second)) {
		const [firstText, secondText] = differingValuesToString(first, second);
		differences.push({ path: path, firstText: firstText, secondText: secondText });
	}
}

/** Von einem Objekt einer fremden Klasse der Klassenname, seine Felder sagen über den Unterschied nichts. */
function classNameOrValueToString(value: object): string {
	return isPlainObject(value)
		? _shortValueToString(value)
		: value.constructor.name;
}

/**
 * Bei verschiedener Länge zählen gleiche Einträge am Anfang und am Ende nicht mit, sonst wichen nach einem
 * eingefügten Eintrag alle folgenden ab. Der Rest dazwischen wird der Reihe nach verglichen.
 */
function addListDifferences(first: unknown[], second: unknown[], pathPrefix: string, differences: Difference[]): void {
	const minLength = Math.min(first.length, second.length);
	let start = 0;
	let equalEndCount = 0;
	if (first.length !== second.length) {
		differences.push({ path: `${pathPrefix}<length>`, firstText: String(first.length), secondText: String(second.length) });
		while (start < minLength
			&& isEqual(first[start], second[start])) {
			start++;
		}
		while (equalEndCount < minLength - start
			&& isEqual(first[first.length - 1 - equalEndCount], second[second.length - 1 - equalEndCount])) {
			equalEndCount++;
		}
	}
	const firstEntries = first.slice(0, first.length - equalEndCount);
	const secondEntries = second.slice(0, second.length - equalEndCount);
	for (let index = start; index < Math.max(firstEntries.length, secondEntries.length); index++) {
		addEntryDifferences(firstEntries, secondEntries, index, `${pathPrefix}${index + 1}`, differences);
	}
}

function addEntryDifferences(first: any, second: any, key: string | number, path: string, differences: Difference[]): void {
	const isInFirst = Object.hasOwn(first, key);
	const isInSecond = Object.hasOwn(second, key);
	if (isInFirst && isInSecond) {
		addDifferences(first[key], second[key], path, differences);
		return;
	}
	differences.push({
		path: path,
		firstText: isInFirst ? _shortValueToString(first[key]) : undefined,
		secondText: isInSecond ? _shortValueToString(second[key]) : undefined,
	});
}

/**
 * So viele Zeichen vor der ersten Abweichung zeigt ein langer Text noch.
 */
export const _differenceContextLength = 20;

/**
 * Zwei lange Texte beginnen kurz vor der ersten Abweichung, sonst müsste man sie suchen, oder sie läge hinter der
 * Kürzung.
 */
function differingValuesToString(first: unknown, second: unknown): [string, string] {
	const skippedLength = getSkippedTextLength(first, second);
	const toText = (value: unknown): string => _shortValueToString(skippedLength
		? '…' + (value as string).slice(skippedLength)
		: value);
	return [toText(first), toText(second)];
}

/**
 * Wie viele Zeichen am Anfang zweier verschiedener Texte wegfallen, weil sie gleich sind. 0 bei anderen Werten und
 * bei Texten, die zusammen kurz sind.
 */
function getSkippedTextLength(first: unknown, second: unknown): number {
	if (typeof first !== 'string' || typeof second !== 'string'
		|| first.length + second.length <= maxInlineComparisonLength) {
		return 0;
	}
	let differenceIndex = 0;
	while (differenceIndex < first.length && first[differenceIndex] === second[differenceIndex]) {
		differenceIndex++;
	}
	return Math.max(differenceIndex - _differenceContextLength, 0);
}

function fieldNameToString(name: string): string {
	return /^[\p{L}_][\p{L}\p{N}_$]*$/u.test(name)
		? name
		: valueToString(name);
}

//#endregion Unterschiede zweier Werte

//#region Typen und Skalare als Text

/** Auch für die Meldungen in test-runtime.ts */
export function _typeToString(type: RuntimeType): string {
	switch (typeof type) {
		case 'bigint':
		case 'boolean':
			return type.toString();
		case 'function':
			return 'CustomType: ' + type;
		case 'number':
			// Kleine Integer und Float sind beide number. Ganzzahlig gilt sie wie zur Laufzeit als
			// Integer (docs/integer-darstellung.md), nur ein gebrochener Wert ist sicher ein Float.
			return Number.isInteger(type)
				? type.toString()
				: type.toString() + 'f';
		case 'object': {
			if (type === null) {
				// TODO throw error?
				return '[]';
			}
			if (Array.isArray(type)) {
				return arrayTypeToString(type);
			}
			if (_julTypeSymbol in type) {
				switch (type[_julTypeSymbol]) {
					case 'and':
						return `And${arrayTypeToString(type.ChoiceTypes, 'round')}`;
					case 'any':
						return 'Any';
					case 'blob':
						return 'Blob';
					case 'boolean':
						return 'Boolean';
					case 'date':
						return 'Date';
					case 'dictionary':
						return `Dictionary(${_typeToString(type.ElementType)})`;
					case 'dictionaryLiteral':
						return dictionaryTypeToString(type.Fields, ': ');
					case 'optionalField':
						return _typeToString(type.Type);
					case 'empty':
						return 'Empty';
					case 'error':
						return 'Error';
					case 'regex':
						return 'Regex';
					case 'fraction':
						return 'Fraction';
					case 'decimal':
						return 'Decimal';
					case 'float':
						return 'Float';
					case 'function':
						return 'Function';
					case 'bound':
						return `${type.Relation === 'greater' ? 'Greater' : 'Less'}${type.Family === 'integer' ? 'Integer' : 'Float'}(${_typeToString(type.Value)})`;
					case 'integer':
						return 'Integer';
					case 'list':
						return `List(${_typeToString(type.ElementType)})`;
					case 'not':
						return `Not(${_typeToString(type.SourceType)})`;
					case 'or':
						return `Or${arrayTypeToString(type.ChoiceTypes, 'round')}`;
					case 'stream':
						return 'Stream';
					case 'text':
						return 'Text';
					case 'tuple':
						return arrayTypeToString(type.ElementTypes);
					case 'type':
						return 'Type';
					case 'typeOf':
						return `TypeOf(${valueToString(type.value)})`;
					// Die Schlüssel ausgeschrieben wären bei card-data.json zehntausende.
					case 'keyOf':
						return 'KeyOf(…)';
					case 'lazy':
						// Der Name statt des Typs: ausgeschrieben endete die Rekursion nicht.
						return type.name;
					default: {
						const assertNever: never = type;
						throw new Error(`Unexpected BuiltInType ${(assertNever as BuiltInType)[_julTypeSymbol]}`);
					}
				}
			}
			if (type instanceof _Fraction) {
				return _fractionToString(type);
			}
			// Dictionary
			return dictionaryTypeToString(type, ' = ');
		}
		case 'string':
			return `§${type.replaceAll('§', '§§')}§`;
		case 'undefined':
			return '[]';
		default: {
			const assertNever: never = type;
			throw new Error(`Unexpected type ${typeof assertNever}`);
		}
	}
}

/**
 * @param kind Daten werden eckig geschrieben, die Argumentliste eines Typaufrufs
 * wie Or/And rund.
 */
function arrayTypeToString(array: RuntimeType[], kind: 'round' | 'square' = 'square'): string {
	const elements = array.map(_typeToString).join(' ');
	return kind === 'round'
		? `(${elements})`
		: `[${elements}]`;
}

function dictionaryTypeToString(dictionary: RuntimeDictionary, nameSeparator: string): string {
	const fields = Object.entries(dictionary).map(([key, element]) =>
		`${key}${_isOptionalFieldType(element) ? '?' : ''}${nameSeparator}${_typeToString(element)}`);
	return `[${fields.join(' ')}]`;
}

//#endregion Typen und Skalare als Text

//#endregion Laufzeitwerte als Text

/**
 * Mit type check. Liefert die zugewiesenen Werte, oder undefined, wenn die Argumente nicht passen.
 */
function tryAssignArgs(params: Params, args: readonly any[] | undefined): any[] | undefined {
	const assignedValues: any[] = [];
	const { type: paramsType, head, singleNames, rest } = params;
	if (head !== undefined) {
		return isHeadOfTypes(args, head)
			? assignedValues
			: undefined;
	}
	if (paramsType !== undefined) {
		return _isOfType(args, paramsType)
			? assignedValues
			: undefined;
	}
	const singleCount = singleNames
		? singleNames.length
		: 0;
	for (let index = 0; index < singleCount; index++) {
		const arg = args?.[index];
		if (!isOfParamType(arg, singleNames![index]!, assignedValues)) {
			return undefined;
		}
		assignedValues.push(arg);
	}
	if (rest) {
		// Eine leere Liste gibt es in JUL nicht, ohne weitere Argumente ist der Rest Empty.
		const remainingArgs = args && args.length > singleCount
			? args.slice(singleCount)
			: undefined;
		if (!isOfParamType(remainingArgs, rest, assignedValues)) {
			return undefined;
		}
		if (remainingArgs) {
			assignedValues.push(...remainingArgs);
		}
	}
	return assignedValues;
}

// TODO toString

/**
 * Klein, damit V8 den Aufruf einbaut: Meist sind beide Werte dasselbe Objekt oder keine Objekte, und equal steht oft im
 * Callback einer Listenfunktion.
 */
function isEqual(value1: unknown, value2: unknown): boolean {
	return value1 === value2
		|| (typeof value1 === 'object'
			&& typeof value2 === 'object'
			&& areObjectsEqual(value1, value2));
}

/** null gehört nicht zu den Werten von JUL, kann aber aus fremdem Code kommen. */
function areObjectsEqual(value1: any, value2: any): boolean {
	if (value1 === null || value2 === null) {
		return false;
	}
	if (value1 instanceof StreamClass || value2 instanceof StreamClass) {
		return false;
	}
	if (value1 instanceof RegExp || value2 instanceof RegExp) {
		return value1 instanceof RegExp
			&& value2 instanceof RegExp
			&& value1.source === value2.source
			&& value1.flags === value2.flags;
	}
	if (Array.isArray(value1) || Array.isArray(value2)) {
		if (!Array.isArray(value1)
			|| !Array.isArray(value2)
			|| value1.length !== value2.length) {
			return false;
		}
		for (let index = 0; index < value1.length; index++) {
			if (!isEqual(value1[index], value2[index])) {
				return false;
			}
		}
		return true;
	}
	const keys1 = Object.keys(value1);
	const length = keys1.length;
	if (length !== Object.keys(value2).length) {
		return false;
	}
	for (let index = 0; index < length; index++) {
		const key = keys1[index]!;
		const fieldValue2 = value2[key];
		// Fehlender Schlüssel ergibt ebenfalls undefined, deshalb nur dann gesondert prüfen
		if (fieldValue2 === undefined && !(key in value2)) {
			return false;
		}
		if (!isEqual(value1[key], fieldValue2)) {
			return false;
		}
	}
	// Erst hier: Ein heißer Pfad, und meist unterscheidet sich schon ein Feld.
	return Object.getPrototypeOf(value1) === Object.prototype && Object.getPrototypeOf(value2) === Object.prototype
		|| haveEqualClassContent(value1, value2);
}

/**
 * Für zwei Objekte mit gleichen Feldern, was die Felder nicht zeigen: Ein Bruch ist gekürzt, gleiche Zahlen haben also
 * gleiche Felder, ein Record mit denselben Feldern ist aber kein Bruch. Date und Error haben keine Felder.
 * Jede andere Klasse (Blob, Map, ein DOM-Element, eine Klasse aus TypeScript) kann Inhalt haben, den die Felder nicht
 * zeigen. Ihre Objekte sind deshalb nur sich selbst gleich.
 */
function haveEqualClassContent(value1: object, value2: object): boolean {
	if (value1 instanceof Date || value2 instanceof Date) {
		return value1 instanceof Date
			&& value2 instanceof Date
			&& value1.getTime() === value2.getTime();
	}
	if (value1 instanceof Error || value2 instanceof Error) {
		return value1 instanceof Error
			&& value2 instanceof Error
			&& value1.message === value2.message;
	}
	return (value1 instanceof _Fraction && value2 instanceof _Fraction)
		|| (isPlainObject(value1) && isPlainObject(value2));
}

/**
 * Ein Objekt ohne Klasse. Object.prototype gibt es je Fenster (iframe) einmal, erkennbar ist es daran, dass es selbst
 * keinen Prototyp hat.
 */
export function isPlainObject(value: object): boolean {
	const prototype = Object.getPrototypeOf(value);
	return prototype === null
		|| Object.getPrototypeOf(prototype) === null;
}

//#region Types

type Primitive =
	| undefined
	| boolean
	| number
	| bigint
	| string
	;

export interface RuntimeDictionary { [key: string]: RuntimeType; }

type Collection =
	| RuntimeType[]
	| RuntimeDictionary
	;

export type RuntimeType =
	| Primitive
	| Collection
	| BuiltInType
	| CustomType
	;

/** Unter diesem Schlüssel sucht console.log in Node die Darstellung eines Objekts, auch verschachtelt. */
const nodeInspectSymbol = /*#__PURE__*/ Symbol.for('nodejs.util.inspect.custom');

/**
 * Ein Bruch, immer gekürzt: Zähler und Nenner teilerfremd, Nenner größer als 1, Vorzeichen im Zähler. Darauf beruhen
 * equal und der Typ Decimal. Erzeugt wird er nur von normalizeRational und aus einem Literal, das der Parser
 * gekürzt hat. Eine eigene Klasse, damit ein Record mit denselben Feldern keiner ist.
 */
export class _Fraction {
	constructor(
		readonly numerator: RuntimeInteger,
		readonly denominator: RuntimeInteger,
	) { }

	/** Für die Interpolation in einem Text. */
	toString(): string {
		return _fractionToString(this);
	}

	[nodeInspectSymbol](): string {
		return _fractionToString(this);
	}
}

/**
 * Ein Integer-Wert, kanonisch dargestellt: number im sicheren Bereich (|v| ≤ 2^53 - 1), sonst bigint.
 * Derselbe Wert hat so immer dieselbe Darstellung, === und isEqual bleiben korrekt.
 * Siehe docs/integer-darstellung.md.
 */
export type RuntimeInteger = number | bigint;

type RuntimeRational = RuntimeInteger | _Fraction;

//#region kanonische Integer

const maxSafeInteger = Number.MAX_SAFE_INTEGER;
// Als Literal statt BigInt(Number.MAX_SAFE_INTEGER): Ein Aufruf auf oberster Ebene bliebe beim
// Tree-Shaking stehen.
const maxSafeBigInt = 9007199254740991n;

/**
 * Ist value ein Integer in kanonischer Darstellung? Ein bigint im sicheren Bereich (aus JavaScript) ist keiner:
 * === und equal hielten 1n und 1 für verschieden.
 */
export function _isInteger(value: unknown): value is RuntimeInteger {
	return Number.isSafeInteger(value)
		|| (typeof value === 'bigint'
			&& (value > maxSafeBigInt || value < -maxSafeBigInt));
}

/** Stellt die kanonische Darstellung her: bigint im sicheren Bereich wird number. */
export function _toCanonicalInteger(value: RuntimeInteger): RuntimeInteger {
	return typeof value === 'bigint'
		&& value <= maxSafeBigInt
		&& value >= -maxSafeBigInt
		? Number(value)
		: value;
}

/** Für exakte Rechnungen jenseits des sicheren Bereichs und für Brüche */
export function _toBigInt(value: RuntimeInteger): bigint {
	return typeof value === 'bigint'
		? value
		: BigInt(value);
}

/**
 * Die Prüfung nach der Rechnung ist für + - * exakt: Liegt das echte Ergebnis außerhalb des sicheren Bereichs,
 * liegt auch das gerundete außerhalb.
 */
export function _addInteger(first: RuntimeInteger, second: RuntimeInteger): RuntimeInteger {
	if (typeof first === 'number' && typeof second === 'number') {
		const result = first + second;
		if (result <= maxSafeInteger && result >= -maxSafeInteger) {
			return result;
		}
	}
	return _toCanonicalInteger(_toBigInt(first) + _toBigInt(second));
}

export function _subtractInteger(minuend: RuntimeInteger, subtrahend: RuntimeInteger): RuntimeInteger {
	if (typeof minuend === 'number' && typeof subtrahend === 'number') {
		const result = minuend - subtrahend;
		if (result <= maxSafeInteger && result >= -maxSafeInteger) {
			return result;
		}
	}
	return _toCanonicalInteger(_toBigInt(minuend) - _toBigInt(subtrahend));
}

export function _multiplyInteger(first: RuntimeInteger, second: RuntimeInteger): RuntimeInteger {
	if (typeof first === 'number' && typeof second === 'number') {
		const result = first * second;
		if (result <= maxSafeInteger && result >= -maxSafeInteger) {
			// -0 (etwa -1 * 0) wäre !== 0 nicht, aber Object.is und Texte unterscheiden es
			return result === 0 ? 0 : result;
		}
	}
	return _toCanonicalInteger(_toBigInt(first) * _toBigInt(second));
}

/** Ganzzahliger Rest mit dem Vorzeichen des Dividenden, wie % auf bigint */
function moduloInteger(dividend: RuntimeInteger, divisor: RuntimeInteger): RuntimeInteger {
	if (typeof dividend === 'number' && typeof divisor === 'number') {
		const result = dividend % divisor;
		return result === 0 ? 0 : result;
	}
	return _toCanonicalInteger(_toBigInt(dividend) % _toBigInt(divisor));
}

//#endregion kanonische Integer

//#region endliche Floats

/**
 * Das Ergebnis einer Float-Rechnung, die überlaufen kann. Ein Float ist immer endlich. Bei + - * genügt die Prüfung
 * am Ende einer Kette: Aus einem nicht endlichen Zwischenergebnis wird mit endlichen Zahlen nie wieder ein endliches.
 */
export function _checkFloat(result: number): number | Error {
	return Number.isFinite(result)
		? result
		: new Error('Float overflow.');
}

/** Der Float, der dem Bruch am nächsten liegt, in der Mitte zwischen zweien der gerade. Unendlich, wenn der Betrag zu groß ist. */
function divideToFloat(numerator: RuntimeInteger, denominator: RuntimeInteger): number {
	if (typeof numerator === 'number' && typeof denominator === 'number') {
		// Beide sind exakte Floats, gerundet wird nur der Quotient.
		return numerator / denominator;
	}
	const bigNumerator = _toBigInt(numerator);
	const bigDenominator = _toBigInt(denominator);
	// Mit einer Zweierpotenz so skalieren, dass der ganzzahlige Quotient mindestens 60 Bit hat, mehr als ein Float auflöst.
	// Die kleinsten Floats haben weniger Bits, der letzte Schritt ist 2^-1074: Zwei Bit dahinter genügen zum Runden. Mehr
	// verschoben rundete erst Number und dann noch einmal die Multiplikation.
	const shift = Math.min(64 + getHexBitLength(bigDenominator) - getHexBitLength(bigNumerator), 1076);
	const scaledNumerator = shift >= 0 ? bigNumerator << BigInt(shift) : bigNumerator;
	const scaledDenominator = shift >= 0 ? bigDenominator : bigDenominator << BigInt(-shift);
	const quotient = scaledNumerator / scaledDenominator;
	// Vom Rest zählt nur, ob es einen gibt. Das steht im niedrigsten Bit des Betrags.
	const hasRemainder = scaledNumerator % scaledDenominator !== 0n;
	const roundable = !hasRemainder || quotient % 2n !== 0n
		? quotient
		: quotient + (bigNumerator < 0n ? -1n : 1n);
	// Zurück in zwei Schritten, weil 2^-1076 selbst 0 ist. Der erste bleibt exakt.
	const firstShift = Math.min(shift, 1000);
	return Number(roundable) * 2 ** -firstShift * 2 ** -(shift - firstShift);
}

/** Die Bitlänge des Betrags, aufgerundet auf ein Vielfaches von 4. */
function getHexBitLength(value: bigint): number {
	return (value < 0n ? -value : value).toString(16).length * 4;
}

//#endregion endliche Floats

//#region TypeScript-Grenze

/**
 * Wie ein Wert an der Grenze zu TypeScript umgewandelt wird. Der Compiler erzeugt die Beschreibung aus dem Typ der
 * importierten TS-Funktion (getTsConversionSpec im Emitter). TS-Code mit `bigint` in der Signatur bekommt bigint, Jul
 * bekommt kanonische Integer zurück. null: unverändert.
 * - 'i': Integer
 * - ['l', s]: Liste, ['t', [s...]]: Tupel, ['m', s]: Dictionary
 * - ['d', {feld: s}]: Record (nur Felder mit Umwandlung)
 * - ['f', [s...], rest, rückgabe]: Funktion (Callbacks werden in Gegenrichtung umgewandelt)
 * - ['u', [s...]]: Union, gewählt nach der Form des Werts
 */
export type TsConversionSpec =
	| 'i'
	| readonly ['l', TsConversionSpec]
	| readonly ['t', readonly (TsConversionSpec | null)[]]
	| readonly ['m', TsConversionSpec]
	| readonly ['d', { readonly [field: string]: TsConversionSpec; }]
	| readonly ['f', readonly (TsConversionSpec | null)[], TsConversionSpec | null, TsConversionSpec | null]
	| readonly ['u', readonly TsConversionSpec[]]
	;

function matchesTsSpec(value: unknown, spec: TsConversionSpec): boolean {
	if (spec === 'i') {
		// Aus TypeScript kommt auch ein kleiner Integer als bigint, kanonisch wird er erst durch die Umwandlung.
		return typeof value === 'bigint'
			|| Number.isSafeInteger(value);
	}
	switch (spec[0]) {
		case 'l':
		case 't':
			return Array.isArray(value);
		case 'm':
		case 'd':
			return isDictionary(value);
		case 'f':
			return typeof value === 'function';
		case 'u':
			return spec[1].some(choice => matchesTsSpec(value, choice));
	}
}

/** toTs: Jul-Wert für TS (Integer werden bigint), sonst TS-Wert für Jul (Integer werden kanonisch) */
function convertAtTsBoundary(value: any, spec: TsConversionSpec | null | undefined, toTs: boolean): any {
	if (!spec) {
		return value;
	}
	if (spec === 'i') {
		if (toTs) {
			return typeof value === 'number' && Number.isInteger(value)
				? BigInt(value)
				: value;
		}
		return typeof value === 'bigint'
			? _toCanonicalInteger(value)
			: value;
	}
	switch (spec[0]) {
		case 'l':
			return Array.isArray(value)
				? value.map(element => convertAtTsBoundary(element, spec[1], toTs))
				: value;
		case 't':
			return Array.isArray(value)
				? value.map((element, index) => convertAtTsBoundary(element, spec[1][index], toTs))
				: value;
		case 'm': {
			if (!isDictionary(value)) {
				return value;
			}
			const converted: { [field: string]: unknown; } = {};
			for (const field in value) {
				setOwnField(converted, field, convertAtTsBoundary(value[field], spec[1], toTs));
			}
			return converted;
		}
		case 'd': {
			if (!isDictionary(value)) {
				return value;
			}
			const converted: { [field: string]: unknown; } = { ...value };
			for (const field in spec[1]) {
				if (field in converted) {
					converted[field] = convertAtTsBoundary(converted[field], spec[1][field], toTs);
				}
			}
			return converted;
		}
		case 'f': {
			if (typeof value !== 'function') {
				return value;
			}
			const [, paramSpecs, restSpec, returnSpec] = spec;
			// Eine TS-Funktion für Jul bekommt ihre Argumente für TS umgewandelt und liefert für Jul. Ein Jul-Callback
			// für TS (toTs) umgekehrt.
			return (...args: any[]) => convertAtTsBoundary(
				value(...args.map((arg, index) => convertAtTsBoundary(arg, index < paramSpecs.length ? paramSpecs[index] : restSpec, !toTs))),
				returnSpec,
				toTs);
		}
		case 'u': {
			const choice = spec[1].find(candidate => matchesTsSpec(value, candidate));
			return convertAtTsBoundary(value, choice, toTs);
		}
	}
}

/** Ein aus TypeScript importierter Wert, für Jul umgewandelt (siehe TsConversionSpec) */
export function _fromTs(value: any, spec: TsConversionSpec): any {
	return convertAtTsBoundary(value, spec, false);
}

//#endregion TypeScript-Grenze

type CustomType = (value: any) => boolean;

//#region BuiltInType

export type BuiltInType =
	| AnyType
	| EmptyType
	| BooleanType
	| IntegerType
	| FloatType
	| BoundType
	| TextType
	| DateType
	| BlobType
	| ErrorType
	| RegexType
	| FractionType
	| DecimalType
	| ListType
	| TupleType
	| DictionaryType
	| DictionaryLiteralType
	| OptionalFieldType
	| StreamType
	| FunctionType
	| TypeType
	| IntersectionType
	| UnionType
	| ComplementType
	| TypeOfType
	| KeyOfType
	| LazyType
	;


/**
 * Wird vom emitter benutzt
 */
export const _julTypeSymbol = /*#__PURE__*/ Symbol.for('julType');

interface AnyType {
	readonly [_julTypeSymbol]: 'any';
}

interface EmptyType {
	readonly [_julTypeSymbol]: 'empty';
}

interface BooleanType {
	readonly [_julTypeSymbol]: 'boolean';
}

interface IntegerType {
	readonly [_julTypeSymbol]: 'integer';
}

interface FloatType {
	readonly [_julTypeSymbol]: 'float';
}

interface BoundType {
	readonly [_julTypeSymbol]: 'bound';
	readonly Relation: 'greater' | 'less';
	readonly Family: 'integer' | 'float';
	readonly Value: bigint | number;
}

interface TextType {
	readonly [_julTypeSymbol]: 'text';
}

interface DateType {
	readonly [_julTypeSymbol]: 'date';
}

interface BlobType {
	readonly [_julTypeSymbol]: 'blob';
}

interface ErrorType {
	readonly [_julTypeSymbol]: 'error';
}

interface RegexType {
	readonly [_julTypeSymbol]: 'regex';
}

interface FractionType {
	readonly [_julTypeSymbol]: 'fraction';
}

interface DecimalType {
	readonly [_julTypeSymbol]: 'decimal';
}

interface ListType {
	readonly [_julTypeSymbol]: 'list';
	readonly ElementType: RuntimeType;
}

interface TupleType {
	readonly [_julTypeSymbol]: 'tuple';
	readonly ElementTypes: RuntimeType[];
}

interface DictionaryType {
	readonly [_julTypeSymbol]: 'dictionary';
	readonly ElementType: RuntimeType;
}

interface DictionaryLiteralType {
	readonly [_julTypeSymbol]: 'dictionaryLiteral';
	readonly Fields: RuntimeDictionary;
}

/**
 * Der Typ eines Felds, das im Wert fehlen darf (`b?: X`). Kommt nur als Wert in Fields vor.
 */
interface OptionalFieldType {
	readonly [_julTypeSymbol]: 'optionalField';
	readonly Type: RuntimeType;
}

/**
 * Wird vom emitter benutzt
 */
export const _optionalField = (Type: RuntimeType): OptionalFieldType => ({ [_julTypeSymbol]: 'optionalField', Type });

interface StreamType {
	readonly [_julTypeSymbol]: 'stream';
}

const _StreamType: StreamType = { [_julTypeSymbol]: 'stream' };

interface FunctionType {
	readonly [_julTypeSymbol]: 'function';
}

/**
 * Wird vom emitter benutzt
 */
export const _Function: FunctionType = { [_julTypeSymbol]: 'function' };

interface TypeType {
	readonly [_julTypeSymbol]: 'type';
}

interface IntersectionType {
	readonly [_julTypeSymbol]: 'and';
	readonly ChoiceTypes: RuntimeType[];
}

interface UnionType {
	readonly [_julTypeSymbol]: 'or';
	readonly ChoiceTypes: RuntimeType[];
}

interface ComplementType {
	readonly [_julTypeSymbol]: 'not';
	readonly SourceType: RuntimeType;
}


interface TypeOfType {
	readonly [_julTypeSymbol]: 'typeOf';
	readonly value: RuntimeType;
}

/**
 * Die Texte, die in dictionary als Schlüssel vorhanden sind, auch mit leerem Wert (KeyOf).
 */
interface KeyOfType {
	readonly [_julTypeSymbol]: 'keyOf';
	readonly dictionary: unknown;
}

/**
 * Die Selbstreferenz eines rekursiven Typs (`Node = [children: List(Node)]`). Sie wird erst beim
 * Prüfen aufgelöst, beim Bauen der Definition ist die Konstante noch nicht fertig.
 *
 * Wer Laufzeittypen verarbeitet, muss je nach Art unterschiedlich mit diesem Knoten umgehen:
 * - Ein Durchlauf, der der Struktur des Typs folgt (_typeToString, Typgleichheit, Serialisierung),
 *   hält hier an und ruft getType nie auf: bei einem rekursiven Typ endete er sonst nicht.
 * - Ein Durchlauf, der einem Wert folgt (_isOfType), darf auflösen: er geht nur so tief wie der
 *   endliche Wert. Das setzt voraus, dass jeder Zyklus durch eine Datenebene läuft, die Wert
 *   verbraucht - der Checker erzwingt das mit JUL5170. `A = Or([] A)` liefe hier endlos.
 * - Wer eine Ebene in einen Typ hineinschaut (ElementAt, LengthOf), löst vorher auf, sonst fällt
 *   der Knoten still in den default-Zweig.
 * Fallunterscheidungen mit never-Prüfung erzwingen einen Fall für lazy, solche mit default-Zweig
 * oder einer Prüfung wie `_julTypeSymbol in type` nicht.
 */
interface LazyType {
	readonly [_julTypeSymbol]: 'lazy';
	readonly name: string;
	readonly getType: () => RuntimeType;
}

/**
 * Wird vom emitter benutzt
 */
export function _lazyType(name: string, getType: () => RuntimeType): LazyType {
	// Einmal gebaut, dann gemerkt: sonst baute bei Tree(T) jede Prüfung auf jeder Ebene den Typ neu.
	let type: RuntimeType | undefined;
	let resolved = false;
	return {
		[_julTypeSymbol]: 'lazy',
		name: name,
		getType: () => {
			if (!resolved) {
				type = getType();
				resolved = true;
			}
			return type;
		},
	};
}

//#endregion BuiltInType

function optionalType(...types: RuntimeType[]): UnionType {
	return Or(undefined, ...types);
}

//#endregion Types

//#region JSON

//#region parse

type ParserResult<T> = {
	parsed: T,
	endIndex: number;
} | Error;

export type JsonValue =
	| undefined
	| boolean
	| RuntimeRational
	| string
	| JsonValue[]
	| { [key: string]: JsonValue; }
	;

export function _parseJson(json: string): JsonValue | Error {
	const result = parseJsonValue(json, 0);
	if (result instanceof Error) {
		return result;
	}
	const endIndex = parseJsonWhiteSpace(json, result.endIndex);
	if (endIndex < json.length) {
		return createJsonError(json, endIndex, `Unexpected extra character ${getJsonCharacter(json, endIndex)}`, ' after parsed value');
	}
	return result.parsed;
}

/** Eine Position zählt Zeichen, keine UTF-16-Einheiten, damit der Text des Fehlers für jedes Ziel gleich ist. */
function createJsonError(json: string, index: number, problem: string, context = ''): Error {
	const position = Array.from(json.substring(0, index)).length;
	return new Error(`Invalid JSON. ${problem} at position ${position}${context}.`);
}

function createJsonCharacterError(json: string, index: number, context?: string): Error {
	return createJsonError(json, index, `Unexpected character ${getJsonCharacter(json, index)}`, context);
}

function getJsonCharacter(json: string, index: number): string {
	return String.fromCodePoint(json.codePointAt(index)!);
}

/** So weit reicht der Exponent einer Dezimalzahl in Daten, in beide Richtungen. Ohne Grenze füllt eine kurze Zahl den ganzen Speicher. */
const maxDecimalExponent = 10_000;

/** Der exakte Wert von integer.fraction * 10^exponent. undefined: Der Exponent ist zu groß. */
export function _createDecimal(isNegative: boolean, integer: string, fraction: string, exponent: string): RuntimeRational | undefined {
	const writtenExponent = Number(exponent);
	if (Math.abs(writtenExponent) > maxDecimalExponent) {
		return undefined;
	}
	const magnitude = BigInt(integer + fraction);
	const digits = isNegative
		? -magnitude
		: magnitude;
	const decimalExponent = writtenExponent - fraction.length;
	return decimalExponent < 0
		? normalizeRational(digits, 10n ** BigInt(-decimalExponent))
		: _toCanonicalInteger(digits * 10n ** BigInt(decimalExponent));
}

function parseJsonValue(json: string, startIndex: number): ParserResult<JsonValue> {
	let index = parseJsonWhiteSpace(json, startIndex);
	const character = json[index];
	switch (character) {
		case 'n':
			return parseJsonToken(json, index, 'null', undefined);
		case 't':
			return parseJsonToken(json, index, 'true', true);
		case 'f':
			return parseJsonToken(json, index, 'false', false);
		case '-':
		case '0':
		case '1':
		case '2':
		case '3':
		case '4':
		case '5':
		case '6':
		case '7':
		case '8':
		case '9': {
			const isNegative = character === '-';
			const numberRegex = /(?<integer>0|[1-9][0-9]*)(\.(?<fraction>[0-9]+))?([eE](?<exponent>[-+]?[0-9]+))?/y;
			numberRegex.lastIndex = isNegative
				? index + 1
				: index;
			const match = numberRegex.exec(json);
			if (!match) {
				return createJsonError(json, index, 'Failed to parse number');
			}
			const { integer, fraction = '', exponent = '0' } = match.groups!;
			const numberValue = _createDecimal(isNegative, integer!, fraction, exponent);
			if (numberValue === undefined) {
				return createJsonError(json, index, 'Exponent out of range');
			}
			return {
				parsed: numberValue,
				endIndex: numberRegex.lastIndex,
			};
		}
		case '"':
			return parseJsonString(json, index + 1);
		case '[': {
			index++;
			let array: any[] | undefined = undefined;
			index = parseJsonWhiteSpace(json, index);
			if (json[index] === ']') {
				return {
					parsed: array,
					endIndex: index + 1,
				};
			}
			let isSeparator = false;
			while (index < json.length) {
				if (isSeparator) {
					index = parseJsonWhiteSpace(json, index);
					if (index === json.length) {
						break;
					}
					const arrayCharacter = json[index];
					switch (arrayCharacter) {
						case ',':
							isSeparator = false;
							index++;
							break;
						case ']':
							return {
								parsed: array,
								endIndex: index + 1,
							};
						default:
							return createJsonCharacterError(json, index, ' while parsing array');
					}
				}
				else {
					const elementResult = parseJsonValue(json, index);
					if (elementResult instanceof Error) {
						return elementResult;
					}
					if (!array) {
						array = [];
					}
					array.push(elementResult.parsed);
					isSeparator = true;
					index = elementResult.endIndex;
				}
			}
			return new Error('Invalid JSON. Array not terminated.');
		}
		case '{': {
			index++;
			let object: { [key: string]: any; } | undefined = undefined;
			index = parseJsonWhiteSpace(json, index);
			if (json[index] === '}') {
				return {
					parsed: object,
					endIndex: index + 1,
				};
			}
			let isSeparator = false;
			while (index < json.length) {
				index = parseJsonWhiteSpace(json, index);
				if (index === json.length) {
					break;
				}
				const objectCharacter = json[index];
				if (isSeparator) {
					switch (objectCharacter) {
						case ',':
							isSeparator = false;
							index++;
							break;
						case '}':
							return {
								parsed: object,
								endIndex: index + 1,
							};
						default:
							return createJsonCharacterError(json, index, ' while parsing object');
					}
				}
				else {
					if (objectCharacter !== '"') {
						return createJsonCharacterError(json, index, ' while parsing object key');
					}
					const keyResult = parseJsonString(json, index + 1);
					if (keyResult instanceof Error) {
						return keyResult;
					}
					const colonIndex = parseJsonWhiteSpace(json, keyResult.endIndex);
					if (colonIndex === json.length) {
						break;
					}
					if (json[colonIndex] !== ':') {
						return createJsonCharacterError(json, colonIndex, ' while parsing colon');
					}
					const valueResult = parseJsonValue(json, colonIndex + 1);
					if (valueResult instanceof Error) {
						return valueResult;
					}
					if (!object) {
						object = {};
					}
					const key = keyResult.parsed;
					setOwnField(object, key, valueResult.parsed);
					isSeparator = true;
					index = valueResult.endIndex;
				}
			}
			return new Error('Invalid JSON. Object not terminated.');
		}
		default:
			return character === undefined
				? new Error('Invalid JSON. Unexpected end.')
				: createJsonCharacterError(json, index);
	}
}

function parseJsonWhiteSpace(json: string, startIndex: number): number {
	const whiteSpaceRegex = /[ \n\r\t]*/y;
	whiteSpaceRegex.lastIndex = startIndex;
	whiteSpaceRegex.exec(json);
	return whiteSpaceRegex.lastIndex;
}

function parseJsonToken(json: string, startIndex: number, token: string, value: any): ParserResult<any> {
	const endIndex = startIndex + token.length;
	if (json.substring(startIndex, endIndex) !== token) {
		return createJsonError(json, startIndex, `Failed to parse value ${token}`);
	}
	return {
		parsed: value,
		endIndex: endIndex,
	};
}

/**
 * startIndex fängt hinter dem ersten " an
 */
function parseJsonString(json: string, startIndex: number): ParserResult<string> {
	let stringValue = '';
	// Abschnitte ohne Escape werden am Stück übernommen, das Anhängen je Zeichen war der teuerste
	// Teil des Parsers
	let chunkStartIndex = startIndex;
	for (let index = startIndex; index < json.length; index++) {
		const stringCharacter = json[index];
		switch (stringCharacter) {
			case '"':
				return {
					parsed: stringValue + json.substring(chunkStartIndex, index),
					endIndex: index + 1,
				};
			case '\\':
				stringValue += json.substring(chunkStartIndex, index);
				index++;
				if (index === json.length) {
					return new Error('Invalid JSON. String not terminated.');
				}
				const escapedCharacter = json[index];
				switch (escapedCharacter) {
					case '"':
					case '\\':
					case '/':
						stringValue += escapedCharacter;
						break;
					case 'b':
						stringValue += '\b';
						break;
					case 'f':
						stringValue += '\f';
						break;
					case 'n':
						stringValue += '\n';
						break;
					case 'r':
						stringValue += '\r';
						break;
					case 't':
						stringValue += '\t';
						break;
					case 'u':
						index++;
						const hexCharacters = /^[0-9a-fA-F]*/.exec(json.substring(index, index + 4))![0];
						const hexEndIndex = index + 4;
						if (hexCharacters.length < 4) {
							return index + hexCharacters.length === json.length
								? new Error('Invalid JSON. String not terminated.')
								: createJsonError(json, index, 'Invalid hex code');
						}
						const unit = parseInt(hexCharacters, 16);
						index = hexEndIndex - 1;
						if (isHighSurrogate(unit)) {
							// Ein Zeichen jenseits von U+FFFF steht als Paar da, einzeln ist keine Hälfte ein Zeichen.
							const lowHalf = /^\\u([0-9a-fA-F]{4})$/.exec(json.substring(hexEndIndex, hexEndIndex + 6));
							const lowUnit = lowHalf
								? parseInt(lowHalf[1]!, 16)
								: 0;
							if (!isLowSurrogate(lowUnit)) {
								return createJsonError(json, hexEndIndex - 4, 'Half of a surrogate pair');
							}
							stringValue += String.fromCharCode(unit, lowUnit);
							index += 6;
							break;
						}
						if (isLowSurrogate(unit)) {
							return createJsonError(json, hexEndIndex - 4, 'Half of a surrogate pair');
						}
						stringValue += String.fromCharCode(unit);
						break;
					default:
						return createJsonError(json, index - 1, `Invalid escape sequence \\${getJsonCharacter(json, index)}`);
				}
				chunkStartIndex = index + 1;
				break;
			default:
				if (stringCharacter! < ' ') {
					return createJsonError(json, index, `Unescaped control character U+${stringCharacter!.charCodeAt(0).toString(16).padStart(4, '0')}`);
				}
				break;
		}
	}
	return new Error('Invalid JSON. String not terminated.');
}

//#endregion parse

//#region Reihenfolge von Texten und Schlüsseln

/**
 * Vergleicht nach Codepoints. JavaScript vergleicht UTF-16-Einheiten, das weicht nur ab, wenn an der ersten
 * verschiedenen Stelle genau eine Seite ein Zeichen jenseits von U+FFFF hat: Dessen Hälften (U+D800 bis
 * U+DFFF) liegen vor U+E000, das Zeichen selbst dahinter.
 */
function compareCodePoints(first: string, second: string): number {
	const length = Math.min(first.length, second.length);
	for (let index = 0; index < length; index++) {
		const firstUnit = first.charCodeAt(index);
		const secondUnit = second.charCodeAt(index);
		if (firstUnit !== secondUnit) {
			const isFirstSurrogate = isSurrogate(firstUnit);
			return isFirstSurrogate === isSurrogate(secondUnit)
				? firstUnit - secondUnit
				: isFirstSurrogate
					? 1
					: -1;
		}
	}
	return first.length - second.length;
}

function isSurrogate(unit: number): boolean {
	return unit >= 0xd800 && unit <= 0xdfff;
}

function isHighSurrogate(unit: number): boolean {
	return unit >= 0xd800 && unit <= 0xdbff;
}

function isLowSurrogate(unit: number): boolean {
	return unit >= 0xdc00 && unit <= 0xdfff;
}

const surrogatePattern = /[\ud800-\udfff]/;

/**
 * Die Schlüssel in der Reihenfolge, in der ein Dictionary durchlaufen wird: nach Codepoints sortiert. Nur so
 * liefern gleiche Dictionarys überall Gleiches. Wer die Felder eines Dictionary sichtbar nacheinander besucht,
 * nimmt diese Funktion statt for in oder Object.keys.
 */
function getSortedKeys(dictionary: object): string[] {
	const keys = Object.keys(dictionary);
	if (keys.length < 2) {
		return keys;
	}
	// Das eingebaute Sortieren ist schneller und stimmt, solange kein Schlüssel ein Zeichen jenseits von U+FFFF hat.
	return keys.some(key => surrogatePattern.test(key))
		? keys.sort(compareCodePoints)
		: keys.sort();
}

//#endregion Reihenfolge von Texten und Schlüsseln

function _toJson(value: RuntimeType): string | Error {
	switch (typeof value) {
		case 'bigint':
		case 'boolean':
		case 'number':
			return value.toString();
		case 'string':
			return JSON.stringify(value);
		case 'function':
		case 'object': {
			if (!value) {
				return 'null';
			}
			if (Array.isArray(value)) {
				return `[${value.map(_toJson).join()}]`;
			}
			if (value instanceof RegExp) {
				return JSON.stringify(value.source);
			}
			if (value instanceof _Fraction) {
				const decimalText = toDecimalText(_toBigInt(value.numerator), _toBigInt(value.denominator));
				if (decimalText === undefined) {
					// Kein JsonValue, der Checker lehnt ihn ab. Hierher kommt er nur über Any.
					throw new Error(`Can not convert ${value.numerator}/${value.denominator} to JSON, it is not a Decimal`);
				}
				return decimalText;
			}
			return `{${getSortedKeys(value).map(key =>
				`${_toJson(key)}:${_toJson((value as RuntimeDictionary)[key]!)}`).join()}}`;
		};
		case 'symbol':
			return new Error('Can not convert symbol to JSON');
		case 'undefined':
			return 'null';
		default: {
			const assertNever: never = value;
			return new Error(`Unexpected type ${typeof assertNever}`);
		}
	}
}

//#endregion JSON

//#endregion helper

//#region builtins
// Die Implementierung aller Builtins. core-lib.jul nennt nur ihre Typen: Sie wird geparst und geprüft, damit der
// Checker sie kennt (builtInSymbols), aber nie emittiert. Jedes kompilierte Modul importiert die Exporte dieser
// Datei, die es benutzt (EmittedModule.runtimeNames in ir-to-js.ts). Referenzen auf Builtins schreibt der Emitter
// als einfache JS-Identifier, die hierher auflösen. Dass Namen und Parameter zusammenpassen, prüft
// runtime.test.ts.
//
// Jede Definition ist ein einzelner Ausdruck ohne Seiteneffekt beim Laden, Aufrufe darin sind mit
// /*#__PURE__*/ markiert. Nur so darf der Compiler weglassen, was ein Programm nicht erreicht
// (shakeRuntime in runtime-shaking.ts). Nach Änderungen: npm run check-runtime-purity. Die Funktion ist benannt (function x statt Arrow),
// sonst fehlte ihr Name im Stacktrace.
//#region Types
export const Any: AnyType = { [_julTypeSymbol]: 'any' };
export const Empty: EmptyType = { [_julTypeSymbol]: 'empty' };
export const Type: TypeType = { [_julTypeSymbol]: 'type' };
export const List = /*#__PURE__*/ _createFunction(
	function List(ElementType: RuntimeType): ListType {
		return {
			[_julTypeSymbol]: 'list',
			ElementType: ElementType,
		};
	},
	{
		singleNames: [
			{
				name: 'ElementType',
				type: Type,
			},
		]
	}
);
export const And = /*#__PURE__*/ _createFunction(
	function And(...ChoiceTypes: RuntimeType[]): IntersectionType {
		// TODO flatten nested IntersectionTypes?
		return {
			[_julTypeSymbol]: 'and',
			ChoiceTypes: ChoiceTypes,
		};
	},
	{
		rest: {
			name: 'ChoiceTypes',
			type: /*#__PURE__*/ List(Type)
		}
	}
);
export const Or = /*#__PURE__*/ _createFunction(
	function Or(...ChoiceTypes: RuntimeType[]): UnionType {
		// TODO flatten nested UnionTypes?
		return {
			[_julTypeSymbol]: 'or',
			ChoiceTypes: ChoiceTypes,
		};
	},
	{
		rest: {
			name: 'ChoiceTypes',
			type: /*#__PURE__*/ List(Type)
		}
	}
);
export const Not = /*#__PURE__*/ _createFunction(
	function Not(T: RuntimeType) {
		return {
			[_julTypeSymbol]: 'not',
			SourceType: T,
		};
	},
	{
		singleNames: [
			{
				name: 'T',
				type: Type,
			},
		]
	}
);
export const Without = /*#__PURE__*/ _createFunction(
	function Without(Minuend: RuntimeType, Subtrahend: RuntimeType): IntersectionType {
		return And(Minuend, Not(Subtrahend));
	},
	{
		singleNames: [
			{
				name: 'Minuend',
				type: Type,
			},
			{
				name: 'Subtrahend',
				type: Type,
			},
		]
	}
);
export const Never = /*#__PURE__*/ Not(Any);
export const TypeOf = /*#__PURE__*/ _createFunction(
	function TypeOf(value: any): TypeOfType {
		return {
			[_julTypeSymbol]: 'typeOf',
			value: value,
		};
	},
	{
		singleNames: [
			{
				name: 'value',
			},
		]
	}
);
export const KeyOf = /*#__PURE__*/ _createFunction(
	function KeyOf(dictionary: unknown): KeyOfType {
		return {
			[_julTypeSymbol]: 'keyOf',
			dictionary: dictionary,
		};
	},
	{
		singleNames: [
			{
				name: 'dictionary',
			},
		]
	}
);
export const _Boolean: BooleanType = { [_julTypeSymbol]: 'boolean' };
//#region Number
export const Float: FloatType = { [_julTypeSymbol]: 'float' };
export const NonZeroFloat = /*#__PURE__*/ And(Float, /*#__PURE__*/ Not(0));
export const Integer: IntegerType = { [_julTypeSymbol]: 'integer' };
export const CanonicalInteger = Integer;
export const NonZeroInteger = /*#__PURE__*/ And(Integer, /*#__PURE__*/ Not(0));
export const GreaterInteger = /*#__PURE__*/ _createFunction(
	function GreaterInteger(Value: RuntimeInteger): BoundType {
		return {
			[_julTypeSymbol]: 'bound',
			Relation: 'greater',
			Family: 'integer',
			Value: Value,
		};
	},
	{
		singleNames: [
			{
				name: 'value',
				type: Integer,
			},
		]
	}
);
export const LessInteger = /*#__PURE__*/ _createFunction(
	function LessInteger(Value: RuntimeInteger): BoundType {
		return {
			[_julTypeSymbol]: 'bound',
			Relation: 'less',
			Family: 'integer',
			Value: Value,
		};
	},
	{
		singleNames: [
			{
				name: 'value',
				type: Integer,
			},
		]
	}
);
export const GreaterFloat = /*#__PURE__*/ _createFunction(
	function GreaterFloat(Value: number): BoundType {
		return {
			[_julTypeSymbol]: 'bound',
			Relation: 'greater',
			Family: 'float',
			Value: Value,
		};
	},
	{
		singleNames: [
			{
				name: 'value',
				type: Float,
			},
		]
	}
);
export const LessFloat = /*#__PURE__*/ _createFunction(
	function LessFloat(Value: number): BoundType {
		return {
			[_julTypeSymbol]: 'bound',
			Relation: 'less',
			Family: 'float',
			Value: Value,
		};
	},
	{
		singleNames: [
			{
				name: 'value',
				type: Float,
			},
		]
	}
);
export const PositiveInteger = /*#__PURE__*/ GreaterInteger(0);
/**
 * Der Typ, in dessen Positionen ElementAt, LengthOf und WithElementAt schauen, undefined bei einer Quelle ohne
 * Positionen. Ein Tupel steht im JS als Array, Empty auch als undefined.
 */
function toSequenceType(source: any): EmptyType | TupleType | ListType | undefined {
	if (source === undefined) {
		return Empty;
	}
	if (Array.isArray(source)) {
		return { [_julTypeSymbol]: 'tuple', ElementTypes: source };
	}
	if (typeof source !== 'object'
		|| source === null) {
		return undefined;
	}
	switch (source[_julTypeSymbol]) {
		case 'lazy':
			return toSequenceType(source.getType());
		case 'empty':
		case 'tuple':
		case 'list':
			return source;
		default:
			return undefined;
	}
}
export const ElementAt = /*#__PURE__*/ _createFunction(
	function ElementAt(Source: any, index: RuntimeInteger): RuntimeType {
		if (!_isInteger(index)) {
			// Ein Bereich (IndexRange) oder eine Position, die nicht feststeht
			return Any;
		}
		const sequence = toSequenceType(Source);
		switch (sequence?.[_julTypeSymbol]) {
			case 'empty':
				return Empty;
			case 'tuple':
				return sequence.ElementTypes[Number(index) - 1] ?? Empty;
			case 'list':
				return Or(Empty, sequence.ElementType);
			case undefined:
				return Any;
		}
	},
	{
		singleNames: [
			{
				name: 'Source',
				type: Type,
			},
			{
				name: 'Index',
				type: Integer,
			},
		]
	}
);
export const LengthOf = /*#__PURE__*/ _createFunction(
	function LengthOf(Source: any): RuntimeType {
		const sequence = toSequenceType(Source);
		switch (sequence?.[_julTypeSymbol]) {
			case 'empty':
				return 0;
			case 'tuple':
				return sequence.ElementTypes.length;
			case 'list':
				return PositiveInteger;
			case undefined:
				return Integer;
		}
	},
	{
		singleNames: [
			{
				name: 'Source',
				type: Type,
			},
		]
	}
);
export const WithElementAt = /*#__PURE__*/ _createFunction(
	function WithElementAt(Source: any, index: RuntimeInteger, Value: RuntimeType): RuntimeType {
		const sequence = toSequenceType(Source);
		switch (sequence?.[_julTypeSymbol]) {
			case 'empty':
				return Or();
			case 'tuple': {
				const position = Number(index);
				const elementTypes = [...sequence.ElementTypes];
				if (position < 1
					|| position > elementTypes.length) {
					return Or();
				}
				elementTypes[position - 1] = Value;
				return elementTypes;
			}
			case 'list':
				return List(Or(sequence.ElementType, Value));
			case undefined:
				return Any;
		}
	},
	{
		singleNames: [
			{
				name: 'Source',
				type: Type,
			},
			{
				name: 'index',
				type: Integer,
			},
			{
				name: 'Value',
				type: Type,
			},
		]
	}
);
export const IndexRange = /*#__PURE__*/ _createFunction(
	function IndexRange(start: RuntimeInteger, end: RuntimeInteger | undefined): RuntimeType {
		return {
			[_julTypeSymbol]: 'indexRange',
			Start: start,
			End: end,
		} as any;
	},
	{
		singleNames: [
			{
				name: 'start',
				type: Integer,
			},
			{
				name: 'end',
				type: /*#__PURE__*/ Or(Empty, Integer),
			},
		]
	}
);
export const MapElements = /*#__PURE__*/ _createFunction(
	function MapElements(_Source: RuntimeType, _Callback: RuntimeType): RuntimeType {
		// Wie Concat nur für den Checker: der Rückgabetyp von map.
		throw new Error('MapElements() is only for type-level computation and should never be called at runtime');
	},
	{
		singleNames: [
			{
				name: 'Source',
				type: Type,
			},
			{
				name: 'Callback',
				type: Type,
			},
		]
	}
);
export const Concat = /*#__PURE__*/ _createFunction(
	function Concat(..._sources: any[]): RuntimeType {
		// Diese Funktion wird zur Laufzeit nie aufgerufen — Concat ist eine
		// rein semantische Typ-Konstruktorfunktion für den Checker.
		// Sie ist nur hier definiert, um eine gültige native-Definition zu haben.
		throw new Error('Concat() is only for type-level computation and should never be called at runtime');
	},
	{
		rest: { name: 'Sources', type: Type },
	}
);
export const Add = /*#__PURE__*/ _createFunction(
	function Add(_OperandsType: RuntimeType): RuntimeType {
		// Wie Concat nur für den Checker: der Rückgabetyp von add.
		throw new Error('Add() is only for type-level computation and should never be called at runtime');
	},
	{
		singleNames: [
			{
				name: 'OperandsType',
				type: Type,
			},
		]
	}
);
export const FloatResult = /*#__PURE__*/ _createFunction(
	function FloatResult(_operation: string, ..._Operands: RuntimeType[]): RuntimeType {
		// Wie Add nur für den Checker: der Rückgabetyp der Rechnungen mit Float-Ergebnis.
		throw new Error('FloatResult() is only for type-level computation and should never be called at runtime');
	},
	{
		singleNames: [
			{
				name: 'operation',
				type: /*#__PURE__*/ Or('add', 'subtract', 'multiply', 'divide', 'fromRational'),
			},
		],
		rest: { name: 'Operands', type: Type },
	}
);
export const Subtract = /*#__PURE__*/ _createFunction(
	function Subtract(_MinuendType: RuntimeType, _SubtrahendType: RuntimeType): RuntimeType {
		// Wie Add nur für den Checker: der Rückgabetyp von subtract.
		throw new Error('Subtract() is only for type-level computation and should never be called at runtime');
	},
	{
		singleNames: [
			{
				name: 'MinuendType',
				type: Type,
			},
			{
				name: 'SubtrahendType',
				type: Type,
			},
		]
	}
);
export const Is = /*#__PURE__*/ _createFunction(
	function Is(_value: unknown, _ValueType: RuntimeType): RuntimeType {
		// Wie Add nur für den Checker: die Zusicherung im Rückgabetyp eines Builtins.
		throw new Error('Is() is only for type-level computation and should never be called at runtime');
	},
	{
		singleNames: [
			{
				name: 'value',
			},
			{
				name: 'ValueType',
				type: Type,
			},
		]
	}
);
export const Fraction: FractionType = { [_julTypeSymbol]: 'fraction' };
export const Decimal: DecimalType = { [_julTypeSymbol]: 'decimal' };
export const Rational = /*#__PURE__*/ Or(Integer, Fraction);
export const NonZeroRational = /*#__PURE__*/ And(Rational, /*#__PURE__*/ Not(0));
//#endregion Number
export const _Text: TextType = { [_julTypeSymbol]: 'text' };
export const _Date: DateType = { [_julTypeSymbol]: 'date' };
export const _Blob: BlobType = { [_julTypeSymbol]: 'blob' };
export const _Error: ErrorType = { [_julTypeSymbol]: 'error' };
export const _Regex: RegexType = { [_julTypeSymbol]: 'regex' };
export const Dictionary = /*#__PURE__*/ _createFunction(
	function Dictionary(ElementType: RuntimeType): DictionaryType {
		return {
			[_julTypeSymbol]: 'dictionary',
			ElementType: ElementType,
		};
	},
	{
		singleNames: [
			{
				name: 'ElementType',
				type: Type,
			},
		]
	}
);
//#region JSON
// Wie in core-lib.jul. Ohne diese Exporte wäre JsonValue zur Laufzeit nicht definiert, z.B. im
// Kopf einer Verzweigung [JsonValue] => ….
export const JsonPrimitive = /*#__PURE__*/ Or(Empty, _Boolean, Integer, Decimal, _Text);
// Die Selbstreferenz ist lazy, sonst würde JsonValue ausgewertet, bevor die Konstante fertig ist.
export const JsonValue: RuntimeType = /*#__PURE__*/ Or(
	JsonPrimitive,
	/*#__PURE__*/ List(/*#__PURE__*/ _lazyType('JsonValue', () => JsonValue)),
	/*#__PURE__*/ Dictionary(/*#__PURE__*/ _lazyType('JsonValue', () => JsonValue)),
);
//#endregion JSON
export const Stream = /*#__PURE__*/ _createFunction(
	function Stream(_ValueType: RuntimeType) {
		return _StreamType;
	},
	{
		singleNames: [
			{
				name: 'ValueType',
				type: Type,
			},
		]
	}
);
/**
 * Ob ein Stream endet, ist zur Laufzeit nicht prüfbar: geprüft wird wie bei Stream nur, ob es ein
 * Stream ist.
 */
export const FiniteStream = /*#__PURE__*/ _createFunction(
	function FiniteStream(_ValueType: RuntimeType) {
		return _StreamType;
	},
	{
		singleNames: [
			{
				name: 'ValueType',
				type: Type,
			},
		]
	}
);
//#endregion Types
//#region Functions
//#region Any
export const equal = /*#__PURE__*/ _createFunction(
	isEqual,
	{
		rest: {
			name: 'values',
			type: [Any, Any],
		}
	}
);
//#endregion Any
//#region Boolean
export const not = /*#__PURE__*/ _createFunction(
	function not(value: boolean): boolean {
		return !value;
	},
	{
		singleNames: [
			{
				name: 'value',
				type: _Boolean
			},
		]
	}
);
export const and = /*#__PURE__*/ _createFunction(
	function and(...values: boolean[]): boolean {
		return !values.includes(false);
	},
	{
		rest: {
			name: 'values',
			type: /*#__PURE__*/ List(_Boolean)
		}
	}
);
export const or = /*#__PURE__*/ _createFunction(
	function or(...values: boolean[]): boolean {
		return values.includes(true);
	},
	{
		rest: {
			name: 'values',
			type: /*#__PURE__*/ List(_Boolean)
		}
	}
);
//#endregion Boolean
//#region Number
export const divideFloat = /*#__PURE__*/ _createFunction(
	function divideFloat(dividend: number, divisor: number): number | Error {
		return _checkFloat(dividend / divisor);
	},
	{
		rest: {
			name: 'operands',
			type: [Float, NonZeroFloat],
		}
	}
);
export const greaterInteger = /*#__PURE__*/ _createFunction(
	function greaterInteger(first: RuntimeInteger, second: RuntimeInteger) {
		return first > second;
	},
	{
		rest: {
			name: 'values',
			type: [Integer, Integer],
		}
	}
);
export const greaterFloat = /*#__PURE__*/ _createFunction(
	function greaterFloat(first: number, second: number) {
		return first > second;
	},
	{
		rest: {
			name: 'values',
			type: [Float, Float],
		}
	}
);
export const maxInteger = /*#__PURE__*/ _createFunction(
	function maxInteger(...values: RuntimeInteger[]): RuntimeInteger {
		let max = values[0]!;
		for (let index = 1; index < values.length; index++) {
			const element = values[index]!;
			if (element > max) {
				max = element;
			}
		}
		return max;
	},
	{
		rest: {
			name: 'values',
			type: /*#__PURE__*/ List(Integer)
		}
	}
);
export const maxFloat = /*#__PURE__*/ _createFunction(
	function maxFloat(...values: number[]) {
		return Math.max(...values);
	},
	{
		rest: {
			name: 'values',
			type: /*#__PURE__*/ List(Float)
		}
	}
);
// TODO moduloFloat
export const modulo = /*#__PURE__*/ _createFunction(
	function modulo(dividend: RuntimeInteger, divisor: RuntimeInteger) {
		return moduloInteger(dividend, divisor);
	},
	{
		rest: {
			name: 'operands',
			type: [Integer, NonZeroInteger],
		}
	}
);
function gcdBigInt(a: bigint, b: bigint): bigint {
	while (b) {
		[a, b] = [b, a % b];
	}
	return a;
}

/**
 * Bringt einen Bruch auf die kleinste Darstellung (Vorzeichen im Zähler, mit ggT gekürzt).
 * Nenner 1 wird zum Integer, denn Rational = Or(Integer Fraction) sieht keine eigene
 * Darstellung für ganzzahlige Brüche vor.
 */
export function normalizeRational(numerator: bigint, denominator: bigint): RuntimeRational {
	const sign = denominator < 0n ? -1n : 1n;
	const signedNumerator = numerator * sign;
	const signedDenominator = denominator * sign;
	const divisor = gcdBigInt(signedNumerator < 0n ? -signedNumerator : signedNumerator, signedDenominator);
	const reducedNumerator = signedNumerator / divisor;
	const reducedDenominator = signedDenominator / divisor;
	return reducedDenominator === 1n
		? _toCanonicalInteger(reducedNumerator)
		: new _Fraction(_toCanonicalInteger(reducedNumerator), _toCanonicalInteger(reducedDenominator));
}

/**
 * Wie viele Stellen hinter dem Punkt ein gekürzter Bruch mit diesem Nenner hat. undefined, wenn der Nenner einen anderen
 * Primfaktor als 2 und 5 hat: Dann ist der Bruch nicht als Dezimalzahl darstellbar.
 */
export function _getDecimalPlaces(denominator: bigint): number | undefined {
	let rest = denominator;
	let twoCount = 0;
	while (rest % 2n === 0n) {
		rest /= 2n;
		twoCount++;
	}
	let fiveCount = 0;
	while (rest % 5n === 0n) {
		rest /= 5n;
		fiveCount++;
	}
	return rest === 1n
		? Math.max(twoCount, fiveCount)
		: undefined;
}

/** Ein gekürzter Bruch als Dezimalzahl, zugleich JUL- und JSON-Schreibweise. undefined, wenn er keine ist. */
function toDecimalText(numerator: bigint, denominator: bigint): string | undefined {
	const decimalPlaces = _getDecimalPlaces(denominator);
	if (decimalPlaces === undefined) {
		return undefined;
	}
	const isNegative = numerator < 0n;
	const digits = ((isNegative ? -numerator : numerator) * 10n ** BigInt(decimalPlaces) / denominator)
		.toString()
		.padStart(decimalPlaces + 1, '0');
	return `${isNegative ? '-' : ''}${digits.slice(0, -decimalPlaces)}.${digits.slice(-decimalPlaces)}`;
}

/** Ein Bruch als Literal: 0.5, wenn er eine Dezimaldarstellung hat, sonst 1/3. */
export function _fractionToString(value: { readonly numerator: RuntimeInteger; readonly denominator: RuntimeInteger; }): string {
	return toDecimalText(_toBigInt(value.numerator), _toBigInt(value.denominator))
		?? `${value.numerator}/${value.denominator}`;
}

/**
 * Zähler und Nenner als bigint, für die Rechnung mit Brüchen.
 */
function getRationalParts(value: RuntimeRational): [bigint, bigint] {
	return typeof value === 'object'
		? [_toBigInt(value.numerator), _toBigInt(value.denominator)]
		: [_toBigInt(value), 1n];
}

function multiplyRational(first: RuntimeRational, second: RuntimeRational): RuntimeRational {
	if (typeof first !== 'object' && typeof second !== 'object') {
		return _multiplyInteger(first, second);
	}
	const [firstNumerator, firstDenominator] = getRationalParts(first);
	const [secondNumerator, secondDenominator] = getRationalParts(second);
	return normalizeRational(firstNumerator * secondNumerator, firstDenominator * secondDenominator);
}

function addRational(first: RuntimeRational, second: RuntimeRational): RuntimeRational {
	if (typeof first !== 'object' && typeof second !== 'object') {
		return _addInteger(first, second);
	}
	const [firstNumerator, firstDenominator] = getRationalParts(first);
	const [secondNumerator, secondDenominator] = getRationalParts(second);
	return normalizeRational(
		firstNumerator * secondDenominator + secondNumerator * firstDenominator,
		firstDenominator * secondDenominator);
}

export const multiply = /*#__PURE__*/ _createFunction(
	function multiply(...operands: RuntimeRational[]) {
		if (!operands.length) {
			return 1;
		}
		let result = operands[0]!;
		for (let index = 1; index < operands.length; index++) {
			result = multiplyRational(result, operands[index]!);
		}
		return result;
	},
	{
		rest: {
			name: 'operands',
			type: /*#__PURE__*/ List(Rational)
		}
	}
);
export const divide = /*#__PURE__*/ _createFunction(
	function divide(dividend: RuntimeRational, divisor: RuntimeRational): RuntimeRational {
		const [dividendNumerator, dividendDenominator] = getRationalParts(dividend);
		const [divisorNumerator, divisorDenominator] = getRationalParts(divisor);
		return normalizeRational(
			dividendNumerator * divisorDenominator,
			dividendDenominator * divisorNumerator);
	},
	{
		rest: {
			name: 'operands',
			type: [Rational, NonZeroRational],
		}
	}
);
export const multiplyFloat = /*#__PURE__*/ _createFunction(
	function multiplyFloat(...operands: number[]): number | Error {
		const result = operands.reduce(
			(accumulator, current) => {
				return accumulator * current;
			},
			1);
		return _checkFloat(result);
	},
	{
		rest: {
			name: 'operands',
			type: /*#__PURE__*/ List(Float)
		}
	}
);
export const toFloat = /*#__PURE__*/ _createFunction(
	function toFloat(rational: RuntimeRational): number | Error {
		return _checkFloat(typeof rational !== 'object'
			? Number(rational)
			: divideToFloat(rational.numerator, rational.denominator));
	},
	{
		singleNames: [
			{
				name: 'rational',
				type: Rational,
			},
		]
	}
);
export const roundUp = /*#__PURE__*/ _createFunction(
	function roundUp(value: RuntimeRational): RuntimeInteger {
		if (typeof value !== 'object') {
			return value;
		}
		const [numerator, denominator] = getRationalParts(value);
		const quotient = numerator / denominator;
		const hasRemainder = numerator % denominator !== 0n;
		const isPositive = (numerator < 0n) === (denominator < 0n);
		return _toCanonicalInteger(hasRemainder && isPositive
			? quotient + 1n
			: quotient);
	},
	{
		singleNames: [
			{
				name: 'value',
				type: Rational,
			},
		]
	}
);
export type FloatRounding = 'down' | 'up' | 'towardZero' | 'nearest';
export const toInteger = /*#__PURE__*/ _createFunction(
	function toInteger(value: number, rounding: FloatRounding): RuntimeInteger {
		let rounded: number;
		switch (rounding) {
			case 'down':
				rounded = Math.floor(value);
				break;
			case 'up':
				rounded = Math.ceil(value);
				break;
			case 'towardZero':
				rounded = Math.trunc(value);
				break;
			case 'nearest':
				// Math.round rundet .5 Richtung +Infinity, hier symmetrisch weg von der Null
				rounded = Math.sign(value) * Math.round(Math.abs(value));
				break;
		}
		// -0 wird 0, jenseits des sicheren Bereichs exakt als bigint (BigInt ist exakt zum Float)
		return Number.isSafeInteger(rounded)
			? rounded + 0
			: BigInt(rounded);
	},
	{
		singleNames: [
			{
				name: 'value',
				type: Float,
			},
			{
				name: 'rounding',
				type: /*#__PURE__*/ Or('down', 'up', 'towardZero', 'nearest'),
			},
		]
	}
);
export const subtract =/*#__PURE__*/ _createFunction(
	function subtract(minuend: RuntimeRational, subtrahend: RuntimeRational): RuntimeRational {
		if (typeof minuend !== 'object' && typeof subtrahend !== 'object') {
			return _subtractInteger(minuend, subtrahend);
		}
		const [minuendNumerator, minuendDenominator] = getRationalParts(minuend);
		const [subtrahendNumerator, subtrahendDenominator] = getRationalParts(subtrahend);
		return normalizeRational(
			minuendNumerator * subtrahendDenominator - subtrahendNumerator * minuendDenominator,
			minuendDenominator * subtrahendDenominator);
	},
	{
		rest: {
			name: 'operands',
			type: [Rational, Rational],
		}
	}
);
export const subtractFloat = /*#__PURE__*/ _createFunction(
	function subtractFloat(minuend: number, subtrahend: number): number | Error {
		return _checkFloat(minuend - subtrahend);
	},
	{
		rest: {
			name: 'operands',
			type: [Float, Float],
		}
	}
);
export const add = /*#__PURE__*/ _createFunction(
	function add(...operands: RuntimeRational[]) {
		if (!operands.length) {
			return 0;
		}
		let result = operands[0]!;
		for (let index = 1; index < operands.length; index++) {
			result = addRational(result, operands[index]!);
		}
		return result;
	},
	{
		rest: {
			name: 'operands',
			type: /*#__PURE__*/ List(Rational)
		}
	}
);
export const addFloat = /*#__PURE__*/ _createFunction(
	function addFloat(...operands: number[]): number | Error {
		return _checkFloat(operands.reduce(
			(accumulator, current) =>
				accumulator + current,
			0));
	},
	{
		rest: {
			name: 'operands',
			type: /*#__PURE__*/ List(Float)
		}
	}
);
//#endregion Number
//#region Text
export const joinTexts = /*#__PURE__*/ _createFunction(
	function joinTexts(texts: string[] | undefined, separator: string | undefined) {
		return texts?.join(separator ?? '') ?? '';
	},
	{
		singleNames: [
			{
				name: 'texts',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(_Text)),
			},
			{
				name: 'separator',
				type: /*#__PURE__*/ optionalType(_Text),
			},
		]
	}
);
// Wie in core-lib.jul, Ergebnis von compareOrdinal und sort-Vergleichen
export const Ordering = /*#__PURE__*/ Or('less', 'equal', 'greater');
export const compareOrdinal = /*#__PURE__*/ _createFunction(
	function compareOrdinal(first: string, second: string) {
		const difference = compareCodePoints(first, second);
		return difference < 0
			? 'less'
			: difference > 0
				? 'greater'
				: 'equal';
	},
	{
		rest: {
			name: 'texts',
			type: [_Text, _Text],
		}
	}
);
export const toLowerCase = /*#__PURE__*/ _createFunction(
	function toLowerCase(text: string) {
		return text.toLowerCase();
	},
	{
		singleNames: [
			{
				name: 'text',
				type: _Text,
			},
		]
	}
);
export const splitText = /*#__PURE__*/ _createFunction(
	function splitText(text: string, separator: string) {
		// Zerlegt nach Codepoints, split('') teilte ein Zeichen jenseits von U+FFFF in zwei Hälften.
		if (!separator) {
			return text
				? Array.from(text)
				: [text];
		}
		return text.split(separator);
	},
	{
		singleNames: [
			{
				name: 'text',
				type: _Text,
			},
			{
				name: 'separator',
				type: _Text,
			},
		]
	}
);
export const error = /*#__PURE__*/ _createFunction(
	function error(message: string) {
		return new Error(message);
	},
	{
		singleNames: [
			{
				name: 'message',
				type: _Text,
			},
		]
	}
);
export const crash = /*#__PURE__*/ _createFunction(
	function crash(message: string): never {
		throw new Error(message);
	},
	{
		singleNames: [
			{
				name: 'message',
				type: _Text,
			},
		]
	}
);
export const parseFloat = /*#__PURE__*/ _createFunction(
	function parseFloat(textNumber: string) {
		// +'' und +'  ' sind in JavaScript 0, leerer Text ist aber keine Zahl
		if (textNumber.trim() === '') {
			return new Error('Invalid number.');
		}
		const result = +textNumber;
		if (!Number.isFinite(result)) {
			return new Error('Invalid number.');
		}
		return result;
	},
	{
		singleNames: [
			{
				name: 'textNumber',
				type: _Text,
			},
		]
	}
);
// Ganze Zahl im Dezimalformat: optionales Minus, dann nur Ziffern, ohne Leerzeichen
const integerTextPattern = /^-?[0-9]+$/;
export const parseInteger = /*#__PURE__*/ _createFunction(
	function parseInteger(text: string): RuntimeInteger | Error {
		if (!integerTextPattern.test(text)) {
			return new Error('Invalid integer.');
		}
		// Bis 15 Zeichen sind es höchstens 15 Ziffern, der Wert ist kleiner als 10^15 < 2^53: Number ist exakt (+ 0: -0 wird 0)
		if (text.length <= 15) {
			return Number(text) + 0;
		}
		// Bis 17 Zeichen (2^53 - 1 hat 16 Ziffern, dazu das Minus) kann der Wert noch sicher sein. Bis 2^53 - 1 ist Number
		// exakt, ein größerer Wert rundet auf mindestens 2^53 und ist damit nicht sicher: isSafeInteger trennt die Fälle exakt.
		if (text.length <= 17) {
			const value = Number(text);
			if (Number.isSafeInteger(value)) {
				return value + 0;
			}
			// jenseits des sicheren Bereichs ist bigint die kanonische Darstellung
			return BigInt(text);
		}
		// Länger ist der Wert nur mit führenden Nullen sicher: Number zuerst zu versuchen kostete jeden großen Wert doppelt
		return _toCanonicalInteger(BigInt(text));
	},
	{
		singleNames: [
			{
				name: 'text',
				type: _Text,
			},
		]
	}
);
export const parseJson = /*#__PURE__*/ _createFunction(
	_parseJson,
	{
		singleNames: [
			{
				name: 'json',
				type: _Text,
			},
		]
	}
);
export const toJson = /*#__PURE__*/ _createFunction(
	_toJson,
	{
		singleNames: [
			{
				name: 'value',
				// TODO JsonValue
				type: Any,
			},
		]
	}
);
export const parseRegex = /*#__PURE__*/ _createFunction(
	function parseRegex(text: string): RegExp | Error {
		try {
			return new RegExp(text, 'u');
		}
		catch (error) {
			return error as Error;
		}
	},
	{
		singleNames: [
			{
				name: 'text',
				type: _Text,
			},
		]
	}
);
export const escapeRegex = /*#__PURE__*/ _createFunction(
	function escapeRegex(text: string): RegExp {
		return new RegExp(text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'u');
	},
	{
		singleNames: [
			{
				name: 'text',
				type: _Text,
			},
		]
	}
);
export const matchRegex = /*#__PURE__*/ _createFunction(
	function matchRegex(text: string, pattern: RegExp) {
		const match = text.match(pattern);
		return match
			? {
				namedCaptures: match.groups,
				unnamedCaptures: Array.from(match),
			}
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'text',
				type: _Text,
			},
			{
				name: 'pattern',
				type: _Regex,
			},
		]
	}
);
/**
 * Das Pattern eines interpolierten regex§-Literals: Jedes Teilmuster wird als (?:source) eingesetzt,
 * damit ein Quantor dahinter für das ganze Teilmuster gilt und nichts mit dem Gerüst verschmilzt.
 */
function regexSource(strings: readonly string[], patterns: readonly RegExp[]): string {
	let source = strings[0]!;
	patterns.forEach((pattern, index) => {
		source += `(?:${pattern.source})${strings[index + 1]}`;
	});
	return source;
}
/**
 * Ein interpoliertes regex§-Literal, dessen Gültigkeit der Checker bewiesen hat.
 */
export function _createRegex(strings: readonly string[], patterns: readonly RegExp[]): RegExp {
	return new RegExp(regexSource(strings, patterns), 'u');
}
/**
 * Ein interpoliertes regex§-Literal mit Teilmustern, deren Gruppen erst zur Laufzeit feststehen:
 * Doppelte Gruppennamen ergeben einen Error.
 */
export function _tryCreateRegex(strings: readonly string[], patterns: readonly RegExp[]): RegExp | Error {
	try {
		return _createRegex(strings, patterns);
	}
	catch (error) {
		return error as Error;
	}
}
//#endregion Text
//#region Date

/** Der Typ Clock der core-lib. */
export const Clock: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		getCurrentDate: _Function,
		getCurrentTimeZone: _Function,
		startTimer: _Function,
	},
};

/** Die echte Uhr. */
export const systemClock = {
	getCurrentDate: /*#__PURE__*/ _createFunction(
		function getCurrentDate() {
			return new Date();
		},
		{}
	),
	getCurrentTimeZone: /*#__PURE__*/ _createFunction(
		function getCurrentTimeZone() {
			return new Intl.DateTimeFormat().resolvedOptions().timeZone;
		},
		{}
	),
	startTimer: /*#__PURE__*/ _createFunction(
		startRealTimer,
		{
			singleNames: [
				{ name: 'delayMilliseconds', type: Float },
				{ name: 'repeats', type: _Boolean },
				{ name: 'callback', type: _Function },
			]
		}
	),
};

/** Mehr Timer führt ein advanceTime nicht aus, sonst liefe ein Timer, der sich selbst mit 0 ms neu anlegt, endlos. */
const maxTimerRuns = 100_000;

interface VirtualTimer {
	dueTime: number;
	readonly intervalMs: number | undefined;
	readonly callback: () => void;
}

function getNextTimer(timers: ReadonlySet<VirtualTimer>, endTime: number): VirtualTimer | undefined {
	let next: VirtualTimer | undefined;
	timers.forEach(timer => {
		if (timer.dueTime <= endTime && (!next || timer.dueTime < next.dueTime)) {
			next = timer;
		}
	});
	return next;
}

/** Eine Uhr, die stillsteht, bis advanceTime sie vorstellt. */
export const createTestClock = /*#__PURE__*/ _createFunction(
	function createTestClock(startDate?: Date) {
		const startTime = startDate?.getTime() ?? 0;
		let elapsedMs = 0;
		// Die Reihenfolge der Timer im Set ist die ihres Anlegens.
		const timers = new Set<VirtualTimer>();
		const clock = {
			getCurrentDate: _createFunction(
				function getCurrentDate() {
					return new Date(startTime + elapsedMs);
				},
				{}
			),
			getCurrentTimeZone: _createFunction(
				function getCurrentTimeZone() {
					return 'UTC';
				},
				{}
			),
			startTimer: _createFunction(
				function startTimer(delayMilliseconds: number, repeats: boolean, callback: () => void) {
					// Wie Node: weniger als 1 ms gibt es nicht.
					const duration = Math.max(1, delayMilliseconds);
					const timer: VirtualTimer = { dueTime: elapsedMs + duration, intervalMs: repeats ? duration : undefined, callback: callback };
					timers.add(timer);
					return _createFunction(
						function stopTimer(): undefined {
							timers.delete(timer);
						},
						{}
					);
				},
				{
					singleNames: [
						{ name: 'delayMilliseconds', type: Float },
						{ name: 'repeats', type: _Boolean },
						{ name: 'callback', type: _Function },
					]
				}
			),
		};
		// Führt alle Timer aus, die dabei fällig werden, in der Reihenfolge ihrer Fälligkeit, bei gleicher in der
		// ihres Anlegens.
		const advanceTime = _createFunction(
			function advanceTime(durationMilliseconds: number): undefined {
				const endTime = elapsedMs + durationMilliseconds;
				let runCount = 0;
				let timer = getNextTimer(timers, endTime);
				while (timer) {
					if (++runCount > maxTimerRuns) {
						throw new Error(`advanceTime ran ${maxTimerRuns} timers without reaching its end.`);
					}
					elapsedMs = timer.dueTime;
					if (timer.intervalMs === undefined) {
						timers.delete(timer);
					}
					else {
						timer.dueTime += timer.intervalMs;
					}
					timer.callback();
					timer = getNextTimer(timers, endTime);
				}
				elapsedMs = endTime;
			},
			{
				singleNames: [
					{ name: 'durationMilliseconds', type: Float },
				]
			}
		);
		return { clock: clock, advanceTime: advanceTime };
	},
	{
		singleNames: [
			{
				name: 'startDate',
				type: /*#__PURE__*/ optionalType(_Date)
			},
		]
	}
);

/** Der Typ Log der core-lib. */
export const Log: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		write: _Function,
	},
};

/** Die echte Ausgabe. */
export const systemLog = {
	write: /*#__PURE__*/ _createFunction(
		function write(...values: any[]) {
			console.log(...values);
		},
		{
			rest: { name: 'values' }
		}
	),
};

/** Eine Ausgabe, die sich merkt, was geschrieben wurde. */
export const createTestLog = /*#__PURE__*/ _createFunction(
	function createTestLog() {
		const entries: (any[] | undefined)[] = [];
		const log = {
			write: _createFunction(
				function write(...values: any[]) {
					entries.push(values.length ? values : undefined);
				},
				{
					rest: { name: 'values' }
				}
			),
		};
		const getEntries = _createFunction(
			function getEntries() {
				return entries.length ? [...entries] : undefined;
			},
			{}
		);
		return { log: log, getEntries: getEntries };
	},
	{}
);

export const HttpTimeout: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		type: 'timeout',
	},
};
export const HttpNetworkError: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		type: 'network',
		message: _Text,
	},
};
export const HttpStatusError: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		type: 'status',
		status: Integer,
		body: _Text,
	},
};
export const HttpError = /*#__PURE__*/ Or(HttpTimeout, HttpNetworkError, HttpStatusError);

/** Ein Wert des Typs HttpError. */
type HttpErrorValue =
	| { type: 'timeout'; }
	| { type: 'network'; message: string; }
	| { type: 'status'; status: number; body: string; }
	;

type HttpResult = string | Blob | HttpErrorValue;

export const Http: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		textRequest$: _Function,
		blobRequest$: _Function,
	},
};

type HttpRequestSender = (
	url: string,
	method: string,
	timeoutMilliseconds: number,
	headers: { [key: string]: string; } | undefined,
	body: any,
	responseType: HttpResponseType,
) => StreamClass<undefined | HttpResult>;

/** Die beiden Operationen des Typs Http über demselben Versand. */
function createHttpService(send: HttpRequestSender) {
	const createOperation = (responseType: HttpResponseType) => _createFunction(
		function request$(
			url: string,
			method: string,
			timeoutMilliseconds: number,
			headers: { [key: string]: string; } | undefined,
			body: any,
		) {
			return send(url, method, timeoutMilliseconds, headers, body, responseType);
		},
		{
			singleNames: [
				{ name: 'url', type: _Text },
				{ name: 'method', type: _Text },
				{ name: 'timeoutMilliseconds', type: Float },
				{ name: 'headers', type: optionalType(Dictionary(_Text)) },
				{ name: 'body' },
			]
		}
	);
	return {
		textRequest$: createOperation('text'),
		blobRequest$: createOperation('blob'),
	};
}

/** Das echte Netz. */
export const systemHttp = /*#__PURE__*/ createHttpService(httpRequest$);

interface TestHttpResponse {
	method: string;
	url: string;
	response: HttpResult;
}

/** Ob eine nachgestellte Antwort zur Operation passt. Ein Fehler passt zu beiden. */
function isResponseOfType(response: HttpResult, responseType: HttpResponseType): boolean {
	if (typeof response === 'string') {
		return responseType === 'text';
	}
	return response instanceof Blob
		? responseType === 'blob'
		: true;
}

/** Ein Netz für Tests, das mit den gegebenen Antworten sofort antwortet und sich die Anfragen merkt. */
export const createTestHttp = /*#__PURE__*/ _createFunction(
	function createTestHttp(responses?: TestHttpResponse[]) {
		const requests: object[] = [];
		const http = createHttpService((url, method, _timeoutMilliseconds, headers, body, responseType) => {
			requests.push({ method: method, url: url, headers: headers, body: body });
			const matching = responses?.find(candidate =>
				// fetch unterscheidet bei den üblichen Methoden auch nicht zwischen get und GET.
				candidate.method.toUpperCase() === method.toUpperCase()
				&& candidate.url === url
				&& isResponseOfType(candidate.response, responseType));
			if (!matching) {
				// Kein HttpError: Den könnte das Programm behandeln, und der Test bliebe trotz fehlender Antwort grün.
				throw new Error(`createTestHttp has no ${responseType} response for ${method} ${url}`);
			}
			return _completed$<undefined | HttpResult>(matching.response);
		});
		const getRequests = _createFunction(
			function getRequests() {
				return requests.length ? [...requests] : undefined;
			},
			{}
		);
		return { http: http, getRequests: getRequests };
	},
	{
		singleNames: [
			{ name: 'responses' },
		]
	}
);

//#region Random

export const Random: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		createSeed: _Function,
	},
};

/** Anzahl der Werte mit 32 Bit */
const randomRange = 2 ** 32;

/** Der echte Zufall. */
export const systemRandom = {
	createSeed: /*#__PURE__*/ _createFunction(
		function createSeed() {
			return Math.floor(Math.random() * randomRange);
		},
		{}
	),
};

/** Die unteren 32 Bit eines Zufallszustands */
function toRandomState(value: RuntimeInteger): number {
	return typeof value === 'bigint'
		? Number(BigInt.asUintN(32, value))
		: value >>> 0;
}

/** Der nächste Zustand (mulberry32) */
function advanceRandomState(state: number): number {
	return (state + 0x6D2B79F5) >>> 0;
}

/** Die Zufallszahl mit 32 Bit zu einem Zustand */
function getRandomBits(state: number): number {
	let bits = state;
	bits = Math.imul(bits ^ (bits >>> 15), bits | 1);
	bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
	return (bits ^ (bits >>> 14)) >>> 0;
}

/** Bis hierhin ist das Produkt mit 32 Bit Zufall in number exakt. */
const maxFastBound = 2 ** 21;

export const drawRandomInteger = /*#__PURE__*/ _createFunction(
	function drawRandomInteger(randomState: RuntimeInteger, bound: RuntimeInteger) {
		const state = advanceRandomState(toRandomState(randomState));
		const bits = getRandomBits(state);
		// floor(bits / 2^32 * bound) + 1, für jede Größe von bound exakt
		const value = typeof bound === 'number' && bound <= maxFastBound
			? Math.floor(bits * bound / randomRange) + 1
			: _toCanonicalInteger((BigInt(bits) * BigInt(bound) >> 32n) + 1n);
		return { value: value, nextRandomState: state };
	},
	{
		singleNames: [
			{ name: 'randomState', type: Integer },
			{ name: 'bound', type: PositiveInteger },
		]
	}
);

/** Fisher-Yates */
export const shuffle = /*#__PURE__*/ _createFunction(
	function shuffle<T>(values: T[] | undefined, randomState: RuntimeInteger) {
		if (!values) {
			return { shuffled: undefined, nextRandomState: randomState };
		}
		const shuffled = [...values];
		let state = toRandomState(randomState);
		for (let index = shuffled.length - 1; index > 0; index--) {
			state = advanceRandomState(state);
			const other = Math.floor(getRandomBits(state) / randomRange * (index + 1));
			[shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
		}
		return { shuffled: shuffled, nextRandomState: state };
	},
	{
		singleNames: [
			{ name: 'values', type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any)) },
			{ name: 'randomState', type: Integer },
		]
	}
);

//#endregion Random

/** Ein Kalenderdatum mit Uhrzeit ohne Zeitzone, der Typ LocalDateTime der core-lib. */
interface LocalDateTime {
	year: RuntimeInteger;
	month: RuntimeInteger;
	day: RuntimeInteger;
	hour: RuntimeInteger;
	minute: RuntimeInteger;
	second: RuntimeInteger;
	millisecond: RuntimeInteger;
}

export const LocalDateTime: DictionaryLiteralType = {
	[_julTypeSymbol]: 'dictionaryLiteral',
	Fields: {
		year: { [_julTypeSymbol]: 'integer' },
		month: { [_julTypeSymbol]: 'integer' },
		day: { [_julTypeSymbol]: 'integer' },
		hour: { [_julTypeSymbol]: 'integer' },
		minute: { [_julTypeSymbol]: 'integer' },
		second: { [_julTypeSymbol]: 'integer' },
		millisecond: { [_julTypeSymbol]: 'integer' },
	},
};

/** Die Millisekunden seit 1970, wenn die Felder als UTC gelesen werden, NaN außerhalb des Bereichs von Date. */
function utcTimeOf(local: LocalDateTime): number {
	const date = new Date(0);
	// Date.UTC deutet die Jahre 0 bis 99 als 1900 bis 1999.
	date.setUTCFullYear(Number(local.year), Number(local.month) - 1, Number(local.day));
	date.setUTCHours(Number(local.hour), Number(local.minute), Number(local.second), Number(local.millisecond));
	return date.getTime();
}

function localDateTimeFromUtc(date: Date): LocalDateTime {
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		hour: date.getUTCHours(),
		minute: date.getUTCMinutes(),
		second: date.getUTCSeconds(),
		millisecond: date.getUTCMilliseconds(),
	};
}

/** Ob es das Datum und die Uhrzeit gibt: Date rechnet Überläufe weiter, der Rückweg ergibt dann andere Felder. */
function isExistingLocalDateTime(local: LocalDateTime): boolean {
	const time = utcTimeOf(local);
	if (Number.isNaN(time)) {
		return false;
	}
	const normalized = localDateTimeFromUtc(new Date(time));
	return (Object.keys(normalized) as (keyof LocalDateTime)[])
		.every(key => Number(normalized[key]) === Number(local[key]));
}

/** Wirft bei einer unbekannten Zeitzone. */
function createZoneFormat(timeZone: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat('en-US', {
		timeZone: timeZone,
		hourCycle: 'h23',
		era: 'short',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric',
	});
}

function localDateTimeInZone(date: Date, format: Intl.DateTimeFormat): LocalDateTime {
	const parts: { [type: string]: string; } = {};
	format.formatToParts(date).forEach(part => {
		parts[part.type] = part.value;
	});
	const year = Number(parts.year);
	return {
		year: parts.era === 'BC' ? 1 - year : year,
		month: Number(parts.month),
		day: Number(parts.day),
		hour: Number(parts.hour),
		minute: Number(parts.minute),
		second: Number(parts.second),
		// Zeitzonen verschieben nur um ganze Sekunden.
		millisecond: date.getUTCMilliseconds(),
	};
}

export const addDate = /*#__PURE__*/ _createFunction(
	function addDate(
		date: Date,
		hours: RuntimeInteger | undefined,
		minutes: RuntimeInteger | undefined,
		seconds: RuntimeInteger | undefined,
		milliseconds: RuntimeInteger | undefined
	) {
		const result = new Date(date.getTime()
			+ Number(hours ?? 0) * 3600000
			+ Number(minutes ?? 0) * 60000
			+ Number(seconds ?? 0) * 1000
			+ Number(milliseconds ?? 0));
		return Number.isNaN(result.getTime())
			? new Error('Date out of range')
			: result;
	},
	{
		singleNames: [
			{
				name: 'date',
				type: _Date
			},
			{
				name: 'hours',
				type: /*#__PURE__*/ optionalType(Integer)
			},
			{
				name: 'minutes',
				type: /*#__PURE__*/ optionalType(Integer)
			},
			{
				name: 'seconds',
				type: /*#__PURE__*/ optionalType(Integer)
			},
			{
				name: 'milliseconds',
				type: /*#__PURE__*/ optionalType(Integer)
			},
		]
	}
);
export const addLocalDateTime = /*#__PURE__*/ _createFunction(
	function addLocalDateTime(
		dateTime: LocalDateTime,
		years: RuntimeInteger | undefined,
		months: RuntimeInteger | undefined,
		days: RuntimeInteger | undefined
	) {
		if (!isExistingLocalDateTime(dateTime)) {
			return new Error('No such date');
		}
		const monthCount = (Number(dateTime.year) + Number(years ?? 0)) * 12 + Number(dateTime.month) - 1 + Number(months ?? 0);
		const year = Math.floor(monthCount / 12);
		const month = monthCount - year * 12 + 1;
		// Tag 0 des Folgemonats ist der letzte dieses Monats.
		const lastDay = new Date(0);
		lastDay.setUTCFullYear(year, month, 0);
		const time = utcTimeOf({ ...dateTime, year: year, month: month, day: Math.min(Number(dateTime.day), lastDay.getUTCDate()) })
			+ Number(days ?? 0) * 86400000;
		const result = new Date(time);
		return Number.isNaN(result.getTime())
			? new Error('Date out of range')
			: localDateTimeFromUtc(result);
	},
	{
		singleNames: [
			{
				name: 'dateTime',
				type: LocalDateTime
			},
			{
				name: 'years',
				type: /*#__PURE__*/ optionalType(Integer)
			},
			{
				name: 'months',
				type: /*#__PURE__*/ optionalType(Integer)
			},
			{
				name: 'days',
				type: /*#__PURE__*/ optionalType(Integer)
			},
		]
	}
);
export const toLocalDateTime = /*#__PURE__*/ _createFunction(
	function toLocalDateTime(
		date: Date,
		timeZone: string,
	) {
		try {
			return localDateTimeInZone(date, createZoneFormat(timeZone));
		}
		catch (error) {
			return error as Error;
		}
	},
	{
		singleNames: [
			{
				name: 'date',
				type: _Date
			},
			{
				name: 'timeZone',
				type: _Text
			},
		]
	}
);
export const toDate = /*#__PURE__*/ _createFunction(
	function toDate(
		dateTime: LocalDateTime,
		timeZone: string,
	) {
		if (!isExistingLocalDateTime(dateTime)) {
			return new Error('No such date');
		}
		let format: Intl.DateTimeFormat;
		try {
			format = createZoneFormat(timeZone);
		}
		catch (error) {
			return error as Error;
		}
		const wanted = utcTimeOf(dateTime);
		const offsetAt = (time: number) => utcTimeOf(localDateTimeInZone(new Date(time), format)) - time;
		// Die Abstände zu UTC vor und nach einer möglichen Zeitumstellung.
		const offsetBefore = offsetAt(wanted - 86400000);
		const offsetAfter = offsetAt(wanted + 86400000);
		const matches = [wanted - offsetBefore, wanted - offsetAfter]
			.filter(time => time + offsetAt(time) === wanted);
		// Doppelte Uhrzeit: die erste. Fehlende Uhrzeit (kein Treffer): um die Lücke nach vorne.
		const result = new Date(matches.length
			? Math.min(...matches)
			: wanted - offsetBefore);
		return Number.isNaN(result.getTime())
			? new Error('Date out of range')
			: result;
	},
	{
		singleNames: [
			{
				name: 'dateTime',
				type: LocalDateTime
			},
			{
				name: 'timeZone',
				type: _Text
			},
		]
	}
);
export const toIsoDateText = /*#__PURE__*/ _createFunction(
	function toIsoDateText(
		date: Date,
	) {
		return date.toISOString();
	},
	{
		singleNames: [
			{
				name: 'date',
				type: _Date
			},
		]
	}
);
//#endregion Date
//#region List
export const length = /*#__PURE__*/ _createFunction(
	function length(
		values: any[] | undefined,
	): number {
		if (!values) {
			return 0;
		}
		return values.length;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
		]
	}
);
export const getElement = /*#__PURE__*/ _createFunction(
	function getElement<T>(
		values: T[] | undefined,
		index: RuntimeInteger,
	): T | undefined {
		// Ein bigint-Index liegt jenseits von 2^53, also außerhalb jeder Liste
		return typeof index === 'number'
			? values?.[index - 1]
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'index',
				type: PositiveInteger
			},
		]
	}
);
export const setElement = /*#__PURE__*/ _createFunction(
	function setElement<T>(
		values: T[],
		index: RuntimeInteger,
		value: T,
	): T[] {
		const copy = [...values];
		copy[Number(index) - 1] = value;
		return copy;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ List(Any)
			},
			{
				name: 'index',
				type: PositiveInteger
			},
			{
				name: 'value',
			},
		]
	}
);
export const map = /*#__PURE__*/ _createFunction(
	function map<T, U>(
		values: T[] | undefined,
		transform: (value: T, index: number) => U,
	): U[] | undefined {
		if (!values) {
			return;
		}
		// Schleifen statt Array-Methoden mit Index-Adapter: kein zusätzlicher Aufruf und keine Closure je
		// Aufruf, und im CPU-Profil steht der Jul-Callback direkt unter map (gilt für alle Listenfunktionen
		// hier). Jul-Listen haben keine Lücken, das Verhalten ist dasselbe.
		const mappedValues: U[] = [];
		for (let index = 0; index < values.length; index++) {
			mappedValues.push(transform(values[index]!, index + 1));
		}
		return mappedValues.length
			? mappedValues
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'transform',
				type: _Function
			},
		]
	}
);
export const filter = /*#__PURE__*/ _createFunction(
	function filter<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): T[] | undefined {
		if (!values) {
			return;
		}
		const filtered: T[] = [];
		for (let index = 0; index < values.length; index++) {
			const value = values[index]!;
			if (predicate(value, index + 1)) {
				filtered.push(value);
			}
		}
		return filtered.length
			? filtered
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const filterMap = /*#__PURE__*/ _createFunction(
	function filterMap<T, U>(
		values: T[] | undefined,
		transform: (value: T, index: number) => U | undefined,
	): U[] | undefined {
		if (!values) {
			return;
		}
		const mappedValues: U[] = [];
		for (let index = 0; index < values.length; index++) {
			const mapped = transform(values[index]!, index + 1);
			if (mapped !== undefined) {
				mappedValues.push(mapped);
			}
		}
		return mappedValues.length
			? mappedValues
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'transform',
				type: _Function
			},
		]
	}
);
export const flatten = /*#__PURE__*/ _createFunction(
	function flatten<T>(
		values: (T[] | undefined)[] | undefined,
	): T[] | undefined {
		if (!values) {
			return;
		}
		// Schleife statt flatMap: flatMap inlinet V8 nicht, es läuft über einen langsamen C++-Pfad.
		const flattened: T[] = [];
		for (let outerIndex = 0; outerIndex < values.length; outerIndex++) {
			const inner = values[outerIndex];
			if (inner !== undefined) {
				for (let index = 0; index < inner.length; index++) {
					flattened.push(inner[index]!);
				}
			}
		}
		return flattened.length
			? flattened
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(/*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))))
			},
		]
	}
);
export const sort = /*#__PURE__*/ _createFunction(
	function sort<T>(
		values: T[] | undefined,
		compare: (first: T, second: T) => 'less' | 'equal' | 'greater',
	): T[] | undefined {
		if (!values) {
			return;
		}
		// Array.prototype.sort braucht einen Vergleicher, benannt für CPU-Profile
		const compareJs = (first: T, second: T): number => {
			switch (compare(first, second)) {
				case 'less':
					return -1;
				case 'greater':
					return 1;
				default:
					return 0;
			}
		};
		if (!values.includes(undefined as T)) {
			return [...values].sort(compareJs);
		}
		// Array.prototype.sort stellt undefined ans Ende, ohne den Vergleicher zu fragen. Verpackt sieht es Empty nicht.
		return values
			.map(value => ({ value: value }))
			.sort((first, second) => compareJs(first.value, second.value))
			.map(({ value }) => value);
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'compare',
				type: _Function
			},
		]
	}
);
export const slice = /*#__PURE__*/ _createFunction(
	function slice<T>(
		values: T[] | undefined,
		start: RuntimeInteger,
		end: RuntimeInteger | undefined,
	): T[] | undefined {
		if (!values) {
			return;
		}
		// Array.slice zählt negative Positionen vom Ende, hier liegen sie vor dem ersten Element.
		const sliced = values.slice(
			Math.max(Number(start) - 1, 0),
			end === undefined
				? undefined
				: Math.max(Number(end), 0)
		);
		return sliced.length ? sliced : undefined;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'start',
				type: Integer
			},
			{
				name: 'end',
				type: /*#__PURE__*/ optionalType(Integer)
			},
		]
	}
);
export const range = /*#__PURE__*/ _createFunction(
	function range(start: RuntimeInteger, end: RuntimeInteger): RuntimeInteger[] | undefined {
		if (start > end) {
			return;
		}
		const values: RuntimeInteger[] = [];
		if (typeof start === 'number' && typeof end === 'number') {
			for (let value = start; value <= end; value++) {
				values.push(value);
			}
			return values;
		}
		// Grenzen jenseits des sicheren Bereichs: exakt mit bigint, jeder Wert kanonisch
		const bigEnd = _toBigInt(end);
		for (let value = _toBigInt(start); value <= bigEnd; value++) {
			values.push(_toCanonicalInteger(value));
		}
		return values;
	},
	{
		rest: {
			name: 'bounds',
			type: [Integer, Integer],
		}
	}
);
export const findFirst =/*#__PURE__*/ _createFunction(
	function findFirst<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): T | undefined {
		if (!values) {
			return;
		}
		for (let index = 0; index < values.length; index++) {
			const value = values[index]!;
			if (predicate(value, index + 1)) {
				return value;
			}
		}
		return;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const findFirstIndex = /*#__PURE__*/ _createFunction(
	function findFirstIndex<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): number | undefined {
		if (!values) {
			return;
		}
		for (let index = 0; index < values.length; index++) {
			if (predicate(values[index]!, index + 1)) {
				return index + 1;
			}
		}
		return;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const findLast = /*#__PURE__*/ _createFunction(
	function findLast<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): T | undefined {
		if (!values) {
			return;
		}
		for (let index = values.length - 1; index >= 0; index--) {
			const value = values[index]!;
			if (predicate(value, index + 1)) {
				return value;
			}
		}
		return;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const findLastIndex = /*#__PURE__*/ _createFunction(
	function findLastIndex<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): number | undefined {
		if (!values) {
			return;
		}
		for (let index = values.length - 1; index >= 0; index--) {
			if (predicate(values[index]!, index + 1)) {
				return index + 1;
			}
		}
		return;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const getLastElement = /*#__PURE__*/ _createFunction(
	function getLastElement<T>(values: T[] | undefined): T | undefined {
		return values?.[values.length - 1];
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
		]
	}
);
export const forEach = /*#__PURE__*/ _createFunction(
	function forEach<T>(
		values: T[] | undefined,
		callback: (value: T, index: number) => void,
	) {
		if (!values) {
			return;
		}
		for (let index = 0; index < values.length; index++) {
			callback(values[index]!, index + 1);
		}
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'callback',
				type: _Function
			},
		]
	}
);
export const exists = /*#__PURE__*/ _createFunction(
	function exists<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): boolean {
		if (!values) {
			return false;
		}
		for (let index = 0; index < values.length; index++) {
			if (predicate(values[index]!, index + 1)) {
				return true;
			}
		}
		return false;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);

export const all = /*#__PURE__*/ _createFunction(
	function all<T>(
		values: T[] | undefined,
		predicate: (value: T, index: number) => boolean,
	): boolean {
		if (!values) {
			return true;
		}
		for (let index = 0; index < values.length; index++) {
			if (!predicate(values[index]!, index + 1)) {
				return false;
			}
		}
		return true;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const toDictionary = /*#__PURE__*/ _createFunction(
	function toDictionary(
		values: any[] | undefined,
		getKey: (value: any, index: number) => string,
		getValue: (value: any, index: number) => any,
	): RuntimeDictionary | undefined {
		if (!values) {
			return;
		}
		const dictionary: RuntimeDictionary = {};
		let position = 1;
		for (let index = 0; index < values.length; index++) {
			const oldValue = values[index];
			const key = getKey(oldValue, position);
			const newValue = getValue(oldValue, position);
			setOwnField(dictionary, key, newValue);
			position++;
		}
		return dictionary;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'getKey',
				type: _Function
			},
			{
				name: 'getValue',
				type: _Function
			},
		]
	}
);
export const aggregate = /*#__PURE__*/ _createFunction(
	function aggregate<T, U>(
		values: T[] | undefined,
		_accumulatorType: unknown,
		initialValue: U,
		callback: (accumulator: U, value: T, index: number) => U,
	): U {
		if (!values) {
			return initialValue;
		}
		let accumulator = initialValue;
		for (let index = 0; index < values.length; index++) {
			accumulator = callback(accumulator, values[index]!, index + 1);
		}
		return accumulator;
	},
	{
		singleNames: [
			{
				name: 'values',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(Any))
			},
			{
				name: 'AccumulatorType',
			},
			{
				name: 'initialValue',
			},
			{
				name: 'callback',
				type: _Function
			},
		]
	}
);
//#endregion List
//#region Dictionary
export const getField = /*#__PURE__*/ _createFunction(
	function getField<T>(
		dictionary: { [key: string]: T; } | undefined,
		key: string,
	): T | undefined {
		return dictionary != null && Object.hasOwn(dictionary, key)
			? dictionary[key]
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'key',
				type: _Text
			},
		]
	}
);
export const hasField = /*#__PURE__*/ _createFunction(
	function hasField(
		dictionary: { [key: string]: unknown; } | undefined,
		key: string,
	): boolean {
		// Der eigene Schlüssel zählt, auch mit leerem Wert. Nicht über den Prototyp (toString).
		return dictionary != null
			&& Object.hasOwn(dictionary, key);
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'key',
				type: _Text
			},
		]
	}
);
export const removeField = /*#__PURE__*/ _createFunction(
	function removeField<T>(
		dictionary: { [key: string]: T; } | undefined,
		key: string,
	): { [key: string]: T; } | undefined {
		if (!dictionary) {
			return;
		}
		const newDictionary: { [key: string]: T; } = {};
		let hasField = false;
		for (const oldKey in dictionary) {
			if (oldKey !== key) {
				newDictionary[oldKey] = dictionary[oldKey]!;
				hasField = true;
			}
		}
		return hasField
			? newDictionary
			: undefined;
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'key',
				type: _Text
			},
		]
	}
);
export const setField = /*#__PURE__*/ _createFunction(
	function setField<T>(
		dictionary: { [key: string]: T; } | undefined,
		key: string,
		value: T,
	): { [key: string]: T; } {
		return {
			...dictionary,
			[key]: value,
		};
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'key',
				type: _Text
			},
			{
				name: 'value',
			},
		]
	}
);
export const toList = /*#__PURE__*/ _createFunction(
	function toList<T>(
		dictionary: { [key: string]: T; } | undefined,
	): T[] | undefined {
		if (!dictionary) {
			return;
		}
		return getSortedKeys(dictionary).map(key => dictionary[key]!);
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
		]
	}
);
export const mapFields = /*#__PURE__*/ _createFunction(
	function mapFields<T, U>(
		dictionary: { [key: string]: T; } | undefined,
		transform: (value: T, key: string) => U,
	): { [key: string]: U; } | undefined {
		if (!dictionary) {
			return;
		}
		const mappedDictionary: { [key: string]: U; } = {};
		for (const key of getSortedKeys(dictionary)) {
			setOwnField(mappedDictionary, key, transform(dictionary[key]!, key));
		}
		return mappedDictionary;
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'transform',
				type: _Function
			},
		]
	}
);
export const findField = /*#__PURE__*/ _createFunction(
	function findField<T>(
		dictionary: { [key: string]: T; } | undefined,
		predicate: (value: T, key: string) => boolean,
	): T | undefined {
		if (!dictionary) {
			return;
		}
		for (const key of getSortedKeys(dictionary)) {
			const value = dictionary[key]!;
			if (predicate(value, key)) {
				return value;
			}
		}
		return;
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
export const findKey = /*#__PURE__*/ _createFunction(
	function findKey<T>(
		dictionary: { [key: string]: T; } | undefined,
		predicate: (value: T, key: string) => boolean,
	): string | undefined {
		if (!dictionary) {
			return;
		}
		for (const key of getSortedKeys(dictionary)) {
			if (predicate(dictionary[key]!, key)) {
				return key;
			}
		}
		return;
	},
	{
		singleNames: [
			{
				name: 'dictionary',
				type: /*#__PURE__*/ optionalType(/*#__PURE__*/ Dictionary(Any))
			},
			{
				name: 'predicate',
				type: _Function
			},
		]
	}
);
//#endregion Dictionary
//#region Stream
//#region helper
type Listener<T> = (value: T) => void;

class StreamClass<T> {
	constructor(
		/**
		 * Aktualisiert diesen Stream und alle Dependencies und benachrichtigt Subscriber.
		 */
		public readonly getValue: () => T,
	) {
		this.getValue = getValue;
	}

	/**
	 * Bei Quell-Streams (z.B. mit interval$ oder createStream) wird immer sofort ein Startwert mit push eingetragen.
	 * 
	 * Falls abgeleiteter Stream (createDerived$, map$, combine$, etc):
	 * lastValue wird lazy gesetzt.
	 * Wenn getValue noch nicht aufgerufen wurde, dann ist lastValue noch null.
	 */
	lastValue: T | null = null;
	lastProcessId?: number;
	completed: boolean = false;
	/**
	 * Steckt hinter diesem Stream Arbeit der Runtime (Timer, Anfrage)? Mit 'running' endet er mit seinem letzten Abonnenten, und die
	 * Arbeit mit ihm. 'possible': Innere Streams können sie noch mitbringen. Ein abgeleiteter Stream übernimmt das von seinen Quellen,
	 * siehe listenTo. Was nur aus createStream kommt, bleibt.
	 */
	runtimeWork: 'none' | 'possible' | 'running' = 'none';
	/** Wer nie einen Abonnenten hatte, läuft weiter. */
	lostLastListener: boolean = false;
	/** Nur bei 'possible': abgeleitete Streams, die 'running' übernehmen, sobald es hier gilt */
	onRuntimeWork: (() => void)[] | undefined = undefined;
	listeners: Listener<T>[] = [];
	onCompletedListeners: (() => void)[] = [];

	push(value: T, processId: number): void {
		if (processId === this.lastProcessId) {
			return;
		}
		if (isEqual(value, this.lastValue)) {
			return;
		}
		if (this.completed) {
			throw new Error('Can not push to completed stream.');
		}
		this.lastValue = value;
		this.lastProcessId = processId;
		// Über eine Kopie, denn ein Listener kann sich währenddessen abmelden: das splice in
		// unsubscribe würde sonst den nächsten Listener überspringen lassen.
		[...this.listeners].forEach(listener => listener(value));
	}
	/**
	 * Der neue Wert eines abgeleiteten Streams. Anders als bei push ist ein beendeter Stream kein Fehler: Ein anderer Listener der Quelle
	 * kann ihn bei demselben Wert beendet haben, oder die Berechnung selbst.
	 */
	forward(value: T): void {
		if (!this.completed) {
			this.push(value, processId);
		}
	}
	/**
	 * Gibt einen unsubscribe callback zurück.
	 * Wertet den listener beim subscriben sofort aus, wenn evaluateOnSubscribe = true.
	 */
	subscribe(listener: Listener<T>, evaluateOnSubscribe: boolean = true): () => void {
		if (evaluateOnSubscribe) {
			listener(this.getValue());
		}
		if (this.completed) {
			return () => { };
		}
		this.listeners.push(listener);
		return () => {
			if (this.completed) {
				return;
			}
			const index = this.listeners.indexOf(listener);
			if (index === -1) {
				throw new Error('Can not unsubscribe listener, because listener was not subscribed.');
			}
			this.listeners.splice(index, 1);
			if (!this.listeners.length) {
				this.lostLastListener = true;
				this.completeIfAbandoned();
			}
		};
	}
	/**
	 * Abonniert eine Quelle dieses abgeleiteten Streams und übernimmt von ihr runtimeWork, auch nachträglich: Hinter einem
	 * flatSwitchMap$ über einem Zustand steckt erst Arbeit, wenn ein innerer Stream sie mitbringt.
	 * Gibt einen unsubscribe callback zurück.
	 */
	listenTo<TSource>(source$: StreamClass<TSource>, listener: Listener<TSource>, evaluateOnSubscribe: boolean = true): () => void {
		const unsubscribe = source$.subscribe(listener, evaluateOnSubscribe);
		if (source$.runtimeWork === 'none' || this.runtimeWork === 'running') {
			return unsubscribe;
		}
		if (source$.runtimeWork === 'running') {
			this.startRuntimeWork();
			return unsubscribe;
		}
		if (source$.completed) {
			return unsubscribe;
		}
		this.runtimeWork = 'possible';
		const adopt = () => {
			this.startRuntimeWork();
		};
		(source$.onRuntimeWork ??= []).push(adopt);
		return () => {
			const index = source$.onRuntimeWork?.indexOf(adopt) ?? -1;
			if (index !== -1) {
				source$.onRuntimeWork!.splice(index, 1);
			}
			unsubscribe();
		};
	}
	startRuntimeWork(): void {
		if (this.runtimeWork === 'running') {
			return;
		}
		this.runtimeWork = 'running';
		const adopters = this.onRuntimeWork;
		this.onRuntimeWork = undefined;
		adopters?.forEach(adopt => {
			adopt();
		});
		this.completeIfAbandoned();
	}
	completeIfAbandoned(): void {
		if (this.runtimeWork === 'running' && this.lostLastListener && !this.listeners.length) {
			this.complete();
		}
	}
	complete(): void {
		if (this.completed) {
			return;
		}
		this.completed = true;
		// dispose listeners
		this.listeners = [];
		this.onRuntimeWork = undefined;
		this.onCompletedListeners.forEach(onCompletedListener => {
			onCompletedListener();
		});
		this.onCompletedListeners = [];
	}
	/**
	 * Wenn der Stream schon completed ist wird der callback sofort aufgerufen.
	 */
	onCompleted(callback: () => void): void {
		if (this.completed) {
			callback();
		}
		else {
			this.onCompletedListeners.push(callback);
		}
	}
}
/**
 * Für die Ausgabe von Werten in test-runtime.ts.
 */

//#region create

function _create$<T>(initialValue: T): StreamClass<T> {
	const stream$: StreamClass<T> = new StreamClass(
		() =>
			stream$.lastValue as T,
	);
	stream$.push(initialValue, processId);
	return stream$;
}

function _completed$<T>(value: T): StreamClass<T> {
	const $ = _create$(value);
	$.complete();
	return $;
}

//#region timer

/**
 * Ruft callback nach delayMilliseconds auf, mit repeats nach jedem weiteren delayMilliseconds wieder. Liefert die Funktion, die den Timer löscht.
 */
export type TimerStarter = (delayMilliseconds: number, repeats: boolean, callback: () => void) => () => void;

/** Die Operationen des Typs Clock der core-lib. */
interface ClockService {
	getCurrentDate: () => Date;
	getCurrentTimeZone: () => string;
	startTimer: TimerStarter;
}

// Als Funktionsdeklaration, weil systemClock sie schon beim Laden braucht.
function startRealTimer(delayMilliseconds: number, repeats: boolean, callback: () => void): () => void {
	if (repeats) {
		const intervalId = setInterval(callback, delayMilliseconds);
		return () => clearInterval(intervalId);
	}
	const timeoutId = setTimeout(callback, delayMilliseconds);
	return () => clearTimeout(timeoutId);
}

//#endregion timer

type HttpResponseType =
	| 'blob'
	| 'text'
	;

/**
 * Der Timeout gilt für die ganze Anfrage einschließlich des Lesens der Antwort. Er ist Pflicht,
 * damit der Stream sicher endet, auch wenn der Server nie antwortet.
 */
function httpRequest$(
	url: string,
	method: string,
	timeoutMilliseconds: number,
	headers: { [key: string]: string; } | undefined,
	body: any,
	responseType: HttpResponseType,
): StreamClass<undefined | HttpResult> {
	const abortController = new AbortController();
	const response$ = _create$<undefined | HttpResult>(undefined);
	response$.runtimeWork = 'running';
	// Gemerkt statt am Abbruchgrund erkannt: Beim Lesen der Antwort kommt im Browser eine Kopie des Grunds an.
	let timedOut = false;
	const stopTimeout = startRealTimer(timeoutMilliseconds, false, () => {
		timedOut = true;
		abortController.abort();
	});
	response$.onCompleted(() => {
		stopTimeout();
		abortController.abort();
	});
	fetch(url, {
		method: method,
		headers: headers ?? undefined,
		body: body,
		signal: abortController.signal,
	}).then<HttpResult>(response => {
		if (!response.ok) {
			return response.text().then(text => ({ type: 'status', status: response.status, body: text }));
		}
		switch (responseType) {
			case 'text':
				return response.text();
			case 'blob':
				return response.blob();
			default: {
				const assertNever: never = responseType;
				throw new Error(`Unexpected HttpResponseType ${assertNever}`);
			}
		}
	}).catch<HttpResult>(error =>
		// Auch der Abbruch durch complete kommt hier an, der Stream ist dann schon beendet.
		timedOut
			? { type: 'timeout' }
			: { type: 'network', message: getNetworkErrorMessage(error) }
	).then(result => {
		// Erst nach dem catch: Der Wurf eines Listeners ist kein Fehler der Anfrage.
		processId++;
		response$.forward(result);
	}).finally(() => {
		response$.complete();
	});
	return response$;
}

/** In Node nennt erst die Ursache den Grund, die Meldung selbst ist immer „fetch failed“. */
function getNetworkErrorMessage(error: Error): string {
	return error.cause instanceof Error
		? `${error.message}: ${error.cause.message}`
		: error.message;
}

/**
 * Startwert undefined (Empty), nach delayMilliseconds einmal value, dann beendet. Wird der Stream vorher
 * beendet, wird der Timeout gelöscht und nichts mehr gepusht.
 */
function _delay$<T>(delayMilliseconds: number, value: T, clock: ClockService): StreamClass<T | undefined> {
	const delayed$ = _create$<T | undefined>(undefined);
	delayed$.runtimeWork = 'running';
	const stopTimeout = clock.startTimer(delayMilliseconds, false, () => {
		processId++;
		delayed$.push(value, processId);
		delayed$.complete();
	});
	delayed$.onCompleted(stopTimeout);
	return delayed$;
}

/**
 * Startwert 0, nach jedem Intervall von delayMilliseconds die Anzahl der vergangenen Intervalle. Mit count
 * nach count Intervallen beendet, bei 0 sofort. Beendet wird das Intervall gelöscht.
 */
function _interval$(delayMilliseconds: number, count: RuntimeInteger | undefined, clock: ClockService): StreamClass<number> {
	const interval$ = _create$(0);
	interval$.runtimeWork = 'running';
	if (count === 0) {
		interval$.complete();
		return interval$;
	}
	const stopInterval = clock.startTimer(delayMilliseconds, true, () => {
		processId++;
		const elapsed = interval$.lastValue! + 1;
		interval$.push(elapsed, processId);
		if (elapsed === count) {
			interval$.complete();
		}
	});
	interval$.onCompleted(stopInterval);
	return interval$;
}

//#endregion create

//#region transform

function createDerived$<T>(getValue: () => T): StreamClass<T> {
	const derived$: StreamClass<T> = new StreamClass(
		() => {
			if (processId === derived$.lastProcessId
				|| derived$.completed) {
				return derived$.lastValue!;
			}
			return getValue();
		},
	);
	return derived$;
}

function _map$<TSource, TTarget>(
	source$: StreamClass<TSource>,
	mapFunction: (value: TSource) => TTarget,
): StreamClass<TTarget> {
	let lastSourceValue: TSource | null = null;
	const mapped$: StreamClass<TTarget> = createDerived$(
		() => {
			const currentSourceValue = source$.getValue();
			if (isEqual(currentSourceValue, lastSourceValue)) {
				mapped$.lastProcessId = processId;
				return mapped$.lastValue!;
			}
			const currentMappedValue = mapFunction(currentSourceValue);
			lastSourceValue = currentSourceValue;
			mapped$.forward(currentMappedValue);
			return mapped$.lastValue as TTarget;
		},
	);
	const unsubscribe = mapped$.listenTo(source$, () => {
		mapped$.getValue();
	});
	mapped$.onCompleted(() => {
		unsubscribe();
	});
	source$.onCompleted(() => {
		mapped$.complete();
	});
	return mapped$;
}

/** map$, das sich den letzten Stand merkt. map$ rechnet jeden Wert der Quelle genau einmal um. */
function _aggregate$<TSource, TAccumulator>(
	source$: StreamClass<TSource>,
	initialValue: TAccumulator,
	callback: (accumulator: TAccumulator, value: TSource) => TAccumulator,
): StreamClass<TAccumulator> {
	let accumulator = initialValue;
	return _map$(source$, value => {
		accumulator = callback(accumulator, value);
		return accumulator;
	});
}

function _combine$<T>(
	...source$s: StreamClass<T>[]
): StreamClass<T[] | undefined> {
	const combined$: StreamClass<T[] | undefined> = createDerived$(
		() => {
			const lastValues = combined$.lastValue!;
			// Ohne Sources ist der Wert Empty.
			const currentValues = source$s.length
				? source$s.map(source$ => source$.getValue())
				: undefined;
			if (isEqual(currentValues, lastValues)) {
				combined$.lastProcessId = processId;
				return lastValues;
			}
			combined$.forward(currentValues);
			return combined$.lastValue as T[] | undefined;
		},
	);
	const unsubscribes = source$s.map(source$ =>
		combined$.listenTo(source$, () => {
			combined$.getValue();
		}));
	combined$.onCompleted(() => {
		unsubscribes.forEach(unsubscribe => {
			unsubscribe();
		});
	});
	// Vor dem Beenden den Wert berechnen, ein completed Stream liefert nur noch seinen letzten Wert.
	combined$.getValue();
	// combined ist complete, wenn alle Sources complete sind. Ohne Sources ist es das von Anfang an.
	const completeIfDone = () => {
		if (source$s.every(source$ => source$.completed)) {
			combined$.complete();
		}
	};
	source$s.forEach(source$ => {
		source$.onCompleted(completeIfDone);
	});
	completeIfDone();
	return combined$;
}

function _take$<T>(source$: StreamClass<T>, count: RuntimeInteger): StreamClass<T> {
	let counter = 0;
	const mapped$ = _create$<T>(source$.lastValue!);
	const unsubscribe = mapped$.listenTo(
		source$,
		(value) => {
			mapped$.forward(value);
			counter++;
			if (counter === count) {
				mapped$.complete();
			}
		},
		false);
	mapped$.onCompleted(() => {
		unsubscribe();
	});
	source$.onCompleted(() => {
		mapped$.complete();
	});
	return mapped$;
}

function _takeUntil$<T>(source$: StreamClass<T>, notifier$: StreamClass<any>): StreamClass<T> {
	const mapped$ = _map$(source$, x => x);
	const unsubscribeNotifier = notifier$.subscribe(
		() => {
			mapped$.complete();
		},
		false);
	notifier$.onCompleted(() => {
		mapped$.complete();
	});
	mapped$.onCompleted(() => {
		unsubscribeNotifier();
	});
	return mapped$;
}

/** Liefert die Werte aller inneren Streams, sein Wert ist der zuletzt gelieferte. source$$ hat sonst niemand und endet mit. */
function flatMerge$<T>(source$$: StreamClass<StreamClass<T>>): StreamClass<T> {
	// Nur die laufenden: Ein beendeter liefert nichts mehr, er würde sonst bei jeder Abfrage mitgelesen und nie frei.
	const activeInners = new Set<{ inner$: StreamClass<T>; unsubscribe: () => void; }>();
	const flat$: StreamClass<T> = createDerived$(
		() => {
			// Die Quellen aktualisieren sich beim Abfragen und melden Neues über die listener unten.
			source$$.getValue();
			activeInners.forEach(({ inner$ }) => {
				inner$.getValue();
			});
			return flat$.lastValue as T;
		},
	);
	flat$.runtimeWork = 'possible';
	// flat ist complete, wenn outerSource und alle innerSources complete sind
	const completeIfDone = () => {
		if (source$$.completed && !activeInners.size) {
			flat$.complete();
		}
	};
	flat$.listenTo(source$$, inner$ => {
		const unsubscribe = flat$.listenTo(inner$, value => {
			flat$.forward(value);
		});
		if (inner$.completed) {
			return;
		}
		if (flat$.completed) {
			// Der erste Wert von inner$ hat ihn beendet.
			unsubscribe();
			return;
		}
		const activeInner = { inner$: inner$, unsubscribe: unsubscribe };
		activeInners.add(activeInner);
		inner$.onCompleted(() => {
			activeInners.delete(activeInner);
			completeIfDone();
		});
	});
	flat$.onCompleted(() => {
		source$$.complete();
		activeInners.forEach(({ unsubscribe }) => {
			unsubscribe();
		});
		activeInners.clear();
	});
	source$$.onCompleted(completeIfDone);
	return flat$;
}

/** Liefert die Werte des letzten inneren Streams. source$$ hat sonst niemand und endet mit. */
function flatSwitch$<T>(source$$: StreamClass<StreamClass<T>>): StreamClass<T> {
	let unsubscribeInner: (() => void) | undefined;
	const flat$: StreamClass<T> = createDerived$(
		() => {
			const lastValue = flat$.lastValue!;
			const currentValue = source$$.getValue().getValue();
			if (isEqual(currentValue, lastValue)) {
				flat$.lastProcessId = processId;
				return lastValue;
			}
			flat$.forward(currentValue);
			return flat$.lastValue as T;
		},
	);
	flat$.runtimeWork = 'possible';
	flat$.listenTo(source$$, inner$ => {
		const unsubscribePrevious = unsubscribeInner;
		unsubscribeInner = undefined;
		const unsubscribe = flat$.listenTo(inner$, () => {
			flat$.getValue();
		});
		// Erst nach dem Abonnieren: Liefert transform$ denselben Stream erneut, verlöre er sonst kurz den letzten Abonnenten.
		unsubscribePrevious?.();
		if (flat$.completed) {
			// Der erste Wert von inner$ hat ihn beendet.
			unsubscribe();
			return;
		}
		unsubscribeInner = unsubscribe;
	});
	flat$.onCompleted(() => {
		source$$.complete();
		unsubscribeInner?.();
	});
	// flat ist complete, wenn outerSource und die aktuelle innerSource complete sind
	source$$.onCompleted(() => {
		source$$.getValue().onCompleted(() => {
			flat$.complete();
		});
	});
	return flat$;
}

function flatMap$<T, U>(
	source$: StreamClass<T>,
	transform$: (value: T) => StreamClass<U>,
	merge: boolean,
): StreamClass<U> {
	const mapped$ = _map$(
		source$,
		transform$,
	);
	if (merge) {
		return flatMerge$(mapped$);
	}
	else {
		return flatSwitch$(mapped$);
	}
}

//#endregion transform
//#endregion helper
//#region core
export const complete = /*#__PURE__*/ _createFunction(
	function complete(stream$: StreamClass<any>): undefined {
		stream$.complete();
	},
	{
		singleNames: [
			{
				name: 'stream$',
				type: _StreamType
			},
		]
	}
);
export const subscribe = /*#__PURE__*/ _createFunction(
	function subscribe<T>(stream$: StreamClass<T>, listener: Listener<T>) {
		return stream$.subscribe(listener);
	},
	{
		singleNames: [
			{
				name: 'stream$',
				type: _StreamType
			},
			{
				name: 'listener',
				type: _Function
			},
		]
	}
);
export const getCurrentValue = /*#__PURE__*/ _createFunction(
	function getCurrentValue<T>(stream$: StreamClass<T>): T {
		return stream$.getValue();
	},
	{
		singleNames: [
			{
				name: 'stream$',
				type: _StreamType
			},
		]
	}
);
//#endregion core
//#region create
export const createStream = /*#__PURE__*/ _createFunction(
	function createStream(ValueType: any, initialValue: any) {
		const value$ = _create$(initialValue);
		return {
			value$: value$,
			push: _createFunction(
				(value: any) => {
					processId++;
					value$.push(value, processId);
				},
				{
					singleNames: [
						{
							name: 'value',
							type: ValueType
						},
					]
				}
			),
		};
	},
	{
		singleNames: [
			{
				name: 'ValueType',
				type: Type
			},
			{
				name: 'initialValue',
			},
		]
	}
);
export const completed$ = /*#__PURE__*/ _createFunction(
	_completed$,
	{
		singleNames: [
			{
				name: 'initialValue',
			},
		]
	}
);
export const interval$ = /*#__PURE__*/ _createFunction(
	_interval$,
	{
		singleNames: [
			{
				name: 'delayMilliseconds',
				type: Float
			},
			{
				name: 'count',
				type: /*#__PURE__*/ optionalType(Integer)
			},
			{
				name: 'clock',
				type: Clock
			},
		]
	}
);
export const delay$ = /*#__PURE__*/ _createFunction(
	_delay$,
	{
		singleNames: [
			{
				name: 'delayMilliseconds',
				type: Float
			},
			{
				name: 'value',
			},
			{
				name: 'clock',
				type: Clock
			},
		]
	}
);
//#endregion create
//#region transform
export const map$ = /*#__PURE__*/ _createFunction(
	function map$<T, U>(source$: StreamClass<T>, transform: (value: T) => U) {
		return _map$(source$, transform);
	},
	{
		singleNames: [
			{
				name: 'source$',
				type: _StreamType
			},
			{
				name: 'transform',
				type: _Function
			}
		]
	}
);
export const aggregate$ = /*#__PURE__*/ _createFunction(
	function aggregate$<T, U>(
		source$: StreamClass<T>,
		_accumulatorType: unknown,
		initialValue: U,
		callback: (accumulator: U, value: T) => U,
	) {
		return _aggregate$(source$, initialValue, callback);
	},
	{
		singleNames: [
			{
				name: 'source$',
				type: _StreamType
			},
			{
				name: 'AccumulatorType',
			},
			{
				name: 'initialValue',
			},
			{
				name: 'callback',
				type: _Function
			}
		]
	}
);
export const flatMergeMap$ = /*#__PURE__*/ _createFunction(
	function flatMergeMap$<T, U>(source$: StreamClass<T>, transform$: (value: T) => StreamClass<U>) {
		return flatMap$(source$, transform$, true);
	},
	{
		singleNames: [
			{
				name: 'source$',
				type: _StreamType
			},
			{
				name: 'transform$',
				type: _Function
			}
		]
	}
);
export const flatSwitchMap$ = /*#__PURE__*/ _createFunction(
	function flatSwitchMap$<T, U>(source$: StreamClass<T>, transform$: (value: T) => StreamClass<U>) {
		return flatMap$(source$, transform$, false);
	},
	{
		singleNames: [
			{
				name: 'source$',
				type: _StreamType
			},
			{
				name: 'transform$',
				type: _Function
			}
		]
	}
);
export const combine$ = /*#__PURE__*/ _createFunction(
	_combine$,
	{
		rest: {
			name: 'sources',
			type: /*#__PURE__*/ optionalType(/*#__PURE__*/ List(_StreamType))
		}
	}
);
export const take$ = /*#__PURE__*/ _createFunction(
	_take$,
	{
		singleNames: [
			{
				name: 'source$',
				type: _StreamType
			},
			{
				name: 'count',
				type: PositiveInteger
			}
		]
	}
);
export const takeUntil$ = /*#__PURE__*/ _createFunction(
	_takeUntil$,
	{
		singleNames: [
			{
				name: 'source$',
				type: _StreamType
			},
			{
				name: 'notifier$',
				type: _StreamType
			}
		]
	}
);
//#endregion transform
//#endregion Stream
//#region Utility
export const repeat = /*#__PURE__*/ _createFunction(
	function repeat(
		count: RuntimeInteger,
		callback: (index: number) => void,
	) {
		for (let index = 1; index <= Number(count); index++) {
			callback(index);
		}
	},
	{
		singleNames: [
			{
				name: 'count',
				type: Integer
			},
			{
				name: 'callback',
				type: _Function
			},
		]
	}
);
export const runJs = /*#__PURE__*/ _createFunction(
	// Indirektes eval, läuft im globalen Scope. Eine eigene Funktion statt eval selbst, sonst hinge
	// _createFunction die params an das globale eval. Über globalThis statt als Bezeichner: Ein
	// Bezeichner eval könnte ein direktes eval sein, ein Minimizer ließe dann im ganzen Bundle jede
	// unbenutzte Definition stehen.
	function runJs(js: string) {
		return globalThis.eval(js);
	},
	{
		singleNames: [{
			name: 'js',
			type: _Text
		}]
	}
);
// TODO dynamische imports erlauben??
// export const _import = _createFunction(require, {
// 	singleNames: [{
// 		name: 'path',
// 		type: (x) => typeof x === 'string'
// 	}]
// });
//#endregion Utility
//#endregion Functions
//#endregion builtins