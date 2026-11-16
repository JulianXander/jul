import { compile, errorInfos, initCompiler } from 'jul-compiler/browser.js';
import coreLibCode from 'jul-compiler/runtime/core-lib.jul';

/**
 * Prüft und übersetzt die Dateien eines Playgrounds. Ein Worker für alle Playgrounds der Seite, die
 * core-lib wird nur einmal geprüft.
 *
 * Nachricht: { id, files: { [name]: code } }
 * Antwort: { id, diagnostics, program } mit program undefined bei Fehlern, sonst die übersetzten
 * Dateien; oder { id, crash } bei einer Exception im Compiler.
 */

initCompiler(coreLibCode);

self.onmessage = async ({ data }) => {
	const { id, files } = data;
	try {
		const output = await compile(files, {
			// Nackte Bezeichner, der Ausführungs-Worker setzt die Runtime ein.
			runtimeImportPath: 'jul-runtime',
			testRuntimeImportPath: 'jul-test-runtime',
		});
		const diagnostics = Object.entries(output.errors).flatMap(([filePath, errors]) =>
			errors.map(error => ({
				filePath: filePath,
				severity: errorInfos[error.code].severity,
				code: error.code,
				message: error.message,
				startRowIndex: error.startRowIndex,
				startColumnIndex: error.startColumnIndex,
				endRowIndex: error.endRowIndex,
				endColumnIndex: error.endColumnIndex,
			})));
		self.postMessage({
			id: id,
			diagnostics: diagnostics,
			program: output.type === 'success'
				? Object.values(output.files)
				: undefined,
		});
	}
	catch (error) {
		self.postMessage({ id: id, crash: String(error?.stack ?? error) });
	}
};
