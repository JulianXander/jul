import { UnsupportedError } from './unsupported.js';
import { type CValue, emptyValue, withRepresentation } from './value-representation.js';

/** Die Fassung einer core-lib-Funktion für die Darstellungen ihrer Argumente. Liefert den Aufruf. */
type Builtin = (args: readonly CValue[]) => CValue;

/** Was es für native schon gibt. Die Namen sind die der core-lib, die Implementierungen stehen in runtime/runtime.c. */
export const builtins: { readonly [name: string]: Builtin | undefined; } = {
	add: integerChain('jul_add'),
	multiply: integerChain('jul_multiply'),
	subtract: args => integerCall('jul_subtract', args, 2),
	modulo: args => integerCall('jul_modulo', args, 2),
	maxInteger: integerChain('jul_max'),
	greaterInteger: args => {
		const [first, second] = getIntegers(args, 2);
		return { c: `${first} > ${second}`, representation: 'boolean' };
	},
	not: ([value]) => ({ c: `!${withRepresentation(value!, 'boolean')}`, representation: 'boolean' }),
	equal: ([first, second]) => ({ c: `jul_values_equal(${taggedToC(first)}, ${taggedToC(second)})`, representation: 'boolean' }),
	crash: ([message]) => ({ c: `jul_crash(${withRepresentation(message!, 'text')})`, representation: 'never' }),
	log: args => ({
		c: args.length
			? `jul_log(${args.length}, (JulValue[]){${args.map(taggedToC).join(', ')}})`
			: 'jul_log(0, NULL)',
		representation: 'empty',
	}),
};

function taggedToC(value: CValue | undefined): string {
	return withRepresentation(value ?? emptyValue, 'tagged');
}

/** Beliebig viele Operanden, von links nach rechts verrechnet */
function integerChain(functionC: string): Builtin {
	return args => ({
		c: getIntegers(args).reduce((left, right) => `${functionC}(${left}, ${right})`),
		representation: 'integer',
	});
}

function integerCall(functionC: string, args: readonly CValue[], count: number): CValue {
	return { c: `${functionC}(${getIntegers(args, count).join(', ')})`, representation: 'integer' };
}

function getIntegers(args: readonly CValue[], count: number = args.length): string[] {
	if (!args.length
		|| args.length < count
		|| args.some(({ representation }) => representation !== 'integer' && representation !== 'never')) {
		throw new UnsupportedError('a calculation with other numbers than Integer');
	}
	return args.slice(0, count).map(value => withRepresentation(value, 'integer'));
}
