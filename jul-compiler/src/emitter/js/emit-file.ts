import { load } from 'js-yaml';
import { join } from '../../path-util.js';
import { getFileCheckResult } from '../../checker/check-result.js';
import { getExportedType, ParsedDocuments } from '../../checker/checker.js';
import { ParsedFile } from '../../syntax-tree.js';
import { Extension, isForeignExtension, type JsPlatform } from '../../util.js';
import { emitModule, type EmitOptions } from './emitter.js';
import type { BundleEmitOptions } from './ir-to-js.js';
import type { SourceMapping } from './js-printer.js';
import { jsonValueToJs } from './js-text.js';

/**
 * Der Emit eines einzelnen geladenen JUL-Moduls für das Bundle, ohne Dateisystem (bundler.ts).
 */

/**
 * Wie das Modul im Bundle steht, aus Sicht des Bundlers, der Module über ihren vollen Pfad kennt.
 * Siehe BundleEmitOptions.
 */
export interface BundleFileOptions {
	moduleJs: string;
	/**
	 * Wie das Modul unter filePath im Bundle erreichbar ist: $$m3 für ein JUL-Modul, $$require(3)
	 * für ein fremdes. Ob es fremd ist, weiß emitToJs aus der Endung. Zum Präfix $$ siehe
	 * BundleEmitOptions.moduleJs.
	 */
	getModuleJs: (filePath: string) => string | undefined;
	/** Das Ziel bestimmt, welche Datei eine Definition mit native implementiert. */
	platform: JsPlatform;
}

/**
 * Der Block eines JUL-Moduls (.jul, .json, .yaml) im Bundle. Fremde Module (.ts, .js) übersetzt der
 * Bundler selbst in eine Modulfunktion.
 * mappings nur für .jul, unkodiert, für die Map des Bundles.
 */
export function emitToJs(
	parsed: ParsedFile,
	sourceCode: string,
	documents: ParsedDocuments,
	bundle: BundleFileOptions,
	options: Omit<EmitOptions, 'sourceCode'> = {},
): { compiled: string; mappings?: SourceMapping[]; runtimeNames: string[]; testRuntimeNames: string[]; coverageIds: number[]; } {
	const sourceFilePath = parsed.filePath;
	const extension = parsed.extension;
	switch (extension) {
		case Extension.js:
		case Extension.ts:
			throw new Error(`emitToJs is only for JUL modules, not for ${sourceFilePath}`);
		case Extension.json:
		case Extension.jul: {
			if (parsed.untyped
				&& extension === Extension.json) {
				// Kein Syntaxbaum, das JS entsteht direkt aus dem geparsten Wert.
				const { js, runtimeNames } = jsonValueToJs(parsed.jsonValue, bundle.moduleJs);
				return dataModule(js, runtimeNames);
			}
			// checkResult trägt die typeInfo, die der Emitter für billigere Laufzeittests braucht. Ohne
			// Check ein leeres Ergebnis: dann ohne Typen.
			const expressions = (parsed.checked ?? parsed.syntax).expressions ?? [];
			const emitted = emitModule(
				getFileCheckResult(parsed),
				expressions,
				getBundleEmitOptions(bundle, parsed, documents),
				{ ...options, sourceCode: sourceCode },
			);
			return {
				compiled: emitted.js,
				mappings: extension === Extension.jul
					? emitted.mappings
					: undefined,
				runtimeNames: emitted.runtimeNames,
				testRuntimeNames: emitted.testRuntimeNames,
				coverageIds: emitted.coverageIds,
			};
		}
		case Extension.yaml:
			// TODO compile
			return dataModule(`var ${bundle.moduleJs} = ${JSON.stringify(load(sourceCode))};`);
		default: {
			const assertNever: never = extension;
			throw new Error(`Unexpected extension for emitToJs: ${assertNever}`);
		}
	}
}

/**
 * Ein Modul aus Daten: ohne Zuordnungen, die Runtime braucht es nur für Brüche.
 */
function dataModule(js: string, runtimeNames: string[] = []): ReturnType<typeof emitToJs> {
	return { compiled: js, runtimeNames: runtimeNames, testRuntimeNames: [], coverageIds: [] };
}

function getBundleEmitOptions(bundleOptions: BundleFileOptions, parsed: ParsedFile, documents: ParsedDocuments): BundleEmitOptions {
	return {
		moduleJs: bundleOptions.moduleJs,
		// Der Loader hat jede importierte Datei vor dem Emit geladen, unter demselben Pfad. Fehlt
		// eine, hat er sie nicht gefunden und JUL3120 gemeldet.
		getImportedModule: importedPath => {
			const filePath = join(parsed.sourceFolder, importedPath);
			const document = documents[filePath];
			const js = document && bundleOptions.getModuleJs(filePath);
			return js
				? { js: js, foreign: isForeignExtension(document.extension), hasDefaultExport: !!document.hasDefaultExport }
				: undefined;
		},
		getImplementation: name => {
			const filePath = parsed.dependencies
				?.find(dependency => dependency.platforms?.includes(bundleOptions.platform))
				?.fullPath;
			const document = filePath === undefined
				? undefined
				: documents[filePath];
			const js = document && bundleOptions.getModuleJs(document.filePath);
			return js
				? {
					js: `${js}.${name}`,
					typeScriptType: document.extension === Extension.ts
						? getExportedType(document, name)
						: undefined,
				}
				: undefined;
		},
	};
}
