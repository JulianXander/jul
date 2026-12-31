import { CheckOptions, checkTypes, isCoreLibInitialized, ParsedDocuments } from '../checker/checker.js';
import { clearTypeCaches } from '../checker/type-algebra.js';
import { CompilerError, ErrorCode, errorInfos, Positioned } from '../compiler-errors.js';
import { isCoreLibPath, isNativeDefinition, parseCode } from '../parser/parser.js';
import { dirname, extname, join, relative } from '../path-util.js';
import { ImportedDependency, JulImport, ParsedFile } from '../syntax-tree.js';
import { changeExtension, Extension, formatPlatforms, isForeignExtension, isJsPlatform, isNativePlatform, isValidExtension, JsPlatform, Platform, runsOnPlatform } from '../util.js';
import { createModuleResolver, ModuleResolver } from './module-resolver.js';

/**
 * Der einzige Weg von einer Datei zum geprüften Baum samt Abhängigkeiten - für CLI, Language
 * Server, Bench und Tests. Parser und Checker greifen selbst nicht aufs Dateisystem zu, gelesen
 * wird nur über den ProjectHost. Die core-lib bekommt der Checker vorher über initCoreLib, unter
 * Node aus node-host.ts, im Browser aus browser.ts.
 */

/**
 * Schutz vor Riesendateien (z.B. generierter Code oder große JSON-Daten): Eine größere Quelle
 * liefert beim Importeur Any statt ihres Typs. Eine Grenze für CLI und Language Server, sonst
 * kennt der eine den Typ und der andere nicht, und eine Meldung käme nur in einem von beiden. Der Language Server lädt Dateien darüber gar nicht erst, die CLI lädt sie für den
 * Emit. Die Grenze muss über echten Quelldateien liegen: Any erzeugt beim Importeur Folgefehler
 * (typeNotProven).
 */
export const maxTypedFileSize = 1000000;

/**
 * Eine Bibliothek, wie sie ein Projekt oder eine andere Bibliothek unter dependencies in der jul-config.yaml nennt.
 */
export type Library =
	| {
		type: 'library';
		/** Pfade darin entstehen mit join, wie bei Importen ohne Bibliothek. */
		folder: string;
		/** Wofür es die Bibliothek gibt */
		platforms: readonly Platform[];
	}
	/** Der Ordner fehlt oder ist keine Bibliothek. */
	| { type: 'invalid'; message: string; };

export type SourceReadResult =
	| { type: 'code'; code: string; }
	| { type: 'notFound'; }
	/**
	 * Vorhanden, aber absichtlich nicht geladen (Language Server: zu groß). Kein Fehler, der
	 * Import liefert Any.
	 */
	| { type: 'skipped'; };

/**
 * Die CheckOptions werden bei jedem checkTypes-Lauf mitgegeben.
 */
export interface ProjectHost extends CheckOptions {
	readSource(filePath: string): SourceReadResult;
	/**
	 * Ob unter filePath eine Datei liegt (kein Ordner), ohne sie zu lesen. Für das Auflösen von
	 * Importen in fremdem Code, das viele Kandidaten durchprobiert (module-resolver.ts).
	 */
	fileExists(filePath: string): boolean;
	/**
	 * Die Plattformen der Ziele, für die die Datei gebaut wird. Für jede davon, die JS ausführt, werden
	 * die Importe in .ts/.js aufgelöst, bei native ist eine .ts/.js-Datei selbst schon ein Fehler. Leer, wenn es kein Ziel gibt (Language Server ohne jul-config.yaml):
	 * Dann wird nichts aufgelöst und nichts mitgeladen.
	 */
	platforms(filePath: string): readonly Platform[];
	/**
	 * Die Plattformen des Zielordners, in dem die Datei liegt (native/, browser/, …), auch solche ohne Ziel. Undefined außerhalb
	 * eines Zielordners: Dann gilt sie für alle.
	 */
	folderPlatforms(filePath: string): readonly Platform[] | undefined;
	/**
	 * Die Bibliotheken, die die Datei importieren kann, unter dem Namen im Import. Je Datei, weil die Namen nur im
	 * eigenen Projekt bzw. in der eigenen Bibliothek gelten.
	 */
	libraries(filePath: string): ReadonlyMap<string, Library>;
	/**
	 * Fehlt sie, gilt maxTypedFileSize. Nur für Tests, damit sie keine Megabyte-Quellen brauchen.
	 */
	maxTypedFileSize?: number;
	/**
	 * Nach dem Parsen, vor dem Laden der Abhängigkeiten. previous ist der ersetzte Stand, falls
	 * die Datei schon in documents stand - der Language Server pflegt damit seinen
	 * Abhängigkeitsgraphen.
	 */
	onParsed?(parsed: ParsedFile, previous: ParsedFile | undefined): void;
}

