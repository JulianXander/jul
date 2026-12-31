import { Ajv, ErrorObject } from 'ajv';
import { load } from 'js-yaml';
import { dirname, join, relative, resolve, sep } from 'path';
import configSchema from './jul-config-schema.json' with { type: 'json' };
import { isFile, readTextFile } from '../node-util.js';
import type { Library, ProjectHost } from '../project/project-loader.js';
import { expandPlatforms, type JsPlatform, formatPlatforms, isPlatformName, type NativePlatform, type Platform, type PlatformCategory } from '../util.js';

export const configFileName = 'jul-config.yaml';

/**
 * Eine Plattform samt Ausgabe. jul baut alle Ziele einer Config.
 */
export type TargetConfiguration = JsTargetConfiguration | NativeTargetConfiguration;

interface SharedTargetConfiguration {
	/**
	 * Relativ zum Config-Ordner. Ohne Angabe gilt der gemeinsame Einstieg der Config.
	 */
	entryFilePath?: string;
	/**
	 * Relativ zum Config-Ordner.
	 */
	outputFolder: string;
}

export interface JsTargetConfiguration extends SharedTargetConfiguration {
	platform: JsPlatform;
	/**
	 * Nur bei node. Default: false
	 */
	cli?: boolean;
}

export interface NativeTargetConfiguration extends SharedTargetConfiguration {
	platform: NativePlatform;
	/**
	 * Nur bei windows. Ob Windows ein Konsolenfenster dazu öffnet. Default: true
	 */
	console?: boolean;
}

export type JulCompilerConfiguration = ProjectConfiguration | LibraryConfiguration;

interface SharedConfiguration {
	/**
	 * Die verwendeten Bibliotheken, unter dem Namen, den ein Import nennt.
	 */
	dependencies?: { readonly [name: string]: DependencyConfiguration; };
	/**
	 * C-Bibliotheken, die die .c-Dateien daneben brauchen, siehe native-libraries.ts.
	 */
	nativeLibraries?: string[];
}

export interface DependencyConfiguration {
	/**
	 * Der Ordner der Bibliothek, relativ zum Config-Ordner.
	 */
	path: string;
}

/** Ein Programm, das jul baut */
export interface ProjectConfiguration extends SharedConfiguration {
	/**
	 * Der Einstieg der Ziele, die keinen eigenen nennen.
	 */
	entryFilePath?: string;
	targets: TargetConfiguration[];
	/**
	 * Default: false. Unter jul test immer an.
	 */
	checkAssertions?: boolean;
}

/** Quelltext für Projekte, den erst sie bauen */
export interface LibraryConfiguration extends SharedConfiguration {
	/**
	 * Wofür es die Bibliothek gibt.
	 */
	platforms: (Platform | PlatformCategory)[];
}

export function isLibraryConfiguration(config: JulCompilerConfiguration): config is LibraryConfiguration {
	return 'platforms' in config;
}

const validateConfig = new Ajv().compile(configSchema);

/**
 * Parst und validiert den Inhalt einer jul-config.yaml.
 */
export function parseConfig(configYaml: string): JulCompilerConfiguration {
	const config = load(configYaml) as JulCompilerConfiguration;
	if (!validateConfig(config)) {
		throw new Error(`Configuration file does not match schema: ${validateConfig.errors!.map(formatSchemaError).join(', ')}`);
	}
	if (isLibraryConfiguration(config)) {
		return config;
	}
	const missingEntryIndex = config.entryFilePath === undefined
		? config.targets.findIndex(target => target.entryFilePath === undefined)
		: -1;
	if (missingEntryIndex !== -1) {
		throw new Error(`Target ${missingEntryIndex + 1} (${config.targets[missingEntryIndex]!.platform}) has no entryFilePath, and the configuration has none for all targets.`);
	}
	config.targets.forEach(({ platform, entryFilePath = config.entryFilePath! }, index) => {
		const folderPlatforms = getFolderPlatforms('.', entryFilePath);
		if (folderPlatforms && !folderPlatforms.includes(platform)) {
			throw new Error(`Target ${index + 1} (${platform}) can not use ${entryFilePath} as entryFilePath, that folder is only for platform ${formatPlatforms(folderPlatforms)}.`);
		}
	});
	const conflict = findOutputFolderConflict(config.targets.map(target => target.outputFolder));
	if (conflict) {
		throw new Error(`Output folders ${conflict[0]} and ${conflict[1]} of two targets must neither be the same nor contain each other. Building one target would delete the output of the other.`);
	}
	return config;
}

