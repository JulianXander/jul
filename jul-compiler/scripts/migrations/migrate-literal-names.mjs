// Benennt Literale in Aufrufen und stellt equal & Co. auf zwei Werte um.
//
// Hintergrund: Die Argumentliste ist immer eine Liste, ein Name beschriftet ein Argument. Ein Literal ohne
// Namen (renderCard(state true)) sagt nicht, wofür es steht, und wird gewarnt (JUL2509). equal,
// greaterInteger, greaterFloat, compareOrdinal, range, subtract, subtractFloat, divide, divideFloat und
// modulo nehmen genau zwei Werte ohne Namen (...values: [Any Any]).
//
//   renderCard(state true)              ->   renderCard(state keyed = true)
//   value.equal()                       ->   value.equal([])
//   subtract(minuend = a subtrahend = b) ->  subtract(a b)
//
// Das Skript prüft jede Datei samt ihren Importen mit dem gebauten Compiler aus ../../out: Welcher
// Parameter ein Literal bekommt, steht erst nach dem Typcheck fest. Eingefügt wird mit derselben Funktion
// wie beim Quick Fix im Language Server.
//
// Von Hand umzustellen, der Compiler meldet es als Fehler: Namen in den Argumenten einer Verzweigung
// (JUL2504), der Name eines Rest-Parameters (JUL2503) und Zweigköpfe, die direkt ein Dictionary-Typ sind
// (JUL5003).
//
// Aufruf (vorher im Compiler npm run build):
//   node scripts/migrations/migrate-literal-names.mjs [--write] <ziel...>
//
// <ziel> sind Dateien oder Verzeichnisse (rekursiv nach *.jul durchsucht, ohne node_modules und out).
// Ohne --write bleiben die Quellen unberührt, ausgegeben wird nur, was sich ändern würde. Das Skript ist
// idempotent. Nach einem Lauf, der etwas geändert hat, noch einmal aufrufen: Ein umgestelltes
// value.equal() kann den Typ eines anderen Aufrufs erst bekannt machen.

import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const out = resolve(import.meta.dirname, '../../out');
const importFromOut = path => import(pathToFileURL(join(out, path)).href);
const { createFileSystemHost } = await importFromOut('project/node-host.js');
const { loadFile } = await importFromOut('project/project-loader.js');
const { getUnnamedLiterals } = await importFromOut('checker/checker.js');
const { getNameInsertion } = await importFromOut('parser/argument-binding.js');
const { forEachChild } = await importFromOut('syntax-tree.js');

const pairFunctionNames = new Set([
	'equal', 'greaterInteger', 'greaterFloat', 'compareOrdinal', 'range',
	'subtract', 'subtractFloat', 'divide', 'divideFloat', 'modulo',
]);

const args = process.argv.slice(2);
const write = args.includes('--write');
const targets = args.filter(arg => arg !== '--write');
if (!targets.length) {
	console.error('Aufruf: node scripts/migrations/migrate-literal-names.mjs [--write] <ziel...>');
	process.exit(1);
}

function collectJulFiles(path) {
	if (statSync(path).isFile()) {
		return path.endsWith('.jul') ? [path] : [];
	}
	return readdirSync(path)
		.filter(name => name !== 'node_modules' && name !== 'out' && name !== '.git')
		.flatMap(name => collectJulFiles(join(path, name)));
}

/** Ersetzungen { rowIndex, columnIndex, deleteLength, text } für einen Aufruf */
function getEdits(call, checkResult, rows) {
	const { functionExpression, prefixArgument, arguments: argumentList } = call;
	if (!argumentList) {
		return [];
	}
	if (functionExpression?.type !== 'reference' || !pairFunctionNames.has(functionExpression.name.name)) {
		return getUnnamedLiterals(checkResult, call).map(literal => ({ ...getNameInsertion(literal), deleteLength: 0 }));
	}
	const values = argumentList.values;
	const edits = values
		.filter(value => value.type === 'namedArgument' && value.value)
		.map(({ startRowIndex, startColumnIndex, value }) => {
			if (value.startRowIndex !== startRowIndex) {
				throw new Error(`Zeile ${startRowIndex + 1}: Name und Wert stehen nicht in einer Zeile`);
			}
			return { rowIndex: startRowIndex, columnIndex: startColumnIndex, deleteLength: value.startColumnIndex - startColumnIndex, text: '' };
		});
	const count = values.length + (prefixArgument ? 1 : 0);
	if (functionExpression.name.name === 'equal' && count === 1 && values.every(({ type }) => type !== 'spread')) {
		// Die schließende Klammer ist das letzte Zeichen der Argumentliste.
		const rowIndex = argumentList.endRowIndex;
		const columnIndex = argumentList.endColumnIndex - 1;
		if (rows[rowIndex][columnIndex] !== ')') {
			throw new Error(`Zeile ${rowIndex + 1}: ) erwartet`);
		}
		edits.push({ rowIndex: rowIndex, columnIndex: columnIndex, deleteLength: 0, text: values.length ? ' []' : '[]' });
	}
	return edits;
}

const documents = {};
const host = createFileSystemHost();
let changedCount = 0;
let editCount = 0;
for (const filePath of targets.flatMap(collectJulFiles).map(path => resolve(path))) {
	loadFile(filePath, documents, host);
	const { checked, checkResult } = documents[filePath];
	const rows = readFileSync(filePath, 'utf8').split('\n');
	const edits = [];
	const visit = expression => {
		if (expression.type === 'functionCall') {
			edits.push(...getEdits(expression, checkResult, rows));
		}
		forEachChild(expression, child => {
			visit(child);
		});
	};
	checked?.expressions?.forEach(visit);
	if (!edits.length) {
		continue;
	}
	// Von hinten nach vorn, damit sich die Spalten der übrigen Stellen nicht verschieben
	edits.sort((a, b) => b.rowIndex - a.rowIndex || b.columnIndex - a.columnIndex);
	edits.forEach(({ rowIndex, columnIndex, deleteLength, text }) => {
		const row = rows[rowIndex];
		rows[rowIndex] = row.slice(0, columnIndex) + text + row.slice(columnIndex + deleteLength);
	});
	if (write) {
		writeFileSync(filePath, rows.join('\n'));
	}
	changedCount++;
	editCount += edits.length;
	console.log(`${String(edits.length).padStart(5)}  ${filePath}`);
}
console.log(`${editCount} Stellen in ${changedCount} Dateien ${write ? 'geändert' : 'würden sich ändern (ohne --write nichts geschrieben)'}`);