/**
 * Parst filePath, lädt die Abhängigkeiten rekursiv und checkt danach die Datei - jede Endung,
 * nicht nur .jul, sonst käme beim Importeur nur Any an.
 * Mit code wird dieser Text statt readSource geparst, auch wenn die Datei schon in documents
 * steht (Language Server: geänderter Editor-Inhalt). Ohne code wird eine vorhandene Datei nicht
 * neu gelesen, nur nachgecheckt, falls sie noch ungecheckt ist.
 */
export function loadFile(
	filePath: string,
	documents: ParsedDocuments,
	host: ProjectHost,
	code: string,
): ParsedFile;
export function loadFile(
	filePath: string,
	documents: ParsedDocuments,
	host: ProjectHost,
	code?: string,
): ParsedFile | 'notFound' | 'skipped';
export function loadFile(
	filePath: string,
	documents: ParsedDocuments,
	host: ProjectHost,
	code?: string,
): ParsedFile | 'notFound' | 'skipped' {
	assertCoreLibInitialized();
	clearTypeCaches();
	return loadFileRecursive(filePath, documents, host, createModuleResolver(host), code, new Set());
}

function loadFileRecursive(
	filePath: string,
	documents: ParsedDocuments,
	host: ProjectHost,
	/**
	 * Einer je loadFile bzw. recheckFile: Er merkt sich gelesene package.json-Dateien.
	 */
	resolver: ModuleResolver,
	code: string | undefined,
	/**
	 * Dateien, deren Abhängigkeiten gerade geladen werden. Ein Zyklus trifft hier auf eine
	 * Datei, die noch nicht fertig ist - sie wird weder erneut betreten noch vorzeitig gecheckt,
	 * der Import im Zyklus liefert Any.
	 */
	loading: Set<string>,
): ParsedFile | 'notFound' | 'skipped' {
	const previous = documents[filePath];
	if (previous
		&& code === undefined) {
		if (!previous.checked
			&& !loading.has(filePath)) {
			checkTypes(previous, documents, host);
		}
		return previous;
	}
	let sourceCode = code;
	if (sourceCode === undefined) {
		const readResult = host.readSource(filePath);
		if (readResult.type !== 'code') {
			return readResult.type;
		}
		sourceCode = readResult.code;
	}
	const untyped = sourceCode.length > (host.maxTypedFileSize ?? maxTypedFileSize);
	const parsed = parseCode(sourceCode, filePath, untyped);
	if (untyped) {
		parsed.untyped = true;
	}
	if (parsed.imports) {
		resolveImports(parsed, parsed.imports, host);
	}
	// Vor onParsed, damit der Language Server die Abhängigkeiten fremder Dateien mitbekommt.
	if (parsed.foreignImports) {
		resolveForeignImports(parsed, host, resolver);
	}
	const nativeDefinition = getNativeDefinition(parsed);
	if (nativeDefinition) {
		addImplementations(parsed, nativeDefinition.value.functionExpression!, host);
	}
	documents[filePath] = parsed;
	host.onParsed?.(parsed, previous);
	loadDependencies(parsed, documents, host, resolver, loading);
	checkTypes(parsed, documents, host);
	return parsed;
}

