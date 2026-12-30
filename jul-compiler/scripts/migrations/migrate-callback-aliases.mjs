// Entfernt Aliasse an den Parametern übergebener Funktionen.
//
// Hintergrund: Eine übergebene Funktion benennt ihre Parameter frei, es zählt die Position. Früher musste jeder
// Name dem der erwarteten Signatur gleichen, ein eigener Name brauchte deshalb einen Alias.
//
//   cards.map((card = value) => …)      ->   cards.map((card) => …)
//   cards.map((index = value) => …)     bleibt: index ist in der Signatur von map ein anderer Parameter
//
// Das Skript prüft jede Datei samt ihren Importen mit dem gebauten Compiler aus ../../out: Welche Signatur
// erwartet wird, steht erst nach dem Typcheck fest. Ist sie nicht bekannt, bleibt der Alias und wird
// ausgegeben: An einer Funktion, die niemandem übergeben wird, ist er der Name für die Aufrufer.
//
// Aufruf (vorher im Compiler npm run build):
//   node scripts/migrations/migrate-callback-aliases.mjs [--write] <ziel...>
//
// <ziel> sind Dateien oder Verzeichnisse (rekursiv nach *.jul durchsucht, ohne node_modules und out).
// Ohne --write bleiben die Quellen unberührt, ausgegeben wird nur, was sich ändern würde. Das Skript ist
// idempotent.

import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const out = resolve(import.meta.dirname, '../../out');
const importFromOut = path => import(pathToFileURL(join(out, path)).href);
const { createFileSystemHost } = await importFromOut('project/node-host.js');
const { loadFile } = await importFromOut('project/project-loader.js');
const { getExpectedType } = await importFromOut('checker/check-result.js');
const { getResolvedUpperBound } = await importFromOut('checker/type-algebra.js');
const { forEachChild } = await importFromOut('syntax-tree.js');

const args = process.argv.slice(2);
const write = args.includes('--write');
const targets = args.filter(arg => arg !== '--write');
if (!targets.length) {
	console.error('Aufruf: node scripts/migrations/migrate-callback-aliases.mjs [--write] <ziel...>');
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

/** Die Namen der Signatur, die an der Stelle der Funktion erwartet wird, undefined wenn sie nicht bekannt ist */
function getExpectedNames(checkResult, functionLiteral) {
	const expectedType = getExpectedType(checkResult, functionLiteral);
	const functionType = expectedType && getResolvedUpperBound(expectedType);
	const paramsType = functionType?.julType === 'function'
		? getResolvedUpperBound(functionType.ParamsType)
		: undefined;
	return paramsType?.julType === 'parameters'
		? paramsType.singleNames.map(({ name }) => name)
		: undefined;
}

const documents = {};
const host = createFileSystemHost();
let changedCount = 0;
let editCount = 0;
for (const filePath of targets.flatMap(collectJulFiles).map(path => resolve(path))) {
	loadFile(filePath, documents, host);
	const { checked, checkResult } = documents[filePath];
	const edits = [];
	const visit = expression => {
		if (expression.type === 'functionLiteral' && expression.params.type === 'parameters') {
			const aliased = expression.params.singleFields.filter(({ source }) => source);
			const expectedNames = aliased.length
				? getExpectedNames(checkResult, expression)
				: undefined;
			for (const { name, source } of aliased) {
				if (!expectedNames || expectedNames.includes(name.name)) {
					const reason = expectedNames
						? 'gehört zu einer anderen Position'
						: 'die erwartete Signatur ist nicht bekannt';
					console.log(`bleibt ${filePath}:${name.startRowIndex + 1} ${name.name} = ${source.name}, ${reason}`);
					continue;
				}
				if (name.endRowIndex !== source.endRowIndex) {
					throw new Error(`${filePath}:${name.startRowIndex + 1} Name und Alias stehen nicht in einer Zeile`);
				}
				edits.push({ rowIndex: name.endRowIndex, startColumnIndex: name.endColumnIndex, endColumnIndex: source.endColumnIndex });
			}
		}
		forEachChild(expression, child => {
			visit(child);
		});
	};
	checked?.expressions?.forEach(visit);
	if (!edits.length) {
		continue;
	}
	const rows = readFileSync(filePath, 'utf8').split('\n');
	// Von hinten nach vorn, damit sich die Spalten der übrigen Stellen nicht verschieben
	edits.sort((a, b) => b.rowIndex - a.rowIndex || b.startColumnIndex - a.startColumnIndex);
	edits.forEach(({ rowIndex, startColumnIndex, endColumnIndex }) => {
		const row = rows[rowIndex];
		rows[rowIndex] = row.slice(0, startColumnIndex) + row.slice(endColumnIndex);
	});
	if (write) {
		writeFileSync(filePath, rows.join('\n'));
	}
	changedCount++;
	editCount += edits.length;
	console.log(`${String(edits.length).padStart(5)}  ${filePath}`);
}
console.log(`${editCount} Stellen in ${changedCount} Dateien ${write ? 'geändert' : 'würden sich ändern (ohne --write nichts geschrieben)'}`);
