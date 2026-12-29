import { emitModule } from '../emitter/js/emitter.js';
import { parseCode } from '../parser/parser.js';
// Lädt die core-lib für den Checker
import '../project/node-host.js';
import * as runtime from '../runtime/runtime.js';
import { _createRandom, _createValueGenerator } from '../runtime/test-runtime.js';
import type { ParametersType, ParseExpressionBase } from '../syntax-tree.js';
import { createPropertyCheck, createRandomPrimitives, standaloneModule } from '../test-util.js';
import { getFileCheckResult, getTypeInfo } from './check-result.js';
import { checkTypes } from './checker.js';
import { getUngeneratableReason } from './generatable-type.js';

const definitions = `Tree = [value: Integer children: Or([] List(Tree))]
Chain = [next?: Chain]
Endless = [start: Date rest: Endless]
isSmall = (value: Integer) => 10.greaterInteger(value)
`;

/**
 * Parametertypen als Quelltext, erzeugbare und nicht erzeugbare gemischt. Nicht dabei ist ein Prädikat ohne
 * Parametertyp, das der Checker genau kennt (isOne = (value) => equal(value 1)): Aus Or(isOne Integer) streicht er
 * es als überflüssig, zur Laufzeit steht es noch da. Der Test scheitert dann erst beim Lauf, mit Meldung.
 */
function createRandomTypeTexts(seed: number) {
	const { int, pick } = createRandomPrimitives(seed);
	const generatable = [
		'[]', '1', '0.5', '1.5f', '§a§', 'true', 'Boolean', 'Integer', 'Float', 'Fraction', 'Decimal', 'Rational', 'NonZeroRational', 'Text', 'Date', 'Error',
		'PositiveInteger', 'NonZeroFloat', 'And(GreaterInteger(1) LessInteger(9))', 'And(Integer Not(3))', 'JsonValue', 'Ordering', 'Tree', 'Chain',
		'isSmall', 'And(Integer isSmall)', 'TypeOf([1 2])', 'KeyOf([a = 1])',
	];
	const ungeneratable = [
		'Any', 'Type', 'Blob', 'Regex', 'Stream(Text)', '(a: Integer) :> Integer', 'Not(Integer)', 'Endless',
	];
	const typeText = (depth: number): string => {
		if (!depth || !int(2)) {
			return int(9)
				? pick(generatable)
				: pick(ungeneratable);
		}
		switch (int(4)) {
			case 0:
				return `List(${typeText(depth - 1)})`;
			case 1:
				return `Dictionary(${typeText(depth - 1)})`;
			case 2:
				return `Or(${typeText(depth - 1)} ${typeText(depth - 1)})`;
			case 3:
				return `[${typeText(depth - 1)} ${typeText(depth - 1)}]`;
			default:
				return `[a: ${typeText(depth - 1)} b?: ${typeText(depth - 1)}]`;
		}
	};
	return { typeText: () => typeText(2) };
}

const expectForRandomTypeTexts = createPropertyCheck(createRandomTypeTexts);
const runtimeNames = Object.keys(runtime);
const runtimeValues = Object.values(runtime);

/** Der Typ des Parameters, wie ihn der Checker sieht und wie er zur Laufzeit an der Funktion steht */
function getParameterTypes(typeText: string) {
	const parsed = parseCode(`${definitions}f = (value: ${typeText}) => []`, 'dummy.jul');
	checkTypes(parsed, {});
	const expressions = parsed.syntax.expressions!;
	const checkResult = getFileCheckResult(parsed);
	const functionType = getTypeInfo(checkResult, expressions.at(-1) as ParseExpressionBase)!.type;
	if (functionType.julType !== 'function') {
		throw new Error('Die letzte Definition ist keine Funktion.');
	}
	const js = emitModule(checkResult, expressions, standaloneModule).js;
	const f = new Function(...runtimeNames, `${js}\nreturn $$m0.f;`)(...runtimeValues) as { params: runtime.Params; };
	return {
		checkedType: (functionType.ParamsType as ParametersType).singleNames[0]!.type!,
		runtimeType: f.params.singleNames![0]!.type as runtime.RuntimeType,
	};
}

describe('erzeugbare Typen', () => {
	// Sonst meldet entweder der Checker einen Test, der liefe, oder der Test scheitert erst beim Lauf.
	it('Checker und Generator sind sich einig', () => {
		expectForRandomTypeTexts(values => {
			const { checkedType, runtimeType } = getParameterTypes(values.typeText());
			const generator = _createValueGenerator(runtimeType, 3);
			const isGeneratable = !(generator instanceof Error);
			if (isGeneratable) {
				generator.generate(_createRandom(1));
			}
			return isGeneratable === (getUngeneratableReason(checkedType) === undefined);
		});
	});
});
