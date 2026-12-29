// Migriert create$ und push auf createStream.
//
// Hintergrund: create$ lieferte einen Stream, in den das Builtin push schrieb. push nahm damit jeden
// Stream, auch einen abgeleiteten oder einen über einen weiteren Typ beschriebenen. createStream
// liefert einen Record aus dem lesbaren Stream und der Schreibfunktion:
// [value$: Stream(X) push: (value: X) ~> []].
//
// Das Skript arbeitet AST-basiert: Es parst jede Datei mit dem gebauten Parser aus ../../out.
//   counter$ = create$(Integer 0)   ->  counter = createStream(Integer 0)
//   counter$.push(1)                ->  counter/push(1)
//   push(counter$ 1)                ->  counter/push(1)
//   counter$ (jede andere Stelle)   ->  counter/value$
//   create$(Integer 0) ohne Namen   ->  createStream(Integer 0)/value$
// Ist der Name ohne $ in der Datei schon vergeben, bekommt die Quelle den Zusatz Source
// (counterSource). Bei nur einer Quelle liest sich (value$ push) = createStream(...) oft besser, das
// ist von Hand umzustellen.
//
// Gemeldet und nicht ersetzt wird ein push, dessen Ziel kein Name aus create$ derselben Datei ist: Wer
// dort schreibt, braucht die Schreibfunktion als Argument. Ebenso eine Quelle mit Typangabe
// (counter$: Stream(Integer) = create$(...)).
//
// Aufruf (vorher im Compiler npm run build):
//   node scripts/migrations/migrate-create-stream.mjs [--write] <ziel...>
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

const args = process.argv.slice(2);
const write = args.includes('--write');
const targets = args.filter(arg => arg !== '--write');
if (!targets.length) {
	console.error('Aufruf: node scripts/migrations/migrate-create-stream.mjs [--write] <ziel...>');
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

function visitAll(expression, callback) {
	callback(expression);
	forEachChild(expression, child => {
		visitAll(child, callback);
	});
}

const isReferenceTo = (expression, name) => expression?.type === 'reference'
	&& expression.name.name === name;

const isCallOf = (expression, name) => expression?.type === 'functionCall'
	&& isReferenceTo(expression.functionExpression, name);

/** Alle Namen der Datei, auch die von Parametern, Feldern und Verweisen: im Zweifel vergeben. */
function collectNames(expressions) {
	const names = new Set();
	expressions.forEach(expression => visitAll(expression, node => {
		if (node.type === 'name') {
			names.add(node.name);
		}
		else if (node.type === 'reference') {
			names.add(node.name.name);
		}
	}));
	return names;
}

/** Sammelt Ersetzungen { start, end, text } als Positionen im Baum. */
function collectBody(body, outerSources, usedNames, edits, problems) {
	const sources = new Map(outerSources);
	body.forEach(expression => {
		if (expression.type !== 'definition' || !isCallOf(expression.value, 'create$')) {
			return;
		}
		const oldName = expression.name.name;
		if (expression.typeGuard) {
			problems.push({ position: expression, message: `${oldName} hat eine Typangabe` });
			return;
		}
		const shortName = oldName.replace(/\$$/, '');
		const newName = shortName !== oldName && usedNames.has(shortName)
			? `${shortName}Source`
			: shortName;
		sources.set(oldName, newName);
		edits.push(replaceNode(expression.name, newName));
		edits.push(replaceNode(expression.value.functionExpression, 'createStream'));
	});
	const visit = expression => {
		if (expression.type === 'functionLiteral') {
			visit(expression.params);
			collectBody(expression.body, sources, usedNames, edits, problems);
			return;
		}
		if (expression.type === 'definition' && isCallOf(expression.value, 'create$') && !expression.typeGuard) {
			visit(expression.value.arguments);
			return;
		}
		if (isCallOf(expression, 'create$')) {
			edits.push(replaceNode(expression.functionExpression, 'createStream'));
			edits.push(insertAfter(expression, '/value$'));
			visit(expression.arguments);
			return;
		}
		if (isCallOf(expression, 'push')) {
			const target = expression.prefixArgument ?? expression.arguments?.values?.[0];
			const newName = target?.type === 'reference' && sources.get(target.name.name);
			if (!newName) {
				problems.push({ position: expression, message: 'Ziel von push ist keine Quelle dieser Datei' });
			}
			else if (expression.prefixArgument) {
				edits.push(replaceRange(target, expression.functionExpression, `${newName}/push`));
				visit(expression.arguments);
				return;
			}
			else {
				const [, ...values] = expression.arguments.values;
				edits.push(replaceNode(expression.functionExpression, `${newName}/push`));
				edits.push(values.length
					? {
						startRow: target.startRowIndex,
						startColumn: target.startColumnIndex,
						endRow: values[0].startRowIndex,
						endColumn: values[0].startColumnIndex,
						text: '',
					}
					: replaceNode(target, ''));
				values.forEach(visit);
				return;
			}
		}
		if (expression.type === 'reference' && sources.has(expression.name.name)) {
			edits.push(replaceNode(expression, `${sources.get(expression.name.name)}/value$`));
			return;
		}
		forEachChild(expression, child => {
			visit(child);
		});
	};
	body.forEach(visit);
}

const replaceRange = (first, last, text) => ({
	startRow: first.startRowIndex,
	startColumn: first.startColumnIndex,
	endRow: last.endRowIndex,
	endColumn: last.endColumnIndex,
	text: text,
});
const replaceNode = (node, text) => replaceRange(node, node, text);
const insertAfter = (node, text) => ({
	startRow: node.endRowIndex,
	startColumn: node.endColumnIndex,
	endRow: node.endRowIndex,
	endColumn: node.endColumnIndex,
	text: text,
});

let editCount = 0;
targets.flatMap(target => collectJulFiles(resolve(target))).forEach(filePath => {
	const code = readFileSync(filePath, 'utf8');
	const expressions = parseCode(code, filePath).syntax.expressions ?? [];
	const edits = [];
	const problems = [];
	collectBody(expressions, new Map(), collectNames(expressions), edits, problems);
	problems.forEach(({ position, message }) => {
		console.log(`${filePath}:${position.startRowIndex + 1}:${position.startColumnIndex + 1}  VON HAND: ${message}`);
	});
	if (!edits.length) {
		return;
	}
	const lineStarts = [0];
	for (let index = code.indexOf('\n'); index !== -1; index = code.indexOf('\n', index + 1)) {
		lineStarts.push(index + 1);
	}
	const offsets = edits
		.map(edit => ({
			start: lineStarts[edit.startRow] + edit.startColumn,
			end: lineStarts[edit.endRow] + edit.endColumn,
			text: edit.text,
		}))
		.sort((first, second) => second.start - first.start || second.end - first.end);
	const migrated = offsets.reduce(
		(text, { start, end, text: replacement }) => text.slice(0, start) + replacement + text.slice(end),
		code);
	editCount += edits.length;
	console.log(`${filePath}: ${edits.length} Ersetzungen`);
	if (write) {
		writeFileSync(filePath, migrated);
	}
});
console.log(`${editCount} Ersetzungen${write ? '' : ' (Probelauf, mit --write schreiben)'}`);
