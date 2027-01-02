// Laufzeit für `jul test`: Register, Instrumentierung und Ausgabe der Tests.
// Getrennt von runtime.ts, damit nichts davon in einen normalen Build gelangt. Importiert wird
// dieses Modul nur von *.test.jul-Dateien (siehe Emitter) und vom Compiler, der _runTests aufruft -
// beide über denselben Pfad, sonst hätten sie getrennte Register.

import {
	_createFunction,
	_Fraction,
	_Function,
	_isOfType,
	_isOptionalFieldType,
	_julTypeSymbol,
	_shortValueToString,
	_takeAssertionViolation,
	_Text,
	_toBigInt,
	_toCanonicalInteger,
	_typeToString,
	equal,
	isPlainObject,
	normalizeRational,
	valueToString,
} from './runtime.js';
import type { AssertionViolation, BuiltInType, Params, RuntimeDictionary, RuntimeInteger, RuntimeType } from './runtime.js';

/**
 * Stelle des test-Aufrufs im .jul-Quelltext, 1-basiert. Setzt der Emitter als drittes Argument,
 * es gehört nicht zur Signatur in der core-lib.
 */
export interface TestLocation {
	file: string;
	row: number;
	column: number;
}
interface RegisteredTest {
	name: string;
	location: TestLocation | undefined;
	run: (options: TestRunOptions) => TestPass | TestFailure;
}
/** Die Einstellungen von testProperty, siehe core-lib.jul. */
interface PropertySettings {
	cases?: RuntimeInteger;
	maxListLength?: RuntimeInteger;
}
const registeredTests: RegisteredTest[] = [];
/**
 * Registriert nur, ausgeführt wird erst über _runTests. Ein Test ist bestanden, wenn der Callback
 * durchläuft, ohne ein assert zu verletzen. Was er liefert, zählt nicht.
 */
export const test = /*#__PURE__*/ _createFunction(
	function test(name: string, callback: () => unknown, location?: TestLocation) {
		registeredTests.push({
			name,
			location,
			run: options => {
				const failure = runCase(callback);
				return failure
					? getTestFailure(failure, options.getErrorLocation)
					: { failure: undefined };
			},
		});
	},
	{
		singleNames: [
			{
				name: 'name',
				type: _Text
			},
			{
				name: 'callback',
				type: _Function
			},
		]
	}
);
/**
 * Registriert einen Test für viele Werte. Die Stelle setzt der Emitter wie bei test, hier als viertes Argument.
 */
export const testProperty = /*#__PURE__*/ _createFunction(
	function testProperty(name: string, callback: Function, settings: PropertySettings | undefined, location?: TestLocation) {
		registeredTests.push({
			name,
			location,
			// Der Name und die Datei gehören zum Startwert: Sonst bekäme ein Test andere Werte, sobald davor einer dazukommt.
			run: options => runProperty(callback, settings, `${location?.file.replaceAll('\\', '/')}\n${name}`, options),
		});
	},
	{
		singleNames: [
			{
				name: 'name',
				type: _Text
			},
			{
				name: 'callback',
				type: _Function
			},
			{ name: 'settings' },
		]
	}
);
//#region Coverage

const coverageCounters = /*#__PURE__*/ new Map<string, Float64Array>();

/**
 * Für jul test --coverage: die Zähler einer Datei, je Funktionsliteral unter seiner Knoten-Id.
 * Ruft das erzeugte Modul beim Laden auf (EmitOptions.coverage). Float64Array statt Uint32Array:
 * Ein Überlauf nach 2^32 Aufrufen fiele auf 0 und meldete das Literal als nicht gelaufen.
 */
export function _coverageCounters(filePath: string, size: number): Float64Array {
	const counters = new Float64Array(size);
	coverageCounters.set(filePath, counters);
	return counters;
}

/**
 * Die Zähler aller bisher geladenen Dateien, unter dem Pfad, den der Emitter eingesetzt hat. Leert
 * das Register.
 */
export function _takeCoverageCounters(): Map<string, Float64Array> {
	const result = new Map(coverageCounters);
	coverageCounters.clear();
	return result;
}

//#endregion Coverage

/**
 * Warum ein Test fehlschlug oder eine Testdatei sich nicht laden ließ.
 */
export interface TestFailure {
	/**
	 * Das verletzte assert oder die Exception, z.B.
	 * `assert failed: Summe: equal(1 2) returned false`. Mehrzeilig, wenn ein assert seine Zwischenwerte zeigt.
	 */
	failure: string;
	/**
	 * threw: eine andere Exception als die eines verletzten assert, oder testProperty fand keine Werte.
	 */
	failureKind: 'assert' | 'threw';
	/**
	 * Das verletzte assert. Bei threw, wo die Exception im .jul-Quelltext entstand (siehe
	 * ErrorLocator).
	 */
	failureLocation?: TestLocation;
	/**
	 * Der Stacktrace der Exception, wie ihn die Laufzeit liefert, ohne die Meldung davor.
	 */
	stack?: string;
	cases?: undefined;
}

interface TestPass {
	failure: undefined;
	/** Nur bei testProperty */
	cases?: PropertyCases;
	failureKind?: undefined;
	failureLocation?: undefined;
	stack?: undefined;
}

/** Mit wie vielen Fällen ein testProperty bestanden hat. */
export interface PropertyCases {
	count: number;
	/** Das waren alle Werte der Parametertypen, keine Stichprobe. */
	isComplete: boolean;
}

export type TestResult = {
	name: string;
	location: TestLocation | undefined;
	durationMs: number;
} & (TestPass | TestFailure);

/**
 * Die Stelle im .jul-Quelltext, an der eine Exception entstand. Ohne Angabe die erste Stelle im
 * Stack, die in eine .jul-Datei zeigt. Die gibt es nur, wenn die Laufzeit Source Maps auf den Stack
 * anwendet (Node). Im Browser rechnet der Aufrufer selbst zurück.
 */
export type ErrorLocator = (error: Error) => TestLocation | undefined;

export interface TestRunOptions {
	/** Nur diese Tests, die übrigen werden übersprungen. */
	isSelected?: (test: Pick<TestResult, 'name' | 'location'>) => boolean;
	/** Nach dem ersten fehlgeschlagenen Test ist Schluss, die übrigen werden übersprungen. */
	stopAfterFailure?: boolean;
	getErrorLocation?: ErrorLocator;
	/** Für testProperty: Ein anderer Seed ergibt andere Werte. */
	seed?: number;
	/** Für testProperty: Zahl der Fälle jedes Tests, geht vor seine eigene Einstellung. */
	caseCount?: number;
}

/**
 * Führt alle bisher registrierten Tests aus und entfernt sie aus dem Register. Jedes Ergebnis geht
 * an report, sobald es feststeht; wie es dargestellt wird, entscheidet der Aufrufer.
 */
