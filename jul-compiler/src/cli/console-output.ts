import { CompilerError, CompilerErrorSeverity, CompilerErrorType, errorInfos, Positioned } from '../compiler-errors.js';
import { ProjectHost } from '../project/project-loader.js';

// https://askubuntu.com/questions/558280/changing-colour-of-text-and-background-of-terminal
export enum ConsoleColor {
	// red = 31,
	green = 32,
	yellow = 33,
	// blue = 34,
	// purple = 35,
	cyan = 36,
	// lightGray = 37,
	// darkGrey = 90,
	lightRed = 91,
	// lightBlue = 94,
	// lightCyan = 96,
}

/**
 * Anzeigenamen der Fehlerkategorien für die Konsolenausgabe.
 * Als Record über CompilerErrorType, damit eine neue Kategorie hier einen Compile-Fehler erzwingt.
 */
const errorTypeLabels: { [Type in CompilerErrorType]: string; } = {
	syntax: 'Syntax',
	semantic: 'Semantic',
	type: 'Type',
};

const errorSeverityLabels: { [Severity in CompilerErrorSeverity]: string; } = {
	error: 'Error',
	warning: 'Warning',
	hint: 'Hint',
};

/**
 * Farbe je Fehler-Schweregrad für die Konsolenausgabe.
 * Als Record über CompilerErrorSeverity, damit eine neue Stufe hier einen Compile-Fehler erzwingt.
 */
const errorSeverityColors: { [Severity in CompilerErrorSeverity]: ConsoleColor; } = {
	error: ConsoleColor.lightRed,
	warning: ConsoleColor.yellow,
	hint: ConsoleColor.green,
};

/**
 * Formatiert Fehler für die Konsolenausgabe.
 * Row/Column sind intern 0-basiert (Array-Indizes), für die Ausgabe 1-basiert wie in Editoren.
 * Position steht sowohl am Ende der ersten Zeile als auch in der `-->`-Zeile: bei kurzen
 * Meldungen wäre das Dopplung, aber die mehrzeiligen, verschachtelten Ketten liegen oft 5+
 * Zeilen von der `-->`-Zeile entfernt - ohne Wiederholung liesse die Kopfzeile allein keinen
 * Rückschluss auf die Stelle zu (Session 2026-09-10). Am Zeilenende statt davor, damit die
 * eigentliche Meldung zuerst lesbar ist.
 * `relatedInformation` bekommt keine eigene `-->`-Zeile - ihre Position steckt in der Lage der
 * Markierung selbst, das Label steht direkt hinter dem Marker der zugehörigen Quellzeile.
 */
export function formatErrors(
	filePath: string,
	errors: CompilerError[],
	/**
	 * Liefert den Quelltext für den Ausschnitt, auch den der Datei aus relatedInformation.
	 */
	host: ProjectHost,
): string {
	return errors.map(error => {
		const { type, severity } = errorInfos[error.code];
		const severityColor = errorSeverityColors[severity];
		const errorLabel = colorize(errorTypeLabels[type] + errorSeverityLabels[severity], severityColor);
		const errorCode = colorize(`JUL${error.code}`, severityColor);
		const position = colorize(`${filePath}:${error.startRowIndex + 1}:${error.startColumnIndex + 1}`, ConsoleColor.cyan);
		// Position steht hier zusätzlich zur `-->`-Zeile unten - bei den mehrzeiligen,
		// verschachtelten Ketten (elaborateDictionaryLiteralError-Nachfolger) liegen oft 5+
		// Zeilen dazwischen, die Kopfzeile allein liesse dann keinen Rückschluss auf die Stelle
		// zu. Redundanz ist hier bewusst in Kauf genommen (Session 2026-09-10). Steht am Ende der
		// ersten Zeile (nicht davor), damit die Meldung selbst zuerst lesbar ist.
		const [firstMessageLine, ...restMessageLines] = error.message.split('\n');
		const mainLine = [
			`${errorLabel} ${errorCode}: ${firstMessageLine} ${position}`,
			...restMessageLines,
		].join('\n');
		const related = error.relatedInformation;
		const relatedFilePath = related?.filePath ?? filePath;
		const spans: { positioned: Positioned; label: string | undefined; filePath: string; }[] = [
			{ positioned: error, label: undefined, filePath },
		];
		if (related) {
			spans.push({ positioned: related, label: related.message, filePath: relatedFilePath });
		}
		// Nach Zeile sortiert, damit relatedInformation vor oder nach der Hauptstelle erscheint,
		// je nachdem, was im Quelltext zuerst steht.
		spans.sort((a, b) => a.positioned.startRowIndex - b.positioned.startRowIndex);
		const gutterWidth = Math.max(...spans.map(span => (span.positioned.endRowIndex + 1).toString().length));
		const lines = [
			mainLine,
			` --> ${colorize(`${filePath}:${error.startRowIndex + 1}:${error.startColumnIndex + 1}`, ConsoleColor.cyan)}`,
			`${' '.repeat(gutterWidth)} |`,
		];
		for (const span of spans) {
			lines.push(...formatSpanLines(getSourceLines(host, span.filePath), span.positioned, span.label, gutterWidth));
		}
		return lines.join('\n');
	}).join('\n');
}