/**
 * Die Meldung von ajv, bei einem unbekannten Feld mit dessen Namen, den ajv nur in params nennt. Ein
 * Feld, das nur unter einer Bedingung verboten ist (cli bei browser), hat im Schema den Typ false,
 * ajv meldet dafür nur „boolean schema is false“.
 */
function formatSchemaError(error: ErrorObject): string {
	const location = error.instancePath || '/';
	switch (error.keyword) {
		case 'enum':
			return `${location} ${error.message}: ${error.params.allowedValues.join(', ')}`;
		case 'additionalProperties':
			return `${location} ${error.message}: ${error.params.additionalProperty}`;
		case 'false schema':
			return `${location} is not allowed here`;
		default:
			return `${location} ${error.message}`;
	}
}

/**
 * Das erste Paar von Ausgabeordnern, die gleich sind oder von denen einer den anderen enthält, so
 * geschrieben wie in der Config. Verglichen wird ohne Unterscheidung von Groß- und Kleinschreibung,
 * weil die Dateisysteme unter Windows und macOS meist nicht unterscheiden. Alle Ordner sind relativ
 * zum selben Config-Ordner, deshalb genügt resolve gegen einen beliebigen Ordner.
 */
function findOutputFolderConflict(outputFolders: string[]): [string, string] | undefined {
	const resolvedFolders = outputFolders.map(folder => resolve(folder).toLowerCase());
	for (let index = 0; index < outputFolders.length; index++) {
		for (let otherIndex = index + 1; otherIndex < outputFolders.length; otherIndex++) {
			if (containsFolder(resolvedFolders[index]!, resolvedFolders[otherIndex]!)
				|| containsFolder(resolvedFolders[otherIndex]!, resolvedFolders[index]!)) {
				return [outputFolders[index]!, outputFolders[otherIndex]!];
			}
		}
	}
	return undefined;
}

/**
 * Ob inner gleich outer ist oder darin liegt. outer endet nur als Wurzel (C:\ oder /) auf sep.
 */
function containsFolder(outer: string, inner: string): boolean {
	return inner === outer
		|| inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
}

/**
 * Die Plattformen des Zielordners, in dem die Datei liegt: ein Ordner direkt neben der Config, der wie eine Plattform oder
 * Oberkategorie heißt (native/, linux/arm64/). Undefined außerhalb, die Datei gilt dann für alle Ziele. Der Ort entscheidet und
 * nicht der Importeur, sonst hinge die Prüfung einer Datei davon ab, wer sie zuerst lädt.
 */
function getFolderPlatforms(configFolder: string, filePath: string): Platform[] | undefined {
	const [folder, subfolder] = dirname(relative(configFolder, filePath)).split(sep);
	const name = [`${folder}/${subfolder}`, folder!].find(isPlatformName);
	return name && expandPlatforms([name]);
}

//#region Config einer Datei

/** Eine jul-config.yaml, wie sie auf der Platte steht */
interface ConfigFile {
	filePath: string;
	content:
	| { type: 'config'; config: JulCompilerConfiguration; }
	| { type: 'invalid'; message: string; };
}

/**
 * Zu einer Datei die jul-config.yaml, die für sie gilt, undefined ohne.
 */
type ConfigLookup = (filePath: string) => ConfigFile | undefined;

/** Undefined, wenn es die Datei nicht gibt. */
export type ConfigReader = (configFilePath: string) => string | undefined;

const readConfigText: ConfigReader = configFilePath => isFile(configFilePath)
	? readTextFile(configFilePath)
	: undefined;

/** Undefined, wenn es die Datei nicht gibt. */
function readConfigFile(configFilePath: string, readText: ConfigReader): ConfigFile | undefined {
	const configYaml = readText(configFilePath);
	if (configYaml === undefined) {
		return undefined;
	}
	try {
		return { filePath: configFilePath, content: { type: 'config', config: parseConfig(configYaml) } };
	}
	catch (error) {
		return { filePath: configFilePath, content: { type: 'invalid', message: (error as Error).message } };
	}
}

