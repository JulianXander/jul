import { type CValue, emptyValue, type Representation, takeOwnership, withRepresentation } from './value-representation.js';

interface BuiltinCall extends CValue {
	/** Das Ergebnis ist Teil eines Arguments. Sonst gehört es dem Aufrufer. */
	readonly isBorrowed?: true;
}

/** Das Argument, das nur dem Checker etwas sagt */
export const typeArgumentIndexes: { readonly [name: string]: number | undefined; } = {
	aggregate: 1,
	aggregate$: 1,
	createStream: 0,
};

/**
 * Die Fassung einer core-lib-Funktion für die Darstellungen ihrer Argumente. Liefert den Aufruf. getResult: die Darstellung, die der Typ
 * des Aufrufs verlangt
 */
type Builtin = (args: readonly CValue[], getResult: () => Representation) => BuiltinCall;

/** Was es für native schon gibt. Die Namen sind die der core-lib, die Implementierungen stehen in runtime/runtime.c. */
/** Werte der core-lib, die keine Funktion sind. */
export const builtinValues: { readonly [name: string]: CValue | undefined; } = {
	systemClock: { c: 'jul_create_system_clock()', representation: 'dictionary' },
	systemLog: { c: 'jul_create_system_log()', representation: 'dictionary' },
	systemRandom: { c: 'jul_create_system_random()', representation: 'dictionary' },
};

