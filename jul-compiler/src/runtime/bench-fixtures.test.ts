import { expect } from 'chai';
import { readdirSync } from 'fs';

import * as runtime from './runtime.js';
import { benchCases, compileFixture, fixtureFolder, getCaseFunction, verify } from '../../scripts/bench/bench-runtime-cases.js';

// Ohne Messung: Kompiliert jede Fixture von bench-runtime fehlerfrei und liefert jeder Fall sein Ergebnis?
describe('Fixtures von bench-runtime', () => {
	const files = readdirSync(fixtureFolder).filter(file => file.endsWith('.jul'));
	for (const file of files) {
		it(file, () => {
			const cases = benchCases.filter(benchCase => benchCase.file === file);
			expect(cases, 'Fälle zu dieser Fixture').to.not.deep.equal([]);
			const { js, runtimeNames } = compileFixture(file);
			const module = new Function(...runtimeNames, `${js}\nreturn $$m0;`)(
				...runtimeNames.map(name => (runtime as { [name: string]: unknown; })[name]));
			cases.forEach(benchCase => {
				verify(benchCase, getCaseFunction(benchCase, module));
			});
		});
	}
});