function getSourceCode(host: ProjectHost, filePath: string): string | undefined {
	const readResult = host.readSource(filePath);
	return readResult.type === 'code'
		? readResult.code
		: undefined;
}

/**
 * Ohne Quelltext (nicht gefunden, übersprungen) keine Zeilen, der Ausschnitt bleibt dann leer.
 */
function getSourceLines(host: ProjectHost, filePath: string): string[] {
	return getSourceCode(host, filePath)?.split('\n') ?? [];
}

/**
 * JUL-Quellcode ist tabseingerückt (CLAUDE.md), Tabs stehen aber nur am Zeilenanfang - reine
 * Zeichenbreite von 1 pro Tab reicht deshalb nicht: das Terminal expandiert jeden Tab auf mehrere
 * Spalten, die interne Spaltenposition (1 Zeichen = 1 Spalte) läuft dann dem sichtbaren Text
 * davon. `visualColumn` rechnet eine Roh-Spaltenposition in die sichtbare Spalte um, `expandTabs`
 * macht dasselbe für die dargestellte Zeile.
 */
const tabWidth = 2; // editor.tabSize der vscode-Extension (package.json)
function expandTabs(line: string): string {
	return line.replaceAll('\t', ' '.repeat(tabWidth));
}
function visualColumn(line: string, columnIndex: number): number {
	let column = 0;
	for (let i = 0; i < columnIndex; i++) {
		column += line[i] === '\t' ? tabWidth : 1;
	}
	return column;
}

/**
 * Quellcode-Zeilen mit Markierung (Rust-Stil): einzeilige Spans bekommen `^^^^^` unter der
 * exakten Spaltenbreite, das optionale Label direkt dahinter. Mehrzeilige Spans bekommen die
 * volle Klammerung mit `|`-Verbindern am linken Rand wie bei rustc.
 */