export const builtins: { readonly [name: string]: Builtin | undefined; } = {
	//#region Any
	equal: ([first, second]) => ({ c: `jul_values_equal(${taggedToC(first)}, ${taggedToC(second)})`, representation: 'boolean' }),
	//#endregion Any
	//#region Boolean
	not: ([value]) => ({ c: `!(${withRepresentation(value!, 'boolean')})`, representation: 'boolean' }),
	//#endregion Boolean
	//#region Number
	add: exactChain('jul_add'),
	multiply: exactChain('jul_multiply'),
	subtract: args => exactCall('jul_subtract', args.slice(0, 2)),
	divide: args => exactCall('jul_divide', args.slice(0, 2)),
	modulo: args => exactCall('jul_modulo', args.slice(0, 2)),
	roundUp: args => exactCall('jul_round_up', args.slice(0, 1)),
	maxInteger: exactChain('jul_max_integer'),
	greaterInteger: ([first, second]) => ({ c: integerOrderToC(first!, '>', second!), representation: 'boolean' }),
	addFloat: (args, getResult) => floatResult(args.map(floatToC).join(' + '), getResult),
	subtractFloat: ([minuend, subtrahend], getResult) => floatResult(`${floatToC(minuend)} - ${floatToC(subtrahend)}`, getResult),
	multiplyFloat: (args, getResult) => floatResult(args.map(floatToC).join(' * '), getResult),
	divideFloat: ([dividend, divisor], getResult) => floatResult(`${floatToC(dividend)} / ${floatToC(divisor)}`, getResult),
	maxFloat: args => ({ c: args.map(floatToC).reduce((left, right) => `jul_max_float(${left}, ${right})`), representation: 'float' }),
	greaterFloat: ([first, second]) => ({ c: `${floatToC(first)} > ${floatToC(second)}`, representation: 'boolean' }),
	rationalToFloat: ([value], getResult) => value!.representation === 'integer'
		// Jeder Integer mit 64 Bit liegt im Bereich von Float.
		? { c: `(double)${value!.c}`, representation: 'float' }
		: floatResult(`jul_rational_to_float(${taggedToC(value)})`, getResult),
	floatToInteger: ([value, rounding]) => ({ c: `jul_float_to_integer(${floatToC(value)}, ${textToC(rounding)})`, representation: 'tagged' }),
	//#endregion Number
	drawRandomInteger: ([randomState, bound]) => ({
		c: `jul_draw_random_integer(${taggedToC(randomState)}, ${taggedToC(bound)})`,
		representation: 'dictionary',
	}),
	shuffle: ([values, randomState]) => ({ c: `jul_shuffle(${taggedToC(values)}, ${taggedToC(randomState)})`, representation: 'dictionary' }),
	//#region Text
	compareOrdinal: ([first, second]) => ({ c: `jul_compare_ordinal(${textToC(first)}, ${textToC(second)})`, representation: 'text' }),
	parseFloat: ([text]) => ({ c: `jul_parse_float(${textToC(text)})`, representation: 'tagged' }),
	parseInteger: ([text]) => ({ c: `jul_parse_integer(${textToC(text)})`, representation: 'tagged' }),
	parseJson: ([json]) => ({ c: `jul_parse_json(${textToC(json)})`, representation: 'tagged' }),
	toJson: ([value]) => ({ c: `jul_to_json(${taggedToC(value)})`, representation: 'text' }),
	combineTexts: ([texts, separator]) => ({ c: `jul_combine_texts(${taggedToC(texts)}, ${taggedToC(separator)})`, representation: 'text' }),
	//#endregion Text
	//#region List
	length: ([values]) => ({ c: `jul_length(${taggedToC(values)})`, representation: 'integer' }),
	getElement: ([values, index]) => borrowed(`jul_get_element(${taggedToC(values)}, ${positionToC(index)})`),
	lastElement: ([values]) => borrowed(`jul_get_element(${taggedToC(values)}, jul_length(${taggedToC(values)}))`),
	setElement: ([values, index, value]) => ({
		c: `jul_set_element(${withRepresentation(values!, 'list')}, ${positionToC(index)}, ${ownTaggedToC(value)})`,
		representation: 'list',
	}),
	slice: ([values, start, end]) => ({ c: `jul_slice(${taggedToC(values)}, ${positionToC(start)}, ${taggedToC(end)})`, representation: 'tagged' }),
	flatten: ([values]) => ({ c: `jul_flatten(${taggedToC(values)})`, representation: 'tagged' }),
	range: ([start, end]) => ({ c: `jul_range(${taggedToC(start)}, ${taggedToC(end)})`, representation: 'tagged' }),
	map: listCall('map', 'tagged'),
	filter: listCall('filter', 'tagged'),
	filterMap: listCall('filter_map', 'tagged'),
	findFirst: listCall('find_first', 'tagged'),
	findFirstIndex: listCall('find_first_index', 'tagged'),
	findLast: listCall('find_last', 'tagged'),
	findLastIndex: listCall('find_last_index', 'tagged'),
	exists: listCall('exists', 'boolean'),
	all: listCall('all', 'boolean'),
	forEach: listCall('for_each', 'empty'),
	sort: listCall('sort', 'tagged'),
	aggregate: ([values, , initialValue, callback]) => ({
		c: `jul_aggregate(${taggedToC(values)}, ${ownTaggedToC(initialValue)}, ${functionToC(callback)})`,
		representation: 'tagged',
	}),
	toDictionary: ([values, getKey, getValue]) => ({
		c: `jul_to_dictionary(${taggedToC(values)}, ${functionToC(getKey)}, ${functionToC(getValue)})`,
		representation: 'tagged',
	}),
	//#endregion List
	//#region Dictionary
	getField: ([dictionary, key]) => borrowed(`jul_get_field(${taggedToC(dictionary)}, ${textToC(key)})`),
	hasField: ([dictionary, key]) => ({ c: `jul_find_field(${taggedToC(dictionary)}, ${textToC(key)}) != NULL`, representation: 'boolean' }),
	setField: ([dictionary, key, value]) => ({
		c: `jul_set_field(${taggedToC(dictionary)}, ${textToC(key)}, ${ownTaggedToC(value)})`,
		representation: 'dictionary',
	}),
	removeField: ([dictionary, key]) => ({ c: `jul_remove_field(${taggedToC(dictionary)}, ${textToC(key)})`, representation: 'tagged' }),
	toList: ([dictionary]) => ({ c: `jul_to_list(${taggedToC(dictionary)})`, representation: 'tagged' }),
	mapDictionary: listCall('map_dictionary', 'tagged'),
	findField: listCall('find_field_where', 'tagged'),
	findKey: listCall('find_key_where', 'tagged'),
	//#endregion Dictionary
	//#region Stream
	complete: ([stream]) => ({ c: `jul_complete(${streamToC(stream)})`, representation: 'empty' }),
	subscribe: ([stream, listener]) => ({ c: `jul_subscribe(${streamToC(stream)}, ${functionToC(listener)})`, representation: 'empty' }),
	getCurrentValue: ([stream]) => ({ c: `jul_get_current_value(${streamToC(stream)})`, representation: 'tagged' }),
	createStream: ([, initialValue]) => ({ c: `jul_create_stream(${ownTaggedToC(initialValue)})`, representation: 'dictionary' }),
	completed$: ([value]) => ({ c: `jul_create_completed_stream(${ownTaggedToC(value)})`, representation: 'stream' }),
	delay$: ([delay, value, clock]) => ({ c: `jul_delay(${floatToC(delay)}, ${ownTaggedToC(value)}, ${taggedToC(clock)})`, representation: 'stream' }),
	interval$: ([delay, count, clock]) => ({ c: `jul_interval(${floatToC(delay)}, ${taggedToC(count)}, ${taggedToC(clock)})`, representation: 'stream' }),
	map$: ([source, transform]) => ({ c: `jul_map_stream(${streamToC(source)}, ${functionToC(transform)})`, representation: 'stream' }),
	aggregate$: ([source, , initialValue, callback]) => ({
		c: `jul_aggregate_stream(${streamToC(source)}, ${ownTaggedToC(initialValue)}, ${functionToC(callback)})`,
		representation: 'stream',
	}),
	flatMergeMap$: ([source, transform]) => ({ c: `jul_flat_merge(${streamToC(source)}, ${functionToC(transform)})`, representation: 'stream' }),
	flatSwitchMap$: ([source, transform]) => ({ c: `jul_flat_switch(${streamToC(source)}, ${functionToC(transform)})`, representation: 'stream' }),
	combine$: sources => ({
		c: sources.length
			? `jul_combine_streams(${sources.length}, (JulValue[]){${sources.map(taggedToC).join(', ')}})`
			: 'jul_combine_streams(0, NULL)',
		representation: 'stream',
	}),
	take$: ([source, count]) => ({ c: `jul_take_values(${streamToC(source)}, ${positionToC(count)})`, representation: 'stream' }),
	takeUntil$: ([source, notifier]) => ({ c: `jul_take_until(${streamToC(source)}, ${streamToC(notifier)})`, representation: 'stream' }),
	//#endregion Stream
	//#region Ablauf
	repeat: ([count, iteratee]) => ({ c: `jul_repeat(${positionToC(count)}, ${functionToC(iteratee)})`, representation: 'empty' }),
	error: ([message]) => ({ c: `jul_create_error(${takeOwnership(message!, 'text')})`, representation: 'error' }),
	crash: ([message]) => ({ c: `jul_crash(${textToC(message)})`, representation: 'never' }),
	//#endregion Ablauf
};

