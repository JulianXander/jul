// Migriert deepEqual(…) auf equal(…).
//
// Hintergrund: equal verglich Listen, Dictionaries und Brüche nach Identität, deepEqual nach Wert. Jetzt gibt es nur
// noch equal, und es vergleicht nach Wert.
//
// Das Skript arbeitet AST-basiert mit dem gebauten Compiler aus ../../out: Es ersetzt jede Referenz auf deepEqual, auch
// als Funktionswert. Texte, Kommentare und Felder dieses Namens bleiben unberührt.
//
// Ein bisheriges equal, das zwei Werte ohne nachweislich einfachen Typ vergleicht (Kollektion, Bruch, Any), ändert
// sein Verhalten. Diese Aufrufe werden nur gemeldet: Meint er „hat sich etwas geändert?“, liefert das besser die
// Funktion davor (der Vergleich großer, gleicher Werte ist teuer), meint er „dasselbe Ding“, eine Id.
//
// Aufruf (vorher im Compiler npm run build):
//   node scripts/migrations/migrate-equal.mjs [--write] <ziel...>
//
// <ziel> sind Dateien oder Verzeichnisse (rekursiv nach *.jul durchsucht, ohne node_modules und
// out). Ohne --write bleiben die Quellen unberührt, ausgegeben wird nur, was sich ändern würde.
// Das Skript ist idempotent, nach der Migration meldet es auch die umbenannten Aufrufe.

import { pathToFileURL } from 'url';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';

const out = resolve(import.meta.dirname, '../../out');
const importOut = path => import(pathToFileURL(join(out, path)).href);
const { createFileSystemHost } = await importOut('project/node-host.js');
const { loadFile } = await importOut('project/project-loader.js');
const { getFileCheckResult, getTypeInfo } = await importOut('checker/check-result.js');
const { createNormalizedUnionType, isProvenSubtype } = await importOut('checker/type-algebra.js');
const { builtinBoolean, builtinEmpty, builtinFloat, builtinInteger, builtinText, forEachChild } = await importOut('syntax-tree.js');

const oldName = 'deepEqual';
const newName = 'equal';
const primitiveType = createNormalizedUnionType([builtinEmpty, builtinBoolean, builtinText, builtinInteger, builtinFloat]);

const args = process.argv.slice(2);
const write = args.includes('--write');
const targets = args.filter(arg => arg !== '--write');
if (!targets.length) {
	console.error('Aufruf: node scripts/migrations/migrate-equal.mjs [--write] <ziel...>');
	process.exit(1);
}

function collectJulFiles(path) {
	if (statSync(path).isFile()) {
		return path.endsWith('.jul') ? [path] : [];
	}
	return readdirSync(path)
		.filter(name => name !== 'node_modules' && name !== 'out')
		.flatMap(name => collectJulFiles(join(path, name)));
}

function isReferenceTo(expression, name) {
	return expression?.type === 'reference'
		&& expression.name.name === name;
}

function comparesOnlyPrimitives(checkResult, call) {
	const operands = [call.prefixArgument, ...call.arguments?.values ?? []].filter(Boolean);
	return operands.length < 2
		|| operands.some(operand => {
			const type = getTypeInfo(checkResult, operand)?.type;
			return type && isProvenSubtype(type, primitiveType);
		});
}

/**
 * references: Referenzen auf deepEqual.
 * changedCalls: Aufrufe von equal, die bisher nach Identität verglichen.
 */
function collect(checkResult, expression, references, changedCalls) {
	if (isReferenceTo(expression, oldName)) {
		references.push(expression);
	}
	if (expression.type === 'functionCall'
		&& isReferenceTo(expression.functionExpression, newName)
		&& !comparesOnlyPrimitives(checkResult, expression)) {
		changedCalls.push(expression);
	}
	forEachChild(expression, child => {
		collect(checkResult, child, references, changedCalls);
	});
}

const host = createFileSystemHost();
const documents = {};
let renamedCount = 0;
let changedCallCount = 0;
for (const file of targets.flatMap(collectJulFiles).map(path => resolve(path))) {
	const parsed = loadFile(file, documents, host);
	const rows = readFileSync(file, 'utf8').split('\n');
	const references = [];
	const changedCalls = [];
	const checkResult = getFileCheckResult(parsed);
	parsed.syntax.expressions?.forEach(expression => {
		collect(checkResult, expression, references, changedCalls);
	});
	changedCalls.forEach(call => {
		console.log(`${file}:${call.startRowIndex + 1}:${call.startColumnIndex + 1}: vergleicht jetzt nach Wert, prüfen: ${rows[call.startRowIndex].trim()}`);
	});
	changedCallCount += changedCalls.length;
	if (!references.length) {
		continue;
	}
	// Von hinten, damit frühere Spalten derselben Zeile gültig bleiben.
	references
		.sort((first, second) => second.startRowIndex - first.startRowIndex || second.startColumnIndex - first.startColumnIndex)
		.forEach(({ startRowIndex, startColumnIndex }) => {
			const row = rows[startRowIndex];
			const end = startColumnIndex + oldName.length;
			if (row.slice(startColumnIndex, end) !== oldName) {
				throw new Error(`${file}:${startRowIndex + 1}:${startColumnIndex + 1}: erwartet ${oldName}`);
			}
			rows[startRowIndex] = row.slice(0, startColumnIndex) + newName + row.slice(end);
		});
	renamedCount += references.length;
	if (write) {
		writeFileSync(file, rows.join('\n'));
	}
}
console.log(`${renamedCount} Referenzen auf ${oldName}${write ? ' umbenannt' : ' würden umbenannt, mit --write schreiben'}.`);
console.log(`${changedCallCount} Aufrufe von ${newName} vergleichen jetzt nach Wert statt nach Identität.`);