export function _runTests(
	report: (result: TestResult) => void,
	options: TestRunOptions = {},
): { testCount: number; failedCount: number; skippedCount: number; } {
	const { isSelected, stopAfterFailure } = options;
	const allTests = registeredTests.splice(0);
	const tests = isSelected
		? allTests.filter(isSelected)
		: allTests;
	let testCount = 0;
	let failedCount = 0;
	for (const registered of tests) {
		testCount++;
		const startTime = performance.now();
		const outcome = registered.run(options);
		const durationMs = performance.now() - startTime;
		if (outcome.failure !== undefined) {
			failedCount++;
		}
		report({
			name: registered.name,
			location: registered.location,
			...outcome,
			durationMs: durationMs,
		});
		if (stopAfterFailure && failedCount) {
			break;
		}
	}
	return {
		testCount: testCount,
		failedCount: failedCount,
		skippedCount: allTests.length - testCount,
	};
}

/** Ruft einen Test einmal auf. undefined, wenn dabei nichts scheitert. */
function runCase(callback: () => unknown): LoadFailure | undefined {
	// Ein Bruch aus dem Laden der Module oder einem früheren Fall gehört nicht zu diesem.
	_takeAssertionViolation();
	try {
		callback();
	}
	catch (error) {
		return _catchLoadFailure(error);
	}
	finally {
		}
	// Auch wenn JS-Code die Exception abgefangen hat und der Test danach durchläuft.
	const violation = _takeAssertionViolation();
	return violation && { error: violation.error, violation: violation };
}

function getTestFailure({ error, violation }: LoadFailure, getErrorLocation: ErrorLocator = getJulStackLocation): TestFailure {
	return violation
		? getViolationFailure(violation)
		: getThrownFailure(error, getErrorLocation);
}

function getViolationFailure(violation: AssertionViolation): TestFailure {
	return {
		failure: violation.text,
		failureKind: 'assert',
		failureLocation: { file: violation.file, row: violation.row, column: violation.column },
		...getStack(violation.error),
	};
}

function getThrownFailure(error: unknown, getErrorLocation: ErrorLocator): TestFailure {
	const failureLocation = error instanceof Error
		? getErrorLocation(error)
		: undefined;
	return {
		failure: `threw ${String(error)}`,
		failureKind: 'threw',
		...failureLocation && { failureLocation: failureLocation },
		...error instanceof Error && getStack(error),
	};
}

function getStack(error: Error): Pick<TestFailure, 'stack'> {
	const frames = getStackFrames(error);
	return frames.length
		? { stack: frames.join('\n') }
		: {};
}

/**
 * Die Zeilen des Stacktrace ohne die Meldung davor, die selbst mehrzeilig sein kann.
 */
function getStackFrames(error: Error): string[] {
	const stack = error.stack ?? '';
	const head = `${String(error)}\n`;
	return stack.startsWith(head)
		? stack.slice(head.length).split('\n')
		: stack.split('\n').slice(1);
}

/**
 * Warum ein Modul beim Laden oder ein Test scheiterte: die Exception und der Bruch eines assert, der sie auslöste.
 */
export interface LoadFailure {
	error: unknown;
	violation: AssertionViolation | undefined;
}

/**
 * Im catch um ein Modul des Bundles: Holt den Bruch sofort ab. Später gehörte er nicht mehr sicher
 * zu diesem Fehler, weil danach weitere Module laufen und scheitern können.
 */
export function _catchLoadFailure(error: unknown): LoadFailure {
	return { error: error, violation: _takeAssertionViolation() };
}

/**
 * Was beim Laden einer Testdatei schiefging, im Format eines fehlgeschlagenen Tests: ein verletztes
 * assert auf oberster Ebene eines geladenen Moduls oder eine andere Exception.
 */
export function _getLoadFailure(
	failure: LoadFailure,
	getErrorLocation?: ErrorLocator,
): TestFailure {
	return getTestFailure(failure, getErrorLocation);
}

/**
 * Die erste Stelle im Stack, die in eine .jul-Datei zeigt. Die gibt es nur mit Source Maps (siehe
 * testProject). Frames in der Runtime und im Compiler fallen so von selbst heraus. Die Datei steht so
 * da wie im Stack, als Pfad oder file-URL: Die Runtime läuft auch im Browser und kennt kein
 * Arbeitsverzeichnis, relativ macht sie der Aufrufer.
 */
function getJulStackLocation(error: Error): TestLocation | undefined {
	for (const frame of getStackFrames(error)) {
		const match = /((?:file:\/\/)?[^\s()]+\.jul):(\d+):(\d+)/.exec(frame);
		if (match) {
			const [, pathOrUrl, row, column] = match;
			return {
				file: pathOrUrl!,
				row: Number(row),
				column: Number(column),
			};
		}
	}
	return undefined;
}

//#region testProperty ausführen

/** Fest, damit ohne --seed jeder Lauf dieselben Werte prüft. */
const defaultSeed = 1;
const defaultCaseCount = 100;
const defaultMaxListLength = 20;
/** Mehr bringt kaum kleinere Beispiele, kostet bei langsamen Tests aber Sekunden. */
const maxShrinkAttempts = 1000;

interface PropertyParameter {
	name: string;
	type: RuntimeType;
	generator: ValueGenerator;
}

/**
 * Ruft callback mit erzeugten Werten auf, bis ein Fall scheitert, und sucht dazu das einfachste Gegenbeispiel. Gibt es
 * höchstens so viele Werte wie Fälle, läuft jeder genau einmal.
 */
function runProperty(...args: Parameters<typeof runPropertyCases>): TestPass | TestFailure {
	try {
		return runPropertyCases(...args);
	}
	catch (error) {
		// Aus dem Callback kann er nicht kommen, dessen Exceptions fängt runCase.
		if (error instanceof NoValuesError) {
			return { failure: error.message, failureKind: 'threw' };
		}
		throw error;
	}
}