function borrowed(c: string): BuiltinCall {
	return { c: c, representation: 'tagged', isBorrowed: true };
}

function taggedToC(value: CValue | undefined): string {
	return withRepresentation(value ?? emptyValue, 'tagged');
}

function ownTaggedToC(value: CValue | undefined): string {
	return takeOwnership(value ?? emptyValue, 'tagged');
}

/** Eine Position oder Anzahl als int64_t. Was nicht hineinpasst, liegt ohnehin hinter jedem Ende. */
function positionToC(value: CValue | undefined): string {
	return value!.representation === 'integer'
		? value!.c
		: `jul_clamp_integer(${taggedToC(value)})`;
}

/** Ein Vergleich zweier Integer */
export function integerOrderToC(first: CValue, operator: '<' | '>', second: CValue): string {
	return first.representation === 'integer' && second.representation === 'integer'
		? `${first.c} ${operator} ${second.c}`
		: `jul_order_integers(${taggedToC(first)}, ${taggedToC(second)}) ${operator} 0`;
}

function floatToC(value: CValue | undefined): string {
	return withRepresentation(value!, 'float');
}

/** Ein Float ist immer endlich. Geprüft wird das nur, wenn die Rechnung laut Typ überlaufen kann, sonst schließt er es aus. */
function floatResult(c: string, getResult: () => Representation): BuiltinCall {
	const result = getResult();
	return result === 'tagged' || result === 'error'
		? { c: `jul_check_float(${c})`, representation: 'tagged' }
		: { c: c, representation: 'float' };
}

function textToC(value: CValue | undefined): string {
	return withRepresentation(value!, 'text');
}

function functionToC(value: CValue | undefined): string {
	return withRepresentation(value!, 'function');
}

function streamToC(value: CValue | undefined): string {
	return withRepresentation(value!, 'stream');
}

/** Eine Kollektion oder Empty und eine Funktion, die für ihre Elemente läuft */
function listCall(name: string, representation: Representation): Builtin {
	return ([values, callback]) => ({ c: `jul_${name}(${taggedToC(values)}, ${functionToC(callback)})`, representation: representation });
}

/** Mindestens ein Operand, von links nach rechts verrechnet */
function exactChain(functionC: string): Builtin {
	return args => args.length === 2
		? exactCall(functionC, args)
		: {
			c: `jul_combine_numbers(${functionC}, ${args.length}, (JulValue[]){${args.map(taggedToC).join(', ')}})`,
			representation: 'tagged',
		};
}

/** Integer und Brüche unterscheidet erst die Laufzeit. */
function exactCall(functionC: string, args: readonly CValue[]): BuiltinCall {
	return { c: `${functionC}(${args.map(taggedToC).join(', ')})`, representation: 'tagged' };
}
