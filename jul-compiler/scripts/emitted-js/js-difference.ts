import typescript from 'typescript';

import { parseJs, type ResolvedName, resolveNames } from './emitted-js-check.js';

/**
 * Vergleicht zwei Fassungen des erzeugten JS am Syntaxbaum. Genutzt von compare-emitted.ts.
 *
 * Gleich sind sie auch, wenn sie sich nur in Leerraum, Strichpunkten, Kommentaren, überflüssigen Klammern, den Namen von
 * Hilfsvariablen oder Sprungmarken unterscheiden. Eine Hilfsvariable beginnt mit _ und ist im JS selbst definiert, so
 * heißt kein JUL-Name. Jede Bindung der einen Fassung muss genau einer der anderen entsprechen: Verdeckt ein Name in
 * nur einer Fassung einen anderen, ist das ein Unterschied.
 *
 * Eine Hilfskonstante, die nur einmal vorkommt, zählt wie ihr Wert an dieser Stelle. Ob ein Wert davor oder erst dort
 * ausgewertet wird, sieht der Vergleich also nicht, die Reihenfolge prüfen Tests, die das JS ausführen
 * (hoisting.test.ts).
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
	/** Hilfskonstanten, die nur einmal vorkommen, mit ihrem Wert */
	inlined: Map<typescript.Node, typescript.Expression>;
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
	const names = resolveNames(sourceFile);
	return {
		sourceFile: sourceFile,
		definitions: new Map(names.map(({ identifier, definition }) => [identifier, { definition: definition }])),
		inlined: getInlinedConstants(names),
		labels: [],
		partners: new Map(),
	};
}

function getInlinedConstants(names: readonly ResolvedName[]): Map<typescript.Node, typescript.Expression> {
	const useCounts = new Map<typescript.Node, number>();
	for (const { definition, isDefinition } of names) {
		if (definition && !isDefinition) {
			useCounts.set(definition, (useCounts.get(definition) ?? 0) + 1);
		}
	}
	return new Map([...useCounts].flatMap(([definition, count]): [typescript.Node, typescript.Expression][] => {
		const { parent } = definition;
		return count === 1
			&& typescript.isIdentifier(definition)
			&& definition.text.startsWith('_')
			&& typescript.isVariableDeclaration(parent)
			&& parent.initializer
			&& parent.parent.flags & typescript.NodeFlags.Const
			? [[definition, parent.initializer]]
			: [];
	}));
}

function compareNodes(rawOldNode: typescript.Node, rawNewNode: typescript.Node, oldSide: Side, newSide: Side): JsDifference | undefined {
	const oldNode = skipTransparent(rawOldNode, oldSide);
	const newNode = skipTransparent(rawNewNode, newSide);
	const createDifference = (reason: string): JsDifference => ({
		oldLine: getLine(oldNode, oldSide),
		newLine: getLine(newNode, newSide),
		reason: reason,
	});
	const oldEquality = getEquality(oldNode);
	const newEquality = getEquality(newNode);
	if (oldEquality && newEquality) {
		return oldEquality.negated === newEquality.negated
			&& (oldEquality.right !== undefined || newEquality.right === undefined || isUndefined(newEquality.right))
			&& (newEquality.right !== undefined || oldEquality.right === undefined || isUndefined(oldEquality.right))
			? compareNodes(oldEquality.left, newEquality.left, oldSide, newSide)
				?? (oldEquality.right && newEquality.right && compareNodes(oldEquality.right, newEquality.right, oldSide, newSide))
			: createDifference('anderer Vergleich');
	}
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
	const oldChildren = getChildren(oldNode, oldSide);
	const newChildren = getChildren(newNode, newSide);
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

/** Ohne Klammern, und für eine Hilfskonstante, die nur einmal vorkommt, ihr Wert */
function skipTransparent(node: typescript.Node, side: Side): typescript.Node {
	const inner = skipParentheses(node);
	const definition = typescript.isIdentifier(inner) && side.definitions.get(inner)?.definition;
	const value = definition && side.inlined.get(definition);
	return value
		? skipTransparent(value, side)
		: inner;
}

interface Equality {
	left: typescript.Node;
	/** undefined: `!_x` für eine Hilfsvariable. Sie hält eine Liste oder Empty, das ist also ein Vergleich mit undefined. */
	right: typescript.Node | undefined;
	negated: boolean;
}

/** `a === b`, `a !== b` und die Verneinung davon */
function getEquality(node: typescript.Node): Equality | undefined {
	if (typescript.isBinaryExpression(node)) {
		const { kind } = node.operatorToken;
		return kind === SyntaxKind.EqualsEqualsEqualsToken || kind === SyntaxKind.ExclamationEqualsEqualsToken
			? { left: node.left, right: node.right, negated: kind === SyntaxKind.ExclamationEqualsEqualsToken }
			: undefined;
	}
	if (!typescript.isPrefixUnaryExpression(node)
		|| node.operator !== SyntaxKind.ExclamationToken) {
		return undefined;
	}
	const operand = skipParentheses(node.operand);
	if (typescript.isIdentifier(operand) && operand.text.startsWith('_')) {
		return { left: operand, right: undefined, negated: false };
	}
	const equality = getEquality(operand);
	return equality && { ...equality, negated: !equality.negated };
}

function isUndefined(node: typescript.Node): boolean {
	return typescript.isIdentifier(node) && node.text === 'undefined';
}

function getLine(node: typescript.Node, side: Side): number {
	return side.sourceFile.getLineAndCharacterOfPosition(node.getStart(side.sourceFile)).line;
}

function getChildren(node: typescript.Node, { inlined }: Side): typescript.Node[] {
	const children: typescript.Node[] = [];
	typescript.forEachChild(node, child => {
		// Ein überzähliger Strichpunkt
		if (!typescript.isEmptyStatement(child)
			&& !(typescript.isVariableStatement(child) && child.declarationList.declarations.every(({ name }) => inlined.has(name)))) {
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
