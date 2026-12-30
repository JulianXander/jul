import { expect } from 'chai';
import { checkTypes, ParsedDocuments } from 'jul-compiler/out/checker/checker.js';
import { ReferenceIndex } from 'jul-compiler/out/checker/reference-index.js';
import { parseCode } from 'jul-compiler/out/parser/parser.js';
import { ArgumentPosition, getArgumentPosition, getPrefixArgumentDeclaredType } from './util.js';

describe('getArgumentPosition', () => {
	/** Für den Aufruf in der zweiten Zeile, `|` markiert die Cursorposition und wird entfernt */
	function position(call: string): ArgumentPosition {
		const path = 'argument-position.test.jul';
		const code = `f = (a: Integer b: Or([] Integer) c: Integer) => a
${call.replace('|', '')}
`;
		const parsed = parseCode(code, path);
		checkTypes(parsed, { [path]: parsed }, { referenceIndex: new ReferenceIndex() });
		const functionCall = parsed.checked!.expressions![1];
		if (functionCall?.type !== 'functionCall') {
			throw new Error(`Erwartet functionCall, bekommen ${functionCall?.type}`);
		}
		return getArgumentPosition(parsed.checkResult!, functionCall, 1, call.indexOf('|'));
	}

	it('zählt die Argumente davor', () => {
		expect(position('f(1 2| 3)')).to.deep.equal({ position: 1, hasName: false });
		expect(position('f(1 2 |)')).to.deep.equal({ position: 2, hasName: false });
	});
	it('zählt den Empfänger mit', () => {
		expect(position('1.f(|)')).to.deep.equal({ position: 1, hasName: false });
	});
	it('ein Name bestimmt die Position', () => {
		expect(position('f(1 c = 3|)')).to.deep.equal({ position: 2, hasName: true });
	});
	it('zählt hinter einem Namen von dessen Parameter weiter', () => {
		expect(position('f(b = 2 3|)')).to.deep.equal({ position: 2, hasName: false });
	});
	it('zählt die Elemente eines Spreads bekannter Länge', () => {
		expect(position('f(...[1 2] |)')).to.deep.equal({ position: 2, hasName: false });
	});
});

describe('getPrefixArgumentDeclaredType', () => {
	it('liefert den deklarierten Typ des ersten Parameters für das prefixArgument eines Infix-Aufrufs', () => {
		const path = 'prefix-argument.test.jul';
		const code = `a: Integer = 1
f = (b: Integer) :> Integer => b
a.f()
`;
		const parsed = parseCode(code, path);
		const documents: ParsedDocuments = { [path]: parsed };
		checkTypes(parsed, documents, { referenceIndex: new ReferenceIndex() });
		const functionCall = parsed.checked!.expressions![2];
		if (functionCall?.type !== 'functionCall') {
			throw new Error(`Erwartet functionCall, bekommen ${functionCall?.type}`);
		}
		expect(getPrefixArgumentDeclaredType(parsed.checkResult!, functionCall)?.julType).to.equal('integer');
	});
});
