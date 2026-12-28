/**
 * Ein Laufzeitwert in JUL-Schreibweise für die Ausgabe. Text auf oberster Ebene steht ohne §, wie
 * log ihn in der Konsole ausgibt.
 */
export function formatValue(value, nested = false, depth = 0) {
	if (depth > 8) {
		return '…';
	}
	switch (typeof value) {
		case 'string':
			return nested
				? `§${value}§`
				: value;
		case 'number':
		case 'boolean':
		case 'bigint':
			return String(value);
		case 'undefined':
			return '[]';
		case 'function':
			return value.name
				? `<Funktion ${value.name}>`
				: '<Funktion>';
		case 'symbol':
			return String(value);
	}
	if (value === null) {
		return '[]';
	}
	if (value instanceof Error) {
		return `${value.name}: ${value.message}`;
	}
	if (Array.isArray(value)) {
		return `[${value.map(element => formatValue(element, true, depth + 1)).join(' ')}]`;
	}
	// Eine Klasse der Runtime mit eigener Darstellung (Bruch), derselbe Weg wie in der Konsole von Node.
	const inspect = value[Symbol.for('nodejs.util.inspect.custom')];
	if (typeof inspect === 'function') {
		return inspect.call(value);
	}
	const entries = Object.entries(value);
	if (!entries.length) {
		return '<Typ>';
	}
	return `[${entries.map(([key, fieldValue]) => `${key} = ${formatValue(fieldValue, true, depth + 1)}`).join(' ')}]`;
}
