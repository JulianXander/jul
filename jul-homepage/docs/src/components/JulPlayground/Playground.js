import React, { useEffect, useRef, useState } from 'react';
import { useColorMode } from '@docusaurus/theme-common';
import useBaseUrl from '@docusaurus/useBaseUrl';
import clsx from 'clsx';
import { darkTheme, lightTheme, loadMonaco, monacoLanguages } from './monaco.js';
import styles from './styles.module.css';

/**
 * @typedef {{ name: string; language: string; code: string; readOnly: boolean; hideName: boolean; }} PlaygroundFile
 */

const checkDelayMs = 300;
const runTimeoutMs = 3000;
const maxEditorHeight = 400;
const maxOutputLines = 1000;

//#region Compiler-Worker

/** Ein Worker für alle Playgrounds, er bleibt beim Seitenwechsel bestehen. */
let compilerWorker;
let nextRequestId = 1;
const pendingRequests = new Map();

/**
 * @param {{ [name: string]: string }} sources
 */
function compileInWorker(sources) {
	if (!compilerWorker) {
		compilerWorker = new Worker(new URL('./compiler.worker.js', import.meta.url));
		compilerWorker.onmessage = ({ data }) => {
			pendingRequests.get(data.id)?.(data);
			pendingRequests.delete(data.id);
		};
	}
	const id = nextRequestId++;
	return new Promise(resolve => {
		pendingRequests.set(id, resolve);
		compilerWorker.postMessage({ id: id, files: sources });
	});
}

//#endregion Compiler-Worker

let nextPlaygroundId = 1;

/**
 * @param {{ files: PlaygroundFile[] }} props
 */