function runPropertyCases(
	callback: Function,
	settings: PropertySettings | undefined,
	testId: string,
	{ getErrorLocation = getJulStackLocation, seed = defaultSeed, caseCount = Number(settings?.cases ?? defaultCaseCount) }: TestRunOptions,
): TestPass | TestFailure {
	const { params } = callback as Function & { params?: Params; };
	const parameters = getPropertyParameters(params, Number(settings?.maxListLength ?? defaultMaxListLength));
	const runWith = (values: unknown[]): LoadFailure | undefined =>
		runCase(() => params?.rest
			? callback(...values.slice(0, -1), ...values.at(-1) as unknown[] | undefined ?? [])
			: callback(...values));
	const random = _createRandom(hashText(`${seed}\n${testId}`));
	const allCases = enumerateCases(parameters, caseCount);
	const cases: PropertyCases = { count: allCases?.length ?? caseCount, isComplete: allCases !== undefined };
	for (let caseNumber = 1; caseNumber <= cases.count; caseNumber++) {
		const values = allCases?.[caseNumber - 1]
			?? parameters.map(({ name, generator }) => withParameterName(name, () => generator.generate(random)));
		const failure = runWith(values);
		if (failure) {
			const simplified = simplifyFailingValues(values, parameters, runWith, getErrorLocation);
			const testFailure = getTestFailure(simplified?.failure ?? failure, getErrorLocation);
			const rows = [
				testFailure.failure,
				`case ${caseNumber} of ${allCases ? `all ${cases.count}` : `${cases.count}, seed ${seed}`}${simplified ? ', simplified' : ''}:`,
				...parameters.map(({ name }, index) => `  ${name} = ${generatedValueToString((simplified?.values ?? values)[index])}`),
			];
			return { ...testFailure, failure: rows.join('\n') };
		}
	}
	return { failure: undefined, cases: cases };
}

/** Der Test lässt sich nicht ausführen, die Meldung ist fertig. */
class NoValuesError extends Error { }

/**
 * Alle Kombinationen von Werten der Parameter, je einmal. undefined, wenn es mehr als maxCount sind oder keine: Warum es
 * keine gibt, meldet das Erzeugen.
 */
function enumerateCases(parameters: readonly PropertyParameter[], maxCount: number): unknown[][] | undefined {
	const allCases = combineValues(
		parameters.map(({ name, generator }) => () => withParameterName(name, () => generator.enumerate(maxCount))),
		maxCount);
	return allCases?.length
		? allCases
		: undefined;
}

function withParameterName<T>(parameterName: string, getValue: () => T): T {
	try {
		return getValue();
	}
	catch (error) {
		throw createNoValuesError(parameterName, error);
	}
}

/** Wirft NoValuesError, wenn sich für einen Parameter keine Werte erzeugen lassen. */
function getPropertyParameters(params: Params | undefined, maxListLength: number): PropertyParameter[] {
	const allParams = [...params?.singleNames ?? [], ...params?.rest ? [params.rest] : []];
	if (!allParams.length) {
		throw new NoValuesError('testProperty needs a callback with at least one named parameter.');
	}
	const parameters: PropertyParameter[] = [];
	for (const { name, type, getType } of allParams) {
		const generator = getType
			? new Error('Its type depends on another parameter.')
			: type === undefined
				? new Error('It has no type.')
				: _createValueGenerator(type, maxListLength);
		if (generator instanceof Error) {
			throw createNoValuesError(name, generator);
		}
		parameters.push({ name: name, type: type, generator: generator });
	}
	return parameters;
}

function createNoValuesError(parameterName: string, error: unknown): NoValuesError {
	return new NoValuesError(`Can not generate values for parameter '${parameterName}': ${error instanceof Error ? error.message : String(error)}`);
}

/**
 * Die einfachsten gefundenen Werte, die am selben Fehler scheitern, und dieser Fehler. undefined, wenn er sich mit ihnen
 * nicht nachstellen lässt. Dann hängt der Test nicht nur an seinen Werten.
 */
function simplifyFailingValues(
	values: unknown[],
	parameters: readonly PropertyParameter[],
	runWith: (values: unknown[]) => LoadFailure | undefined,
	getErrorLocation: ErrorLocator,
): { values: unknown[]; failure: LoadFailure; } | undefined {
	const getKey = (candidate: unknown[]): string | undefined => {
		const failure = runWith(candidate);
		return failure && getFailureKey(failure, getErrorLocation);
	};
	const { stackTraceLimit } = Error;
	let key: string | undefined;
	let simplified = values;
	// jul test zeichnet Stacktraces ohne Grenze auf. Bei einer endlosen Rekursion dauerte das Verkleinern so Minuten.
	Error.stackTraceLimit = 10;
	try {
		// Mit derselben Grenze wie die Kandidaten, die gefundene Stelle kann daran hängen.
		key = getKey(values);
		if (key === undefined) {
			return undefined;
		}
		simplified = _shrinkValue(
			values,
			parameters.map(({ type }) => type),
			candidate => getKey(candidate as unknown[]) === key,
			maxShrinkAttempts) as unknown[];
	}
	finally {
		Error.stackTraceLimit = stackTraceLimit;
	}
	const failure = runWith(simplified);
	return failure && { values: simplified, failure: failure };
}

/**
 * Gleich bei demselben Fehler. Ohne die Meldung, in ihr stehen oft Werte. Wo eine endlose Rekursion den Stack füllt,
 * ist Zufall.
 */
function getFailureKey({ error, violation }: LoadFailure, getErrorLocation: ErrorLocator): string {
	if (violation) {
		return `assert ${violation.file}:${violation.row}:${violation.column}`;
	}
	if (!(error instanceof Error)) {
		return 'threw a value';
	}
	const location = error instanceof RangeError
		? undefined
		: getErrorLocation(error);
	return `threw ${error.name} ${location?.file}:${location?.row}:${location?.column}`;
}

/** Ab so vielen gleichen Einträgen hintereinander steht einer mit der Anzahl da. */
const minCollapsedCount = 4;

/** In JUL-Schreibweise, aber `[(17× 0) 5]` statt 17 Nullen: Sonst gehen in einer langen Liste die übrigen unter. */
function generatedValueToString(value: unknown): string {
	if (Array.isArray(value)) {
		const groups: { text: string; count: number; }[] = [];
		value.forEach(element => {
			const text = generatedValueToString(element);
			const last = groups.at(-1);
			if (last?.text === text) {
				last.count++;
			}
			else {
				groups.push({ text: text, count: 1 });
			}
		});
		return `[${groups.map(({ text, count }) => count < minCollapsedCount
			? Array.from({ length: count }, () => text).join(' ')
			: `(${count}× ${text})`).join(' ')}]`;
	}
	if (typeof value === 'object' && value !== null && isPlainObject(value)) {
		return `[${Object.entries(value).map(([key, field]) => `${key} = ${generatedValueToString(field)}`).join(' ')}]`;
	}
	return valueToString(value);
}

/** FNV-1a: Ähnliche Texte ergeben weit auseinanderliegende Startwerte. */
function hashText(text: string): number {
	let hash = 0x811C9DC5;
	for (let index = 0; index < text.length; index++) {
		hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
	}
	return hash >>> 0;
}

//#endregion testProperty ausführen

//#region Werte für testProperty

/** mulberry32: Zufall mit festem Seed, liefert Zahlen von 0 (inklusive) bis 1 (exklusive). */
export function _createRandom(seed: number): RandomSource {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let mixed = state;
		mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
	};
}

export type RandomSource = () => number;

/** Ganze Zahl von 0 bis max, beide inklusive */
function randomIndex(random: RandomSource, max: number): number {
	return Math.floor(random() * (max + 1));
}