function formatSpanLines(
	sourceLines: string[],
	positioned: Positioned,
	label: string | undefined,
	gutterWidth: number,
): string[] {
	const startLine = sourceLines[positioned.startRowIndex];
	if (startLine === undefined) {
		return [];
	}
	const pad = (lineNumber: number) => lineNumber.toString().padStart(gutterWidth, ' ');
	const blankGutter = ' '.repeat(gutterWidth);
	const labelSuffix = label ? ` ${label}` : '';
	if (positioned.endRowIndex === positioned.startRowIndex) {
		const startColumn = visualColumn(startLine, positioned.startColumnIndex);
		const endColumn = visualColumn(startLine, positioned.endColumnIndex);
		const markerLength = Math.max(1, endColumn - startColumn);
		const marker = '^'.repeat(markerLength) + labelSuffix;
		return [
			`${colorize(pad(positioned.startRowIndex + 1), ConsoleColor.cyan)} | ${expandTabs(startLine)}`,
			`${blankGutter} | ${' '.repeat(startColumn)}${colorize(marker, ConsoleColor.lightRed)}`,
		];
	}
	// Mehrzeiliger Span: Start- und Endzeile bekommen je eine Markierungszeile, die
	// Zwischenzeilen nur den "| |"-Verbinder am linken Rand. Die Markierungszeilen müssen exakt
	// dieselbe Präfixbreite wie die zugehörige Inhaltszeile haben ("|   " bzw. "| | "), sonst
	// verschiebt sich das "^" um eine Spalte gegenüber dem Zeichen, das es markieren soll.
	const resultLines: string[] = [
		`${colorize(pad(positioned.startRowIndex + 1), ConsoleColor.cyan)} |   ${expandTabs(startLine)}`,
		`${blankGutter} |   ${colorize('_'.repeat(visualColumn(startLine, positioned.startColumnIndex)) + '^', ConsoleColor.lightRed)}`,
	];
	const connectorPipe = colorize('|', ConsoleColor.lightRed);
	for (let row = positioned.startRowIndex + 1; row <= positioned.endRowIndex; row++) {
		const line = sourceLines[row];
		if (line === undefined) {
			continue;
		}
		resultLines.push(`${colorize(pad(row + 1), ConsoleColor.cyan)} | ${connectorPipe} ${expandTabs(line)}`);
		if (row === positioned.endRowIndex) {
			// endColumnIndex ist exklusiv, der Caret gehört unter das letzte Zeichen des Spans.
			const lastColumn = positioned.endColumnIndex > 0
				? visualColumn(line, positioned.endColumnIndex - 1)
				: 0;
			const marker = `${'_'.repeat(lastColumn)}^${labelSuffix}`;
			resultLines.push(`${blankGutter} | ${connectorPipe} ${colorize(marker, ConsoleColor.lightRed)}`);
		}
	}
	return resultLines;
}

function formatMs(durationMs: number): string {
	return durationMs < 1000
		? `${durationMs.toFixed(0)}ms`
		: `${(durationMs / 1000).toFixed(2)}s`;
}

/**
 * Kurzfassung für die Abschlusszeile, z.B. "- 3 files, 120 lines, 2 warnings". Fehler, Warnungen
 * und Hinweise erscheinen nur, wenn es welche gibt, damit die Erfolgszeile im Normalfall kurz
 * bleibt. Hinweise werden nur mit --hints gezählt.
 */
export function formatSummary(fileCount: number, lineCount: number, errorCount: number, warningCount: number, hintCount: number): string {
	const parts = [pluralize(fileCount, 'file'), pluralize(lineCount, 'line')];
	if (errorCount) {
		parts.push(pluralize(errorCount, 'error'));
	}
	if (warningCount) {
		parts.push(pluralize(warningCount, 'warning'));
	}
	if (hintCount) {
		parts.push(pluralize(hintCount, 'hint'));
	}
	return `- ${parts.join(', ')}`;
}

