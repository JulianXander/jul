import { expect } from 'chai';
import { checkTypes } from 'jul-compiler/out/checker/checker.js';
import { ErrorCode } from 'jul-compiler/out/compiler-errors.js';
import { parseCode } from 'jul-compiler/out/parser/parser.js';
import { Diagnostic } from 'vscode-languageserver-types';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { getNameLiteralsCodeActions } from './name-literals.js';

const uri = 'file:///main.jul';
const definition = 'f = (a: Any b: Any c: Any) => [a b c]\n';

/** Je Quick Fix sein Titel, die Zahl seiner Meldungen und die Zeile nach dem Fix */
function getFixes(line: string): { title: string; diagnosticCount: number; line: string; }[] {
	const code = definition + line;
	const parsed = parseCode(code, 'main.jul');
	checkTypes(parsed, {});
	const diagnostics = parsed.checked!.errors.map((error): Diagnostic => ({
		range: {
			start: { line: error.startRowIndex, character: error.startColumnIndex },
			end: { line: error.endRowIndex, character: error.endColumnIndex },
		},
		code: error.code,
		message: error.message,
	}));
	return getNameLiteralsCodeActions(uri, parsed, diagnostics).map(action => ({
		title: action.title,
		diagnosticCount: action.diagnostics!.length,
		line: TextDocument.applyEdits(TextDocument.create(uri, 'jul', 0, code), action.edit!.changes![uri]!).slice(definition.length),
	}));
}

describe('getNameLiteralsCodeActions', () => {
	it('benennt alle Literale eines Aufrufs auf einmal', () => {
		expect(getFixes('x = f(true §b§ -1)')).to.deep.equal([
			{ title: 'Name the literals: a, c', diagnosticCount: 2, line: 'x = f(a = true §b§ c = -1)' },
		]);
	});
	it('je Aufruf ein eigener Fix, auch ineinander', () => {
		expect(getFixes('x = f(f([] §b§ §c§) §b§ false)')).to.deep.equal([
			{ title: 'Name the literals: a', diagnosticCount: 1, line: 'x = f(f(a = [] §b§ §c§) §b§ false)' },
			{ title: 'Name the literals: c', diagnosticCount: 1, line: 'x = f(f([] §b§ §c§) §b§ c = false)' },
		]);
	});
	it('nur für JUL2509', () => {
		expect(getFixes('x = f(y §b§ §c§)')).to.deep.equal([]);
		expect(ErrorCode.unnamedLiteralArgument).to.equal(2509);
	});
});