function pickRandom<T>(random: RandomSource, items: readonly T[]): T {
	return items[randomIndex(random, items.length - 1)]!;
}

//#region Erzeugen

/**
 * Ein Typ, übersetzt in einen Generator.
 */
interface ValueNode {
	/**
	 * @param depth Wie viele rekursive Typen noch aufgelöst werden dürfen. Darunter kommt der kürzeste Weg zu
	 * einem Wert. Er kann depth unterschreiten, endet aber immer, weil die Höhe dabei mit jeder Ebene abnimmt.
	 * @param maxListLength Höchstlänge einer Liste oder eines Dictionarys auf dieser Ebene.
	 */
	generate(random: RandomSource, depth: number, maxListLength: number): unknown;
	/**
	 * Alle Werte des Typs, jeder einmal. undefined, wenn es mehr als maxCount sind oder sie sich nicht aufzählen lassen.
	 */
	enumerate(maxCount: number): unknown[] | undefined;
	/** Wie viele rekursive Typen der flachste Wert auflöst. Infinity, wenn es keinen endlichen Wert gibt. */
	getHeight(): number;
}

interface LazyNode extends ValueNode {
	/** Schon beim Aufzählen: Der Typ enthält sich selbst und hat beliebig viele Werte. */
	isEnumerating: boolean;
	target: ValueNode | undefined;
	height: number;
}

type LazyNodes = Map<RuntimeType, LazyNode>;

/** So viele Ebenen rekursiver Typen werden zufällig gewählt. */
const maxGeneratedDepth = 4;
/** So oft wird ein Wert für And neu gezogen, bis er alle Bedingungen erfüllt. */
const maxGenerateAttempts = 1000;

/**
 * Trägt den Typ, für den sich keine Werte erzeugen lassen.
 */
class UngeneratableTypeError extends Error { }

export interface ValueGenerator {
	/** Derselbe Seed in random ergibt dieselben Werte. Wirft, wenn sich für ein And zu lange kein passender findet. */
	generate: (random: RandomSource) => unknown;
	/**
	 * Alle Werte des Typs, jeder einmal. undefined, wenn es mehr als maxCount sind oder sie sich nicht aufzählen lassen,
	 * so bei jeder Liste: Ihre Höchstlänge steht nicht im Typ.
	 */
	enumerate: (maxCount: number) => unknown[] | undefined;
}

/**
 * Ein Generator für Werte des Typs. Error, wenn sich der Typ oder ein Teil davon nicht erzeugen lässt, die Meldung
 * nennt den Teil.
 */
export function _createValueGenerator(type: RuntimeType, maxListLength: number): ValueGenerator | Error {
	const lazyNodes: LazyNodes = new Map();
	try {
		const node = createValueNode(type, lazyNodes);
		setLazyHeights(lazyNodes);
		for (const [lazyType, lazyNode] of lazyNodes) {
			if (lazyNode.height === Infinity) {
				throw new UngeneratableTypeError(`Every value of type ${_typeToString(lazyType)} is infinite.`);
			}
		}
		return {
			generate: random => node.generate(random, maxGeneratedDepth, maxListLength),
			enumerate: maxCount => node.enumerate(maxCount),
		};
	}
	catch (error) {
		if (error instanceof UngeneratableTypeError) {
			return error;
		}
		throw error;
	}
}

/** Fixpunkt: Jede Runde legt mindestens eine Höhe endgültig fest, bis sich keine mehr ändert. */
function setLazyHeights(lazyNodes: LazyNodes): void {
	let changed = true;
	while (changed) {
		changed = false;
		for (const node of lazyNodes.values()) {
			const height = 1 + node.target!.getHeight();
			if (height < node.height) {
				node.height = height;
				changed = true;
			}
		}
	}
}

function createValueNode(type: RuntimeType, lazyNodes: LazyNodes): ValueNode {
	if (typeof type === 'function') {
		return createPredicateNode(type, lazyNodes);
	}
	if (typeof type !== 'object' || type === null || type instanceof _Fraction) {
		return createChoiceLeafNode([type]);
	}
	if (Array.isArray(type)) {
		return createTupleNode(type, lazyNodes);
	}
	if (!(_julTypeSymbol in type)) {
		return createRecordNode(type as RuntimeDictionary, lazyNodes);
	}
	const builtInType = type as BuiltInType;
	switch (builtInType[_julTypeSymbol]) {
		case 'empty':
			return createChoiceLeafNode([undefined]);
		case 'boolean':
			return createChoiceLeafNode([false, true]);
		case 'integer':
		case 'float':
		case 'bound':
			return createNumberNode([builtInType]);
		case 'fraction':
			return createLeafNode(random => generateFraction(random, false));
		case 'decimal':
			return createLeafNode(random => generateFraction(random, true));
		case 'text':
			return createLeafNode(generateText);
		case 'date':
			return createLeafNode(generateDate);
		case 'error':
			return createLeafNode(random => new Error(generateText(random)));
		case 'typeOf':
			return createChoiceLeafNode([builtInType.value]);
		case 'keyOf': {
			const keys = Object.keys(builtInType.dictionary as object);
			return keys.length
				? createChoiceLeafNode(keys)
				: throwUngeneratable(type);
		}
		case 'list': {
			const elementNode = createValueNode(builtInType.ElementType, lazyNodes);
			return {
				generate: (random, depth, maxListLength) =>
					generateElements(random, elementNode, depth, maxListLength),
				enumerate: cannotEnumerate,
				getHeight: () => elementNode.getHeight(),
			};
		}
		case 'dictionary': {
			const elementNode = createValueNode(builtInType.ElementType, lazyNodes);
			return {
				generate: (random, depth, maxListLength) => {
					const result: Record<string, unknown> = {};
					generateElements(random, elementNode, depth, maxListLength).forEach(element => {
						result[generateKey(random)] = element;
					});
					return result;
				},
				enumerate: cannotEnumerate,
				getHeight: () => elementNode.getHeight(),
			};
		}
		case 'tuple':
			return createTupleNode(builtInType.ElementTypes, lazyNodes);
		case 'dictionaryLiteral':
			return createRecordNode(builtInType.Fields, lazyNodes);
		case 'optionalField':
			return createValueNode(builtInType.Type, lazyNodes);
		case 'or':
			return createChoiceNode(builtInType.ChoiceTypes.map(choice => createValueNode(choice, lazyNodes)), type);
		case 'and':
			return createIntersectionNode(builtInType, lazyNodes);
		case 'lazy':
			return createLazyNode(builtInType, lazyNodes);
		// Ein einzelnes Not sagt nicht, was der Wert ist, nur in And schränkt es ein.
		case 'not':
		case 'any':
		case 'blob':
		case 'regex':
		case 'stream':
		case 'function':
		case 'type':
			return throwUngeneratable(type);
		default: {
			const assertNever: never = builtInType;
			throw new Error(`Unexpected BuiltInType ${(assertNever as BuiltInType)[_julTypeSymbol]}`);
		}
	}
}

