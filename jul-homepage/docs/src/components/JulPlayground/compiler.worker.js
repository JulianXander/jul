import { check, compile, errorInfos, initCompiler, isTestFilePath, ReferenceIndex } from 'jul-compiler/out/browser.js';
import coreLibCode from 'jul-compiler/out/runtime/core-lib.jul';
import runtimeCode from 'jul-compiler/out/runtime/runtime.bundle.js?raw';
import testRuntimeCode from 'jul-compiler/out/runtime/test-runtime.bundle.js?raw';
import * as languageService from 'jul-language-server/out/browser.js';

/**
 * Prüft und übersetzt die Dateien der Playgrounds und beantwortet die Anfragen der Sprachfeatures.
 * Ein Worker für alle Playgrounds der Seite, die core-lib wird nur einmal geprüft.
 *
 * Nachrichten, jede mit id und playgroundId:
 * - { type: 'compile', files: { [name]: code } } → { id, diagnostics, tests, program } mit program
 *   undefined bei einem Fehler, der den Build aufhält oder das Bündeln verhindert, sonst das Bundle
 *   ({ js, sourceMap }), auch bei anderen Fehlern. Mit Testdateien ein Testlauf über sie, sonst das
 *   Programm. tests die Tests aller Testdateien mit filePath, auch bei Fehlern
 * - { type: 'feature', files, feature, args } → { id, result }, feature ist eine Funktion aus
 *   browser.ts des Language Servers, args ihre Argumente nach dem Workspace
 * - { type: 'dispose' } vergisst den Stand des Playgrounds, ohne Antwort
 * Bei einer Exception im Compiler { id, crash }.
 */

initCompiler(coreLibCode);

/**
 * Ohne Map: Runtime und Test-Runtime stehen im Bundle vor der ersten Zuordnung, ihre Frames
 * übergeht getSourceLocationFromStack auch so.
 */
const runtime = { js: runtimeCode, filePath: 'runtime.js' };
const testRuntime = { js: testRuntimeCode, filePath: 'test-runtime.js' };

/** Funktionen, die statt des Workspace nur Code und Dateipfad brauchen. */
const featuresWithoutWorkspace = new Set(['formatting', 'codeActions']);

/**
 * Je Playground der zuletzt geprüfte Stand. Die Sprachfeatures arbeiten darauf, solange sich der
 * Code nicht geändert hat, sonst wird vorher neu geprüft.
 * @type {Map<number, { files: { [name: string]: string }; workspace: languageService.Workspace }>}
 */
const playgrounds = new Map();

self.onmessage = async ({ data }) => {
	const { id, playgroundId } = data;
	try {
		switch (data.type) {
			case 'compile':
				self.postMessage({ id: id, ...await compileFiles(playgroundId, data.files) });
				return;
			case 'feature': {
				const workspace = await getWorkspace(playgroundId, data.files);
				const result = featuresWithoutWorkspace.has(data.feature)
					? languageService[data.feature](...data.args)
					: languageService[data.feature](workspace, ...data.args);
				self.postMessage({ id: id, result: result });
				return;
			}
			case 'dispose':
				playgrounds.delete(playgroundId);
				return;
		}
	}
	catch (error) {
		self.postMessage({ id: id, crash: String(error?.stack ?? error) });
	}
};

async function compileFiles(playgroundId, files) {
	const referenceIndex = new ReferenceIndex();
	const testFilePaths = Object.keys(files).filter(isTestFilePath);
	const hasTests = testFilePaths.length > 0;
	const output = await compile(files, {
		runtime: runtime,
		...hasTests && { testRuntime: testRuntime },
		referenceIndex: referenceIndex,
		// Wie unter jul test: assume und assert prüfen ihre Behauptung.
		checkAssertions: hasTests,
	});
	const workspace = { documents: output.documents, referenceIndex: referenceIndex };
	playgrounds.set(playgroundId, { files: files, workspace: workspace });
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
	return {
		diagnostics: diagnostics,
		tests: testFilePaths.flatMap(filePath =>
			languageService.tests(workspace, filePath).map(test => ({ filePath: filePath, ...test }))),
		// Auch bei Fehlern, was das Programm an einer fehlerhaften Stelle tut, ist offen. Nur ein
		// Fehler, der den Build aufhält, lässt es weg.
		program: output.bundle,
	};
}

/**
 * Der geprüfte Stand zu genau diesen Dateien. Beim Tippen kommt die Anfrage eines Sprachfeatures
 * vor der entprellten Prüfung des Playgrounds.
 */
async function getWorkspace(playgroundId, files) {
	const current = playgrounds.get(playgroundId);
	if (current && haveSameContent(current.files, files)) {
		return current.workspace;
	}
	const referenceIndex = new ReferenceIndex();
	const { documents } = await check(files, { referenceIndex: referenceIndex });
	const workspace = { documents: documents, referenceIndex: referenceIndex };
	playgrounds.set(playgroundId, { files: files, workspace: workspace });
	return workspace;
}

function haveSameContent(files, otherFiles) {
	const names = Object.keys(files);
	return names.length === Object.keys(otherFiles).length
		&& names.every(name => files[name] === otherFiles[name]);
}
