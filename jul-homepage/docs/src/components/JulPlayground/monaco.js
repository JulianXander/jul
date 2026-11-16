import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/features/register.all';
import { shikiToMonaco } from '@shikijs/monaco';
import { createHighlighterCore } from 'shiki/core';
import { createOnigurumaEngine } from 'shiki/engine/oniguruma';
import julGrammar from 'jul-grammar';
import { registerLanguageFeatures } from './language-features.js';

/**
 * Monaco nur mit dem Editor, ohne die mitgelieferten Sprachen. Hervorgehoben wird über Shiki mit
 * derselben Grammatik und denselben Themes wie die statischen Codeblöcke.
 */

self.MonacoEnvironment = {
	getWorker: () => new Worker(new URL('./editor.worker.js', import.meta.url)),
};

export const lightTheme = 'github-light';
export const darkTheme = 'github-dark';

/** Sprachangabe des Codeblocks → Monaco-Sprache */
export const monacoLanguages = {
	jul: 'jul',
	yaml: 'yaml',
	json: 'json',
	ts: 'typescript',
	js: 'javascript',
};

let monacoPromise;

/**
 * Einmal je Seitenaufruf: Grammatiken, Themes und Sprachfeatures bei Monaco anmelden.
 */
export function loadMonaco() {
	monacoPromise ??= (async () => {
		const highlighter = await createHighlighterCore({
			themes: [
				import('shiki/themes/github-light.mjs'),
				import('shiki/themes/github-dark.mjs'),
			],
			langs: [
				{ ...julGrammar, name: 'jul' },
				import('shiki/langs/yaml.mjs'),
				import('shiki/langs/json.mjs'),
				import('shiki/langs/typescript.mjs'),
				import('shiki/langs/javascript.mjs'),
			],
			engine: createOnigurumaEngine(import('shiki/wasm')),
		});
		Object.values(monacoLanguages).forEach(id => {
			monaco.languages.register({ id: id });
		});
		shikiToMonaco(highlighter, monaco);
		registerLanguageFeatures(monaco);
		return monaco;
	})();
	return monacoPromise;
}
