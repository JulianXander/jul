import { expect } from 'chai';
import { join, resolve } from 'path';
import { ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { createInMemoryHost, loadFile } from 'jul-compiler/out/project/project-loader.js';
import { findConfigDependents } from './config-dependents.js';

const root = resolve('/config-dependents-test');

describe('findConfigDependents', () => {
	it('die Dateien im Ordner der Config und alle, die eine Bibliothek importieren', () => {
		const files = {
			'window/jul-config.yaml': 'platforms: [node]',
			'window/src/window.jul': 'width = 1',
			'game/main.jul': '(width) = import(§window:src/window.jul§)\nx = width',
			'game/other.jul': '(card) = import(§./card.jul§)\nx = card',
			'game/card.jul': 'card = 1',
		};
		const documents: ParsedDocuments = {};
		const host = createInMemoryHost(Object.fromEntries(Object.entries(files).map(([fileName, code]) => [join(root, fileName), code])));
		Object.keys(files).forEach(fileName => loadFile(join(root, fileName), documents, host));
		expect(findConfigDependents(join(root, 'window/jul-config.yaml'), documents)).to.have.members([
			join(root, 'window/src/window.jul'),
			join(root, 'game/main.jul'),
		]);
	});
});
