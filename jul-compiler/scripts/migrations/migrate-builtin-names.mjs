// Migriert Builtins und ihre Parameter auf die Namen nach docs/naming.md.
//
// Das Skript arbeitet AST-basiert: Es parst jede Datei mit dem gebauten Parser aus ../../out und
// ersetzt Referenzen, Feldzugriffe und die Namen benannter Argumente an genau ihrer Textstelle.
// Texte und Kommentare bleiben unberührt. Die Felder entries und requests der Nachbildungen für
// Tests heißen jetzt getEntries und getRequests, sie sind von Hand umzustellen: Beide Namen sind
// auch gewöhnliche Variablennamen.
//
// Aufruf (vorher im Compiler npm run build):
//   node scripts/migrations/migrate-builtin-names.mjs [--write] <ziel...>
//
// <ziel> sind Dateien oder Verzeichnisse (rekursiv nach *.jul durchsucht, ohne node_modules und
// out). Ohne --write bleiben die Quellen unberührt, ausgegeben wird nur, was sich ändern würde.
// Das Skript ist idempotent.

import { pathToFileURL } from 'url';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';

const out = resolve(import.meta.dirname, '../../out');
const { parseCode } = await import(pathToFileURL(join(out, 'parser/parser.js')).href);
const { forEachChild } = await import(pathToFileURL(join(out, 'syntax-tree.js')).href);

const functionNames = new Map([
	['combineTexts', 'joinTexts'],
	['currentDate', 'getCurrentDate'],
	['currentTimeZone', 'getCurrentTimeZone'],
	['floatToInteger', 'toInteger'],
	['lastElement', 'getLastElement'],
	['mapDictionary', 'mapFields'],
	['rationalToFloat', 'toFloat'],
]);
/** Nur als Name eines Arguments, sonst könnte es ein eigener Name sein */
const parameterNames = new Map([
	['delayMs', 'delayMilliseconds'],
	['durationMs', 'durationMilliseconds'],
	['iteratee', 'callback'],
	['timeoutMs', 'timeoutMilliseconds'],
]);

const args = process.argv.slice(2);
const write = args.includes('--write');
const targets = args.filter(arg => arg !== '--write');
if (!targets.length) {
	console.error('Aufruf: node scripts/migrations/migrate-builtin-names.mjs [--write] <ziel...>');
	process.exit(1);
}

function collectJulFiles(path) {
	if (statSync(path).isFile()) {
		return path.endsWith('.jul') ? [path] : [];
	}
	return readdirSync(path)
		.filter(name => name !== 'node_modules' && name !== 'out' && !name.startsWith('.'))
		.flatMap(name => collectJulFiles(join(path, name)));
}

function collectReplacements(expression, replacements) {
	const add = (node, names) => {
		const newName = node && names.get(node.name);
		if (newName) {
			replacements.push({ node, oldName: node.name, newName });
		}
	};
	if (expression.type === 'reference') {
		add(expression.name, functionNames);
	}
	else if (expression.type === 'name') {
		add(expression, functionNames);
	}
	else if (expression.type === 'namedArgument') {
		add(expression.name.type === 'reference' ? expression.name.name : expression.name, parameterNames);
	}
	forEachChild(expression, child => {
		collectReplacements(child, replacements);
	});
}

let changedCount = 0;
for (const file of targets.flatMap(collectJulFiles)) {
	const code = readFileSync(file, 'utf8');
	const replacements = [];
	parseCode(code, file).syntax.expressions?.forEach(expression => {
		collectReplacements(expression, replacements);
	});
	if (!replacements.length) {
		continue;
	}
	const rows = code.split('\n');
	// Von hinten, damit frühere Spalten derselben Zeile gültig bleiben.
	replacements
		.sort((first, second) => second.node.startRowIndex - first.node.startRowIndex || second.node.startColumnIndex - first.node.startColumnIndex)
		.forEach(({ node, oldName, newName }) => {
			const row = rows[node.startRowIndex];
			const column = node.startColumnIndex;
			if (row.slice(column, column + oldName.length) !== oldName) {
				throw new Error(`${file}:${node.startRowIndex + 1}:${column + 1}: erwartet ${oldName}`);
			}
			rows[node.startRowIndex] = row.slice(0, column) + newName + row.slice(column + oldName.length);
			console.log(`${file}:${node.startRowIndex + 1}: ${rows[node.startRowIndex].trim()}`);
		});
	changedCount += replacements.length;
	if (write) {
		writeFileSync(file, rows.join('\n'));
	}
}
console.log(`${changedCount} Namen${write ? ' ersetzt' : ' würden ersetzt, mit --write schreiben'}.`);
