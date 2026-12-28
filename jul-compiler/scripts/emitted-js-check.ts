import { Script } from 'vm';

import typescript from 'typescript';

import type { ParsedDocuments } from '../src/checker/checker.js';
import { emitToJs } from '../src/emitter/emit-file.js';
import type { ParsedFile } from '../src/syntax-tree.js';

/**
 * Prüfung des erzeugten JS, ohne es auszuführen. Genutzt von den Tests und vom Fuzzer (scripts/fuzz.ts),
 * nicht Teil des Builds.
 */

const { SyntaxKind } = typescript;

/** Steht für jedes importierte Modul. Welches es ist, spielt für die Namen keine Rolle. */
const importedModuleJs = '$$m1';

/**
 * Was am erzeugten JS einer geladenen Datei nicht stimmt. Gültig muss es immer sein, auch bei Fehlern im Code.
 * Ist der Code fehlerfrei (withoutErrors), darf es außerdem nur Namen verwenden, die es selbst oder die Runtime
 * definiert, sonst wirft es zur Laufzeit einen ReferenceError.
 */
export function getEmittedJsProblem(
	parsed: ParsedFile,
	sourceCode: string,
	documents: ParsedDocuments,
	withoutErrors: boolean,
): string | undefined {
	const { compiled, runtimeNames, testRuntimeNames } = emitToJs(
		parsed,
		sourceCode,
		documents,
		{ moduleJs: '$$m0', getModuleJs: () => importedModuleJs },
		{ checkAssertions: true },
	);
	try {
		// Übersetzt nur. Der Rumpf einer Funktion, weil das Bundle strict ist und nichts global definiert.
		new Script(`(async () => {'use strict';\n${compiled}\n})`);
	}
	catch (error) {
		return `ungültiges JS: ${(error as Error).message}`;
	}
	if (!withoutErrors) {
		return undefined;
	}
	const knownNames = new Set([importedModuleJs, ...runtimeNames, ...testRuntimeNames]);
	const unknownNames = getFreeNames(compiled).filter(name => !knownNames.has(name) && !(name in globalThis));
	return unknownNames.length
		? `undefinierter Name im JS: ${unknownNames.join(', ')}`
		: undefined;
}

//#region Freie Namen

interface Scope {
	names: Set<string>;
	/** Der Scope einer Funktion oder des Moduls. var gilt dort, let und const im innersten. */
	isFunction: boolean;
	parent?: Scope;
}

/**
 * Die Namen, die das JS verwendet, aber an der Stelle nicht definiert, je einmal in der Reihenfolge des
 * Vorkommens. Eine Verwendung vor der Definition im selben Scope zählt nicht als frei.
 */
export function getFreeNames(js: string): string[] {
	const sourceFile = typescript.createSourceFile('dummy.js', js, typescript.ScriptTarget.Latest, true, typescript.ScriptKind.JS);
	const references: { name: string; scope: Scope; }[] = [];
	// Erst alle Definitionen sammeln, dann auflösen: Eine Funktion darf nennen, was erst danach steht.
	collectNames(sourceFile, { names: new Set(), isFunction: true }, references);
	return [...new Set(references
		.filter(({ name, scope }) => !isDefined(name, scope))
		.map(({ name }) => name))];
}

function isDefined(name: string, scope: Scope): boolean {
	for (let current: Scope | undefined = scope; current; current = current.parent) {
		if (current.names.has(name)) {
			return true;
		}
	}
	return false;
}

function collectNames(node: typescript.Node, scope: Scope, references: { name: string; scope: Scope; }[]): void {
	if (typescript.isIdentifier(node)) {
		if (isReference(node)) {
			references.push({ name: node.text, scope: scope });
		}
		return;
	}
	let innerScope = scope;
	if (typescript.isFunctionLike(node)) {
		if (typescript.isFunctionDeclaration(node) && node.name) {
			scope.names.add(node.name.text);
		}
		innerScope = { names: new Set(), isFunction: true, parent: scope };
		if (!typescript.isArrowFunction(node)) {
			innerScope.names.add('arguments');
		}
		if (typescript.isFunctionExpression(node) && node.name) {
			innerScope.names.add(node.name.text);
		}
	}
	else if (typescript.isClassLike(node)) {
		if (typescript.isClassDeclaration(node) && node.name) {
			scope.names.add(node.name.text);
		}
		innerScope = { names: new Set(node.name && [node.name.text]), isFunction: false, parent: scope };
	}
	else if (typescript.isBlock(node)
		|| typescript.isCaseBlock(node)
		|| typescript.isCatchClause(node)
		|| typescript.isForStatement(node)
		|| typescript.isForInStatement(node)
		|| typescript.isForOfStatement(node)) {
		innerScope = { names: new Set(), isFunction: false, parent: scope };
	}
	else if (typescript.isParameter(node)) {
		addBindingNames(node.name, scope);
	}
	else if (typescript.isVariableDeclaration(node)) {
		const isBlockScoped = !typescript.isVariableDeclarationList(node.parent)
			|| !!(node.parent.flags & typescript.NodeFlags.BlockScoped);
		addBindingNames(node.name, isBlockScoped
			? scope
			: getFunctionScope(scope));
	}
	typescript.forEachChild(node, child => collectNames(child, innerScope, references));
}

function getFunctionScope(scope: Scope): Scope {
	return scope.isFunction || !scope.parent
		? scope
		: getFunctionScope(scope.parent);
}

function addBindingNames(name: typescript.BindingName, scope: Scope): void {
	if (typescript.isIdentifier(name)) {
		scope.names.add(name.text);
		return;
	}
	name.elements.forEach(element => {
		if (typescript.isBindingElement(element)) {
			addBindingNames(element.name, scope);
		}
	});
}

/**
 * Verwendet der Bezeichner eine Bindung? Feldnamen, Sprungmarken und die Namen in Definitionen tun es nicht.
 */
function isReference(identifier: typescript.Identifier): boolean {
	const { parent } = identifier;
	switch (parent.kind) {
		case SyntaxKind.LabeledStatement:
		case SyntaxKind.BreakStatement:
		case SyntaxKind.ContinueStatement:
		case SyntaxKind.MetaProperty:
			return false;
		case SyntaxKind.BindingElement:
			return (parent as typescript.BindingElement).initializer === identifier;
		case SyntaxKind.PropertyAccessExpression:
		case SyntaxKind.PropertyAssignment:
		case SyntaxKind.MethodDeclaration:
		case SyntaxKind.PropertyDeclaration:
		case SyntaxKind.GetAccessor:
		case SyntaxKind.SetAccessor:
		case SyntaxKind.Parameter:
		case SyntaxKind.VariableDeclaration:
		case SyntaxKind.FunctionDeclaration:
		case SyntaxKind.FunctionExpression:
		case SyntaxKind.ClassDeclaration:
		case SyntaxKind.ClassExpression:
			return (parent as typescript.NamedDeclaration).name !== identifier;
		default:
			return true;
	}
}

//#endregion Freie Namen
