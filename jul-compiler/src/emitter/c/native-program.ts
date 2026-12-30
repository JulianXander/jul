import { getFileCheckResult } from '../../checker/check-result.js';
import type { ParsedDocuments } from '../../checker/checker.js';
import { type CompilerError, ErrorCode } from '../../compiler-errors.js';
import { insertConversions } from '../../lowering/insert-conversions.js';
import type { ConvertedIrModule, IrPosition, IrStatement } from '../../lowering/ir.js';
import { lowerModule } from '../../lowering/lower.js';
import { join } from '../../path-util.js';
import { Extension } from '../../util.js';
import { addTopLevelStatement, Block, functionToC, Program } from './ir-to-c.js';
import { AlreadyReportedError, UnsupportedError } from './unsupported.js';

/**
 * Ein ganzes JUL-Projekt als eine C-Datei. Sie bindet runtime.c ein, die neben ihr liegen muss. Nur für Projekte ohne Fehler:
 * Anders als in JS wird aus einem falschen Typ in C ein falscher Speicherzugriff.
 */

export interface NativeProgramError extends CompilerError {
	filePath: string;
}

export type NativeProgramResult =
	| { type: 'program'; c: string; }
	| { type: 'errors'; errors: NativeProgramError[]; };

/** getAssertSource: der Quelltext einer Datei, wenn assert geprüft wird. Ohne fällt assert weg. */
export function createNativeProgram(
	entryFilePath: string,
	documents: ParsedDocuments,
	getAssertSource?: (filePath: string) => string,
): NativeProgramResult {
	const program = new Program();
	const errors: NativeProgramError[] = [];
	const modules = new Map<string, ConvertedIrModule>();
	const main = new Block();
	/** Etwas fehlt im Programm, weil es auf einem gemeldeten Fehler beruht. */
	let isIncomplete = false;
	/** Meldet, was sich nicht übersetzen lässt, und macht weiter: So stehen alle Stellen in einem Durchgang da. */
	const tryTranslate = (filePath: string, position: IrPosition, translate: () => void): boolean => {
		try {
			translate();
			return true;
		}
		catch (error) {
			if (error instanceof UnsupportedError) {
				errors.push(createError(filePath, position, error.message));
			}
			else if (error instanceof AlreadyReportedError) {
				isIncomplete = true;
			}
			else {
				throw error;
			}
			return false;
		}
	};
	const addModule = (filePath: string): void => {
		const parsed = documents[filePath];
		if (modules.has(filePath) || parsed?.extension !== Extension.jul) {
			return;
		}
		parsed.dependencies?.forEach(dependency => addModule(dependency.fullPath));
		const module = insertConversions(lowerModule(getFileCheckResult(parsed), parsed.checked?.expressions ?? [], { assertSource: getAssertSource?.(filePath) }));
		modules.set(filePath, module);
		module.statements.forEach(statement => {
			if (addDefinitionWithoutCode(statement, filePath, parsed.sourceFolder, modules, program)) {
				return;
			}
			const block = new Block();
			if (tryTranslate(filePath, statement.position, () => addTopLevelStatement(statement, program, block))) {
				block.lines.forEach(line => main.add(line));
			}
			else if (statement.kind === 'define') {
				program.failedVariables.add(statement.variable);
			}
		});
		const { value } = module;
		if (value) {
			tryTranslate(filePath, value.position, () => addTopLevelStatement({ kind: 'evaluate', position: value.position, value: value.expression }, program, main));
		}
	};
	addModule(entryFilePath);

	const functions: Block[] = [];
	for (const pending of program.pendingFunctions) {
		// Wächst dabei: Ein Rumpf ruft weitere Funktionen auf.
		const { filePath, function: { body } } = pending.source;
		tryTranslate(filePath, body[0]?.position ?? { startRowIndex: 0, startColumnIndex: 0 }, () => {
			functions.push(functionToC(pending, program));
		});
	}
	if (errors.length) {
		return { type: 'errors', errors: errors };
	}
	if (isIncomplete) {
		throw new Error('a part of the program is missing without an error');
	}
	const mainFunction = new Block();
	main.add('#ifdef JUL_CHECK_LEAKS');
	program.countedGlobals.forEach(line => main.add(line));
	main.add('jul_check_leaks();');
	main.add('#endif');
	main.add('return jul_end();');
	main.lines.unshift('jul_start();');
	mainFunction.addBlock('int main(void) ', main);
	return {
		type: 'program',
		c: [
			'#include "runtime.c"',
			...[...program.literals].map(([text, name]) => textLiteralToC(name, text)),
			...[...program.largeIntegers].map(([value, name]) => largeIntegerLiteralToC(name, value)),
			...[...program.fractions.values()].map(({ name, partsC }) => `JUL_FRACTION_LITERAL(${name}, ${partsC});`),
			...[...program.shapes.values()].map(({ name, keys }) =>
				`JUL_SHAPE_LITERAL(${name}, ${keys.length}, ${keys.map(key => program.getTextC(key)).join(', ')});`),
			...program.globals,
			...program.prototypes,
			...[...program.functionBlocks, ...functions].flatMap(block => block.lines),
			...mainFunction.lines,
			'',
		].join('\n'),
	};
}

