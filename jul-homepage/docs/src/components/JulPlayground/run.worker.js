import { init } from 'es-module-lexer';
import runtimeCode from 'jul-compiler/out/runtime/runtime.js?raw';
import testRuntimeCode from 'jul-compiler/out/runtime/test-runtime.js?raw';
import { formatValue } from './format-value.js';
import { linkModules } from './link-modules.js';

/**
 * Führt ein übersetztes Programm aus. Je Lauf ein frischer Worker, der Playground beendet ihn beim
 * nächsten Lauf oder nach einem Timeout.
 *
 * Nachricht: { files: [{ outFilePath, js }] }, alle Dateien werden in dieser Reihenfolge geladen.
 * Antworten: { type: 'start' } vor dem Laden der Module, { type: 'log' | 'error', text } für jede
 * Ausgabe, { type: 'done' } am Ende des Ladens.
 */

const post = (type, text) => self.postMessage({ type: type, text: text });

console.log = (...args) => post('log', args.map(arg => formatValue(arg)).join(' '));
console.info = console.log;
console.warn = (...args) => post('error', args.map(arg => formatValue(arg)).join(' '));
console.error = console.warn;

self.onmessage = async ({ data }) => {
	try {
		await init();
		const urls = linkModules(data.files, {
			runtimeCode: runtimeCode,
			testRuntimeCode: testRuntimeCode,
			createUrl: code => URL.createObjectURL(new Blob([code], { type: 'text/javascript' })),
		});
		post('start');
		for (const file of data.files) {
			await import(/* webpackIgnore: true */ urls[file.outFilePath]);
		}
	}
	catch (error) {
		post('error', error instanceof Error
			? `${error.name}: ${error.message}`
			: formatValue(error));
	}
	post('done');
};
