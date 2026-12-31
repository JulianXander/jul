import { expect } from 'chai';

import { getCompileErrorMessage, testedZigVersion } from './native-build.js';

describe('getCompileErrorMessage', () => {
	it('nennt die installierte und die getestete Version, wenn sie verschieden sind', () => {
		const message = getCompileErrorMessage('unknown argument', '0.99.0');
		expect(message).to.contain(`Zig 0.99.0 is installed, tested is ${testedZigVersion}`);
		expect(message).to.contain('unknown argument');
	});
	it('nennt keine Version, wenn die getestete installiert ist', () => {
		expect(getCompileErrorMessage('unknown argument', testedZigVersion)).not.to.contain('is installed');
	});
});