export function pluralize(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Dezimale Einheiten (1 kB = 1000 B) wie bei esbuild und Vite.
 */
export function formatBytes(byteCount: number): string {
	return byteCount < 1000
		? `${byteCount} B`
		: `${(byteCount / 1000).toFixed(1)} kB`;
}

/**
 * Dauer seit startTime, in Klammern und cyan - das Suffix, das sowohl je Checklisten-Schritt
 * (LiveRenderer.finishStep) als auch an den Abschlusszeilen in compileProject angehängt wird.
 */
export function durationSuffix(startTime: number): string {
	return colorize(`(${formatMs(performance.now() - startTime)})`, ConsoleColor.cyan);
}


export function colorize(text: any, color: ConsoleColor): string {
	if (!process.stdout.isTTY) {
		return String(text);
	}
	return `\x1b[${color}m${text}\x1b[0m`;
}

const logoLines = [
	'        ▄▄▄▄    ▄▄▄▄',
	'        ████    ████',
	'        ████    ████',
	'        ████    ████',
	'████▄  ▄████▄  ▄████▄',
	'▝███████████████████████████',
	'  ▔x▀▀▀▀x  x▀▀▀▀x  x▀▀▀▀▀▀▀▀',
];
const logoWidth = Math.max(...logoLines.map(line => line.length));

/**
 * "Oberes Viertel"-Blockzeichen (U+1FB82) fehlt in vielen Terminal-Fonts, weil es erst mit
 * Unicode 13 im Legacy-Computing-Block nachgereicht wurde. Ersatz: das überall vorhandene
 * komplementäre Zeichen ▆ (unteres Dreiviertel, U+2586) mit Reverse-Video (SGR 7) umgekehrt -
 * dadurch tauschen Vorder- und Hintergrund, ohne dass die Terminal-Hintergrundfarbe bekannt sein
 * muss. `x` in logoLines ist der Platzhalter dafür.
 */
const upperQuarterBlock = '\x1b[7m▆\x1b[27m';
const spinnerCharacters = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
const spinnerFrameMs = 100;

//#region Farbwelle

/**
 * Über das Logo wandert diagonal ein heller Streifen auf der Grundfarbe. Die Position eines
 * Zeichens zählt die Zeile doppelt, weil Terminalzellen etwa doppelt so hoch wie breit sind -
 * sonst wäre die Diagonale zu steil.
 */
type Rgb = readonly [number, number, number];
const waveBaseColor: Rgb = [230, 200, 0];
const waveHighlightColor: Rgb = [255, 250, 180];
/** Zellen pro Sekunde */
const waveSpeed = 35;
/**
 * Abstand zweier Streifen in Zellen: genau die diagonale Ausdehnung des Logos (siehe
 * waveIntensity), damit der nächste Streifen oben links einsetzt, wenn der vorige unten rechts
 * austritt - ohne Pause dazwischen.
 */
const wavePeriod = logoWidth + 2 * logoLines.length;
/** Standardabweichung der Glockenkurve, die den Streifen formt, in Zellen */
const waveWidth = 4;
const waveFrameMs = 40;

/**
 * 0 = Grundfarbe, 1 = Mitte des Streifens.
 */
function waveIntensity(column: number, row: number, elapsedMs: number): number {
	const position = column + 2 * row;
	const offset = position - waveSpeed * elapsedMs / 1000;
	const wrapped = ((offset % wavePeriod) + wavePeriod) % wavePeriod;
	// Abstand zur nächstgelegenen Streifenmitte, egal ob davor oder dahinter
	const distance = Math.min(wrapped, wavePeriod - wrapped);
	return Math.exp(-(distance ** 2) / (2 * waveWidth ** 2));
}

function mixColor(intensity: number): Rgb {
	return waveBaseColor.map((base, i) =>
		Math.round(base + (waveHighlightColor[i]! - base) * intensity)) as unknown as Rgb;
}

/**
 * Vordergrundfarbe passend zur Farbtiefe des Terminals: Truecolor, sonst der 6x6x6-Würfel der
 * 256er-Palette, sonst nur Gelb und helles Gelb.
 */
function foregroundCode(intensity: number, colorDepth: number): string {
	if (colorDepth < 8) {
		return intensity > 0.5 ? '\x1b[93m' : '\x1b[33m';
	}
	const [r, g, b] = mixColor(intensity);
	if (colorDepth >= 24) {
		return `\x1b[38;2;${r};${g};${b}m`;
	}
	const toCube = (value: number) => Math.round(value / 255 * 5);
	return `\x1b[38;5;${16 + 36 * toCube(r) + 6 * toCube(g) + toCube(b)}m`;
}

/**
 * elapsedMs undefined zeichnet das ruhende Logo, einheitlich in der Grundfarbe der Welle.
 */
function renderLogoLine(row: number, elapsedMs: number | undefined, colorDepth: number): string {
	const line = logoLines[row]!.padEnd(logoWidth, ' ');
	let result = '';
	for (let column = 0; column < line.length; column++) {
		const character = line[column]!;
		if (character === ' ') {
			result += ' ';
			continue;
		}
		const intensity = elapsedMs === undefined ? 0 : waveIntensity(column, row, elapsedMs);
		result += foregroundCode(intensity, colorDepth)
			+ (character === 'x' ? upperQuarterBlock : character);
	}
	return result + '\x1b[39m';
}

//#endregion Farbwelle

/**
 * Zeichnet während eines Compile-Laufs einen Frame mit dem Logo links und einer daneben
 * wachsenden Häkchen-Liste. Checklisten-Einträge sind nur die großen Schritte ("compiling",
 * "bundling"); einzelne kompilierte Dateien sind kein eigener Schritt, sondern nur ein
 * Status-Detail neben dem laufenden Schritt (siehe updateDetail) - sonst würde die Liste bei
 * vielen Dateien unübersichtlich wachsen. Nur die aktuell laufende Zeile wird per Spinner
 * überschrieben. Im nicht-interaktiven Fall (kein TTY, z.B. CI/Umleitung) degradiert das auf
 * einfache, sequentielle Zeilen ohne Logo/Cursor-Codes, weil ANSI-Cursorbewegung dort nicht
 * sinnvoll ist.
 */
export class LiveRenderer {
	private readonly isTty = !!process.stdout.isTTY;
	private entryLine = '';
	private readonly doneSteps: string[] = [];
	private currentStep: { label: string; detail?: string; startTime: number; } | undefined;
	// getColorDepth gibt es nur an echten TTY-Streams, nicht an einem nachträglich als TTY
	// markierten Stream (z.B. im Test) - dann bleibt es bei den 16 Grundfarben.
	private readonly colorDepth = this.isTty ? process.stdout.getColorDepth?.() ?? 4 : 1;
	/**
	 * Animationszeit statt Wanduhr: rückt je Frame höchstens um einen Frame-Takt vor. Bleibt ein
	 * Frame aus, weil synchrone Arbeit den Event-Loop blockiert, steht die Welle kurz still, statt
	 * danach um die ganze Pause weiterzuspringen.
	 */
	private animationMs = 0;
	private lastFrameTime = performance.now();
	private spinnerTimer: NodeJS.Timeout | undefined;
	private animationFinished = false;
	private frameHeight = 0;

	start(entry: string, kind: 'entry file' | 'library files' | 'test files' = 'entry file'): void {
		this.entryLine = `${kind}: ${entry}`;
		if (!this.isTty) {
			console.log(`Compiler started with ${kind} ${entry} ...`);
			return;
		}
		this.spinnerTimer = setInterval(() => {
			this.render();
		}, waveFrameMs);
		this.render();
	}

	startStep(label: string): void {
		this.currentStep = { label: label, startTime: performance.now() };
		if (!this.isTty) {
			console.log(`${label} ...`);
			return;
		}
		this.render();
	}

	/**
	 * Aktualisiert die Detailanzeige neben dem laufenden Schritt (z.B. die aktuell kompilierte
	 * Datei), ohne einen eigenen Checklisten-Eintrag zu erzeugen. Ohne laufenden Schritt ohne Wirkung.
	 */
	updateDetail(detail: string): void {
		if (!this.currentStep) {
			return;
		}
		this.currentStep.detail = detail;
		if (!this.isTty) {
			console.log(`${this.currentStep.label} ${detail} ...`);
			return;
		}
		this.render();
	}

	/** Wie updateDetail für einen Zähler: Ohne Terminal gäbe er nur für jeden Stand eine Zeile aus. */
	updateProgress(progress: string): void {
		if (this.isTty) {
			this.updateDetail(progress);
		}
	}

	/**
	 * Aus laufender synchroner Arbeit heraus aufrufbar, beliebig oft: zeichnet nur, wenn seit dem
	 * letzten Frame ein Frame-Takt vergangen ist.
	 */
	tick(): void {
		if (this.isTty
			&& !this.animationFinished
			&& performance.now() - this.lastFrameTime >= waveFrameMs) {
			this.render();
		}
	}

	finishStep(status: 'done' | 'failed'): void {
		const step = this.currentStep;
		this.currentStep = undefined;
		if (!this.isTty || !step) {
			return;
		}
		const icon = status === 'done' ? colorize('✓', ConsoleColor.green) : colorize('✗', ConsoleColor.lightRed);
		this.doneSteps.push(`${icon} ${step.label} ${durationSuffix(step.startTime)}`);
		this.render();
	}

	/**
	 * Für Ausgaben, die dauerhaft im Scrollback stehen bleiben sollen (z.B. Warnungen), während
	 * der Live-Frame darunter weiterläuft.
	 */
	log(text: string): void {
		// Über stdout statt console.log: testProject leitet console.log während des Testlaufs
		// hierher um.
		if (!this.isTty) {
			process.stdout.write(text + '\n');
			return;
		}
		this.erase();
		process.stdout.write(text + '\n');
		// erase() hat den alten Frame bereits gelöscht - frameHeight zurücksetzen, sonst würde
		// render() gleich erneut (mit der alten Höhe) nach oben löschen und dabei den gerade
		// gedruckten Text mit abschneiden.
		this.frameHeight = 0;
		this.render();
	}

	stop(): void {
		if (this.spinnerTimer) {
			clearInterval(this.spinnerTimer);
			this.spinnerTimer = undefined;
			// Letzter Frame mit ruhendem Logo, sonst bliebe die Welle an einer zufälligen Stelle
			// stehen.
			this.animationFinished = true;
			this.render();
		}
	}

	/**
	 * Beendet den Live-Frame: die übergebenen Abschlusszeilen (Erfolgs-/Fehlermeldung, Dauer)
	 * werden noch in denselben Frame aufgenommen, direkt unter der Checkliste rechts neben dem
	 * Logo (bzw. darunter, sobald das Logo aufgebraucht ist) - nicht als separate Ausgabe danach.
	 */
	finish(lines: string[]): void {
		this.stop();
		if (!this.isTty) {
			for (const line of lines) {
				console.log(line);
			}
			return;
		}
		for (const line of lines) {
			this.doneSteps.push(...line.split('\n'));
		}
		this.render();
	}

	private buildLines(): string[] {
		const now = performance.now();
		// Zwei Takte statt einem, damit das übliche Nachgehen des Timers die Welle nicht bremst.
		this.animationMs += Math.min(now - this.lastFrameTime, 2 * waveFrameMs);
		this.lastFrameTime = now;
		const elapsedMs = this.animationMs;
		const checklist = [this.entryLine, ...this.doneSteps];
		if (this.currentStep) {
			const spinnerIndex = Math.floor(elapsedMs / spinnerFrameMs);
			const spinnerChar = spinnerCharacters[spinnerIndex % spinnerCharacters.length];
			const detailSuffix = this.currentStep.detail ? ` (${this.currentStep.detail})` : '';
			checklist.push(`${spinnerChar} ${this.currentStep.label}${detailSuffix} ...`);
		}
		const rowCount = Math.max(logoLines.length, checklist.length);
		const lines: string[] = [];
		for (let i = 0; i < rowCount; i++) {
			const checklistPart = checklist[i] ?? '';
			if (i < logoLines.length) {
				const logoPart = renderLogoLine(i, this.animationFinished ? undefined : elapsedMs, this.colorDepth);
				lines.push(checklistPart ? `${logoPart}  ${checklistPart}` : logoPart);
			}
			else {
				lines.push(checklistPart);
			}
		}
		return lines;
	}

	private erase(): void {
		if (this.frameHeight > 0) {
			process.stdout.write(`\x1b[${this.frameHeight}A\x1b[0J`);
		}
	}

	private render(): void {
		const lines = this.buildLines();
		const eraseSequence = this.frameHeight > 0 ? `\x1b[${this.frameHeight}A\x1b[0J` : '';
		// Synchronized Output (DEC 2026): das Terminal zeigt Löschen und Neuzeichnen als einen
		// Frame an, sonst flackert das Logo bei jedem Farbwechsel. Terminals ohne Unterstützung
		// ignorieren die Sequenz.
		process.stdout.write(`\x1b[?2026h${eraseSequence}${lines.join('\n')}\n\x1b[?2026l`);
		this.frameHeight = lines.length;
	}
}