/**
 * Prüft eine geladene Datei erneut, ohne sie neu zu parsen: Eine Datei, die sie importiert, hat sich
 * geändert (Language Server). Der Checker schreibt nichts in den Baum, ein neuer Lauf gibt ein neues
 * CheckResult. Die Abhängigkeiten werden wie beim Laden aufgelöst, eine inzwischen gelöschte meldet
 * fileNotFound, eine fehlende wird geladen, falls es sie jetzt gibt.
 */
export function recheckFile(file: ParsedFile, documents: ParsedDocuments, host: ProjectHost): void {
	assertCoreLibInitialized();
	// Wie loadFile, siehe clearTypeCaches.
	clearTypeCaches();
	loadDependencies(file, documents, host, createModuleResolver(host), new Set());
	checkTypes(file, documents, host);
}

/**
 * Zerlegt window:keys.jul in den Namen der Bibliothek und den Pfad darin, undefined bei einem Pfad ohne Bibliothek.
 */
export function splitLibraryImport(importPath: string): { libraryName: string; path: string; } | undefined {
	const match = /^([^:/\\]+):(.*)$/.exec(importPath);
	return match
		? { libraryName: match[1]!, path: match[2]! }
		: undefined;
}

/**
 * Der einzige Ort, an dem aus dem Pfad eines Imports in einer .jul-Datei die Datei wird. Setzt importedFilePaths,
 * dependencies und importErrors.
 */
function resolveImports(file: ParsedFile, imports: readonly JulImport[], host: ProjectHost): void {
	const folder = dirname(file.filePath);
	const importedFilePaths = new Map<string, string>();
	const dependencies: ImportedDependency[] = [];
	const errors: CompilerError[] = [];
	const platforms = host.platforms(file.filePath);
	const addDependency = (path: string, fullPath: string, source: Positioned, neededPlatforms: readonly Platform[]): void => {
		const folderError = getFolderError(path, fullPath, source, neededPlatforms, host);
		if (folderError) {
			errors.push(folderError);
		}
		importedFilePaths.set(path, fullPath);
		dependencies.push({ fullPath: fullPath, source: source });
	};
	imports.forEach(({ path, source }) => {
		const libraryImport = splitLibraryImport(path);
		if (!libraryImport) {
			addDependency(path, join(folder, path), source, platforms);
			return;
		}
		const { libraryName } = libraryImport;
		const library = host.libraries(file.filePath).get(libraryName);
		if (library?.type !== 'library') {
			errors.push({
				code: ErrorCode.libraryNotFound,
				message: library
					? `Library '${libraryName}' can not be used. ${library.message}`
					: `Unknown library '${libraryName}'. Add it to dependencies in the jul-config.yaml.`,
				...source,
			});
			return;
		}
		const missingPlatforms = platforms.filter(platform => !library.platforms.includes(platform));
		if (missingPlatforms.length) {
			errors.push({
				code: ErrorCode.libraryNotAvailable,
				message: `Library '${libraryName}' is not available for platform ${formatPlatforms(missingPlatforms)}`,
				...source,
			});
		}
		// Was es in der Bibliothek gar nicht gibt, ist schon gemeldet.
		const availablePlatforms = platforms.filter(platform => library.platforms.includes(platform));
		addDependency(path, join(library.folder, libraryImport.path), source, availablePlatforms);
	});
	file.importedFilePaths = importedFilePaths;
	file.dependencies = dependencies;
	file.importErrors = errors;
}

/**
 * Eine Datei importiert nur, was es für alle ihre Ziele gibt. Der Ordner der importierten Datei entscheidet, nicht ihr Importeur,
 * deshalb steht der Fehler am Import.
 */
function getFolderError(
	importPath: string,
	fullPath: string,
	source: Positioned,
	/** Die Ziele, für die der Import gebraucht wird */
	neededPlatforms: readonly Platform[],
	host: ProjectHost,
): CompilerError | undefined {
	const folderPlatforms = host.folderPlatforms(fullPath);
	const missingPlatforms = folderPlatforms
		? neededPlatforms.filter(platform => !folderPlatforms.includes(platform))
		: [];
	return missingPlatforms.length
		? {
			code: ErrorCode.fileNotAvailable,
			message: `File '${importPath}' is not available for platform ${formatPlatforms(missingPlatforms)}`,
			...source,
		}
		: undefined;
}

