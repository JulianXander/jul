import { expect } from 'chai';
import { checkTypes, ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { ReferenceIndex } from 'jul-compiler/out/checker/reference-index.js';
import { parseCode } from 'jul-compiler/out/parser/parser.js';
import { Diagnostic } from 'vscode-languageserver-types';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { getStreamSuffixCodeActions } from './stream-suffix.js';

/** Je Quick Fix sein Titel und der Code nach dem Fix */
function getFixes(code: string): { title: string; code: string; }[] {
	const parsed = parseCode(code, 'main.jul');
	const documents: ParsedDocuments = { 'main.jul': parsed };
	const referenceIndex = new ReferenceIndex();
	checkTypes(parsed, documents, { referenceIndex: referenceIndex });
	const diagnostics = parsed.checked!.errors.map((error): Diagnostic => ({
		range: {
			start: { line: error.startRowIndex, character: error.startColumnIndex },
			end: { line: error.endRowIndex, character: error.endColumnIndex },
		},
		code: error.code,
		message: error.message,
	}));
	return getStreamSuffixCodeActions(parsed, documents, referenceIndex, diagnostics, path => path).map(action => ({
		title: action.title,
		code: TextDocument.applyEdits(TextDocument.create('main.jul', 'jul', 0, code), action.edit!.changes!['main.jul']!),
	}));
}

describe('getStreamSuffixCodeActions', () => {
	it('hängt $ an, samt Verwendungen', () => {
		expect(getFixes('a = completed$(1)\nb = [a]')).to.deep.equal([
			{ title: 'Rename to a$', code: 'a$ = completed$(1)\nb = [a$]' },
		]);
	});
	it('nimmt $ weg', () => {
		expect(getFixes('a$ = 1\nb = [a$]')).to.deep.equal([
			{ title: 'Rename to a', code: 'a = 1\nb = [a]' },
		]);
	});
	it('kein Fix, wenn der neue Name vergeben ist', () => {
		expect(getFixes('a = completed$(1)\na$ = completed$(2)')).to.deep.equal([]);
	});
});
