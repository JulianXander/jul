import typescript from 'typescript';

import { parseJs, resolveNames } from './emitted-js-check.js';

/**
 * Vergleicht zwei Fassungen des erzeugten JS am Syntaxbaum. Genutzt von compare-emitted.ts.
 *
 * Gleich sind sie auch, wenn sie sich nur in Leerraum, Strichpunkten, Kommentaren, überflüssigen Klammern, den Namen von
 * Hilfsvariablen oder Sprungmarken unterscheiden. Eine Hilfsvariable beginnt mit _ und ist im JS selbst definiert, so
 * heißt kein JUL-Name. Jede Bindung der einen Fassung muss genau einer der anderen entsprechen: Verdeckt ein Name in
 * nur einer Fassung einen anderen, ist das ein Unterschied.
 */

const { SyntaxKind } = typescript;

export interface JsDifference {
	/** 0-basierte Zeile der ersten Abweichung */
	oldLine: number;
	newLine: number;
	reason: string;
}

interface Side {
	sourceFile: typescript.SourceFile;
	/** Fehlt ein Bezeichner, ist er keine Bindung, sondern Feldname oder Sprungmarke. */
	definitions: Map<typescript.Identifier, { definition: typescript.Node | undefined; }>;
	/** Die Sprungmarken um die aktuelle Stelle */
	labels: string[];
	/** Zu jeder Definition die der anderen Fassung */
	partners: Map<typescript.Node, typescript.Node>;
}

/** undefined: gleich bis auf die Unterschiede, die nicht zählen */
export function getJsDifference(oldJs: string, newJs: string): JsDifference | undefined {
	const oldSide = createSide(oldJs);
	const newSide = createSide(newJs);
	return compareNodes(oldSide.sourceFile, newSide.sourceFile, oldSide, newSide);
}

/** Der Grund mit den Zeilen um die Abweichung in beiden Fassungen */
export function describeJsDifference(oldJs: string, newJs: string, { reason, oldLine, newLine }: JsDifference): string {
	return [
		`  ${reason}`,
		...getContext(oldJs, oldLine).map(line => `  - ${line}`),
		...getContext(newJs, newLine).map(line => `  + ${line}`),
	].join('\n');
}

/** Die Zeile mit zweien davor und danach */
function getContext(js: string, line: number): string[] {
	return js.split('\n').slice(Math.max(0, line - 2), line + 3).map(text => text.slice(0, 160));
}

function createSide(js: string): Side {
	const sourceFile = parseJs(js);
	return {
		sourceFile: sourceFile,
		definitions: new Map(resolveNames(sourceFile).map(({ identifier, definition }) => [identifier, { definition: definition }])),
		labels: [],
		partners: new Map(),
	};
}

function compareNodes(rawOldNode: typescript.Node, rawNewNode: typescript.Node, oldSide: Side, newSide: Side): JsDifference | undefined {
	const oldNode = skipParentheses(rawOldNode);
	const newNode = skipParentheses(rawNewNode);
	const createDifference = (reason: string): JsDifference => ({
		oldLine: getLine(oldNode, oldSide),
		newLine: getLine(newNode, newSide),
		reason: reason,
	});
	if (oldNode.kind !== newNode.kind) {
		return createDifference(`${SyntaxKind[oldNode.kind]} statt jetzt ${SyntaxKind[newNode.kind]}`);
	}
	if (typescript.isIdentifier(oldNode) && typescript.isIdentifier(newNode)) {
		return isSameName(oldNode, newNode, oldSide, newSide)
			? undefined
			: createDifference(`Name ${oldNode.text}, jetzt ${newNode.text}`);
	}
	const oldShape = getShape(oldNode);
	const newShape = getShape(newNode);
	if (oldShape !== newShape) {
		return createDifference(`${oldShape}, jetzt ${newShape}`);
	}
	const isLabeled = typescript.isLabeledStatement(oldNode) && typescript.isLabeledStatement(newNode);
	if (isLabeled) {
		oldSide.labels.push(oldNode.label.text);
		newSide.labels.push(newNode.label.text);
	}
	const oldChildren = getChildren(oldNode);
	const newChildren = getChildren(newNode);
	for (let index = 0; index < Math.min(oldChildren.length, newChildren.length); index++) {
		const difference = compareNodes(oldChildren[index]!, newChildren[index]!, oldSide, newSide);
		if (difference) {
			return difference;
		}
	}
	if (isLabeled) {
		oldSide.labels.pop();
		newSide.labels.pop();
	}
	return oldChildren.length === newChildren.length
		? undefined
		: createDifference(`${SyntaxKind[oldNode.kind]} mit ${oldChildren.length} Teilen, jetzt ${newChildren.length}`);
}

