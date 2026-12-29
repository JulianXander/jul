import { expect } from 'chai';

import { getFileCheckResult, getTypeInfo } from '../../checker/check-result.js';
import { createInMemoryHost, loadFile } from '../../project/project-loader.js';
// Lädt die core-lib für den Checker
import '../../project/node-host.js';
import type { TsConversionSpec } from '../../runtime/runtime.js';
import { builtinInteger, builtinText, createCompileTimeDictionaryType, createCompileTimeListType, createCompileTimeTupleType, type CompileTimeListType, type ParseSingleDefinition } from '../../syntax-tree.js';
import { reportAtCaller } from '../../test-util.js';
import { getTsConversionSpec } from './ts-conversion.js';

/** Die Umwandlung für den Export value aus ts */
function getSpec(ts: string): TsConversionSpec | undefined {
	const code = 'b = import(§./b.ts§)\nvalue = b/value';
	const parsed = loadFile('main.jul', {}, createInMemoryHost({ 'main.jul': code, 'b.ts': ts }), code);
	const definition = parsed.checked!.expressions![1] as ParseSingleDefinition;
	return getTsConversionSpec(getTypeInfo(getFileCheckResult(parsed), definition.value!)?.type);
}

const expectSpec = reportAtCaller((ts: string, spec: TsConversionSpec | undefined) => {
	expect(getSpec(ts)).to.deep.equal(spec);
});

/** type ist der Ergebnistyp einer Funktion: Typangaben liest der Parser aus TypeScript nur in Signaturen. */
const expectTypeSpec = reportAtCaller((type: string, spec: TsConversionSpec | undefined) => {
	expect(getSpec(`interface A { x: bigint; }\nexport declare function value(): ${type};`)).to.deep.equal(spec && ['f', [], null, spec]);
});

describe('getTsConversionSpec', () => {
	it('nur Integer wird umgewandelt', () => {
		expectTypeSpec('bigint', 'i');
		expectTypeSpec('number', undefined);
		expectTypeSpec('string', undefined);
	});
	it('Integer mit Grenze ja, Float mit Grenze und CanonicalInteger nicht', () => {
		const code = 'f = (a: GreaterInteger(0) b: Greater(0f) c: CanonicalInteger d: Integer) => a';
		const parsed = loadFile('main.jul', {}, createInMemoryHost({ 'main.jul': code }), code);
		const definition = parsed.checked!.expressions![0] as ParseSingleDefinition;
		const spec = getTsConversionSpec(getTypeInfo(getFileCheckResult(parsed), definition.value!)?.type);
		expect(spec?.[1]).to.deep.equal(['i', null, null, 'i']);
	});
	it('ein Typ, der sich selbst enthält', () => {
		const list = createCompileTimeListType(builtinInteger) as CompileTimeListType;
		const recursive = createCompileTimeTupleType([builtinInteger, list]);
		list.ElementType = recursive;
		expect(getTsConversionSpec(recursive)).to.deep.equal(['t', ['i', null]]);
	});
	it('Dictionary', () => {
		expect(getTsConversionSpec(createCompileTimeDictionaryType(builtinInteger))).to.deep.equal(['m', 'i']);
		expect(getTsConversionSpec(createCompileTimeDictionaryType(builtinText))).to.equal(undefined);
	});
	it('Liste und Tupel', () => {
		expectTypeSpec('bigint[]', ['l', 'i']);
		expectTypeSpec('string[]', undefined);
		// Tupel liest der Parser aus TypeScript nicht.
		expect(getTsConversionSpec(createCompileTimeTupleType([builtinText, builtinInteger]))).to.deep.equal(['t', [null, 'i']]);
		expect(getTsConversionSpec(createCompileTimeTupleType([builtinText, builtinText]))).to.equal(undefined);
	});
	it('Record nennt nur die Felder mit Integer', () => {
		expectTypeSpec('{ a: bigint; b: string; }', ['d', { a: 'i' }]);
		expectTypeSpec('{ b: string; }', undefined);
	});
	it('derselbe Typ an zwei Stellen', () => {
		expectTypeSpec('{ a: A; b: A; }', ['d', { a: ['d', { x: 'i' }], b: ['d', { x: 'i' }] }]);
	});
	it('Funktion: Parameter, Rest und Ergebnis, jedes für sich', () => {
		expectSpec('export function value(a: string, b: bigint): string { return a; }', ['f', [null, 'i'], null, null]);
		expectSpec('export function value(...a: bigint[]): string { return ""; }', ['f', [], 'i', null]);
		expectSpec('export function value(a: string): bigint { return 1n; }', ['f', [null], null, 'i']);
		expectSpec('export function value(a: string): string { return a; }', undefined);
	});
	it('Union: eine Möglichkeit mit Integer genügt', () => {
		expectTypeSpec('bigint | string', 'i');
		expectTypeSpec('number | string', undefined);
		expectTypeSpec('bigint[] | { a: bigint; }', ['u', [['l', 'i'], ['d', { a: 'i' }]]]);
	});
});
