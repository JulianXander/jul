import { getFileCheckResult } from '../../checker/check-result.js';
import type { ParsedDocuments } from '../../checker/checker.js';
import { type CompilerError, ErrorCode } from '../../compiler-errors.js';
import { insertConversions } from '../../lowering/insert-conversions.js';
import type { IrExpression, IrPosition, IrStatement, IrVariable } from '../../lowering/ir.js';
import { lowerModule } from '../../lowering/lower.js';
import { _Fraction, type JsonValue } from '../../runtime/runtime.js';
import type { ParsedFile } from '../../syntax-tree.js';
import { changeExtension, Extension } from '../../util.js';
import { dataToC } from './data-to-c.js';
import { addTopLevelStatement, Block, functionToC, Program } from './ir-to-c.js';
import { AlreadyReportedError, UnsupportedError } from './unsupported.js';
import { convertTo, getRepresentation } from './value-representation.js';

/**
 * Ein ganzes JUL-Projekt als eine C-Datei. Sie bindet runtime.c ein, die neben ihr liegen muss. Nur für Projekte ohne Fehler:
 * Anders als in JS wird aus einem falschen Typ in C ein falscher Speicherzugriff.
 */

export interface NativeProgramError extends CompilerError {
	filePath: string;
}

export type NativeProgramResult =
	/** foreignFilePaths: die .c-Dateien des Projekts, die c einbindet */
	| { type: 'program'; c: string; foreignFilePaths: string[]; }
	| { type: 'errors'; errors: NativeProgramError[]; };

/** Was andere Dateien importieren können */
type ImportableFile =
	| { readonly kind: 'data'; readonly value: JsonValue; }
	/** Eine .jul-Datei mit einem Wert */
	| { readonly kind: 'value'; readonly variable: IrVariable; }
	| { readonly kind: 'definitions'; readonly definitions: readonly IrVariable[]; };

/**
 * getAssertSource: der Quelltext einer Datei, wenn assert geprüft wird. Ohne fällt assert weg.
 * getIncludePath: wie der C-Compiler eine .c-Datei des Projekts findet. Er sucht ab dem Ordner des erzeugten C.
 */