/**
 * Das erste Ergebnis für folder oder einen Ordner darüber. Ein relativer Pfad bleibt relativ: Der Loader kennt eine
 * Datei nur unter einem Pfad, und die Ordner der Bibliotheken entstehen aus dem Pfad der Config.
 */
function findUpward<T>(startFolder: string, find: (folder: string) => T | undefined): T | undefined {
	let folder = startFolder;
	while (true) {
		const found = find(folder);
		if (found !== undefined) {
			return found;
		}
		const parentFolder = join(folder, '..');
		if (resolve(parentFolder) === resolve(folder)) {
			return undefined;
		}
		folder = parentFolder;
	}
}

/**
 * Die nächste jul-config.yaml über der Datei. Jede Config wird einmal gelesen. Im Ordner von projectConfigFilePath gilt
 * diese Datei, auch wenn sie anders heißt (--config).
 */
function createConfigLookup(projectConfigFilePath: string | undefined, readText: ConfigReader): ConfigLookup {
	const projectFolder = projectConfigFilePath === undefined
		? undefined
		: resolve(dirname(projectConfigFilePath));
	/** null: keine Config in diesem Ordner */
	const configsByFolder = new Map<string, ConfigFile | null>();
	return filePath => findUpward(dirname(filePath), folder => {
		const resolvedFolder = resolve(folder);
		let config = configsByFolder.get(resolvedFolder);
		if (config === undefined) {
			const configFilePath = projectConfigFilePath !== undefined && resolvedFolder === projectFolder
				? projectConfigFilePath
				: join(folder, configFileName);
			config = readConfigFile(configFilePath, readText) ?? null;
			configsByFolder.set(resolvedFolder, config);
		}
		return config ?? undefined;
	});
}

/**
 * Die Bibliotheken, die eine Datei importieren kann. Ohne Config oder bei einer ungültigen keine.
 */
function getLibraries(filePath: string, lookup: ConfigLookup): ReadonlyMap<string, Library> {
	const configFile = lookup(filePath);
	if (configFile?.content.type !== 'config') {
		return new Map();
	}
	const configFolder = dirname(configFile.filePath);
	return new Map(Object.entries(configFile.content.config.dependencies ?? {})
		.map(([name, { path }]) => [name, getLibrary(join(configFolder, path), lookup)]));
}

function getLibrary(folder: string, lookup: ConfigLookup): Library {
	const configFilePath = join(folder, configFileName);
	const configFile = lookup(configFilePath);
	// Sonst gilt dort eine Config weiter oben, der Ordner selbst hat keine.
	if (!configFile || resolve(configFile.filePath) !== resolve(configFilePath)) {
		return { type: 'invalid', message: `File not found: ${configFilePath}` };
	}
	const { content } = configFile;
	if (content.type === 'invalid') {
		return { type: 'invalid', message: `${configFilePath}: ${content.message}` };
	}
	if (!isLibraryConfiguration(content.config)) {
		return { type: 'invalid', message: `${configFilePath} configures a program. A library has platforms instead of entryFilePath and targets.` };
	}
	return { type: 'library', folder: folder, platforms: expandPlatforms(content.config.platforms) };
}

/** Was ein Lauf der CLI je Datei aus der Konfiguration braucht */
export interface ConfigHost extends Pick<ProjectHost, 'platforms' | 'folderPlatforms' | 'libraries'> {
	/** Die C-Bibliotheken, die eine .c-Datei braucht */
	nativeLibraries(filePath: string): readonly string[];
}

/**
 * Was der Loader und der native Build aus der Konfiguration brauchen, für einen Lauf der CLI.
 */
