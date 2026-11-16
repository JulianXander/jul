import { init } from 'es-module-lexer';
import { getSourceLocationFromStack } from 'jul-compiler/out/compiler/stack-location.js';
import { isTestFilePath } from 'jul-compiler/out/util.js';
import runtimeCode from 'jul-compiler/out/runtime/runtime.js?raw';
import testRuntimeCode from 'jul-compiler/out/runtime/test-runtime.js?raw';
import { formatValue } from './format-value.js';
import { linkModules } from './link-modules.js';

/**
 * Führt ein übersetztes Programm oder seine Tests aus. Je Lauf ein frischer Worker, der Playground
 * beendet ihn beim nächsten Lauf oder nach einem Timeout. Das hält auch das Register der Tests leer,
 * das in der Test-Runtime modulglobal ist.
 *
 * Nachricht: { files: EmittedFile[], tests?: { names?: string[] } }. Ohne tests werden alle Dateien
 * in dieser Reihenfolge geladen. Mit tests nur die Testdateien, wie unter jul test, danach laufen
 * die Tests, mit names nur die so benannten.
 * Antworten: { type: 'start' } vor dem Laden der Module, { type: 'log' | 'error', text } für jede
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
		await init();
		const urls = linkModules(data.files, {
			runtimeCode: runtimeCode,
			testRuntimeCode: testRuntimeCode,
			createUrl: code => URL.createObjectURL(new Blob([code], { type: 'text/javascript' })),
		});
		post({ type: 'start' });
		if (data.tests) {
			await runTests(data.files, urls, data.tests.names);
		}
		else {
			for (const file of data.files) {
				await import(/* webpackIgnore: true */ urls[file.outFilePath]);
			}
		}
	}
	catch (error) {
		post({ type: 'error', text: formatError(error) });
	}
	post({ type: 'done' });
};

async function runTests(files, urls, names) {
	// Dieselbe URL wie in den Importen der Testdateien, also dasselbe Modul mit demselben Register.
	const testRuntime = await import(/* webpackIgnore: true */ urls['jul-test-runtime']);
	const filesByUrl = new Map(files
		.filter(file => file.mappings)
		.map(file => [urls[file.outFilePath], file]));
	// Der Browser wendet keine Source Maps auf error.stack an, die Stelle wird selbst zurückgerechnet.
	const getErrorLocation = error => getSourceLocationFromStack(error.stack ?? '', url => filesByUrl.get(url));
	for (const file of files) {
		if (!isTestFilePath(file.sourceFilePath)) {
			continue;
		}
		try {
			await import(/* webpackIgnore: true */ urls[file.outFilePath]);
		}
		catch (error) {
			post({
				type: 'loadFailure',
				filePath: file.sourceFilePath,
				...testRuntime._getLoadFailure(error, getErrorLocation),
			});
		}
	}
	testRuntime._runTests(result => post({ type: 'test', result: result }), names, getErrorLocation);
}

function formatError(error) {
	return error instanceof Error
		? `${error.name}: ${error.message}`
		: formatValue(error);
}
