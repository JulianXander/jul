import { CheckResult, getFileCheckResult, getTypeInfo } from '../../src/checker/check-result.js';
import { asParametersType, resolveAlias } from '../../src/checker/type-algebra.js';
import {
	forEachChild,
	ParsedFile,
	ParseExpression,
	ParseFunctionCall,
	PositionedExpression,
} from '../../src/syntax-tree.js';

/**
 * Formt ein geprüftes Programm gleichwertig um, je Variante an einer Stelle. Nimmt der Checker das Programm an, muss
 * er auch jede Variante annehmen, und sie liefert dasselbe. So fallen falsche Fehler auf: Ein abgelehntes Programm
 * allein sagt nicht, ob die Meldung stimmt.
 */

export interface ProgramVariant {
	kind: 'receiver' | 'noReceiver' | 'names' | 'someNames' | 'variable' | 'order';
	code: string;
}

/** Der Name der Zwischenvariablen, kein erzeugtes Programm verwendet ihn. */
const variableName = 'extracted';

/** Ausdrücke, hinter denen ohne Klammern ein `.` stehen darf */
const receiverTypes: ReadonlySet<PositionedExpression['type']> = new Set(['reference', 'access', 'functionCall', 'list', 'dictionary', 'text']);

export function createVariants(parsed: ParsedFile, code: string): ProgramVariant[] {
	const checkResult = getFileCheckResult(parsed);
	const expressions = parsed.syntax.expressions ?? [];
	const lineStarts = [0];
	for (let index = 0; index < code.length; index++) {
		if (code[index] === '\n') {
			lineStarts.push(index + 1);
		}
	}
	const getStart = (node: PositionedExpression) => lineStarts[node.startRowIndex]! + node.startColumnIndex;
	const getEnd = (node: PositionedExpression) => lineStarts[node.endRowIndex]! + node.endColumnIndex;
	const getText = (node: PositionedExpression) => code.slice(getStart(node), getEnd(node));
	const replace = (node: PositionedExpression, replacement: string) =>
		code.slice(0, getStart(node)) + replacement + code.slice(getEnd(node));
	const variants: ProgramVariant[] = [];

	const visitCall = (call: ParseFunctionCall): void => {
		const { prefixArgument, functionExpression, arguments: args } = call;
		if (functionExpression?.type !== 'reference'
			|| !args) {
			return;
		}
		const { values } = args;
		const functionName = functionExpression.name.name;
		const texts = values.map(getText);
		if (prefixArgument) {
			variants.push({
				kind: 'noReceiver',
				code: replace(call, `${functionName}(${[getText(prefixArgument), ...texts].join(' ')})`),
			});
		}
		else if (values.length && receiverTypes.has(values[0]!.type)) {
			variants.push({
				kind: 'receiver',
				code: replace(call, `${texts[0]!}.${functionName}(${texts.slice(1).join(' ')})`),
			});
		}
		if ((functionName === 'Or' || functionName === 'And')
			&& values.length > 1) {
			variants.push({ kind: 'order', code: replace(args, `(${texts.toReversed().join(' ')})`) });
		}
		const names = getParameterNames(checkResult, functionExpression)?.slice(prefixArgument ? 1 : 0);
		if (names
			&& values.length
			&& values.length <= names.length
			&& values.every(value => value.type !== 'spread' && value.type !== 'namedArgument')) {
			variants.push({
				kind: 'names',
				code: replace(args, `(${texts.map((text, index) => `${names[index]!} = ${text}`).join(' ')})`),
			});
			if (values.length > 1) {
				variants.push({
					kind: 'someNames',
					code: replace(args, `(${texts.map((text, index) => index % 2 ? text : `${names[index]!} = ${text}`).join(' ')})`),
				});
			}
		}
	};
	const visit = (node: PositionedExpression): undefined => {
		if (node.type === 'functionCall') {
			visitCall(node);
		}
		forEachChild(node, visit);
	};
	expressions.forEach(visit);

	/** Teilausdrücke, die genau einmal und immer ausgewertet werden, vor der Zeile berechnet */
	const visitStatement = (statement: ParseExpression): void => {
		const statementStart = lineStarts[statement.startRowIndex]! + statement.startColumnIndex;
		const visitPart = (node: PositionedExpression): undefined => {
			// Ein Rumpf läuft später, eine Verzweigung verengt über ihre Bedingung.
			if (node.type === 'functionLiteral' || node.type === 'branching') {
				return;
			}
			if (node.type === 'functionCall' && node !== statement) {
				const indentation = code.slice(lineStarts[statement.startRowIndex], statementStart);
				variants.push({
					kind: 'variable',
					code: `${code.slice(0, statementStart)}${variableName} = ${getText(node)}\n${indentation}${code.slice(statementStart, getStart(node))}${variableName}${code.slice(getEnd(node))}`,
				});
			}
			forEachChild(node, visitPart);
		};
		if (statement.type === 'branching') {
			// Die Zeilen hinter einer Verzweigung ohne Rest hängen als letzter Zweig an ihr.
			const last = statement.branches.at(-1);
			if (last?.type === 'functionLiteral' && last.isRestOfBlock) {
				last.body.forEach(visitStatement);
			}
			return;
		}
		visitPart(statement);
	};
	const mainFunction = expressions.at(-1);
	if (mainFunction?.type === 'definition'
		&& mainFunction.value?.type === 'functionLiteral'
		// Ein Rumpf in der Kopfzeile hat keinen Platz für eine weitere Definition.
		&& mainFunction.value.body.every(statement => statement.startRowIndex > mainFunction.startRowIndex)) {
		mainFunction.value.body.forEach(visitStatement);
	}
	return variants;
}

function getParameterNames(checkResult: CheckResult, functionExpression: PositionedExpression): string[] | undefined {
	const type = getTypeInfo(checkResult, functionExpression)?.type;
	const functionType = type && resolveAlias(type);
	return functionType?.julType === 'function'
		? asParametersType(functionType.ParamsType)?.singleNames.map(parameter => parameter.name)
		: undefined;
}
