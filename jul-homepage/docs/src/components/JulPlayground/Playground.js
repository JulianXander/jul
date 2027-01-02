import React, { useEffect, useRef, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import clsx from 'clsx';
import { notifyCompiler, requestCompiler } from './compiler-client.js';
import { getPlaygroundFileUri, registerPlaygroundFiles, revealInEditor } from './language-features.js';
import { editorTheme, loadMonaco, monacoLanguages } from './monaco.js';
import styles from './styles.module.css';

/**
 * @typedef {{ name: string; language: string; code: string; readOnly: boolean; hideName: boolean; }} PlaygroundFile
 * @typedef {{ filePath: string; name: string; range: { start: { line: number; character: number; }; }; }} PlaygroundTest
 * @typedef {{ file: string; row: number; column: number; }} TestLocation 1-basiert
 * @typedef {{ name: string; location?: TestLocation; failure?: string; failureLocation?: TestLocation; durationMs: number; cases?: { count: number; isComplete: boolean; }; }} TestResult
 * @typedef {{ filePath: string; failure: string; failureLocation?: TestLocation; }} LoadFailure
 */

const checkDelayMs = 300;
const runTimeoutMs = 3000;
const asyncRunTimeoutMs = 10000;
const maxEditorHeight = 400;
const maxOutputLines = 1000;
const testMarkerOwner = 'jul-tests';

let nextPlaygroundId = 1;

const isTestFile = name => name.endsWith('.test.jul');

/**
 * Mit Testdateien laufen die Tests erst auf Knopfdruck („Prüfen“ oder ▶ über einem Test), sonst
 * läuft das Programm nach jeder Prüfung von selbst.
 * @param {{ files: PlaygroundFile[] }} props
 */
export default function Playground({ files }) {
	const errorCodesUrl = useBaseUrl('/docs/documentation/error-codes');
	const hasTests = files.some(file => isTestFile(file.name));
	const [monaco, setMonaco] = useState();
	const [status, setStatus] = useState('lädt');
	const [tab, setTab] = useState(hasTests ? 'tests' : 'output');
	const [output, setOutput] = useState([]);
	const [errors, setErrors] = useState([]);
	/** Bis zur ersten Prüfung undefined. @type {[PlaygroundTest[] | undefined, Function]} */
	const [tests, setTests] = useState();
	/** Testdatei und Name → Ergebnis des letzten Laufs. */
	const [testResults, setTestResults] = useState({});
	/** @type {[LoadFailure[], Function]} */
	const [loadFailures, setLoadFailures] = useState([]);
	/** idle, running, done oder aborted */
	const [testRun, setTestRun] = useState('idle');
	const [canRunTests, setCanRunTests] = useState(false);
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
		if (!monaco) {
			return;
		}
		const state = {
			disposed: false,
			checkVersion: 0,
			checkTimer: undefined,
			/** Eine Prüfung ist angesetzt oder läuft, das Programm ist also nicht mehr aktuell. */
			checkPending: false,
			program: undefined,
			/** Ein Testlauf, der auf das Ende der laufenden Prüfung wartet. */
			pendingTests: undefined,
			runWorker: undefined,
		};
		stateRef.current = state;
		const playgroundId = nextPlaygroundId++;
		const models = files.map(file => monaco.editor.createModel(
			file.code,
			monacoLanguages[file.language],
			getPlaygroundFileUri(monaco, playgroundId, file.name)));
		const editors = files.map((file, index) => {
			const container = containerRefs.current[index];
			const editor = monaco.editor.create(container, {
				model: models[index],
				readOnly: file.readOnly,
				// Ohne das zeigt Monaco in schreibgeschützten Dateien keine Fehler, etwa einen
				// fehlschlagenden Test.
				renderValidationDecorations: 'on',
				theme: editorTheme,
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
				// Platz für ✓ und ✗ nach einem Testlauf.
				glyphMargin: isTestFile(file.name),
				renderLineHighlightOnlyWhenFocus: true,
				padding: { top: 8, bottom: 8 },
				// Hover und Vervollständigung dürfen über den Rand des Editors hinausragen.
				fixedOverflowWidgets: true,
			});
			// So hoch wie der Inhalt, bis zur Höchsthöhe.
			const updateHeight = () => {
				container.style.height = `${Math.min(maxEditorHeight, editor.getContentHeight())}px`;
			};
			// Erst im nächsten Frame: Beim Verkleinern des Fensters meldet Monaco die neue Höhe (der
			// horizontale Scrollbalken kommt dazu) aus seinem ResizeObserver auf diesen Container. Ihn
			// dort zu ändern, löst „ResizeObserver loop completed with undelivered notifications“ aus.
			let heightFrame;
			editor.onDidContentSizeChange(() => {
				cancelAnimationFrame(heightFrame);
				heightFrame = requestAnimationFrame(updateHeight);
			});
			editor.onDidDispose(() => cancelAnimationFrame(heightFrame));
			updateHeight();
			return editor;
		});
		const decorations = editors.map(editor => editor.createDecorationsCollection());
		const fileEditors = files.map((file, index) => ({
			name: file.name,
			model: models[index],
			editor: editors[index],
			container: containerRefs.current[index],
			readOnly: file.readOnly,
		}));

		const appendOutput = line => {
			setOutput(lines => lines.length < maxOutputLines
				? [...lines, line]
				: lines);
		};

		/**
		 * @param tests undefined für das Programm, sonst { names } für einen Testlauf
		 */
		const run = (program, tests) => {
			state.runWorker?.terminate();
			const worker = new Worker(new URL('./run.worker.js', import.meta.url));
			state.runWorker = worker;
			setOutput([]);
			setStatus('läuft');
			if (tests) {
				setTestRun('running');
				setLoadFailures([]);
				// Bei einem einzelnen Test bleiben die Ergebnisse der anderen stehen.
				setTestResults(results => tests.names
					? Object.fromEntries(Object.entries(results).filter(([, result]) => !tests.names.includes(result.name)))
					: {});
			}
			let timeout;
			/** Das Programm ist durchgelaufen, Streams und Timer können noch Ausgaben liefern. */
			let done = false;
			let outputAfterDone = false;
			worker.onmessage = ({ data }) => {
				if (state.runWorker !== worker) {
					return;
				}
				switch (data.type) {
					case 'start':
						// Erst ab hier: Start des Workers und Laden der Runtime zählen nicht.
						timeout = setTimeout(() => {
							if (state.runWorker !== worker || done) {
								return;
							}
							worker.terminate();
							state.runWorker = undefined;
							appendOutput({ type: 'error', text: `Abgebrochen nach ${runTimeoutMs / 1000} s.` });
							setStatus('bereit');
							if (tests) {
								setTestRun('aborted');
							}
						}, runTimeoutMs);
						// Ausgaben nach dem Ende des Programms, etwa aus interval$, bis zu dieser Grenze.
						setTimeout(() => {
							if (state.runWorker !== worker) {
								return;
							}
							worker.terminate();
							state.runWorker = undefined;
							if (outputAfterDone) {
								appendOutput({ type: 'error', text: `Nach ${asyncRunTimeoutMs / 1000} s beendet.` });
							}
						}, asyncRunTimeoutMs);
						return;
					case 'test': {
						const result = data.result;
						setTestResults(results => ({ ...results, [getTestKey(result.location?.file, result.name)]: result }));
						return;
					}
					case 'loadFailure':
						setLoadFailures(failures => [...failures, data]);
						return;
					case 'done':
						clearTimeout(timeout);
						// Der Worker bleibt bis zum nächsten Lauf oder bis asyncRunTimeoutMs bestehen.
						done = true;
						setStatus('bereit');
						if (tests) {
							setTestRun('done');
						}
						return;
					default:
						outputAfterDone ||= done;
						appendOutput(data);
				}
			};
			worker.onerror = event => {
				appendOutput({ type: 'error', text: event.message });
			};
			worker.postMessage({ program: program, tests: tests });
		};

		/**
		 * @param names nur diese Tests, ohne alle
		 */
		const runTests = names => {
			const tests = { names: names };
			if (state.checkPending) {
				state.pendingTests = tests;
				return;
			}
			if (state.program) {
				run(state.program, tests);
			}
		};
		state.runTests = runTests;

		const clearTestResults = () => {
			setTestResults({});
			setLoadFailures([]);
			setTestRun('idle');
		};

		const check = async () => {
			const version = ++state.checkVersion;
			setStatus('prüft');
			const sources = Object.fromEntries(files.map((file, index) => [file.name, models[index].getValue()]));
			const result = await requestCompiler({ type: 'compile', playgroundId: playgroundId, files: sources });
			if (state.disposed || version !== state.checkVersion) {
				return;
			}
			state.checkPending = false;
			const pendingTests = state.pendingTests;
			state.pendingTests = undefined;
			if (result.crash) {
				state.program = undefined;
				setCanRunTests(false);
				setErrors([{ type: 'error', text: `Der Compiler ist abgestürzt:\n${result.crash}` }]);
				setStatus('bereit');
				return;
			}
			setMarkers(monaco, files, models, result.diagnostics, errorCodesUrl);
			setTests(result.tests);
			state.program = result.program;
			// Fehler halten den Lauf nicht auf, sie stehen über der Ausgabe. Ein statisch
			// fehlschlagender Test (JUL5200) steht auch dort, Tests laufen erst auf „Prüfen“.
			setErrors(result.diagnostics
				.filter(diagnostic => diagnostic.severity === 'error')
				.map(diagnostic => ({ type: 'error', text: formatDiagnostic(diagnostic, files.length > 1) })));
			// Ohne Programm hat ein Fehler den Build aufgehalten (zyklischer Import), es gibt nichts
			// auszuführen.
			if (!result.program) {
				setCanRunTests(false);
				setStatus('bereit');
				return;
			}
			setCanRunTests(true);
			if (hasTests) {
				if (pendingTests) {
					run(result.program, pendingTests);
				}
				else {
					setStatus('bereit');
				}
				return;
			}
			run(result.program);
		};

		const unregisterFiles = registerPlaygroundFiles({
			id: playgroundId,
			files: fileEditors,
			runTests: runTests,
		});

		state.reveal = location => {
			const fileEditor = fileEditors.find(file => file.name === location.file);
			if (fileEditor) {
				revealInEditor(fileEditor, { lineNumber: location.row, column: location.column });
			}
		};

		/** ✓ und ✗ am Rand, Marker an der Stelle jedes Fehlschlags. */
		state.showTestResults = (tests, results, failures) => {
			fileEditors.forEach((fileEditor, index) => {
				decorations[index].set(tests
					.filter(test => test.filePath === fileEditor.name)
					.flatMap(test => {
						const result = results[getTestKey(test.filePath, test.name)];
						if (!result) {
							return [];
						}
						const line = test.range.start.line + 1;
						return [{
							range: new monaco.Range(line, 1, line, 1),
							options: {
								glyphMarginClassName: result.failure === undefined
									? styles.glyphPassed
									: styles.glyphFailed,
								glyphMarginHoverMessage: { value: result.failure === undefined ? 'bestanden' : `\`\`\`text\n${result.failure}\n\`\`\`` },
							},
						}];
					}));
				const failedResults = Object.values(results).filter(result => result.failure !== undefined);
				const markers = [
					...failedResults.map(result => ({
						location: result.failureLocation ?? result.location,
						message: `Test „${result.name}“: ${result.failure}`,
					})),
					...failures.map(failure => ({
						location: failure.failureLocation ?? { file: failure.filePath, row: 1, column: 1 },
						message: `${failure.filePath} lässt sich nicht laden: ${failure.failure}`,
					})),
				]
					.filter(marker => marker.location?.file === fileEditor.name)
					.map(marker => toTestMarker(monaco, fileEditor.model, marker.location, marker.message));
				monaco.editor.setModelMarkers(fileEditor.model, testMarkerOwner, markers);
			});
		};

		const scheduleCheck = () => {
			state.checkPending = true;
			clearTimeout(state.checkTimer);
			state.checkTimer = setTimeout(check, checkDelayMs);
		};
		models.forEach(model => model.onDidChangeContent(() => {
			if (hasTests) {
				// Die Ergebnisse gehören zum alten Code.
				state.runWorker?.terminate();
				state.runWorker = undefined;
				clearTestResults();
				// Bis die Prüfung des neuen Codes da ist, wartet ein Testlauf auf sie (runTests).
				setCanRunTests(true);
			}
			scheduleCheck();
		}));
		state.reset = () => {
			models.forEach((model, index) => model.setValue(files[index].code));
		};
		state.checkPending = true;
		check();

		return () => {
			state.disposed = true;
			clearTimeout(state.checkTimer);
			state.runWorker?.terminate();
			unregisterFiles();
			notifyCompiler({ type: 'dispose', playgroundId: playgroundId });
			editors.forEach(editor => editor.dispose());
			models.forEach(model => model.dispose());
		};
		// files kommt aus dem Markdown und ändert sich nicht.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [monaco]);

	useEffect(() => {
		stateRef.current.showTestResults?.(tests ?? [], testResults, loadFailures);
	}, [tests, testResults, loadFailures]);

	const outputPanel = (
		<pre className={styles.output}>
			{errors.length || output.length
				? [...errors, ...output].map((line, index) => (
					<div key={index} className={clsx(line.type === 'error' && styles.outputError)}>{line.text}</div>
				))
				: <span className={styles.outputEmpty}>{status === 'bereit' ? 'Keine Ausgabe' : ''}</span>}
		</pre>
	);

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
				{hasTests
					? (
						<div className={styles.tabs} role="tablist">
							<TabButton id="tests" tab={tab} setTab={setTab}>Tests</TabButton>
							<TabButton id="output" tab={tab} setTab={setTab}>
								Ausgabe{output.length ? ` (${output.length})` : ''}
							</TabButton>
						</div>
					)
					: <span>Ausgabe</span>}
				<span className={styles.status}>{statusTexts[status]}</span>
				{hasTests && (
					<button
						type="button"
						className={styles.button}
						onClick={() => stateRef.current.runTests?.()}
						disabled={!canRunTests || testRun === 'running'}
						title={canRunTests ? 'Alle Tests ausführen' : 'Noch nicht bereit'}
					>
						Prüfen
					</button>
				)}
				<button
					type="button"
					className={styles.button}
					onClick={() => stateRef.current.reset?.()}
					disabled={!monaco}
				>
					Zurücksetzen
				</button>
			</div>
			{hasTests && tab === 'tests'
				? (
					<TestPanel
						tests={tests}
						results={testResults}
						loadFailures={loadFailures}
						errors={errors}
						testRun={testRun}
						checked={tests !== undefined}
						showFileName={files.filter(file => isTestFile(file.name)).length > 1}
						reveal={location => stateRef.current.reveal?.(location)}
					/>
				)
				: outputPanel}
		</div>
	);
}

