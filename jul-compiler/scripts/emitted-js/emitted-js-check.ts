import { Script } from 'vm';

import typescript from 'typescript';

import type { ParsedDocuments } from '../../src/checker/checker.js';
import { emitToJs } from '../../src/emitter/js/emit-file.js';
import type { ParsedFile } from '../../src/syntax-tree.js';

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
		{ moduleJs: '$$m0', getModuleJs: () => importedModuleJs, platform: 'node' },
		{ checkAssertions: true },
	);
	const syntaxProblem = getJsSyntaxProblem(compiled);
	if (syntaxProblem
		|| !withoutErrors) {
		return syntaxProblem;
	}
	const knownNames = new Set([importedModuleJs, ...runtimeNames, ...testRuntimeNames]);
	const unknownNames = getFreeNames(compiled).filter(name => !knownNames.has(name) && !(name in globalThis));
	return unknownNames.length
		? `undefinierter Name im JS: ${unknownNames.join(', ')}`
		: undefined;
}

export function getJsSyntaxProblem(js: string): string | undefined {
	try {
		// Übersetzt nur. Der Rumpf einer Funktion, weil das Bundle strict ist und nichts global definiert.
		new Script(`(async () => {'use strict';\n${js}\n})`);
		return undefined;
	}
	catch (error) {
		return `ungültiges JS: ${(error as Error).message}`;
	}
}

//#region Freie Namen

interface Scope {
	/** Der Bezeichner der Definition, bei arguments die Funktion */
	names: Map<string, typescript.Node>;
	/** Der Scope einer Funktion oder des Moduls. var gilt dort, let und const im innersten. */
	isFunction: boolean;
	parent?: Scope;
}

interface NameUse {
	identifier: typescript.Identifier;
	scope: Scope;
	isDefinition: boolean;
}

export interface ResolvedName {
	identifier: typescript.Identifier;
	isDefinition: boolean;
	/** Derselbe Knoten bei jeder Verwendung derselben Bindung. undefined: frei */
	definition: typescript.Node | undefined;
}

export function parseJs(js: string): typescript.SourceFile {
	return typescript.createSourceFile('dummy.js', js, typescript.ScriptTarget.Latest, true, typescript.ScriptKind.JS);
}

/**
 * Alle Bezeichner, die eine Bindung definieren oder verwenden, in der Reihenfolge des Vorkommens. Eine
 * Verwendung vor der Definition im selben Scope zählt nicht als frei.
 */
export function resolveNames(sourceFile: typescript.SourceFile): ResolvedName[] {
	const uses: NameUse[] = [];
	// Erst alle Definitionen sammeln, dann auflösen: Eine Funktion darf nennen, was erst danach steht.
	collectNames(sourceFile, { names: new Map(), isFunction: true }, uses);
	return uses.map(({ identifier, scope, isDefinition }) =>
		({ identifier: identifier, isDefinition: isDefinition, definition: findDefinition(identifier.text, scope) }));
}

/** Die Namen, die das JS verwendet, aber an der Stelle nicht definiert, je einmal in der Reihenfolge des Vorkommens. */
export function getFreeNames(js: string): string[] {
	return [...new Set(resolveNames(parseJs(js))
		.filter(({ definition }) => !definition)
		.map(({ identifier }) => identifier.text))];
}

function findDefinition(name: string, scope: Scope): typescript.Node | undefined {
	for (let current: Scope | undefined = scope; current; current = current.parent) {
		const definition = current.names.get(name);
		if (definition) {
			return definition;
		}
	}
	return undefined;
}

function addName(identifier: typescript.Identifier, scope: Scope, uses: NameUse[]): void {
	scope.names.set(identifier.text, identifier);
	uses.push({ identifier: identifier, scope: scope, isDefinition: true });
}

function collectNames(node: typescript.Node, scope: Scope, uses: NameUse[]): void {
	if (typescript.isIdentifier(node)) {
		if (isReference(node)) {
			uses.push({ identifier: node, scope: scope, isDefinition: false });
		}
		return;
	}
	let innerScope = scope;
	if (typescript.isFunctionLike(node)) {
		if (typescript.isFunctionDeclaration(node) && node.name) {
			addName(node.name, scope, uses);
		}
		innerScope = { names: new Map(), isFunction: true, parent: scope };
		if (!typescript.isArrowFunction(node)) {
			innerScope.names.set('arguments', node);
		}
		if (typescript.isFunctionExpression(node) && node.name) {
			addName(node.name, innerScope, uses);
		}
	}
	else if (typescript.isClassLike(node)) {
		if (typescript.isClassDeclaration(node) && node.name) {
			addName(node.name, scope, uses);
		}
		innerScope = { names: new Map(), isFunction: false, parent: scope };
		if (node.name) {
			addName(node.name, innerScope, uses);
		}
	}
	else if (typescript.isBlock(node)
		|| typescript.isCaseBlock(node)
		|| typescript.isCatchClause(node)
		|| typescript.isForStatement(node)
		|| typescript.isForInStatement(node)
		|| typescript.isForOfStatement(node)) {
		innerScope = { names: new Map(), isFunction: false, parent: scope };
	}
	else if (typescript.isParameter(node)) {
		addBindingNames(node.name, scope, uses);
	}
	else if (typescript.isVariableDeclaration(node)) {
		const isBlockScoped = !typescript.isVariableDeclarationList(node.parent)
			|| !!(node.parent.flags & typescript.NodeFlags.BlockScoped);
		addBindingNames(node.name, isBlockScoped
			? scope
			: getFunctionScope(scope), uses);
	}
	typescript.forEachChild(node, child => collectNames(child, innerScope, uses));
}

function getFunctionScope(scope: Scope): Scope {
	return scope.isFunction || !scope.parent
		? scope
		: getFunctionScope(scope.parent);
}

function addBindingNames(name: typescript.BindingName, scope: Scope, uses: NameUse[]): void {
	if (typescript.isIdentifier(name)) {
		addName(name, scope, uses);
		return;
	}
	name.elements.forEach(element => {
		if (typescript.isBindingElement(element)) {
			addBindingNames(element.name, scope, uses);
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