/**
 * Löst die Importe einer .ts/.js-Datei für jede Plattform auf, auf der sie läuft, und setzt dependencies und
 * importErrors. Einmal je Parse, nicht bei jedem Recheck: Ein Import, der sich nicht
 * auflösen lässt, hat keinen Pfad, unter dem der Language Server von einer neuen Datei erführe.
 */
function resolveForeignImports(file: ParsedFile, host: ProjectHost, resolver: ModuleResolver): void {
	const platforms = host.platforms(file.filePath).filter(isJsPlatform).filter(platform => runsOnPlatform(file.filePath, platform));
	const dependencies: ImportedDependency[] = [];
	const errors: CompilerError[] = [];
	file.foreignImports!.forEach(({ specifier, kind, source }) => {
		const notFoundPlatforms: JsPlatform[] = [];
		/** Je Datei, zu der der Import führt, die Plattformen, auf denen er das tut */
		const platformsByPath = new Map<string, JsPlatform[]>();
		// Je Import jede Meldung einmal, auch wenn mehrere Plattformen sie ergeben.
		const messages = new Map<string, ErrorCode>();
		platforms.forEach(platform => {
			const resolution = resolver.resolve(specifier, file.filePath, platform, kind);
			switch (resolution.type) {
				case 'notFound':
					notFoundPlatforms.push(platform);
					return;
				case 'empty':
					return;
				case 'builtin':
					if (platform === 'browser') {
						messages.set(`Node module ${resolution.name} is not available for platform browser`, ErrorCode.nodeModuleInBrowser);
					}
					return;
				case 'invalidPackage':
					messages.set(`Invalid package.json: ${resolution.packageJsonPath}`, ErrorCode.invalidPackageJson);
					return;
				case 'file': {
					// npm-Pakete werden nicht geparst und nicht geprüft, das wäre zu teuer.
					if (resolution.packageName) {
						return;
					}
					const extension = extname(resolution.filePath);
					if (extension === Extension.jul) {
						messages.set(`A .ts or .js file cannot import a .jul file: ${specifier}`, ErrorCode.julImportFromForeignCode);
						return;
					}
					if (!isValidExtension(extension)) {
						messages.set(`Unexpected extension for import: ${extension}`, ErrorCode.invalidImportExtension);
						return;
					}
					platformsByPath.set(resolution.filePath, [...platformsByPath.get(resolution.filePath) ?? [], platform]);
					if (!dependencies.some(dependency => dependency.fullPath === resolution.filePath)) {
						dependencies.push({ fullPath: resolution.filePath, source: source });
					}
					return;
				}
				default: {
					const assertNever: never = resolution;
					throw new Error(`Unexpected resolution: ${JSON.stringify(assertNever)}`);
				}
			}
		});
		if (notFoundPlatforms.length) {
			messages.set(notFoundPlatforms.length === platforms.length
				? `Module not found: ${specifier}`
				: `Module not found for platform ${notFoundPlatforms.join(', ')}: ${specifier}`, ErrorCode.moduleNotFound);
		}
		messages.forEach((code, message) => {
			errors.push({ code: code, message: message, ...source });
		});
		platformsByPath.forEach((neededPlatforms, fullPath) => {
			const folderError = getFolderError(specifier, fullPath, source, neededPlatforms, host);
			if (folderError) {
				errors.push(folderError);
			}
		});
	});
	file.dependencies = dependencies;
	file.importErrors = errors;
}

//#region Implementierungen zu native

/** Die erste Definition mit native, undefined ohne. Die core-lib implementiert die Runtime. */
function getNativeDefinition(file: ParsedFile) {
	return file.extension === Extension.jul && !isCoreLibPath(file.filePath)
		? file.syntax.expressions?.find(isNativeDefinition)
		: undefined;
}