function TabButton({ id, tab, setTab, children }) {
	return (
		<button
			type="button"
			role="tab"
			aria-selected={tab === id}
			className={clsx(styles.tab, tab === id && styles.tabActive)}
			onClick={() => setTab(id)}
		>
			{children}
		</button>
	);
}

/**
 * Die Tests als Checkliste, schon vor dem ersten Lauf. Ein Klick auf einen Namen oder eine
 * Fehlermeldung springt zur Stelle.
 */
function TestPanel({ tests = [], results, loadFailures, errors, testRun, showFileName, reveal, checked }) {
	const testResults = tests.map(test => results[getTestKey(test.filePath, test.name)]);
	const passedCount = testResults.filter(result => result && result.failure === undefined).length;
	const hasResults = testResults.some(result => result) || loadFailures.length > 0;
	return (
		<div className={clsx(styles.output, styles.testPanel)}>
			{errors.map((line, index) => (
				<div key={index} className={clsx(styles.testsMessage, styles.outputError)}>{line.text}</div>
			))}
			{checked && !tests.length && !errors.length && (
				<div className={clsx(styles.testsMessage, styles.outputEmpty)}>Keine Tests</div>
			)}
			{tests.map((test, index) => {
				const result = testResults[index];
				const failed = result?.failure !== undefined;
				return (
					<div key={`${test.filePath} ${test.name}`} className={styles.testRow}>
						<span
							className={clsx(
								styles.testIcon,
								result && (failed ? styles.testFailed : styles.testPassed))}
							aria-label={result ? (failed ? 'fehlgeschlagen' : 'bestanden') : 'nicht gelaufen'}
						>
							{result
								? (failed ? '✗' : '✓')
								: (testRun === 'running' ? '…' : '○')}
						</span>
						<div className={styles.testBody}>
							<button
								type="button"
								className={styles.testName}
								onClick={() => reveal({
									file: test.filePath,
									row: test.range.start.line + 1,
									column: test.range.start.character + 1,
								})}
							>
								{test.name}
							</button>
							{showFileName && <span className={styles.testMeta}>{test.filePath}</span>}
							{result?.cases && <span className={styles.testMeta}>{formatCases(result.cases)}</span>}
							{result && <span className={styles.testMeta}>{formatDuration(result.durationMs)}</span>}
							{failed && (
								<button
									type="button"
									className={styles.testFailure}
									onClick={() => reveal(result.failureLocation ?? result.location)}
								>
									{result.failure}
								</button>
							)}
						</div>
					</div>
				);
			})}
			{loadFailures.map(failure => (
				<div key={failure.filePath} className={styles.testRow}>
					<span className={clsx(styles.testIcon, styles.testFailed)}>✗</span>
					<div className={styles.testBody}>
						<span>{failure.filePath} lässt sich nicht laden</span>
						<button
							type="button"
							className={styles.testFailure}
							onClick={() => reveal(failure.failureLocation ?? { file: failure.filePath, row: 1, column: 1 })}
						>
							{failure.failure}
						</button>
					</div>
				</div>
			))}
			{tests.length > 0 && (hasResults || testRun === 'aborted') && (
				<div className={styles.testSummary}>
					{testRun === 'aborted'
						? `Abgebrochen nach ${runTimeoutMs / 1000} s, ${passedCount} von ${tests.length} bestanden`
						: `${passedCount} von ${tests.length} bestanden`}
				</div>
			)}
		</div>
	);
}