function skipParentheses(node: typescript.Node): typescript.Node {
	return typescript.isParenthesizedExpression(node)
		? skipParentheses(node.expression)
		: node;
}

function getLine(node: typescript.Node, side: Side): number {
	return side.sourceFile.getLineAndCharacterOfPosition(node.getStart(side.sourceFile)).line;
}

function getChildren(node: typescript.Node): typescript.Node[] {
	const children: typescript.Node[] = [];
	typescript.forEachChild(node, child => {
		// Ein überzähliger Strichpunkt
		if (!typescript.isEmptyStatement(child)) {
			children.push(child);
		}
	});
	return children;
}

/** Was am Knoten selbst steht und unter seinen Kindern nicht vorkommt */
function getShape(node: typescript.Node): string {
	if (typescript.isPrefixUnaryExpression(node) || typescript.isPostfixUnaryExpression(node)) {
		return SyntaxKind[node.operator];
	}
	if (typescript.isVariableDeclarationList(node)) {
		return node.flags & typescript.NodeFlags.Const
			? 'const'
			: node.flags & typescript.NodeFlags.Let
				? 'let'
				: 'var';
	}
	if (typescript.isForStatement(node)) {
		return `for (${node.initializer ? '…' : ''};${node.condition ? '…' : ''};${node.incrementor ? '…' : ''})`;
	}
	if (typescript.isTemplateExpression(node)) {
		return 'Template';
	}
	// Ein Blatt außer dem Bezeichner: Literale, Teile eines Templates, Operatoren, this
	return typescript.isToken(node) || typescript.isLiteralExpression(node)
		? node.getText()
		: SyntaxKind[node.kind];
}

function isSameName(oldName: typescript.Identifier, newName: typescript.Identifier, oldSide: Side, newSide: Side): boolean {
	const oldBinding = oldSide.definitions.get(oldName);
	const newBinding = newSide.definitions.get(newName);
	if (!oldBinding || !newBinding) {
		return !oldBinding && !newBinding
			&& (isLabel(oldName) && isLabel(newName)
				? oldSide.labels.lastIndexOf(oldName.text) === newSide.labels.lastIndexOf(newName.text)
				: oldName.text === newName.text);
	}
	const isRenamed = oldName.text !== newName.text;
	const oldDefinition = oldBinding.definition;
	const newDefinition = newBinding.definition;
	if (!oldDefinition || !newDefinition) {
		return !oldDefinition && !newDefinition && !isRenamed;
	}
	// In { name } ist der Name auch der Schlüssel.
	const isKey = typescript.isShorthandPropertyAssignment(oldName.parent);
	if (isRenamed && (isKey || !oldName.text.startsWith('_') || !newName.text.startsWith('_'))) {
		return false;
	}
	if (!oldSide.partners.has(oldDefinition) && !newSide.partners.has(newDefinition)) {
		oldSide.partners.set(oldDefinition, newDefinition);
		newSide.partners.set(newDefinition, oldDefinition);
		return true;
	}
	return oldSide.partners.get(oldDefinition) === newDefinition;
}

function isLabel(identifier: typescript.Identifier): boolean {
	return typescript.isLabeledStatement(identifier.parent)
		|| typescript.isBreakOrContinueStatement(identifier.parent);
}
