import { expect } from 'chai';

import { getFileCheckResult } from '../checker/check-result.js';
import { createInMemoryHost, loadFile } from '../project/project-loader.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import { standaloneModule } from '../test-util.js';
import type { BundleEmitOptions, EmitOptions } from './emitter.js';
import { emitLowered } from './lowered-emitter.js';

function emit(code: string, bundle: BundleEmitOptions = standaloneModule, options: EmitOptions = {}, filePath: string = 'main.jul'): ReturnType<typeof emitLowered> {
	const parsed = loadFile(filePath, {}, createInMemoryHost({ [filePath]: code }), code);
	return emitLowered(getFileCheckResult(parsed), parsed.checked!.expressions!, bundle, options);
}

describe('emitLowered', () => {
	it('Namen der Test-Runtime nur in Testdateien und mit Coverage', () => {
		const code = 'test(§a§ () => assert(§b§ true))';
		expect(emit(code).testRuntimeNames).to.deep.equal([]);
		expect(emit(code, standaloneModule, {}, 'main.test.jul').testRuntimeNames).to.deep.equal(['test']);
		expect(emit('a = 1', standaloneModule, { coverage: true }).testRuntimeNames).to.deep.equal(['_coverageCounters']);
	});
	it('fremde Datei mit und ohne default-Export', () => {
		const emitImport = (hasDefaultExport: boolean): string =>
			emit('a = import(§./b.js§)', { moduleJs: '$$m0', getImportedModule: () => ({ js: '$$require(1)', foreign: true, hasDefaultExport: hasDefaultExport }) }).js;
		expect(emitImport(true)).to.equal('const a = $$require(1).default;\nvar $$m0 = { a };');
		expect(emitImport(false)).to.equal('const a = $$require(1);\nvar $$m0 = { a };');
	});
	it('eine JUL-Datei mit Wert hat keinen default-Export', () => {
		expect(emit('a = import(§./b.jul§)', { moduleJs: '$$m0', getImportedModule: () => ({ js: '$$m1', foreign: false, hasDefaultExport: true }) }).js)
			.to.equal('const a = $$m1;\nvar $$m0 = { a };');
	});
	it('checkAssertions braucht den Quelltext', () => {
		expect(() => emit('a = 1', standaloneModule, { checkAssertions: true })).to.throw('checkAssertions needs sourceCode');
	});
	// Anonyme Funktionen auf oberster Ebene heißen $<Art><n>, ein $m1 könnte darauf treffen.
	it('Bindung ohne $$ am Anfang wird abgelehnt', () => {
		expect(() => emit('a = 1', { ...standaloneModule, moduleJs: '$m1' })).to.throw('must start with $$');
	});
});
