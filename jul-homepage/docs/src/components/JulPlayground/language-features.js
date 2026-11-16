import { requestCompiler } from './compiler-client.js';

/**
 * Die Sprachfeatures des Language Servers (jul-language-server/src/browser.ts) als Monaco-Provider.
 * Die Features laufen im Compiler-Worker, hier werden nur Positionen und Arten umgerechnet: im
 * Language Server 0-basiert, in Monaco 1-basiert.
 *
 * Die Provider gelten für alle Editoren der Sprache jul. Zu welchem Playground ein Modell gehört,
 * steht in modelFiles, eingetragen über registerPlaygroundFiles.
 */

/**
 * @typedef {{ name: string; model: any; editor: any; container: HTMLElement; readOnly: boolean; }} PlaygroundFileEditor
 * @typedef {{ id: number; files: PlaygroundFileEditor[]; runTests: (names?: string[]) => void; }} PlaygroundEditors
 */

/** URI des Modells → Playground und Datei */
const modelFiles = new Map();

/**
 * Meldet die Editoren eines Playgrounds an.
 * @param {PlaygroundEditors} playground
 * @returns Abmelden
 */
export function registerPlaygroundFiles(playground) {
	playground.files.forEach(file => {
		modelFiles.set(file.model.uri.toString(), { playground: playground, file: file });
	});
	return () => {
		playground.files.forEach(file => {
			modelFiles.delete(file.model.uri.toString());
		});
	};
}

export function getPlaygroundFileUri(monaco, playgroundId, fileName) {
	return monaco.Uri.parse(`file:///playground-${playgroundId}/${fileName}`);
}

/**
 * Zum Editor scrollen und dort die Stelle zeigen.
 * @param {PlaygroundFileEditor} fileEditor
 * @param selectionOrPosition Bereich oder Position, 1-basiert
 */
export function revealInEditor(fileEditor, selectionOrPosition) {
	const { editor, container } = fileEditor;
	if (selectionOrPosition) {
		if ('startLineNumber' in selectionOrPosition) {
			editor.setSelection(selectionOrPosition);
			editor.revealRangeInCenterIfOutsideViewport(selectionOrPosition);
		}
		else {
			editor.setPosition(selectionOrPosition);
			editor.revealPositionInCenterIfOutsideViewport(selectionOrPosition);
		}
	}
	container.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	editor.focus();
}

const runTestCommand = 'jul.playground.runTest';

let registered = false;

/**
 * Einmal je Seitenaufruf, nach dem Laden von Monaco.
 */
