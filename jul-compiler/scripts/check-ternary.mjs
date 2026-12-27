// Prüft, dass kein Ternary ('yes' | 'no' | 'unknown', checker/type-algebra.ts) als Wahrheitswert
// gelesen wird. Einen Vergleich mit true oder false lehnt TypeScript schon ab, durch kommen aber:
// - als Bedingung: if (x), while (x), x ? a : b
// - logisch: !x, x && y, x || y, &&=, ||=, x ?? y (nur wenn x kein undefined sein kann)
// - als Rückgabe eines Callbacks von filter, some, every, find, findIndex
// - im Vergleich mit undefined oder null, wenn der Typ selbst kein undefined enthält
// Auf einem String sind all diese Ausdrücke stets gleich, gemeint ist === 'yes' oder === 'no'.
//
// Als Ternary gilt ein Typ, dessen String-Literale alle aus yes, no und unknown stammen und der
// yes oder no enthält. Ein anderer Typ mit 'unknown' (wie Typeness) fällt damit nicht darunter.
//
// Geprüft werden der Compiler und der Language Server, je mit Quellen und Tests. Aufruf:
//   npm run check-ternary
// Mit Pfaden zu tsconfig-Dateien als Argumenten prüft es stattdessen diese Projekte.
// Läuft auch als Teil von npm run typecheck.
//
// Exit-Code 1 bei Verstößen, eine Zeile je Verstoß.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const compilerRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projects = process.argv.length > 2
	? process.argv.slice(2).map(configPath => path.resolve(configPath))
	: [
		path.join(compilerRoot, 'tsconfig.json'),
		path.join(compilerRoot, '..', 'jul-language-server', 'tsconfig.json'),
	];
const ternaryValues = new Set(['yes', 'no', 'unknown']);
const logicalOperators = new Set([
	ts.SyntaxKind.AmpersandAmpersandToken,
	ts.SyntaxKind.BarBarToken,
	ts.SyntaxKind.QuestionQuestionToken,
	ts.SyntaxKind.AmpersandAmpersandEqualsToken,
	ts.SyntaxKind.BarBarEqualsToken,
]);
const equalityOperators = new Set([
	ts.SyntaxKind.EqualsEqualsEqualsToken,
	ts.SyntaxKind.ExclamationEqualsEqualsToken,
	ts.SyntaxKind.EqualsEqualsToken,
	ts.SyntaxKind.ExclamationEqualsToken,
]);
const predicateMethods = new Set(['filter', 'some', 'every', 'find', 'findIndex']);

const violations = new Set();
for (const configPath of projects) {
	checkProject(configPath);
}
for (const violation of violations) {
	console.log(violation);
}
if (violations.size) {
	console.log(`${violations.size} Ternary als Wahrheitswert gelesen.`);
	process.exit(1);
}
console.log('Kein Ternary als Wahrheitswert gelesen.');

function checkProject(configPath) {
	const config = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
		...ts.sys,
		onUnRecoverableConfigFileDiagnostic: diagnostic => {
			throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
		},
	});
	const program = ts.createProgram(config.fileNames, config.options);
	const checker = program.getTypeChecker();
	const ownFiles = new Set(config.fileNames.map(fileName => path.resolve(fileName)));

	function getTypeParts(node) {
		const type = checker.getTypeAtLocation(node);
		return type.isUnion() ? type.types : [type];
	}

	function isTernary(node) {
		const literals = getTypeParts(node)
			.filter(part => part.isStringLiteral())
			.map(part => part.value);
		return literals.length > 0
			&& literals.every(value => ternaryValues.has(value))
			&& (literals.includes('yes') || literals.includes('no'));
	}

	function canBeUndefined(node) {
		return getTypeParts(node).some(part =>
			part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void));
	}

	function isUndefinedLike(node) {
		return node.kind === ts.SyntaxKind.NullKeyword
			|| (ts.isIdentifier(node) && node.text === 'undefined');
	}

	function report(node, reason) {
		const sourceFile = node.getSourceFile();
		const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
		const location = path.relative(compilerRoot, sourceFile.fileName).replaceAll('\\', '/');
		violations.add(`${location}:${line + 1} ${reason}: ${node.getText().slice(0, 80)}`);
	}

	function getCondition(node) {
		if (ts.isIfStatement(node)
			|| ts.isWhileStatement(node)
			|| ts.isDoStatement(node)) {
			return node.expression;
		}
		if (ts.isConditionalExpression(node)) {
			return node.condition;
		}
		if (ts.isForStatement(node)) {
			return node.condition;
		}
		return undefined;
	}

	function visit(node) {
		const condition = getCondition(node);
		if (condition && isTernary(condition)) {
			report(condition, 'als Bedingung');
		}
		if (ts.isPrefixUnaryExpression(node)
			&& node.operator === ts.SyntaxKind.ExclamationToken
			&& isTernary(node.operand)) {
			report(node, 'mit !');
		}
		if (ts.isBinaryExpression(node)) {
			const operator = node.operatorToken.kind;
			if (logicalOperators.has(operator)) {
				// ?? fragt nur nach undefined: Bei x ?? 'unknown' mit x: Ternary | undefined ist das gemeint.
				if (isTernary(node.left)
					&& !(operator === ts.SyntaxKind.QuestionQuestionToken && canBeUndefined(node.left))) {
					report(node.left, 'logisch verknüpft');
				}
				// Rechts darf ein Ternary stehen, wenn das Ergebnis wieder einer ist: x ?? 'unknown'.
				if (isTernary(node.right)
					&& !isTernary(node)) {
					report(node.right, 'logisch verknüpft');
				}
			}
			if (equalityOperators.has(operator)) {
				const [ternary, other] = isUndefinedLike(node.right)
					? [node.left, node.right]
					: [node.right, node.left];
				if (isUndefinedLike(other)
					&& isTernary(ternary)
					&& !canBeUndefined(ternary)) {
					report(node, 'mit undefined verglichen');
				}
			}
		}
		if (ts.isCallExpression(node)
			&& ts.isPropertyAccessExpression(node.expression)
			&& predicateMethods.has(node.expression.name.text)) {
			const callback = node.arguments[0];
			if (callback
				&& ts.isArrowFunction(callback)
				&& !ts.isBlock(callback.body)
				&& isTernary(callback.body)) {
				report(callback.body, `als Prädikat von ${node.expression.name.text}`);
			}
		}
		ts.forEachChild(node, visit);
	}

	for (const sourceFile of program.getSourceFiles()) {
		if (ownFiles.has(path.resolve(sourceFile.fileName))) {
			visit(sourceFile);
		}
	}
}