/**
 * Trägt je Ziel die Datei als Abhängigkeit ein, die die Definitionen mit native implementiert: x.browser.ts vor
 * x.ts für x.jul. Gibt es keine, x.ts, damit der Loader sie als fehlend meldet und der Language Server
 * merkt, wenn sie angelegt wird.
 */
function addImplementations(file: ParsedFile, source: Positioned, host: ProjectHost): void {
	const platformsByPath = Map.groupBy(host.platforms(file.filePath).filter(isJsPlatform), platform => {
		const sharedPath = changeExtension(file.filePath, Extension.ts);
		return [`.${platform}.ts`, `.${platform}.js`, Extension.ts, Extension.js]
			.map(ending => changeExtension(file.filePath, ending))
			.find(host.fileExists)
			?? sharedPath;
	});
	file.dependencies = [
		...file.dependencies ?? [],
		...[...platformsByPath].map(([fullPath, platforms]): ImportedDependency => ({
			fullPath: fullPath,
			source: getPosition(source),
			platforms: platforms,
		})),
	];
}

function getPosition({ startRowIndex, startColumnIndex, endRowIndex, endColumnIndex }: Positioned): Positioned {
	return { startRowIndex, startColumnIndex, endRowIndex, endColumnIndex };
}

/** Für native liegt die Implementierung in einer .c-Datei. Lesen muss sie nur der C-Compiler. */
function getMissingNativeFileError(file: ParsedFile, host: ProjectHost): CompilerError | undefined {
	const nativeDefinition = getNativeDefinition(file);
	if (!nativeDefinition
		|| !host.platforms(file.filePath).some(isNativePlatform)) {
		return undefined;
	}
	const nativePath = changeExtension(file.filePath, '.c');
	return host.fileExists(nativePath)
		? undefined
		: {
			code: ErrorCode.fileNotFound,
			message: `File not found: ${nativePath}`,
			...getPosition(nativeDefinition.value.functionExpression!),
		};
}

//#endregion Implementierungen zu native

/**
 * Lädt die Abhängigkeiten der Datei, soweit nicht schon in documents, und setzt ihre loadErrors.
 */
function loadDependencies(
	file: ParsedFile,
	documents: ParsedDocuments,
	host: ProjectHost,
	resolver: ModuleResolver,
	loading: Set<string>,
): void {
	const loadErrors: CompilerError[] = [...file.importErrors ?? []];
	const failedImports = new Set<string>();
	loading.add(file.filePath);
	file.dependencies?.forEach(dependency => {
		const loaded = loadFileRecursive(dependency.fullPath, documents, host, resolver, undefined, loading);
		if (loaded === 'notFound') {
			failedImports.add(dependency.fullPath);
			loadErrors.push({
				code: ErrorCode.fileNotFound,
				message: `File not found: ${dependency.fullPath}`,
				...dependency.source,
			});
			return;
		}
		// Nur JUL-Importe: Fremde Module dürfen sich zyklisch importieren wie in Node, und eine .jul
		// erreichen sie nicht (julImportFromForeignCode).
		if (file.extension !== Extension.jul) {
			return;
		}
		const extension = extname(dependency.fullPath);
		if (isForeignExtension(extension)
			&& !dependency.platforms
			&& host.platforms(file.filePath).some(isNativePlatform)) {
			loadErrors.push({
				code: ErrorCode.foreignCodeOnNative,
				message: `A ${extension} file is not available for platform native`,
				...dependency.source,
			});
		}
		const cycle = findImportPath(dependency.fullPath, file.filePath, documents);
		if (cycle) {
			failedImports.add(dependency.fullPath);
			const folder = dirname(file.filePath);
			const shownPaths = [file.filePath, ...cycle].map(filePath => relative(folder, filePath).replaceAll('\\', '/'));
			loadErrors.push({
				code: ErrorCode.importCycle,
				message: `Import cycle: ${shownPaths.join(' -> ')}`,
				...dependency.source,
			});
		}
	});
	const missingNativeFileError = getMissingNativeFileError(file, host);
	if (missingNativeFileError) {
		loadErrors.push(missingNativeFileError);
	}
	loading.delete(file.filePath);
	file.loadErrors = loadErrors;
	file.failedImports = failedImports;
}