export function registerLanguageFeatures(monaco) {
	if (registered) {
		return;
	}
	registered = true;
	const language = 'jul';

	//#region Umrechnung

	const toRange = positioned => new monaco.Range(
		positioned.startRowIndex + 1,
		positioned.startColumnIndex + 1,
		positioned.endRowIndex + 1,
		positioned.endColumnIndex + 1);
	const lspToRange = range => new monaco.Range(
		range.start.line + 1,
		range.start.character + 1,
		range.end.line + 1,
		range.end.character + 1);
	const toMarkdown = content => content === undefined
		? undefined
		: { value: typeof content === 'string' ? content : content.value };
	/** Datei im selben Playground, undefined bei der core-lib. */
	const toLocation = (playground, location) => location.filePath === undefined
		? undefined
		: { uri: getPlaygroundFileUri(monaco, playground.id, location.filePath), range: toRange(location) };

	/**
	 * Fragt den Worker mit dem aktuellen Code aller Dateien des Playgrounds.
	 * @param getArgs Argumente nach dem Workspace, aus dem Dateinamen
	 * @returns undefined, wenn das Modell zu keinem Playground gehört oder der Compiler abstürzt
	 */
	async function requestFeature(model, feature, getArgs) {
		const entry = modelFiles.get(model.uri.toString());
		if (!entry) {
			return undefined;
		}
		const { playground, file } = entry;
		const files = Object.fromEntries(playground.files.map(other => [other.name, other.model.getValue()]));
		const response = await requestCompiler({
			type: 'feature',
			playgroundId: playground.id,
			files: files,
			feature: feature,
			args: getArgs(file.name),
		});
		if (response.crash) {
			console.error(response.crash);
			return undefined;
		}
		return { playground: playground, result: response.result };
	}

	const at = position => fileName => [fileName, position.lineNumber - 1, position.column - 1];

	//#endregion Umrechnung

	monaco.languages.registerHoverProvider(language, {
		async provideHover(model, position) {
			const response = await requestFeature(model, 'hover', at(position));
			const contents = toMarkdown(response?.result);
			return contents && { contents: [contents] };
		},
	});

	monaco.languages.registerCompletionItemProvider(language, {
		triggerCharacters: ['.', '/'],
		async provideCompletionItems(model, position) {
			const response = await requestFeature(model, 'completion', at(position));
			const word = model.getWordUntilPosition(position);
			const wordRange = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
			return {
				suggestions: (response?.result ?? []).map(item => ({
					label: item.label,
					kind: toCompletionItemKind(monaco, item.kind),
					detail: item.detail,
					documentation: toMarkdown(item.documentation),
					sortText: item.sortText,
					filterText: item.filterText,
					insertText: item.textEdit?.newText ?? item.insertText ?? item.label,
					insertTextRules: item.insertTextFormat === lspSnippetFormat
						? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
						: undefined,
					range: item.textEdit?.range
						? lspToRange(item.textEdit.range)
						: wordRange,
				})),
			};
		},
	});

	monaco.languages.registerSignatureHelpProvider(language, {
		signatureHelpTriggerCharacters: ['(', ' '],
		async provideSignatureHelp(model, position) {
			const response = await requestFeature(model, 'signatureHelp', at(position));
			const help = response?.result;
			if (!help) {
				return undefined;
			}
			return {
				value: {
					signatures: help.signatures.map(signature => ({
						label: signature.label,
						documentation: toMarkdown(signature.documentation),
						parameters: (signature.parameters ?? []).map(parameter => ({
							label: parameter.label,
							documentation: toMarkdown(parameter.documentation),
						})),
					})),
					activeSignature: help.activeSignature ?? 0,
					activeParameter: help.activeParameter ?? 0,
				},
				dispose() { },
			};
		},
	});

	monaco.languages.registerDefinitionProvider(language, {
		async provideDefinition(model, position) {
			const response = await requestFeature(model, 'definition', at(position));
			return response?.result
				.map(location => toLocation(response.playground, location))
				.filter(location => location);
		},
	});

	monaco.languages.registerReferenceProvider(language, {
		async provideReferences(model, position, context) {
			const response = await requestFeature(model, 'references', fileName =>
				[...at(position)(fileName), context.includeDeclaration]);
			return response?.result.map(location => toLocation(response.playground, location));
		},
	});

	monaco.languages.registerDocumentHighlightProvider(language, {
		async provideDocumentHighlights(model, position) {
			const response = await requestFeature(model, 'documentHighlights', at(position));
			return response?.result.map(location => ({ range: toRange(location) }));
		},
	});

	monaco.languages.registerRenameProvider(language, {
		async resolveRenameLocation(model, position) {
			const response = await requestFeature(model, 'prepareRename', at(position));
			const range = response?.result;
			if (!range) {
				return { rejectReason: 'Hier steht nichts, was sich umbenennen lässt.' };
			}
			const monacoRange = toRange(range);
			return { range: monacoRange, text: model.getValueInRange(monacoRange) };
		},
		async provideRenameEdits(model, position, newName) {
			const response = await requestFeature(model, 'rename', fileName => [...at(position)(fileName), newName]);
			if (!response) {
				return undefined;
			}
			const { playground, result } = response;
			const readOnlyFile = playground.files.find(file =>
				file.readOnly && result.some(edit => edit.filePath === file.name));
			if (readOnlyFile) {
				return { edits: [], rejectReason: `${readOnlyFile.name} ist schreibgeschützt.` };
			}
			return {
				edits: result.map(edit => ({
					resource: getPlaygroundFileUri(monaco, playground.id, edit.filePath),
					textEdit: { range: toRange(edit), text: edit.newText },
					versionId: undefined,
				})),
			};
		},
	});

	monaco.languages.registerDocumentSymbolProvider(language, {
		async provideDocumentSymbols(model) {
			const response = await requestFeature(model, 'documentSymbols', fileName => [fileName]);
			const toSymbol = symbol => ({
				name: symbol.name,
				detail: symbol.detail ?? '',
				// LSP zählt die Arten ab 1, Monaco ab 0, die Reihenfolge ist gleich.
				kind: symbol.kind - 1,
				tags: [],
				range: lspToRange(symbol.range),
				selectionRange: lspToRange(symbol.selectionRange),
				children: symbol.children?.map(toSymbol),
			});
			return response?.result.map(toSymbol);
		},
	});

	monaco.languages.registerFoldingRangeProvider(language, {
		async provideFoldingRanges(model) {
			const response = await requestFeature(model, 'foldingRanges', fileName => [fileName, model.getValue()]);
			return response?.result.map(range => ({
				start: range.startLine + 1,
				end: range.endLine + 1,
				kind: range.kind === 'region'
					? monaco.languages.FoldingRangeKind.Region
					: undefined,
			}));
		},
	});

	monaco.languages.registerDocumentFormattingEditProvider(language, {
		async provideDocumentFormattingEdits(model) {
			const response = await requestFeature(model, 'formatting', fileName => [model.getValue(), fileName]);
			return response?.result.map(edit => ({ range: lspToRange(edit.range), text: edit.newText }));
		},
	});

	monaco.languages.registerCodeActionProvider(language, {
		async provideCodeActions(model, range, context) {
			const diagnostics = context.markers
				.map(marker => ({
					code: Number(/^JUL(\d+)$/.exec(marker.code?.value ?? '')?.[1]),
					message: marker.message,
					range: {
						start: { line: marker.startLineNumber - 1, character: marker.startColumn - 1 },
						end: { line: marker.endLineNumber - 1, character: marker.endColumn - 1 },
					},
				}))
				.filter(diagnostic => !Number.isNaN(diagnostic.code));
			if (!diagnostics.length) {
				return { actions: [], dispose() { } };
			}
			const response = await requestFeature(model, 'codeActions', fileName => [model.getValue(), fileName, diagnostics]);
			return {
				actions: (response?.result ?? []).map(action => ({
					title: action.title,
					kind: action.kind,
					edit: {
						edits: Object.entries(action.edit?.changes ?? {}).flatMap(([fileName, edits]) =>
							edits.map(edit => ({
								resource: getPlaygroundFileUri(monaco, response.playground.id, fileName),
								textEdit: { range: lspToRange(edit.range), text: edit.newText },
								versionId: undefined,
							}))),
					},
				})),
				dispose() { },
			};
		},
	});

	// ▶ über jedem Test einer Testdatei, wie im Test Explorer von VSCode.
	monaco.languages.registerCodeLensProvider(language, {
		async provideCodeLenses(model) {
			const response = await requestFeature(model, 'tests', fileName => [fileName]);
			return {
				lenses: (response?.result ?? []).map(test => {
					const line = test.range.start.line + 1;
					return {
						range: new monaco.Range(line, 1, line, 1),
						command: {
							id: runTestCommand,
							title: '▶ Ausführen',
							tooltip: `Nur „${test.name}“ ausführen`,
							arguments: [model.uri.toString(), test.name],
						},
					};
				}),
				dispose() { },
			};
		},
	});
	monaco.editor.registerCommand(runTestCommand, (accessor, uri, name) => {
		modelFiles.get(uri)?.playground.runTests([name]);
	});

	// Gehe zu Definition in eine andere Datei: zu deren Editor scrollen und dort den Cursor setzen.
	// Ohne diesen Opener öffnet Monaco nur Stellen im selben Editor.
	monaco.editor.registerEditorOpener({
		openCodeEditor(source, resource, selectionOrPosition) {
			const entry = modelFiles.get(resource.toString());
			if (!entry) {
				return false;
			}
			revealInEditor(entry.file, selectionOrPosition);
			return true;
		},
	});
}

const lspSnippetFormat = 2;

/** Die Arten der Vervollständigung im LSP, ab 1 gezählt. Monaco kennt dieselben Namen. */
const lspCompletionItemKindNames = [
	undefined,
	'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module',
	'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder',
	'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter',
];

function toCompletionItemKind(monaco, lspKind) {
	return monaco.languages.CompletionItemKind[lspCompletionItemKindNames[lspKind] ?? 'Text'];
}
