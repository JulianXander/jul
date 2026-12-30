import { expect } from 'chai';
import { join } from 'path';

import { selectProjectFiles } from './source-files.js';

describe('selectProjectFiles', () => {
	it('lässt Ordner mit eigener jul-config.yaml aus', () => {
		const files = ['jul-config.yaml', 'main.jul', join('src', 'util.jul'), join('device', 'jul-config.yaml'), join('device', 'main.jul'), join('device', 'src', 'view.jul')];
		expect(selectProjectFiles(files)).to.deep.equal(['main.jul', join('src', 'util.jul')]);
	});
	it('behält einen Ordner, dessen Name nur gleich beginnt', () => {
		const files = [join('device', 'jul-config.yaml'), join('device-test', 'main.jul'), 'device.jul'];
		expect(selectProjectFiles(files)).to.deep.equal([join('device-test', 'main.jul'), 'device.jul']);
	});
	it('gilt für jede Tiefe', () => {
		const files = [join('apps', 'device', 'jul-config.yaml'), join('apps', 'main.jul'), join('apps', 'device', 'main.jul')];
		expect(selectProjectFiles(files)).to.deep.equal([join('apps', 'main.jul')]);
	});
});
