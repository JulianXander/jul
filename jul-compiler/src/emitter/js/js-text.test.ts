import { expect } from 'chai';
import { createPropertyCheck, createRandomPrimitives } from '../../test-util.js';
import { escapeStringForBacktickJs, regexSourceToJs, stringToJs } from './js-text.js';

function evaluate(js: string): unknown {
	return new Function(`return ${js};`)();
}

describe('Texte als JS-Literal', () => {
	const characters = ['$', '{', '}', '`', '\'', '"', '\\', '/', '\n', '\r', '\u0001', '\u0002', '\u2028', '0', 'n', 'u', 'x', '😀'];
	const expectForRandomTexts = createPropertyCheck(seed => {
		const { int, pick } = createRandomPrimitives(seed);
		return { text: (): string => Array.from({ length: int(6) }, () => pick(characters)).join('') };
	});
	it('stringToJs ergibt ausgewertet denselben Text', () => {
		expectForRandomTexts(({ text }) => {
			const value = text();
			return evaluate(stringToJs(value)) === value;
		});
	});
	it('ein Template mit escapeStringForBacktickJs ebenso', () => {
		expectForRandomTexts(({ text }) => {
			const value = text();
			return evaluate(`\`${escapeStringForBacktickJs(value)}\``) === value;
		});
	});
	it('regexSourceToJs ergibt einen Regex, der dasselbe trifft, oder denselben Fehler', () => {
		const getPattern = (create: () => unknown): string => {
			try {
				return (create() as RegExp).source;
			}
			catch (error) {
				return (error as Error).name;
			}
		};
		expectForRandomTexts(({ text }) => {
			const value = text();
			return getPattern(() => evaluate(regexSourceToJs(value))) === getPattern(() => new RegExp(value, 'u'));
		});
	});
	it('${ ist gewöhnlicher Text', () => {
		expect(evaluate(`\`${escapeStringForBacktickJs('a ${1 + 1} b')}\``)).to.equal('a ${1 + 1} b');
	});
});
