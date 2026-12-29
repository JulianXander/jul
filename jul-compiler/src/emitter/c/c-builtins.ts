import { UnsupportedError } from './unsupported.js';
import { type CValue, emptyValue, type Representation, takeOwnership, withRepresentation } from './value-representation.js';

interface BuiltinCall extends CValue {
	/** Das Ergebnis ist Teil eines Arguments. Sonst gehört es dem Aufrufer. */
	readonly isBorrowed?: true;
}

/** Das Argument, das nur dem Checker etwas sagt */
export const typeArgumentIndexes: { readonly [name: string]: number | undefined; } = {
	aggregate: 1,
};

/**
 * Die Fassung einer core-lib-Funktion für die Darstellungen ihrer Argumente. Liefert den Aufruf. getResult: die Darstellung, die der Typ
 * des Aufrufs verlangt
 */
type Builtin = (args: readonly CValue[], getResult: () => Representation) => BuiltinCall;

/** Was es für native schon gibt. Die Namen sind die der core-lib, die Implementierungen stehen in runtime/runtime.c. */
export const builtins: { readonly [name: string]: Builtin | undefined; } = {
	//#region Any
	equal: ([first, second]) => ({ c: `jul_values_equal(${taggedToC(first)}, ${taggedToC(second)})`, representation: 'boolean' }),
	//#endregion Any
	//#region Boolean
	not: ([value]) => ({ c: `!(${withRepresentation(value!, 'boolean')})`, representation: 'boolean' }),
	//#endregion Boolean
	//#region Number
	add: integerChain('jul_add'),
	multiply: integerChain('jul_multiply'),
	subtract: args => integerCall('jul_subtract', args, 2),
	modulo: args => integerCall('jul_modulo', args, 2),
	maxInteger: integerChain('jul_max'),
	greaterInteger: args => {
		const [first, second] = getIntegers(args, 2);
		return { c: `${first} > ${second}`, representation: 'boolean' };
	},
	addFloat: (args, getResult) => floatResult(args.map(floatToC).join(' + '), getResult),
	subtractFloat: ([minuend, subtrahend], getResult) => floatResult(`${floatToC(minuend)} - ${floatToC(subtrahend)}`, getResult),
	multiplyFloat: (args, getResult) => floatResult(args.map(floatToC).join(' * '), getResult),
	divideFloat: ([dividend, divisor], getResult) => floatResult(`${floatToC(dividend)} / ${floatToC(divisor)}`, getResult),
	maxFloat: args => ({ c: args.map(floatToC).reduce((left, right) => `jul_max_float(${left}, ${right})`), representation: 'float' }),
	greaterFloat: ([first, second]) => ({ c: `${floatToC(first)} > ${floatToC(second)}`, representation: 'boolean' }),
	// Jeder Integer mit 64 Bit liegt im Bereich von Float.
	rationalToFloat: args => ({ c: `(double)${getIntegers(args, 1)[0]!}`, representation: 'float' }),
	floatToInteger: ([value, rounding]) => ({ c: `jul_float_to_integer(${floatToC(value)}, ${textToC(rounding)})`, representation: 'integer' }),
	//#endregion Number
	//#region Text
	compareOrdinal: ([first, second]) => ({ c: `jul_compare_ordinal(${textToC(first)}, ${textToC(second)})`, representation: 'text' }),
	parseFloat: ([text]) => ({ c: `jul_parse_float(${textToC(text)})`, representation: 'tagged' }),
	parseInteger: ([text]) => ({ c: `jul_parse_integer(${textToC(text)})`, representation: 'tagged' }),
	combineTexts: ([texts, separator]) => ({ c: `jul_combine_texts(${taggedToC(texts)}, ${taggedToC(separator)})`, representation: 'text' }),
	//#endregion Text
	//#region List
	length: ([values]) => ({ c: `jul_length(${taggedToC(values)})`, representation: 'integer' }),
	getElement: ([values, index]) => borrowed(`jul_get_element(${taggedToC(values)}, ${integerToC(index)})`),
	lastElement: ([values]) => borrowed(`jul_get_element(${taggedToC(values)}, jul_length(${taggedToC(values)}))`),
	setElement: ([values, index, value]) => ({
		c: `jul_set_element(${withRepresentation(values!, 'list')}, ${integerToC(index)}, ${ownTaggedToC(value)})`,
		representation: 'list',
	}),
	slice: ([values, start, end]) => ({ c: `jul_slice(${taggedToC(values)}, ${integerToC(start)}, ${taggedToC(end)})`, representation: 'tagged' }),
	flatten: ([values]) => ({ c: `jul_flatten(${taggedToC(values)})`, representation: 'tagged' }),
	range: ([start, end]) => ({ c: `jul_range(${integerToC(start)}, ${integerToC(end)})`, representation: 'tagged' }),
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
	//#region Ablauf
	repeat: ([count, iteratee]) => ({ c: `jul_repeat(${integerToC(count)}, ${functionToC(iteratee)})`, representation: 'empty' }),
	error: ([message]) => ({ c: `jul_create_error(${takeOwnership(message!, 'text')})`, representation: 'error' }),
	crash: ([message]) => ({ c: `jul_crash(${textToC(message)})`, representation: 'never' }),
	log: args => ({
		c: args.length
			? `jul_log(${args.length}, (JulValue[]){${args.map(taggedToC).join(', ')}})`
			: 'jul_log(0, NULL)',
		representation: 'empty',
	}),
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

function integerToC(value: CValue | undefined): string {
	return withRepresentation(value!, 'integer');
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

/** Eine Kollektion oder Empty und eine Funktion, die für ihre Elemente läuft */
function listCall(name: string, representation: Representation): Builtin {
	return ([values, callback]) => ({ c: `jul_${name}(${taggedToC(values)}, ${functionToC(callback)})`, representation: representation });
}

/** Beliebig viele Operanden, von links nach rechts verrechnet */
function integerChain(functionC: string): Builtin {
	return args => ({
		c: getIntegers(args).reduce((left, right) => `${functionC}(${left}, ${right})`),
		representation: 'integer',
	});
}

function integerCall(functionC: string, args: readonly CValue[], count: number): BuiltinCall {
	return { c: `${functionC}(${getIntegers(args, count).join(', ')})`, representation: 'integer' };
}

function getIntegers(args: readonly CValue[], count: number = args.length): string[] {
	if (!args.length
		|| args.length < count
		|| args.some(({ representation }) => representation !== 'integer' && representation !== 'never')) {
		throw new UnsupportedError('an exact calculation with other numbers than Integer');
	}
	return args.slice(0, count).map(integerToC);
}