const statusTexts = {
	'lädt': 'lädt …',
	'prüft': 'prüft …',
	'läuft': 'läuft …',
	'bereit': '',
};

function getTestKey(filePath, name) {
	return `${filePath}\n${name}`;
}

/**
 * Wie viele Werte ein testProperty geprüft hat.
 * @param {{ count: number; isComplete: boolean; }} cases
 */
function formatCases({ count, isComplete }) {
	const text = count === 1 ? '1 Fall' : `${count} Fälle`;
	return isComplete ? `alle Werte: ${text}` : text;
}

function formatDuration(durationMs) {
	return durationMs < 1
		? '< 1 ms'
		: `${Math.round(durationMs)} ms`;
}

/**
 * Marker an einer 1-basierten Stelle, über das Wort dort oder bis zum Zeilenende.
 */
function toTestMarker(monaco, model, location, message) {
	const line = Math.min(location.row, model.getLineCount());
	const word = model.getWordAtPosition({ lineNumber: line, column: location.column });
	return {
		severity: monaco.MarkerSeverity.Error,
		message: message,
		startLineNumber: line,
		startColumn: location.column,
		endLineNumber: line,
		endColumn: word && word.startColumn <= location.column
			? word.endColumn
			: model.getLineMaxColumn(line),
	};
}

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