function throwUngeneratable(type: RuntimeType): never {
	throw new UngeneratableTypeError(`Can not generate values of type ${getGeneratedTypeText(type)}.`);
}

/** Ohne den JS-Quelltext eines Prädikats */
function getGeneratedTypeText(type: RuntimeType): string {
	return typeof type === 'function'
		? 'predicate'
		: _typeToString(type);
}

function cannotEnumerate(): undefined {
	return undefined;
}

function createLeafNode(
	generate: (random: RandomSource) => unknown,
	enumerate: ValueNode['enumerate'] = cannotEnumerate,
): ValueNode {
	return { generate, enumerate, getHeight: () => 0 };
}

/** Ein Typ mit genau diesen Werten */
function createChoiceLeafNode(values: readonly unknown[]): ValueNode {
	return createLeafNode(
		random => pickRandom(random, values),
		maxCount => values.length <= maxCount ? [...values] : undefined);
}

/** Jede Kombination aus je einem Wert jeder Quelle, die letzte wechselt am schnellsten. undefined wie bei ValueNode.enumerate. */
function combineValues(sources: readonly (() => unknown[] | undefined)[], maxCount: number): unknown[][] | undefined {
	let combinations: unknown[][] = [[]];
	for (const getValues of sources) {
		const values = getValues();
		if (!values || combinations.length * values.length > maxCount) {
			return undefined;
		}
		combinations = combinations.flatMap(combination => values.map(value => [...combination, value]));
	}
	return combinations;
}

function createTupleNode(elementTypes: readonly RuntimeType[], lazyNodes: LazyNodes): ValueNode {
	const nodes = elementTypes.map(elementType => createValueNode(elementType, lazyNodes));
	return {
		generate: (random, depth, maxListLength) =>
			nodes.map(node => node.generate(random, depth, maxListLength)),
		enumerate: maxCount => combineValues(nodes.map(node => () => node.enumerate(maxCount)), maxCount),
		getHeight: () => Math.max(0, ...nodes.map(node => node.getHeight())),
	};
}

function createRecordNode(fieldTypes: RuntimeDictionary, lazyNodes: LazyNodes): ValueNode {
	const fields = Object.entries(fieldTypes).map(([name, fieldType]) => ({
		name: name,
		isOptional: _isOptionalFieldType(fieldType),
		node: createValueNode(fieldType, lazyNodes),
	}));
	return {
		generate: (random, depth, maxListLength) => {
			const result: Record<string, unknown> = {};
			fields.forEach(({ name, isOptional, node }) => {
				if (isOptional && (node.getHeight() > depth || random() < 0.5)) {
					return;
				}
				result[name] = node.generate(random, depth, maxListLength);
			});
			return result;
		},
		enumerate: maxCount => combineValues(
			fields.map(({ name, isOptional, node }) => () => {
				const entries = node.enumerate(maxCount)?.map(value => ({ [name]: value }));
				return isOptional && entries
					? [{}, ...entries]
					: entries;
			}),
			maxCount)?.map(entries => Object.assign({}, ...entries)),
		getHeight: () => Math.max(0, ...fields.map(({ isOptional, node }) => isOptional ? 0 : node.getHeight())),
	};
}

function createChoiceNode(nodes: readonly ValueNode[], type: RuntimeType): ValueNode {
	if (!nodes.length) {
		return throwUngeneratable(type);
	}
	return {
		generate: (random, depth, maxListLength) => {
			const reachableNodes = nodes.filter(node => node.getHeight() <= depth);
			const node = reachableNodes.length
				? pickRandom(random, reachableNodes)
				: nodes.reduce((lowest, candidate) => candidate.getHeight() < lowest.getHeight() ? candidate : lowest);
			return node.generate(random, depth, maxListLength);
		},
		enumerate: maxCount => {
			const values: unknown[] = [];
			for (const node of nodes) {
				const choiceValues = node.enumerate(maxCount);
				if (!choiceValues) {
					return undefined;
				}
				values.push(...getValuesNotIn(choiceValues, values));
				if (values.length > maxCount) {
					return undefined;
				}
			}
			return values;
		},
		getHeight: () => Math.min(...nodes.map(node => node.getHeight())),
	};
}

/** Die Werte aus values, die in existingValues nicht vorkommen */
function getValuesNotIn(values: readonly unknown[], existingValues: readonly unknown[]): unknown[] {
	// Nach dem Text gruppiert: Jeden mit jedem zu vergleichen dauerte bei vielen Fällen lange.
	const existingByText = Map.groupBy(existingValues, value => valueToString(value));
	return values.filter(value =>
		!existingByText.get(valueToString(value))?.some(existing => equal(value, existing)));
}

/**
 * Gezogen wird reihum aus den Teilen, für die es einen Generator gibt, die übrigen (etwa Not) prüfen nur.
 * Zahlenbereiche werden vorher geschnitten: Aus GreaterInteger(0) allein träfe kaum ein Wert LessInteger(10).
 */
function createIntersectionNode(type: BuiltInType & { ChoiceTypes: RuntimeType[]; }, lazyNodes: LazyNodes): ValueNode {
	const parts = flattenIntersection(type);
	const numberTypes = parts.filter(isNumberType);
	const nodes: ValueNode[] = [];
	let firstError: UngeneratableTypeError | undefined;
	const addNode = (createNode: () => ValueNode): void => {
		try {
			nodes.push(createNode());
		}
		catch (error) {
			if (!(error instanceof UngeneratableTypeError)) {
				throw error;
			}
			firstError ??= error;
		}
	};
	if (numberTypes.length) {
		addNode(() => createNumberNode(numberTypes));
	}
	parts.forEach(part => {
		if (!isNumberType(part)) {
			addNode(() => createValueNode(part, lazyNodes));
		}
	});
	if (!nodes.length) {
		throw firstError ?? new UngeneratableTypeError(`Can not generate values of type ${_typeToString(type)}.`);
	}
	return createFilterNode(nodes, type);
}

/** Zieht reihum aus nodes, bis ein Wert den Typ erfüllt. */
function createFilterNode(nodes: readonly ValueNode[], type: RuntimeType): ValueNode {
	return {
		generate: (random, depth, maxListLength) => {
			for (let attempt = 0; attempt < maxGenerateAttempts; attempt++) {
				const value = nodes[attempt % nodes.length]!.generate(random, depth, maxListLength);
				if (_isOfType(value, type)) {
					return value;
				}
			}
			throw new Error(`Found no value of type ${getGeneratedTypeText(type)} in ${maxGenerateAttempts} attempts.`);
		},
		enumerate: maxCount => {
			// Jeder Teil hat alle Werte des Typs. Von vielen Kandidaten passen oft wenige.
			const maxCandidateCount = Math.max(maxCount, maxGenerateAttempts);
			for (const node of nodes) {
				const values = node.enumerate(maxCandidateCount)?.filter(value => _isOfType(value, type));
				if (values) {
					return values.length <= maxCount
						? values
						: undefined;
				}
			}
			return undefined;
		},
		getHeight: () => Math.min(...nodes.map(node => node.getHeight())),
	};
}

