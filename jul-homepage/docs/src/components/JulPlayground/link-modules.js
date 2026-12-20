import { parse } from 'es-module-lexer';

/**
 * Import-Maps gelten in Workern nicht, deshalb bekommt jedes Modul eine eigene URL (Blob-URL im
 * Browser), und die Importpfade im Code werden durch die URLs ersetzt. Abhängigkeiten zuerst, damit
 * ihre URL schon feststeht. Vorher einmal init() aus es-module-lexer abwarten.
 *
 * @param {{ outFilePath: string; js: string; }[]} files übersetzte Dateien, Importe der Runtime als
 *   jul-runtime und jul-test-runtime
 * @param {{ runtimeCode: string; testRuntimeCode: string; createUrl: (code: string) => string; }} options
 * @returns {{ [outFilePath: string]: string }} outFilePath → URL
 */
export function linkModules(files, { runtimeCode, testRuntimeCode, createUrl }) {
	const urls = {};
	urls['jul-runtime'] = createUrl(runtimeCode);
	urls['jul-test-runtime'] = createUrl(
		replaceImports(testRuntimeCode, specifier => {
			if (specifier !== './runtime.js') {
				throw new Error(`Unerwarteter Import in test-runtime.js: ${specifier}`);
			}
			return urls['jul-runtime'];
		}));
	const filesByPath = Object.fromEntries(files.map(file => [file.outFilePath, file]));
	const linking = new Set();
	const link = filePath => {
		const existing = urls[filePath];
		if (existing) {
			return existing;
		}
		const file = filesByPath[filePath];
		if (!file) {
			throw new Error(`Datei nicht gefunden: ${filePath}`);
		}
		// Zusicherung: Ein zyklischer Import (JUL3180) hält den Build vorher auf, compile liefert
		// dann kein Programm.
		if (linking.has(filePath)) {
			throw new Error(`Zyklischer Import über ${filePath}`);
		}
		linking.add(filePath);
		const url = createUrl(filePath.endsWith('.json')
			? jsonToModule(file.js)
			: replaceImports(file.js, specifier => urls[specifier] ?? link(resolvePath(filePath, specifier))));
		urls[filePath] = url;
		return url;
	};
	files.forEach(file => link(file.outFilePath));
	return urls;
}

/**
 * Ersetzt die Pfade statischer Importe und Re-Exporte, Text und Kommentare bleiben unberührt.
 * `with { type: 'json' }` fällt weg, JSON-Dateien werden zu JS-Modulen (jsonToModule).
 */
function replaceImports(code, getUrl) {
	const [imports] = parse(code);
	let result = '';
	let lastEnd = 0;
	imports.forEach(entry => {
		if (entry.type !== 'static' && entry.type !== 'reexport-star') {
			return;
		}
		result += code.slice(lastEnd, entry.start) + getUrl(entry.specifier);
		if (entry.attributesStart === -1) {
			lastEnd = entry.end;
			return;
		}
		// Das schließende Anführungszeichen bleibt, die Attribute danach entfallen.
		result += code[entry.end];
		lastEnd = entry.importEnd;
	});
	return result + code.slice(lastEnd);
}

/**
 * Ein JSON-Modul im Browser hat nur den Default-Export. Der Emitter importiert Felder aber auch
 * einzeln (wie webpack es beim Bündeln erlaubt), deshalb wird jedes Feld eines Objekts zusätzlich
 * ein benannter Export.
 */
function jsonToModule(json) {
	const value = JSON.parse(json);
	const fieldExports = value !== null && typeof value === 'object' && !Array.isArray(value)
		? Object.keys(value).map((key, index) =>
			`const _${index} = _value[${JSON.stringify(key)}];\nexport { _${index} as ${JSON.stringify(key)} };\n`)
		: [];
	return `const _value = ${json};\nexport default _value;\n${fieldExports.join('')}`;
}

/**
 * Löst ./ und ../ relativ zum Ordner der importierenden Datei auf (lib/a.js + ../b.js → b.js).
 */
function resolvePath(fromFilePath, specifier) {
	const segments = fromFilePath.split('/').slice(0, -1);
	specifier.split('/').forEach(segment => {
		if (segment === '.' || segment === '') {
			return;
		}
		if (segment === '..') {
			segments.pop();
			return;
		}
		segments.push(segment);
	});
	return segments.join('/');
}
