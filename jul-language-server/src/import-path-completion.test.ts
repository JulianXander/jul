import { expect } from 'chai';
import { join, resolve } from 'path';
import { Library } from 'jul-compiler/out/project/project-loader.js';
import { reportAtCaller } from 'jul-compiler/src/test-util.js';
import { FolderEntry, getImportPathCompletionItems } from './import-path-completion.js';

const root = resolve('/import-path-completion-test');
const folders = new Map<string, FolderEntry[]>([
	['game', [{ name: 'main.jul', isFolder: false }, { name: 'src', isFolder: true }, { name: 'notes.txt', isFolder: false }]],
	['game/src', [{ name: 'card.jul', isFolder: false }]],
	['window', [{ name: 'window.jul', isFolder: false }, { name: 'images', isFolder: true }]],
	['window/images', [{ name: 'image.jul', isFolder: false }]],
].map(([folder, entries]) => [join(root, folder as string), entries as FolderEntry[]]));
const libraries = new Map<string, Library>([
	['window', { type: 'library', folder: join(root, 'window'), platforms: ['linux/x64'] }],
	['broken', { type: 'invalid', message: '' }],
]);

describe('getImportPathCompletionItems', () => {
	const expectInsertTexts = reportAtCaller((importPath: string, insertTexts: string[]) => {
		expect(getImportPathCompletionItems(importPath, join(root, 'game/main.jul'), libraries, folder => folders.get(join(folder, '.')))
			.map(item => item.insertText)).to.deep.equal(insertTexts);
	});

	it('leerer Pfad: Bibliotheken und Dateien, ohne die eigene', () => {
		expectInsertTexts('', ['window:', './src']);
	});
	it('angefangener Name', () => {
		expectInsertTexts('win', ['window:', 'src']);
	});
	it('ein relativer Pfad schlägt keine Bibliothek vor', () => {
		expectInsertTexts('./', ['src']);
		expectInsertTexts('./src/', ['card.jul']);
	});
	it('angefangener Name in einem Unterordner', () => {
		expectInsertTexts('./src/ca', ['card.jul']);
	});
	it('nach dem Doppelpunkt die Dateien der Bibliothek', () => {
		expectInsertTexts('window:', ['window.jul', 'images']);
		expectInsertTexts('window:win', ['window.jul', 'images']);
		expectInsertTexts('window:images/', ['image.jul']);
	});
	it('unbekannte oder ungültige Bibliothek', () => {
		expectInsertTexts('sound:', []);
		expectInsertTexts('broken:', []);
	});
});