/** Ein Prädikat prüft Werte seines Parametertyps. Daraus wird gezogen. */
function createPredicateNode(predicate: Extract<RuntimeType, Function>, lazyNodes: LazyNodes): ValueNode {
	const params = 'params' in predicate
		? predicate.params as Params
		: undefined;
	const parameterType = params?.singleNames?.[0]?.type;
	return parameterType === undefined
		? throwUngeneratable(predicate)
		: createFilterNode([createValueNode(parameterType, lazyNodes)], predicate);
}

function flattenIntersection(type: RuntimeType): RuntimeType[] {
	return typeof type === 'object'
		&& type !== null
		&& _julTypeSymbol in type
		&& (type as BuiltInType)[_julTypeSymbol] === 'and'
		? (type as { ChoiceTypes: RuntimeType[]; }).ChoiceTypes.flatMap(flattenIntersection)
		: [type];
}

function createLazyNode(type: BuiltInType & { getType: () => RuntimeType; }, lazyNodes: LazyNodes): ValueNode {
	const existingNode = lazyNodes.get(type);
	if (existingNode) {
		return existingNode;
	}
	const node: LazyNode = {
		target: undefined,
		isEnumerating: false,
		height: Infinity,
		generate: (random, depth, maxListLength) => node.target!.generate(random, depth - 1, maxListLength),
		enumerate: maxCount => {
			if (node.isEnumerating) {
				return undefined;
			}
			node.isEnumerating = true;
			try {
				return node.target!.enumerate(maxCount);
			}
			finally {
				node.isEnumerating = false;
			}
		},
		getHeight: () => node.height,
	};
	// Vor dem Auflösen eintragen, die Rekursion endet dort.
	lazyNodes.set(type, node);
	try {
		node.target = createValueNode(type.getType(), lazyNodes);
	}
	catch (error) {
		lazyNodes.delete(type);
		throw error;
	}
	return node;
}

//#region Listen

/**
 * Mindestens ein Element: List und Dictionary schließen das Leere aus.
 * Die Höchstlänge wird oft ausgeschöpft: Viele Fehler zeigen sich erst nach vielen Schritten. Listen in Listen
 * sind kürzer, sonst wüchse die Zahl der Werte mit jeder Ebene um den vollen Faktor.
 */
function generateElements(random: RandomSource, elementNode: ValueNode, depth: number, maxListLength: number): unknown[] {
	const length = elementNode.getHeight() > depth
		? 1
		: generateLength(random, maxListLength);
	const maxElementLength = Math.ceil(Math.sqrt(maxListLength));
	return Array.from({ length: length }, () => elementNode.generate(random, depth, maxElementLength));
}

function generateLength(random: RandomSource, maxLength: number): number {
	switch (randomIndex(random, 3)) {
		case 0:
			return maxLength;
		case 1:
			return 1 + randomIndex(random, Math.min(maxLength, 3) - 1);
		default:
			return 1 + randomIndex(random, maxLength - 1);
	}
}

//#endregion Listen

//#region Zahlen

type NumberType = BuiltInType & { readonly [_julTypeSymbol]: 'integer' | 'float' | 'bound'; };

function isNumberType(type: RuntimeType): type is NumberType {
	if (typeof type !== 'object' || type === null || !(_julTypeSymbol in type)) {
		return false;
	}
	const kind = (type as BuiltInType)[_julTypeSymbol];
	return kind === 'integer' || kind === 'float' || kind === 'bound';
}

/** Der Schnitt der Typen. Ist einer davon ganzzahlig, sind es alle Werte. */
function createNumberNode(types: readonly NumberType[]): ValueNode {
	const isInteger = types.some(type =>
		type[_julTypeSymbol] === 'integer' || (type[_julTypeSymbol] === 'bound' && type.Family === 'integer'));
	const matches = (value: unknown): boolean => types.every(type => _isOfType(value, type));
	const greaterValues: RuntimeInteger[] = [];
	const lessValues: RuntimeInteger[] = [];
	types.forEach(type => {
		if (type[_julTypeSymbol] === 'bound') {
			(type.Relation === 'greater' ? greaterValues : lessValues).push(type.Value);
		}
	});
	const greater = greaterValues.length
		? greaterValues.reduce((highest, value) => value > highest ? value : highest)
		: undefined;
	const less = lessValues.length
		? lessValues.reduce((lowest, value) => value < lowest ? value : lowest)
		: undefined;
	const integerRange = isInteger
		? getIntegerRange(greater, less)
		: undefined;
	const generate = integerRange
		? createIntegerGenerator(integerRange)
		: createFloatGenerator(greater, less);
	const enumerate = (maxCount: number): unknown[] | undefined =>
		integerRange && enumerateIntegers(integerRange, maxCount)?.filter(matches);
	const generateMatching = (random: RandomSource): unknown => {
		for (let attempt = 0; attempt < maxGenerateAttempts; attempt++) {
			const value = generate(random);
			if (matches(value)) {
				return value;
			}
		}
		throw new Error(`Found no value of type ${types.map(_typeToString).join(' and ')} in ${maxGenerateAttempts} attempts.`);
	};
	return createLeafNode(generateMatching, enumerate);
}

/** Beide Grenzen gehören dazu. undefined heißt unbegrenzt. */
interface IntegerRange {
	min: bigint | undefined;
	max: bigint | undefined;
}

/** Die Grenzen hier sind exklusiv, eine darf auch ein Float sein. */
function getIntegerRange(greater: RuntimeInteger | undefined, less: RuntimeInteger | undefined): IntegerRange {
	return {
		min: greater === undefined
			? undefined
			: (typeof greater === 'bigint' ? greater : BigInt(Math.floor(greater))) + 1n,
		max: less === undefined
			? undefined
			: (typeof less === 'bigint' ? less : BigInt(Math.ceil(less))) - 1n,
	};
}

/** Aufsteigend, undefined bei mehr als maxCount */
function enumerateIntegers({ min, max }: IntegerRange, maxCount: number): RuntimeInteger[] | undefined {
	if (min === undefined || max === undefined) {
		return undefined;
	}
	const count = max < min
		? 0n
		: max - min + 1n;
	return count <= BigInt(maxCount)
		? Array.from({ length: Number(count) }, (_, index) => _toCanonicalInteger(min + BigInt(index)))
		: undefined;
}