export default function Playground({ files }) {
	const { colorMode } = useColorMode();
	const errorCodesUrl = useBaseUrl('/docs/documentation/error-codes');
	const [monaco, setMonaco] = useState();
	const [status, setStatus] = useState('lädt');
	const [output, setOutput] = useState([]);
	const containerRefs = useRef([]);
	const stateRef = useRef({});

	useEffect(() => {
		let cancelled = false;
		loadMonaco().then(loaded => {
			if (!cancelled) {
				setMonaco(loaded);
			}
		});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		monaco?.editor.setTheme(colorMode === 'dark' ? darkTheme : lightTheme);
	}, [monaco, colorMode]);

	useEffect(() => {
		if (!monaco) {
			return;
		}
		const state = {
			disposed: false,
			checkVersion: 0,
			checkTimer: undefined,
			runWorker: undefined,
		};
		stateRef.current = state;
		const playgroundId = nextPlaygroundId++;
		const models = files.map(file => monaco.editor.createModel(
			file.code,
			monacoLanguages[file.language],
			monaco.Uri.parse(`file:///playground-${playgroundId}/${file.name}`)));
		const editors = files.map((file, index) => {
			const container = containerRefs.current[index];
			const editor = monaco.editor.create(container, {
				model: models[index],
				readOnly: file.readOnly,
				theme: colorMode === 'dark' ? darkTheme : lightTheme,
				automaticLayout: true,
				minimap: { enabled: false },
				scrollBeyondLastLine: false,
				// Die Seite scrollt weiter, wenn der Editor nichts mehr zu scrollen hat.
				scrollbar: { alwaysConsumeMouseWheel: false },
				overviewRulerLanes: 0,
				fontSize: 14,
				tabSize: 4,
				insertSpaces: false,
				detectIndentation: false,
				lineNumbersMinChars: 3,
				renderLineHighlightOnlyWhenFocus: true,
				padding: { top: 8, bottom: 8 },
				// Hover und Vervollständigung dürfen über den Rand des Editors hinausragen.
				fixedOverflowWidgets: true,
			});
			// So hoch wie der Inhalt, bis zur Höchsthöhe.
			const updateHeight = () => {
				container.style.height = `${Math.min(maxEditorHeight, editor.getContentHeight())}px`;
			};
			editor.onDidContentSizeChange(updateHeight);
			updateHeight();
			return editor;
		});

		const run = program => {
			state.runWorker?.terminate();
			const worker = new Worker(new URL('./run.worker.js', import.meta.url));
			state.runWorker = worker;
			setOutput([]);
			setStatus('läuft');
			let timeout;
			worker.onmessage = ({ data }) => {
				if (state.runWorker !== worker) {
					return;
				}
				switch (data.type) {
					case 'start':
						// Erst ab hier: Start des Workers und Laden der Runtime zählen nicht.
						timeout = setTimeout(() => {
							if (state.runWorker !== worker) {
								return;
							}
							worker.terminate();
							appendOutput({ type: 'error', text: `Abgebrochen nach ${runTimeoutMs / 1000} s.` });
							setStatus('bereit');
						}, runTimeoutMs);
						return;
					case 'done':
						clearTimeout(timeout);
						setStatus('bereit');
						return;
					default:
						appendOutput(data);
				}
			};
			worker.onerror = event => {
				appendOutput({ type: 'error', text: event.message });
			};
			worker.postMessage({ files: program });
		};

		const appendOutput = line => {
			setOutput(lines => lines.length < maxOutputLines
				? [...lines, line]
				: lines);
		};

		const check = async () => {
			const version = ++state.checkVersion;
			setStatus('prüft');
			const sources = Object.fromEntries(files.map((file, index) => [file.name, models[index].getValue()]));
			const result = await compileInWorker(sources);
			if (state.disposed || version !== state.checkVersion) {
				return;
			}
			if (result.crash) {
				setOutput([{ type: 'error', text: `Der Compiler ist abgestürzt:\n${result.crash}` }]);
				setStatus('bereit');
				return;
			}
			setMarkers(monaco, files, models, result.diagnostics, errorCodesUrl);
			if (!result.program) {
				state.runWorker?.terminate();
				state.runWorker = undefined;
				setOutput(result.diagnostics
					.filter(diagnostic => diagnostic.severity === 'error')
					.map(diagnostic => ({ type: 'error', text: formatDiagnostic(diagnostic, files.length > 1) })));
				setStatus('bereit');
				return;
			}
			run(result.program);
		};

		const scheduleCheck = () => {
			clearTimeout(state.checkTimer);
			state.checkTimer = setTimeout(check, checkDelayMs);
		};
		models.forEach(model => model.onDidChangeContent(scheduleCheck));
		state.reset = () => {
			models.forEach((model, index) => model.setValue(files[index].code));
		};
		check();

		return () => {
			state.disposed = true;
			clearTimeout(state.checkTimer);
			state.runWorker?.terminate();
			editors.forEach(editor => editor.dispose());
			models.forEach(model => model.dispose());
		};
		// files kommt aus dem Markdown und ändert sich nicht, colorMode setzt der Effekt oben.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [monaco]);

	return (
		<div className={styles.playground}>
			{files.map((file, index) => (
				<div key={file.name} className={styles.file}>
					{!file.hideName && (
						<div className={styles.fileName}>
							{file.name}
							{file.readOnly && <span className={styles.readOnly}>schreibgeschützt</span>}
						</div>
					)}
					{monaco
						? <div className={styles.editor} ref={element => containerRefs.current[index] = element} />
						: <pre className={styles.staticCode}>{file.code}</pre>}
				</div>
			))}
			<div className={styles.outputHeader}>
				<span>Ausgabe</span>
				<span className={styles.status}>{statusTexts[status]}</span>
				<button
					type="button"
					className={styles.button}
					onClick={() => stateRef.current.reset?.()}
					disabled={!monaco}
				>
					Zurücksetzen
				</button>
			</div>
			<pre className={styles.output}>
				{output.length
					? output.map((line, index) => (
						<div key={index} className={clsx(line.type === 'error' && styles.outputError)}>{line.text}</div>
					))
					: <span className={styles.outputEmpty}>{status === 'bereit' ? 'Keine Ausgabe' : ''}</span>}
			</pre>
		</div>
	);
}

const statusTexts = {
	'lädt': 'lädt …',
	'prüft': 'prüft …',
	'läuft': 'läuft …',
	'bereit': '',
};

function setMarkers(monaco, files, models, diagnostics, errorCodesUrl) {
	const severities = {
		error: monaco.MarkerSeverity.Error,
		warning: monaco.MarkerSeverity.Warning,
		hint: monaco.MarkerSeverity.Info,
	};
	files.forEach((file, index) => {
		const markers = diagnostics
			.filter(diagnostic => diagnostic.filePath === file.name)
			.map(diagnostic => ({
				severity: severities[diagnostic.severity],
				message: diagnostic.message,
				code: {
					value: `JUL${diagnostic.code}`,
					target: monaco.Uri.parse(`${window.location.origin}${errorCodesUrl}#jul${diagnostic.code}`),
				},
				// Positionen im Compiler sind 0-basiert, in Monaco 1-basiert.
				startLineNumber: diagnostic.startRowIndex + 1,
				startColumn: diagnostic.startColumnIndex + 1,
				endLineNumber: diagnostic.endRowIndex + 1,
				endColumn: diagnostic.endColumnIndex + 1,
			}));
		monaco.editor.setModelMarkers(models[index], 'jul', markers);
	});
}

function formatDiagnostic(diagnostic, withFileName) {
	const location = `${diagnostic.startRowIndex + 1}:${diagnostic.startColumnIndex + 1}`;
	return `${withFileName ? `${diagnostic.filePath}:` : 'Zeile '}${location}  ${diagnostic.message}`;
}
