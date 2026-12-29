import { getSourceLocationFromStack, getSourceMapEntries } from 'jul-compiler/out/testing/stack-location.js';
import { formatValue } from './format-value.js';

/**
 * Führt ein gebündeltes Programm oder seine Tests aus. Je Lauf ein frischer Worker, der Playground
 * beendet ihn beim nächsten Lauf oder nach einem Timeout. Das hält auch das Register der Tests leer,
 * das in der Test-Runtime modulglobal ist.
 *
 * Nachricht: { program: { js, sourceMap }, tests?: { names?: string[] } }. Ohne tests läuft das
 * Programm. Mit tests ist program ein Testlauf (TestBundleExports in bundler.ts des Compilers): Nach
 * dem Laden laufen die Tests, mit names nur die so benannten.
 * Antworten: { type: 'start' } vor dem Laden des Bundles, { type: 'log' | 'error', text } für jede
 * Ausgabe, { type: 'test', result } je Test (TestResult aus test-runtime.ts), { type: 'loadFailure',
 * filePath, failure, failureLocation } für eine Testdatei, die beim Laden scheitert, { type: 'done' }
 * am Ende.
 */

const post = message => self.postMessage(message);

console.log = (...args) => post({ type: 'log', text: args.map(arg => formatValue(arg)).join(' ') });
console.info = console.log;
console.warn = (...args) => post({ type: 'error', text: args.map(arg => formatValue(arg)).join(' ') });
console.error = console.warn;

self.onmessage = async ({ data }) => {
	try {
		const url = URL.createObjectURL(new Blob([data.program.js], { type: 'text/javascript' }));
		post({ type: 'start' });
		const bundle = await import(/* webpackIgnore: true */ url);
		if (data.tests) {
			runTests(bundle, url, data.program.sourceMap, data.tests.names);
		}
	}
	catch (error) {
		post({ type: 'error', text: formatError(error) });
	}
	post({ type: 'done' });
};

function runTests(bundle, url, sourceMap, names) {
	// Der Browser wendet keine Source Maps auf error.stack an, die Stelle wird selbst zurückgerechnet.
	// Die Map erst beim ersten Fehler lesen.
	let entries;
	const getErrorLocation = error => getSourceLocationFromStack(
		error.stack ?? '',
		stackUrl => stackUrl === url
			? entries ??= getSourceMapEntries(sourceMap)
			: undefined);
	bundle.$$loadFailures.forEach(([filePath, failure]) => {
		if (failure) {
			post({
				type: 'loadFailure',
				filePath: filePath,
				...bundle._getLoadFailure(failure, getErrorLocation),
			});
		}
	});
	bundle._runTests(result => post({ type: 'test', result: result }), { names: names, getErrorLocation: getErrorLocation });
}

function formatError(error) {
	return error instanceof Error
		? `${error.name}: ${error.message}`
		: formatValue(error);
}
