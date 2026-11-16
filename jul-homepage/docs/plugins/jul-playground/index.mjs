// @ts-check
import { fileURLToPath } from 'node:url';
import webpack from 'webpack';

/**
 * Bindet den Compiler für den Playground ein (src/components/JulPlayground). Compiler, Runtime und
 * core-lib kommen aus dem lokalen Build von jul-compiler (out), die Sprachfeatures aus dem von
 * jul-language-server, die Grammatik aus der VSCode-Extension.
 */

export const compilerDirectory = fileURLToPath(new URL('../../../../jul-compiler', import.meta.url));
export const languageServerDirectory = fileURLToPath(new URL('../../../../jul-language-server', import.meta.url));
export const julGrammarPath = fileURLToPath(new URL('../../../../vscode-jul-language-service/syntaxes/jul.tmLanguage.json', import.meta.url));
const builtDirectories = [
	fileURLToPath(new URL('../../../../jul-compiler/out', import.meta.url)),
	fileURLToPath(new URL('../../../../jul-language-server/out', import.meta.url)),
];

/** @type {import('@docusaurus/types').PluginModule} */
export default function julPlaygroundPlugin() {
	return {
		name: 'jul-playground',
		configureWebpack(config, isServer) {
			// Babel nicht über Compiler, Runtime und Language Server: Sie sind fertiges ES2020, und
			// die Runtime wird als Text geladen (?raw), den Babel sonst umschriebe.
			config.module?.rules?.forEach(rule => {
				if (rule
					&& typeof rule === 'object'
					&& rule.test instanceof RegExp
					&& rule.test.test('a.js')
					&& typeof rule.exclude === 'function') {
					const exclude = rule.exclude;
					rule.exclude = modulePath => builtDirectories.some(directory => modulePath.startsWith(directory)) || exclude(modulePath);
				}
			});
			return {
				plugins: isServer
					// Auf dem Server rendert nur der statische Ersatz (BrowserOnly), Monaco und die
					// Worker braucht es dort nicht.
					? [new webpack.IgnorePlugin({ resourceRegExp: /^\.\/Playground$/, contextRegExp: /JulPlayground$/ })]
					: [],
				// TypeScript lädt intern Module über einen berechneten Pfad, nur unter Node.
				ignoreWarnings: [{ module: /typescript[\\/]lib[\\/]typescript\.js$/, message: /Critical dependency/ }],
				resolve: {
					alias: {
						// Auch für die Importe im Language Server, damit beide denselben Compiler sehen.
						'jul-compiler': compilerDirectory,
						'jul-language-server': languageServerDirectory,
						'jul-grammar$': julGrammarPath,
					},
				},
				module: {
					rules: [
						// core-lib.jul als Text
						{ test: /\.jul$/, type: 'asset/source' },
						// runtime.js und test-runtime.js als Text, der Ausführungs-Worker lädt sie über Blob-URLs.
						{ resourceQuery: /raw/, type: 'asset/source' },
					],
				},
			};
		},
	};
}