/**
 * Eine Funktion oder ein Import auf oberster Ebene: Dort läuft nichts, der Name genügt. Der Import einer Definition ist in C
 * dieselbe Variable.
 */
function addDefinitionWithoutCode(
	statement: IrStatement,
	filePath: string,
	sourceFolder: string,
	modules: ReadonlyMap<string, ConvertedIrModule>,
	program: Program,
): boolean {
	if (statement.kind !== 'define') {
		return false;
	}
	const { variable, value } = statement;
	if (value.kind === 'function') {
		program.topLevelFunctions.set(variable, { function: value.function, type: value.type, filePath: filePath });
		return true;
	}
	if (value.kind !== 'import') {
		return false;
	}
	const imported = value.exportName === undefined
		? undefined
		: modules.get(join(sourceFolder, value.path))?.exports.find(({ name }) => name === value.exportName);
	if (!imported) {
		return false;
	}
	const importedFunction = program.topLevelFunctions.get(program.getDefinition(imported));
	const importedVariable = program.variables.get(imported);
	if (importedFunction) {
		program.aliases.set(variable, imported);
	}
	else if (importedVariable) {
		program.variables.set(variable, importedVariable);
	}
	else if (program.types.has(imported)) {
		program.types.add(variable);
	}
	else {
		program.failedVariables.add(variable);
	}
	return true;
}

function createError(filePath: string, { startRowIndex, startColumnIndex }: IrPosition, message: string): NativeProgramError {
	return {
		filePath: filePath,
		code: ErrorCode.unsupportedOnNative,
		message: `${message.charAt(0).toUpperCase()}${message.slice(1)}.`,
		startRowIndex: startRowIndex,
		startColumnIndex: startColumnIndex,
		endRowIndex: startRowIndex,
		endColumnIndex: startColumnIndex + 1,
	};
}

/** Ein großer Integer, der schon beim Start da ist, zur Basis 2^32 */
function largeIntegerLiteralToC(name: string, value: bigint): string {
	const digits: string[] = [];
	for (let rest = value < 0n ? -value : value; rest > 0n; rest >>= 32n) {
		digits.push(`UINT32_C(${BigInt.asUintN(32, rest)})`);
	}
	return `JUL_LARGE_INTEGER_LITERAL(${name}, ${value < 0n}, ${digits.length}, ${digits.join(', ')});`;
}

/** Ein Text, der schon beim Start da ist. Alles außer einfachen Zeichen steht als Oktalzahl, die liest C immer dreistellig. */
function textLiteralToC(name: string, text: string): string {
	const bytes = new TextEncoder().encode(text);
	const escaped = Array.from(bytes, byte => {
		const character = String.fromCharCode(byte);
		return /[A-Za-z0-9 _.,:;!()=+-]/.test(character)
			? character
			: `\\${byte.toString(8).padStart(3, '0')}`;
	}).join('');
	return `JUL_TEXT_LITERAL(${name}, ${bytes.length}, "${escaped}");`;
}