/** Größte Stellenzahl (binär) eines zufälligen Integers, deutlich über dem Wechsel zu bigint bei 53. */
const maxIntegerBits = 70;

/** Randwerte, kleine Zahlen und Zahlen jeder Größenordnung. Was außerhalb liegt, verwirft der Aufrufer. */
function createIntegerGenerator({ min, max }: IntegerRange): (random: RandomSource) => RuntimeInteger {
	const isInRange = (value: bigint): boolean =>
		(min === undefined || value >= min) && (max === undefined || value <= max);
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	const edgeValues = [
		0n, 1n, -1n, maxSafe, -maxSafe, maxSafe + 1n, -maxSafe - 1n,
		...min === undefined ? [] : [min, min + 1n],
		...max === undefined ? [] : [max, max - 1n],
	].filter(isInRange);
	// Der Wert im Bereich, der 0 am nächsten liegt. Von dort aus wird gezählt.
	const anchor = min !== undefined && min > 0n
		? min
		: max !== undefined && max < 0n
			? max
			: 0n;
	const maxDistanceBits = min === undefined || max === undefined
		? maxIntegerBits
		: Math.min(maxIntegerBits, (max - anchor > anchor - min ? max - anchor : anchor - min).toString(2).length);
	return random => {
		const kind = randomIndex(random, 3);
		if (kind === 0 && edgeValues.length) {
			return _toCanonicalInteger(pickRandom(random, edgeValues));
		}
		const distance = randomBits(random, randomIndex(random, kind === 1 ? Math.min(6, maxDistanceBits) : maxDistanceBits));
		const value = random() < 0.5
			? anchor + distance
			: anchor - distance;
		return _toCanonicalInteger(isInRange(value)
			? value
			: anchor + anchor - value);
	};
}

/** Zufällige Zahl mit höchstens bitCount Stellen */
function randomBits(random: RandomSource, bitCount: number): bigint {
	let result = 0n;
	for (let bits = 0; bits < bitCount; bits += 32) {
		result = (result << 32n) | BigInt(Math.floor(random() * 2 ** 32));
	}
	return result & ((1n << BigInt(bitCount)) - 1n);
}

/** Wie createIntegerGenerator, die Grenzen sind exklusiv. Kleine Werte sind einfache Brüche, damit Meldungen lesbar bleiben. */
function createFloatGenerator(greater: RuntimeInteger | undefined, less: RuntimeInteger | undefined): (random: RandomSource) => number {
	const min = greater === undefined ? -Infinity : Number(greater);
	const max = less === undefined ? Infinity : Number(less);
	const edgeValues = [0, 1, 0.5, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE]
		.flatMap(value => value ? [value, -value] : [value])
		.filter(value => value > min && value < max);
	return random => {
		switch (randomIndex(random, 3)) {
			case 0:
				if (edgeValues.length) {
					return pickRandom(random, edgeValues);
				}
				break;
			case 1:
				return (randomIndex(random, 200) - 100) / pickRandom(random, [1, 2, 4, 10]);
			default:
				break;
		}
		if (min !== -Infinity && max !== Infinity) {
			const share = random();
			return min * (1 - share) + max * share;
		}
		// Der Exponent ist gleichmäßig über den ganzen Bereich verteilt.
		const distance = (1 + random()) * 2 ** (randomIndex(random, 2097) - 1074);
		return min !== -Infinity
			? min + distance
			: max !== Infinity
				? max - distance
				: random() < 0.5 ? distance : -distance;
	};
}

function generateFraction(random: RandomSource, isDecimal: boolean): unknown {
	// eslint-disable-next-line no-constant-condition
	while (true) {
		const numerator = randomBits(random, 1 + randomIndex(random, pickRandom(random, [3, 7, 69])))
			* (random() < 0.5 ? 1n : -1n);
		const denominator = isDecimal
			? 2n ** BigInt(randomIndex(random, 3)) * 5n ** BigInt(randomIndex(random, 3))
			: 2n + randomBits(random, randomIndex(random, pickRandom(random, [3, 7, 69])));
		const value = normalizeRational(numerator, denominator);
		if (value instanceof _Fraction) {
			return value;
		}
	}
}

//#endregion Zahlen

//#region Text und Datum

const generatedKeyCharacters = 'abcdefghijklmnopqrstuvwxyz';
/** Auch Zeichen, die in JUL, JSON oder Regex etwas bedeuten, und eines aus zwei UTF-16-Einheiten */
const generatedSpecialCharacters = [' ', '\n', '\t', '§', '"', '\\', '.', '(', '0', '1', '-', 'A', 'ä', 'ß', '€', '😀'];

function generateText(random: RandomSource): string {
	const length = randomIndex(random, pickRandom(random, [0, 3, 20]));
	return Array.from({ length: length }, () => random() < 0.5
		? pickRandom(random, generatedSpecialCharacters)
		: generateLetter(random)).join('');
}

function generateKey(random: RandomSource): string {
	return Array.from({ length: 1 + randomIndex(random, 3) }, () => generateLetter(random)).join('');
}

function generateLetter(random: RandomSource): string {
	return generatedKeyCharacters[randomIndex(random, generatedKeyCharacters.length - 1)]!;
}

/** 0001-01-01 und 9999-12-31, jeweils in UTC: die Jahre mit vierstelliger Schreibweise */
const minGeneratedTime = -62135596800000;
const maxGeneratedTime = 253402300799999;
/** Epoche, davor, Schalttag 2000, Ende des 32-Bit-Zeitstempels */
const edgeTimes = [0, -1, 951782400000, 2147483647000, minGeneratedTime, maxGeneratedTime];

function generateDate(random: RandomSource): Date {
	return new Date(random() < 0.25
		? pickRandom(random, edgeTimes)
		: minGeneratedTime + Math.floor(random() * (maxGeneratedTime - minGeneratedTime + 1)));
}

//#endregion Text und Datum

//#endregion Erzeugen

//#region Verkleinern

/** Liefert, ob der kleinere Wert den Fehler noch zeigt. Dann wird er übernommen. */
type AcceptSmaller<T = unknown> = (candidate: T) => boolean;

/**
 * Sucht zu einem Wert, der einen Fehler zeigt, einen möglichst einfachen, der ihn auch zeigt. Kandidaten außerhalb
 * des Typs werden übersprungen. Begrenzt ist die Zahl der Aufrufe von isFailing, nicht die Zeit: Das Ergebnis
 * hinge sonst vom Rechner ab.
 */
export function _shrinkValue(
	value: unknown,
	type: RuntimeType,
	isFailing: (candidate: unknown) => boolean,
	maxAttempts: number,
): unknown {
	let current = value;
	let attemptCount = 0;
	let changed = true;
	const accept: AcceptSmaller = candidate => {
		if (attemptCount >= maxAttempts || !isCandidateOfType(candidate, type)) {
			return false;
		}
		attemptCount++;
		if (!isFailing(candidate)) {
			return false;
		}
		current = candidate;
		changed = true;
		return true;
	};
	// Ein kleinerer Teil macht oft einen anderen erst entbehrlich, deshalb bis sich nichts mehr ändert.
	while (changed && attemptCount < maxAttempts) {
		changed = false;
		shrinkPart(current, accept);
	}
	return current;
}