/**
 * Ob eine der geladenen Dateien einen Fehler hat, der den Build aufhält (ErrorInfo.blocksBuild).
 * Dieselbe Abfrage für CLI und Playground.
 */
export function hasBuildBlockingError(documents: ParsedDocuments): boolean {
	return Object.values(documents).some(document =>
		(document.checked?.errors ?? document.syntax.errors).some(error => errorInfos[error.code].blocksBuild));
}

/**
 * Die geladenen Dateien, die ein Ziel mit diesem Einstieg erreicht, von den Fassungen zu native nur die für seine Plattform.
 * Leer, wenn es den Einstieg nicht gibt.
 */
export function getTargetDocuments(entryFilePath: string, platform: Platform, documents: ParsedDocuments): ParsedDocuments {
	const reached: ParsedDocuments = {};
	const queue = [entryFilePath];
	for (let index = 0; index < queue.length; index++) {
		const filePath = queue[index]!;
		const document = documents[filePath];
		if (!document || reached[filePath]) {
			continue;
		}
		reached[filePath] = document;
		document.dependencies?.forEach(({ fullPath, platforms }) => {
			if (!platforms || platforms.some(implemented => implemented === platform)) {
				queue.push(fullPath);
			}
		});
	}
	return reached;
}

/**
 * Der kürzeste Weg über die Importe von from nach to, beide eingeschlossen, oder undefined. Gesucht
 * wird auf den dependencies aller geladenen Dateien, nicht auf dem Ladeweg: Der Language Server hält
 * Dateien im Cache, ein Zyklus über eine schon geladene Datei läuft nicht durch loadFileRecursive.
 * Die Suche geht in die Breite, damit die Meldung den kürzesten Zyklus nennt, und in der Reihenfolge
 * der Importe, damit sie bei gleichem Code gleich bleibt.
 */
function findImportPath(from: string, to: string, documents: ParsedDocuments): string[] | undefined {
	/** Je erreichter Datei die Datei, über die sie zuerst erreicht wurde. */
	const reachedFrom = new Map<string, string | undefined>([[from, undefined]]);
	const queue = [from];
	for (let index = 0; index < queue.length; index++) {
		const current = queue[index]!;
		if (current === to) {
			const path: string[] = [];
			for (let step: string | undefined = current; step !== undefined; step = reachedFrom.get(step)) {
				path.unshift(step);
			}
			return path;
		}
		documents[current]?.dependencies?.forEach(dependency => {
			if (!reachedFrom.has(dependency.fullPath)) {
				reachedFrom.set(dependency.fullPath, current);
				queue.push(dependency.fullPath);
			}
		});
	}
	return undefined;
}

//#region Hosts

/**
 * Für Tests: Dateien im Speicher. Die Schlüssel mit join bilden, wie resolveImports die
 * Importpfade auflöst - sonst passen sie unter Windows nicht zusammen.
 * Ohne platforms gibt es kein Ziel: Importe in .ts/.js werden nicht aufgelöst.
 */
export function createInMemoryHost(
	files: { [filePath: string]: string; },
	{ platforms, libraries, ...checkOptions }: CheckOptions & {
		platforms?: readonly Platform[];
		libraries?: ProjectHost['libraries'];
	} = {},
): ProjectHost {
	return {
		readSource: filePath => {
			const code = files[filePath];
			return code === undefined
				? { type: 'notFound' }
				: { type: 'code', code: code };
		},
		fileExists: filePath => Object.hasOwn(files, filePath),
		platforms: () => platforms ?? [],
		folderPlatforms: () => undefined,
		libraries: libraries ?? (() => new Map()),
		...checkOptions,
	};
}

//#endregion Hosts

function assertCoreLibInitialized(): void {
	if (!isCoreLibInitialized()) {
		throw new Error('core-lib is not initialized. Node: import project/node-host.js, browser: call initCompiler.');
	}
}