export function createConfigHost(
	/** Ohne Angabe gilt überall die nächste jul-config.yaml. */
	projectConfigFilePath: string | undefined,
	/**
	 * Die Ziele, für die gebaut, geprüft oder getestet wird. Eine Datei einer Bibliothek wird davon nur für die geprüft, für die es
	 * die Bibliothek gibt, die übrigen meldet schon ihr Import.
	 */
	targetPlatforms: readonly Platform[],
	/**
	 * Wo der Code gleich läuft, auch ohne dass es ein Ziel ist: node unter jul test. Eine Bibliothek muss es dafür nicht geben,
	 * ihre reinen Teile lassen sich dort trotzdem testen.
	 */
	testPlatform?: Platform,
	/** Für Tests ohne Dateisystem */
	readText: ConfigReader = readConfigText,
): ConfigHost {
	const lookup = createConfigLookup(projectConfigFilePath, readText);
	const platforms = testPlatform && !targetPlatforms.includes(testPlatform)
		? [...targetPlatforms, testPlatform]
		: targetPlatforms;
	/** Ohne Rücksicht auf den Zielordner */
	const getProjectPlatforms = (filePath: string): readonly Platform[] => {
		const configFile = lookup(filePath);
		// Läuft jul in der Bibliothek selbst, gelten alle.
		if (!configFile
			|| configFile.filePath === projectConfigFilePath
			|| configFile.content.type !== 'config'
			|| !isLibraryConfiguration(configFile.content.config)) {
			return platforms;
		}
		const libraryPlatforms = expandPlatforms(configFile.content.config.platforms);
		return platforms.filter(platform => libraryPlatforms.includes(platform));
	};
	const folderPlatforms = (filePath: string): readonly Platform[] | undefined => {
		const found = findFolderPlatforms(filePath, lookup);
		// Auch die Tests eines Zielordners laufen unter node.
		return found && testPlatform && !found.includes(testPlatform)
			? [...found, testPlatform]
			: found;
	};
	return {
		platforms: filePath => restrictToFolder(getProjectPlatforms(filePath), folderPlatforms(filePath)),
		folderPlatforms: folderPlatforms,
		libraries: filePath => {
			const libraries = getLibraries(filePath, lookup);
			return testPlatform
				? new Map([...libraries].map(([name, library]) => [name, addPlatform(library, testPlatform)]))
				: libraries;
		},
		nativeLibraries: filePath => {
			const content = lookup(filePath)?.content;
			return content?.type === 'config'
				? content.config.nativeLibraries ?? []
				: [];
		},
	};
}

function findFolderPlatforms(filePath: string, lookup: ConfigLookup): Platform[] | undefined {
	const configFile = lookup(filePath);
	return configFile && getFolderPlatforms(dirname(configFile.filePath), filePath);
}

function restrictToFolder(platforms: readonly Platform[], folderPlatforms: readonly Platform[] | undefined): readonly Platform[] {
	return folderPlatforms
		? platforms.filter(platform => folderPlatforms.includes(platform))
		: platforms;
}

function addPlatform(library: Library, platform: Platform): Library {
	return library.type === 'library' && !library.platforms.includes(platform)
		? { ...library, platforms: [...library.platforms, platform] }
		: library;
}

/**
 * Was der Loader im Language Server aus der Konfiguration braucht: Für jede Datei gilt die nächste jul-config.yaml mit ihren Zielen.
 * Jede Config wird einmal gelesen, nach einer Änderung braucht es einen neuen Host.
 */
export function createWorkspaceConfigHost(
	/** Für Tests ohne Dateisystem */
	readText: ConfigReader = readConfigText,
): Pick<ProjectHost, 'platforms' | 'folderPlatforms' | 'libraries'> {
	const lookup = createConfigLookup(undefined, readText);
	const folderPlatforms = (filePath: string): Platform[] | undefined => findFolderPlatforms(filePath, lookup);
	return {
		// Ohne Config oder bei einer ungültigen keine: Ohne Ziel wird nichts gebaut, also auch nichts aufgelöst.
		platforms: filePath => {
			const content = lookup(filePath)?.content;
			if (content?.type !== 'config') {
				return [];
			}
			const platforms = isLibraryConfiguration(content.config)
				? expandPlatforms(content.config.platforms)
				: [...new Set(content.config.targets.map(target => target.platform))];
			return restrictToFolder(platforms, folderPlatforms(filePath));
		},
		folderPlatforms: folderPlatforms,
		libraries: filePath => getLibraries(filePath, lookup),
	};
}

//#endregion Config einer Datei