/** Ein Prädikat im Typ ist Code des Projekts und kann bei Werten werfen, die der Generator nie erzeugt hat. */
function isCandidateOfType(candidate: unknown, type: RuntimeType): boolean {
	try {
		return _isOfType(candidate, type);
	}
	catch {
		return false;
	}
}

/** Bietet accept einfachere Werte an und arbeitet mit dem jeweils übernommenen weiter. */
function shrinkPart(value: unknown, accept: AcceptSmaller): void {
	if (value === undefined || accept(undefined)) {
		return;
	}
	switch (typeof value) {
		case 'boolean':
			if (value) {
				accept(false);
			}
			return;
		case 'number':
			if (Number.isSafeInteger(value)) {
				shrinkInteger(value, accept);
			}
			else {
				shrinkFloat(value, accept);
			}
			return;
		case 'bigint':
			shrinkInteger(value, accept);
			return;
		case 'string':
			shrinkText(value, accept);
			return;
		case 'object':
			break;
		default:
			return;
	}
	if (Array.isArray(value)) {
		shrinkElements(value, accept, shrinkPart);
	}
	else if (value instanceof _Fraction) {
		shrinkFraction(value, accept);
	}
	else if (value instanceof Date) {
		shrinkInteger(value.getTime(), time => accept(new Date(Number(time))));
	}
	else if (value instanceof Error) {
		shrinkText(value.message, message => accept(new Error(message)));
	}
	else if (value !== null && isPlainObject(value)) {
		shrinkFields(value as Record<string, unknown>, accept);
	}
}

/**
 * Nähert sich 0 mit halbierter Schrittweite, so kommt der kleinste Wert einer Grenze nach wenigen Versuchen.
 */
function shrinkInteger(value: RuntimeInteger, accept: AcceptSmaller<RuntimeInteger>): void {
	let current = _toBigInt(value);
	if (current < 0n && accept(_toCanonicalInteger(-current))) {
		current = -current;
	}
	let step = current;
	while (step !== 0n) {
		const candidate = current - step;
		if (accept(_toCanonicalInteger(candidate))) {
			current = candidate;
			if (current < 0n ? step < current : step > current) {
				step = current;
			}
		}
		else {
			step /= 2n;
		}
	}
}

function shrinkFloat(value: number, accept: AcceptSmaller): void {
	const candidates = [0, 1, -value, Math.trunc(value), Math.sign(value) * Math.floor(Math.sqrt(Math.abs(value)))]
		.concat([1, 2, 3].map(digits => Number(value.toPrecision(digits))));
	for (const candidate of candidates) {
		if (isSimplerFloat(candidate, value) && accept(candidate)) {
			shrinkPart(candidate, accept);
			return;
		}
	}
}

/** Weniger Ziffern sind einfacher als ein kleinerer Betrag: 2 statt 1.9 */
function isSimplerFloat(candidate: number, value: number): boolean {
	const digitDifference = getSignificantDigitCount(candidate) - getSignificantDigitCount(value);
	return digitDifference < 0
		|| (digitDifference === 0
			&& (Math.abs(candidate) < Math.abs(value) || (candidate === -value && value < 0)));
}

function getSignificantDigitCount(value: number): number {
	return value.toExponential().replace(/e.*|\D/g, '').length;
}

/**
 * Gerechnet wird immer mit dem gekürzten Bruch weiter. Mit Zähler und Nenner von vor dem Kürzen könnte ein
 * Kandidat wieder größer sein, und die Suche drehte sich im Kreis.
 */
function shrinkFraction(value: _Fraction, accept: AcceptSmaller): void {
	let current = value;
	const acceptFraction = (numerator: RuntimeInteger, denominator: RuntimeInteger): boolean => {
		const candidate = normalizeRational(_toBigInt(numerator), _toBigInt(denominator));
		if (!(candidate instanceof _Fraction) || !accept(candidate)) {
			return false;
		}
		current = candidate;
		return true;
	};
	if (accept(_toCanonicalInteger(_toBigInt(value.numerator) / _toBigInt(value.denominator)))) {
		return;
	}
	// Bei Decimal führen vom Nenner aus nicht alle Schritte über erlaubte Werte.
	const isOneHalf = value.numerator === 1 && value.denominator === 2;
	if (!isOneHalf && acceptFraction(1, 2)) {
		return;
	}
	shrinkInteger(value.numerator, numerator => acceptFraction(numerator, current.denominator));
	shrinkInteger(current.denominator, denominator => denominator > 0 && acceptFraction(current.numerator, denominator));
}

function shrinkText(value: string, accept: AcceptSmaller<string>): void {
	shrinkElements(
		Array.from(value),
		characters => accept(characters.join('')),
		(character, acceptCharacter) => {
			if (character !== 'a') {
				acceptCharacter('a');
			}
		});
}

/**
 * Erst Blöcke entfernen, die größten zuerst, dann einzelne Elemente, danach jedes übrige für sich verkleinern.
 */
function shrinkElements<T>(
	elements: readonly T[],
	accept: AcceptSmaller<T[]>,
	shrinkElement: (element: T, accept: AcceptSmaller<T>) => void,
): void {
	let current = elements;
	const acceptElements = (candidate: T[]): boolean => {
		if (!accept(candidate)) {
			return false;
		}
		current = candidate;
		return true;
	};
	for (let size = current.length; size >= 1; size = Math.floor(size / 2)) {
		// Von hinten: Was am Ende steht, wirkt sich auf das Frühere nicht aus.
		for (let end = current.length; end > 0; end -= size) {
			const start = Math.max(0, end - size);
			acceptElements([...current.slice(0, start), ...current.slice(end)]);
		}
	}
	for (let index = 0; index < current.length; index++) {
		shrinkElement(current[index]!, candidate =>
			acceptElements([...current.slice(0, index), candidate, ...current.slice(index + 1)]));
	}
}

function shrinkFields(value: Record<string, unknown>, accept: AcceptSmaller): void {
	let current = value;
	const acceptFields = (candidate: Record<string, unknown>): boolean => {
		if (!accept(candidate)) {
			return false;
		}
		current = candidate;
		return true;
	};
	Object.keys(value).forEach(key => {
		const { [key]: removed, ...rest } = current;
		if (!acceptFields(rest)) {
			shrinkPart(removed, candidate => acceptFields({ ...current, [key]: candidate }));
		}
	});
}

//#endregion Verkleinern

//#endregion Werte für testProperty