export function createNativeProgram(
	entryFilePath: string,
	documents: ParsedDocuments,
	getAssertSource?: (filePath: string) => string,
	getIncludePath: (filePath: string) => string = filePath => filePath,
): NativeProgramResult {
	const program = new Program();
	const errors: NativeProgramError[] = [];
	const files = new Map<string, ImportableFile>();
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
		if (!parsed || files.has(filePath)) {
			return;
		}
		if (parsed.data) {
			files.set(filePath, { kind: 'data', value: parsed.data.value });
			return;
		}
		if (parsed.extension !== Extension.jul) {
			return;
		}
		parsed.dependencies?.forEach(dependency => addModule(dependency.fullPath));
		const module = insertConversions(lowerModule(getFileCheckResult(parsed), parsed.checked?.expressions ?? [], { assertSource: getAssertSource?.(filePath) }));
		const addStatement = (statement: IrStatement): void => {
			const block = new Block();
			if (tryTranslate(filePath, statement.position, () => {
				const remaining = resolveDefinition(statement, parsed, files, program);
				if (remaining) {
					addTopLevelStatement(remaining, program, block);
				}
			})) {
				block.lines.forEach(line => main.add(line));
			}
			else if (statement.kind === 'define') {
				program.failedVariables.add(statement.variable);
			}
		};
		module.statements.forEach(addStatement);
		const { value, exports } = module;
		if (!value) {
			files.set(filePath, { kind: 'definitions', definitions: exports });
		}
		else if (filePath === entryFilePath) {
			addStatement({ kind: 'evaluate', position: value.position, value: value.expression });
		}
		else {
			const variable: IrVariable = { name: 'value', isGenerated: true, type: value.expression.type };
			addStatement({ kind: 'define', position: value.position, variable: variable, value: value.expression });
			files.set(filePath, { kind: 'value', variable: variable });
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
	main.add('jul_run_events();');
	main.add('#ifdef JUL_CHECK_LEAKS');
	program.countedGlobals.forEach(line => main.add(line));
	main.add('jul_check_leaks();');
	main.add('#endif');
	main.add('return jul_end();');
	main.lines.unshift('jul_start(argumentCount, arguments);');
	mainFunction.addBlock('int main(int argumentCount, char **arguments) ', main);
	return {
		type: 'program',
		foreignFilePaths: [...program.foreignFiles.keys()],
		c: [
			'#include "runtime.c"',
			...[...program.foreignFiles].flatMap(([filePath, prototypes]) => [...prototypes, `#include "${getIncludePath(filePath).replaceAll('\\', '/')}"`]),
			...[...program.literals].map(([text, name]) => textLiteralToC(name, text)),
			...[...program.largeIntegers].map(([value, name]) => largeIntegerLiteralToC(name, value)),
			...[...program.fractions.values()].map(({ name, partsC }) => `JUL_FRACTION_LITERAL(${name}, ${partsC});`),
			...[...program.shapes.values()].map(({ name, keys }) =>
				`JUL_SHAPE_LITERAL(${name}, ${keys.length}, ${keys.map(key => program.getTextC(key)).join(', ')});`),
			...program.data,
			...program.globals,
			...program.prototypes,
			...[...program.functionBlocks, ...functions].flatMap(block => block.lines),
			...mainFunction.lines,
			'',
		].join('\n'),
	};
}

/**
 * Eine Funktion oder ein Import auf oberster Ebene: Dort läuft meist nichts, der Name genügt. Liefert, was trotzdem Code braucht,
 * in dieser Anweisung steht kein Import mehr.
 */
function resolveDefinition(
	statement: IrStatement,
	{ filePath, importedFilePaths }: ParsedFile,
	files: ReadonlyMap<string, ImportableFile>,
	program: Program,
): IrStatement | undefined {
	if (statement.kind === 'evaluate') {
		return statement.value.kind === 'import'
			? undefined
			: statement;
	}
	if (statement.kind !== 'define') {
		return statement;
	}
	const { variable, value } = statement;
	if (value.kind === 'function') {
		program.topLevelFunctions.set(variable, { function: value.function, type: value.type, filePath: filePath });
		return undefined;
	}
	if (value.kind === 'native') {
		program.addForeignFunction(variable, value.type, changeExtension(filePath, '.c'));
		return undefined;
	}
	if (value.kind !== 'import') {
		return statement;
	}
	const importedFilePath = importedFilePaths?.get(value.path);
	const file = importedFilePath === undefined
		? undefined
		: files.get(importedFilePath);
	if (!file) {
		throw new UnsupportedError(`the import of ${value.path}`);
	}
	const { exportName } = value;
	switch (file.kind) {
		case 'data': {
			const value = exportName === undefined
				? file.value
				: getField(file.value, exportName);
			program.variables.set(variable, convertTo(dataToC(value, program), getRepresentation(variable.type)));
			return undefined;
		}
		case 'value':
			if (exportName !== undefined) {
				const source: IrExpression = { kind: 'variable', type: file.variable.type, variable: file.variable };
				return { ...statement, value: { kind: 'field', type: value.type, source: source, key: exportName } };
			}
			addAlias(variable, file.variable, program);
			return undefined;
		case 'definitions': {
			if (exportName === undefined) {
				program.importedFiles.set(variable, file.definitions);
				return undefined;
			}
			const definition = file.definitions.find(({ name }) => name === exportName);
			if (!definition) {
				throw new Error(`the definition ${exportName} is missing`);
			}
			addAlias(variable, definition, program);
			return undefined;
		}
	}
}

/** Ein fehlendes Feld ist Empty. */
function getField(value: JsonValue, key: string): JsonValue {
	return typeof value === 'object' && !Array.isArray(value) && !(value instanceof _Fraction) && Object.hasOwn(value, key)
		? value[key]
		: undefined;
}

/** Der Import einer Definition ist in C dieselbe Variable. */
function addAlias(variable: IrVariable, original: IrVariable, program: Program): void {
	const originalValue = program.variables.get(original);
	const originalFile = program.importedFiles.get(original);
	if (program.isFunction(original)) {
		program.aliases.set(variable, original);
	}
	else if (originalValue) {
		program.variables.set(variable, originalValue);
	}
	else if (originalFile) {
		program.importedFiles.set(variable, originalFile);
	}
	else if (program.types.has(original)) {
		program.types.add(variable);
	}
	else {
		program.failedVariables.add(variable);
	}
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
