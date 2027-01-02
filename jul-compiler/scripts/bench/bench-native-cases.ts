import { basename, resolve } from 'path';

import type { ParsedDocuments } from '../../src/checker/checker.js';
import { getOwnPlatform } from '../../src/cli/native-build.js';
import { errorInfos } from '../../src/compiler-errors.js';
import { createNativeProgram, type NativeProgramResult } from '../../src/emitter/c/native-program.js';
import { createFileSystemHost } from '../../src/project/node-host.js';
import { loadFile } from '../../src/project/project-loader.js';
import { BenchCase, getCaseLabel } from './bench-runtime-cases.js';

/**
 * Die Fälle von bench-runtime als natives Programm, getrennt von der Messung in bench-native-runtime.ts: So prüft
 * src/runtime/bench-fixtures.test.ts ohne Zig, ob sich jeder Fall noch übersetzen lässt.
 */

// Die Datei gibt es nicht, ihr Ort bestimmt nur, wohin die Importe zeigen.
const entryFilePath = resolve(import.meta.dirname, 'bench-native', 'main.jul');

/** Ein Programm, das measure für jeden Fall aufruft */
export function createNativeBenchProgram(cases: readonly BenchCase[]): NativeProgramResult {
	const documents: ParsedDocuments = {};
	loadFile(entryFilePath, documents, createFileSystemHost({ platforms: [getOwnPlatform()] }), createEntryCode(cases));
	const errors = Object.values(documents).flatMap(({ filePath, syntax, checked }) => (checked ?? syntax).errors
		.filter(({ code }) => errorInfos[code].severity === 'error')
		.map(({ message, startRowIndex }) => `${basename(filePath)}:${startRowIndex + 1} ${message}`));
	if (errors.length) {
		throw new Error(errors.join('\n'));
	}
	return createNativeProgram(entryFilePath, documents, undefined, filePath => resolve(filePath));
}

function createEntryCode(cases: readonly BenchCase[]): string {
	const imports = new Set(cases.map(({ file, functionName }) =>
		`(${functionName}) = import(§../bench-runtime/${file}§)`));
	return [
		'(measure) = import(§./measure.jul§)',
		...imports,
		...cases.map(benchCase => {
			const { functionName, inputs, expected, calls, resultField } = benchCase;
			return `measure(§${getCaseLabel(benchCase)}§ ${functionName} ${valueToCode(inputs)} ${valueToCode(expected)} ${calls} ${valueToCode(resultField)})`;
		}),
		'',
	].join('\n');
}

/** Ein Wert in Laufzeitdarstellung als JUL-Code. Ein Feld mit undefined fehlt in JUL. */
function valueToCode(value: unknown): string {
	switch (typeof value) {
		case 'undefined':
			return '[]';
		case 'string':
			return `§${value}§`;
		case 'number':
			return Number.isInteger(value)
				? String(value)
				: `${value}f`;
		case 'bigint':
		case 'boolean':
			return String(value);
		case 'object':
			if (value instanceof Error) {
				return `error(§${value.message}§)`;
			}
			if (Array.isArray(value)) {
				return `[${value.map(valueToCode).join(' ')}]`;
			}
			return `[${Object.entries(value ?? {})
				.filter(([, field]) => field !== undefined)
				.map(([name, field]) => `${name} = ${valueToCode(field)}`)
				.join(' ')}]`;
		default:
			throw new Error(`no JUL code for a ${typeof value}`);
	}
}
