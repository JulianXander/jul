import { inspect } from 'util';

/** Die Ausgabe von log in JS, so geschrieben wie in nativen Programmen: Der Vergleich beider soll nur echte Unterschiede zeigen. */

export function isRecord(value: unknown): value is { [key: string]: unknown; } {
	return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

/** Die Klasse kommt aus der Runtime im Bundle, hier gibt es nur ihren Namen. */
function isStream(value: unknown): boolean {
	return typeof value === 'object' && value?.constructor?.name === 'StreamClass';
}

/** Ohne das, was console.log von einem Wert zeigt und das keine Eigenschaft von JUL ist: der Stacktrace eines Error, der Name einer Funktion, -0 */
function hideJsDetails(value: unknown): unknown {
	const show = (text: string) => ({ [inspect.custom]: () => text });
	return value instanceof Error
		? show(`[Error: ${value.message}]`)
		: typeof value === 'function'
			? show('[Function]')
			: isStream(value)
				? show('[Stream]')
				: value === 0
					? 0
					: Array.isArray(value)
						? value.map(hideJsDetails)
						: isRecord(value)
							? Object.fromEntries(Object.entries(value).map(([key, field]) => [key, hideJsDetails(field)]))
							: value;
}

/** Wie jul_log in runtime.c */
export function valuesToLine(values: readonly unknown[]): string {
	return values.map(value => typeof value === 'string'
		? value
		: inspect(hideJsDetails(value), { breakLength: Infinity, compact: true, depth: Infinity, maxArrayLength: null, maxStringLength: null })).join(' ');
}
