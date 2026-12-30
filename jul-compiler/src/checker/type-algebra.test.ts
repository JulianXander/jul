import { inspect } from 'util';
import { expect } from 'chai';

import {
	builtinAny,
	builtinBlob,
	builtinBoolean,
	builtinDate,
	builtinDecimal,
	builtinEmpty,
	builtinError,
	builtinFloat,
	builtinFraction,
	builtinInteger,
	builtinInvalid,
	builtinNever,
	builtinText,
	clearInternedTypes,
	CompileTimeType,
	createBooleanLiteral,
	createCompileTimeAliasType,
	createCompileTimeBoundType,
	createCompileTimeComplementType,
	createCompileTimeDictionaryLiteralType,
	createCompileTimeDictionaryType,
	createCompileTimeIntersectionType,
	createCompileTimeKeyOfType,
	createCompileTimeLengthOfType,
	toRequiredFields,
	CompileTimeFunctionType,
	createBoundParameterReference,
	createCompileTimeFunctionType,
	createCompileTimeListType,
	createCompileTimePredicateType,
	createCompileTimeStreamType,
	createCompileTimeTupleType,
	createCompileTimeTypeOfType,
	createCompileTimeUnionType,
	createFloatLiteral,
	createFreshLengthTerm,
	createFunctionIdentity,
	createUnsealedFunctionIdentity,
	sealFunctionIdentity,
	createIntegerLiteral,
	createCompileTimeAccessType,
	createCompileTimeConcatType,
	createCompileTimeValueAsType,
	CompileTimeDictionaryType,
	createParameterReference,
	createParametersType,
	createTextLiteral,
	ParseDictionaryTypeLiteral,
	ParseSingleDefinition,
	SymbolDefinition,
	TypeDeclaration,
} from '../syntax-tree.js';
import { createPropertyCheck, createRandomPrimitives, reportAtCaller } from '../test-util.js';
import { _isOfType, And, Float, GreaterFloat, GreaterInteger, Integer, LessFloat, LessInteger, Not, Or, type RuntimeType } from '../runtime/runtime.js';
import { CheckResult, createCheckResult, setSymbolTypeInfo } from './check-result.js';
import { parseCode } from '../parser/parser.js';
import { checkerStats, resetCheckerStats } from './checker-stats.js';
import {
	asDictionaryLiteralType,
	createClosedFunctionType,
	resolveAlias,
	clearTypeCaches,
	concatFromTypes,
	createNormalizedIntersectionType,
	createNormalizedUnionType,
	dereferenceIndexFromObject,
	dereferenceNameFromObject,
	fitsNoCaller,
	addFromTypes,
	dereferenceArgumentTypesNested,
	openWithVariables,
	subtypeRelation,
	removeDuplicateChoices,
	checkAssignability,
	getResolvedUpperBound,
	resolveValueTerms,
	spreadDictionaryTypes,
	typeEquals,
	typeToString,
	readAsType,
	typesOverlap,
	valueFieldAccess,
	floatResultFromTypes,
	getFloatSet,
	getKeyOfFromType,
	getIntegerHull,
	nextFloat,
	previousFloat,
} from './type-algebra.js';

const integerLiteral = (value: number) => createIntegerLiteral(BigInt(value));
const not = createCompileTimeComplementType;
const greaterInteger = (value: number) => createCompileTimeBoundType('greater', 'integer', integerLiteral(value));
const lessInteger = (value: number) => createCompileTimeBoundType('less', 'integer', integerLiteral(value));
const greaterFloat = (value: number) => createCompileTimeBoundType('greater', 'float', createFloatLiteral(value));
const lessFloat = (value: number) => createCompileTimeBoundType('less', 'float', createFloatLiteral(value));
const and = createNormalizedIntersectionType;
const or = createNormalizedUnionType;
// Wie in core-lib.jul: NonZeroInteger = Integer.Without(0), PositiveInteger = GreaterInteger(0)
const nonZeroInteger = and([builtinInteger, not(integerLiteral(0))]);
const positiveInteger = greaterInteger(0);

const dictionary = (fields: Record<string, CompileTimeType>, complete = true) =>
	createCompileTimeDictionaryLiteralType(toRequiredFields(fields), complete);
const choicesOf = (type: CompileTimeType) =>
	type.julType === 'or'
		? type.ChoiceTypes
		: [type];

const expectAssignable = reportAtCaller((type: CompileTimeType, target: CompileTimeType) => {
	const assignability = checkAssignability(type, target);
	expect(assignability.assignable).to.equal('yes',
		`${typeToString(type, 0, 5)} sollte zu ${typeToString(target, 0, 5)} passen`);
});
const expectNotAssignable = reportAtCaller((type: CompileTimeType, target: CompileTimeType) => {
	const assignability = checkAssignability(type, target);
	expect(assignability.assignable).to.equal('no',
		`${typeToString(type, 0, 5)} sollte nicht zu ${typeToString(target, 0, 5)} passen`);
});

describe('Typalgebra', () => {
	//#region Union
	it('union-collapses-boolean-literal-into-boolean', () => {
		expect(or([builtinBoolean, createBooleanLiteral(false)]).julType).to.equal('boolean');
	});
	it('union-collapses-integer-literal-into-integer', () => {
		expect(or([builtinInteger, integerLiteral(5)]).julType).to.equal('integer');
	});
	// Gegenprobe: nicht verwandte Typen dürfen nicht kollabieren.
	it('union-keeps-unrelated-choices', () => {
		expect(or([builtinText, builtinInteger]).julType).to.equal('or');
	});
	// Or(1 Or(2 3)) => Or(1 2 3)
	it('union-flattens-nested-unions', () => {
		const type = or([integerLiteral(1), or([integerLiteral(2), integerLiteral(3)])]);
		expect(type.julType).to.equal('or');
		expect(choicesOf(type)).to.have.length(3);
	});
	it('union-with-any-is-any', () => {
		expect(or([builtinInteger, builtinAny])).to.equal(builtinAny);
	});
	it('union-drops-never', () => {
		expect(or([builtinInteger, builtinNever])).to.equal(builtinInteger);
	});
	it('union-of-only-never-is-never', () => {
		expect(or([builtinNever, builtinNever])).to.equal(builtinNever);
	});
	it('empty-union-is-never', () => {
		expect(or([])).to.equal(builtinNever);
	});
	it('union-removes-duplicates', () => {
		const type = or([integerLiteral(1), integerLiteral(1)]);
		expect(type).to.deep.equal(integerLiteral(1));
	});
	// Or(A Not(A)) => Any
	it('union-with-own-complement-is-any', () => {
		expect(or([builtinInteger, not(builtinInteger)])).to.equal(builtinAny);
	});
	// Gegenprobe: Text fehlt nicht, aber jede ganze Zahl außer 1.
	it('union-with-foreign-complement-stays', () => {
		expect(or([integerLiteral(1), not(builtinInteger)]).julType).to.equal('or');
	});
	// Integer liegt ganz in Not(Text): die Teilmengen-Reduktion lässt nur Not(Text) übrig.
	it('union-reduces-subtype-of-complement', () => {
		expect(or([builtinInteger, not(builtinText)]).julType).to.equal('not');
	});
	it('union-of-true-and-false-is-boolean', () => {
		expect(or([createBooleanLiteral(true), createBooleanLiteral(false)])).to.equal(builtinBoolean);
	});
	// Gegenprobe: nur ein Wert von Boolean bleibt ein Literal.
	it('union-of-true-and-integer-keeps-both', () => {
		expect(choicesOf(or([createBooleanLiteral(true), builtinInteger]))).to.have.length(2);
	});
	// Ein nicht aufgelöster Platzhalter wird nie verworfen und verwirft nichts.
	it('union-keeps-placeholder-and-does-not-reduce-with-it', () => {
		const placeholder = createParameterReference('a', 0);
		const type = or([placeholder, builtinInteger, integerLiteral(5)]);
		const choices = choicesOf(type);
		expect(choices).to.have.length(2);
		expect(choices).to.include(placeholder);
		expect(choices).to.include(builtinInteger);
	});
	it('union-reduces-subtypes-of-structured-types', () => {
		const list = createCompileTimeListType(builtinInteger);
		expect(or([list, createCompileTimeListType(integerLiteral(1))])).to.deep.equal(list);
	});
	// Über der Größenschwelle wird nicht mehr nach Teilmengen reduziert.
	it('union-above-limit-skips-subtype-reduction', () => {
		const literals = Array.from({ length: 25 }, (_, index) => integerLiteral(index));
		const type = or([...literals, builtinInteger]);
		expect(choicesOf(type)).to.have.length(26);
	});
	// Gegenprobe: darunter wird reduziert.
	it('union-below-limit-reduces-subtypes', () => {
		const literals = Array.from({ length: 5 }, (_, index) => integerLiteral(index));
		expect(or([...literals, builtinInteger])).to.equal(builtinInteger);
	});
	it('union-of-finite-streams-is-finite', () => {
		const union = or([
			createCompileTimeStreamType(builtinInteger, true),
			createCompileTimeStreamType(builtinText, true),
		]);
		expect(union.julType).to.equal('stream');
		expectAssignable(union, createCompileTimeStreamType(builtinAny, true));
	});
	it('union-collapses-streams-but-keeps-other-choices', () => {
		const type = or([
			createCompileTimeStreamType(builtinInteger, false),
			builtinText,
			createCompileTimeStreamType(builtinBoolean, false),
		]);
		const choices = choicesOf(type);
		expect(choices).to.have.length(2);
		expect(choices.map(choice => choice.julType)).to.have.members(['stream', 'text']);
	});
	//#endregion Union

	//#region Intersection
	it('intersection-with-never-is-never', () => {
		expect(and([builtinInteger, builtinNever])).to.equal(builtinNever);
		expect(and([builtinNever, builtinInteger])).to.equal(builtinNever);
	});
	it('intersection-with-any-is-neutral', () => {
		expect(and([builtinInteger, builtinAny])).to.equal(builtinInteger);
		expect(and([builtinAny, builtinInteger])).to.equal(builtinInteger);
	});
	// Neben einem Not bleibt Any stehen: unbekannter Wert, der nur kein Integer ist.
	it('intersection-of-any-and-complement-keeps-both', () => {
		expect(and([builtinAny, not(builtinInteger)]).julType).to.equal('and');
		expect(and([not(builtinInteger), builtinAny]).julType).to.equal('and');
	});
	// And(Or(A B) C) => Or(And(A C) And(B C)), egal auf welcher Seite die Union steht.
	it('intersection-distributes-over-union', () => {
		const union = or([integerLiteral(1), integerLiteral(2)]);
		expect(choicesOf(and([union, builtinInteger]))).to.have.length(2);
		expect(choicesOf(and([builtinInteger, union]))).to.have.length(2);
	});
	it('intersection-distribution-drops-disjoint-choices', () => {
		const union = or([builtinInteger, builtinText]);
		expect(and([union, integerLiteral(5)])).to.deep.equal(integerLiteral(5));
		expect(and([integerLiteral(5), union])).to.deep.equal(integerLiteral(5));
	});
	it('intersection-with-own-complement-is-never', () => {
		expect(and([builtinInteger, not(builtinInteger)])).to.equal(builtinNever);
	});
	// And(A Not(B)) => A, wenn B keine Schnittmenge mit A hat.
	it('intersection-with-disjoint-complement-is-source', () => {
		expect(and([builtinInteger, not(builtinText)])).to.equal(builtinInteger);
	});
	// Gegenprobe: B überschneidet A, beide Choices bleiben.
	it('intersection-with-overlapping-complement-keeps-both', () => {
		expect(and([builtinInteger, not(integerLiteral(0))]).julType).to.equal('and');
	});
	// Boolean hat nur zwei Werte: Ohne den einen bleibt der andere.
	it('intersection-of-boolean-without-literal-is-other-literal', () => {
		expect(and([builtinBoolean, not(createBooleanLiteral(true))])).to.deep.equal(createBooleanLiteral(false));
		expect(and([not(createBooleanLiteral(false)), builtinBoolean])).to.deep.equal(createBooleanLiteral(true));
	});
	// Ohne beide Literale bleibt nichts.
	it('intersection-of-boolean-without-both-literals-is-never', () => {
		expect(and([builtinBoolean, not(createBooleanLiteral(true)), not(createBooleanLiteral(false))])).to.equal(builtinNever);
	});
	it('intersection-returns-subset', () => {
		expect(and([builtinInteger, integerLiteral(5)])).to.deep.equal(integerLiteral(5));
		expect(and([integerLiteral(5), builtinInteger])).to.deep.equal(integerLiteral(5));
	});
	it('intersection-of-equal-types-is-that-type', () => {
		expect(and([builtinInteger, builtinInteger])).to.equal(builtinInteger);
	});
	it('intersection-of-disjoint-types-is-never', () => {
		expect(and([builtinInteger, builtinText])).to.equal(builtinNever);
	});
	//#region Intersection mit mehr als zwei Operanden
	// Die Regeln gelten unabhängig von der Operandenzahl und der Position.
	it('intersection-of-three-disjoint-types-is-never', () => {
		expect(and([builtinInteger, builtinText, builtinBoolean])).to.equal(builtinNever);
	});
	it('intersection-with-disjoint-pair-in-the-middle-is-never', () => {
		expect(and([builtinInteger, builtinText, not(integerLiteral(0))])).to.equal(builtinNever);
	});
	it('intersection-of-three-with-never-is-never', () => {
		expect(and([builtinInteger, builtinNever, not(integerLiteral(0))])).to.equal(builtinNever);
	});
	it('intersection-of-three-drops-neutral-any', () => {
		const type = and([builtinInteger, builtinAny, not(integerLiteral(0))]);
		expect(type).to.deep.equal(and([builtinInteger, not(integerLiteral(0))]));
	});
	it('intersection-of-three-with-own-complement-is-never', () => {
		expect(and([builtinInteger, not(integerLiteral(0)), not(builtinInteger)])).to.equal(builtinNever);
	});
	it('intersection-of-three-with-subset-keeps-only-the-subset', () => {
		expect(and([builtinInteger, integerLiteral(5), not(integerLiteral(0))])).to.deep.equal(integerLiteral(5));
	});
	it('intersection-of-three-removes-duplicates', () => {
		const type = and([builtinInteger, not(integerLiteral(0)), builtinInteger]);
		expect(type.julType).to.equal('and');
		expect((type as { ChoiceTypes: CompileTimeType[] }).ChoiceTypes).to.have.length(2);
	});
	// Not an erster Stelle wird genauso erkannt wie an zweiter.
	it('intersection-with-leading-own-complement-is-never', () => {
		expect(and([not(builtinInteger), builtinInteger])).to.equal(builtinNever);
	});
	it('intersection-with-leading-disjoint-complement-is-source', () => {
		expect(and([not(builtinText), builtinInteger])).to.equal(builtinInteger);
	});
	it('intersection-flattens-nested-intersections', () => {
		const inner = and([builtinInteger, not(integerLiteral(0))]);
		const type = and([inner, not(integerLiteral(1))]);
		expect(formatType(type)).to.equal('And(Integer Not(Or(0 1)))');
	});
	it('intersection-is-independent-of-nesting', () => {
		const left = and([and([builtinInteger, not(integerLiteral(0))]), not(integerLiteral(1))]);
		const right = and([builtinInteger, and([not(integerLiteral(0)), not(integerLiteral(1))])]);
		expect(typeEquals(left, right)).to.equal(true);
	});
	it('intersection-flattens-nested-intersection-and-finds-contradiction', () => {
		const inner = and([builtinInteger, not(integerLiteral(0))]);
		expect(and([inner, not(builtinInteger)])).to.equal(builtinNever);
	});
	// Auch neben einem Dictionary wird aufgeflacht, die beiden Dictionaries werden zusammengeführt.
	it('intersection-flattens-nested-intersection-next-to-dictionary', () => {
		const inner = and([dictionary({ a: builtinInteger }, false), not(dictionary({ a: integerLiteral(1) }))]);
		const nested = and([dictionary({ b: builtinText }, false), inner]);
		const flat = and([dictionary({ b: builtinText }, false), dictionary({ a: builtinInteger }, false), not(dictionary({ a: integerLiteral(1) }))]);
		expect(typeEquals(nested, flat)).to.equal(true);
	});
	//#endregion Intersection mit mehr als zwei Operanden
	//#endregion Intersection

	//#region Dictionary
	// Ein vollständiges Dictionary nennt alle seine Felder. Ein Wert kann nicht a und zugleich nur b haben.
	it('intersection-of-closed-dictionaries-with-different-required-fields-is-never', () => {
		expect(and([dictionary({ a: builtinInteger }), dictionary({ b: builtinText })])).to.equal(builtinNever);
	});
	// Darf das fremde Feld fehlen (b?: Text), bleiben die Werte ohne dieses Feld.
	it('intersection-of-closed-dictionaries-drops-optional-field', () => {
		const withOptionalField = createCompileTimeDictionaryLiteralType({
			a: { type: builtinInteger, optional: false },
			b: { type: builtinText, optional: true },
		}, true);
		const type = and([dictionary({ a: builtinInteger }), withOptionalField]);
		expect(typeEquals(type, dictionary({ a: builtinInteger }))).to.equal(true);
	});
	// Eine unvollständige Seite nennt nur einen bewiesenen Fakt, über andere Felder weiß man nichts.
	it('intersection-merges-fields-of-incomplete-dictionaries', () => {
		const type = and([dictionary({ a: builtinInteger }, false), dictionary({ b: builtinText }, false)]);
		expect(type.julType).to.equal('dictionaryLiteral');
		expect(Object.keys(asDictionaryLiteralType(type)!.Fields)).to.have.members(['a', 'b']);
	});
	// Ein weiteres Feld ändert die Bedeutung: der Record mit b ist kein Teil des Records ohne b mehr.
	it('union-does-not-absorb-record-with-additional-field', () => {
		const withoutB = dictionary({ a: builtinInteger });
		const withB = dictionary({ a: builtinInteger, b: builtinText });
		const type = createNormalizedUnionType([withoutB, withB]);
		expect(type.julType).to.equal('or');
	});
	it('intersection-merges-same-dictionary-field', () => {
		const type = and([dictionary({ a: builtinInteger }), dictionary({ a: integerLiteral(5) })]);
		expect(asDictionaryLiteralType(type)!.FieldTypes.a).to.deep.equal(integerLiteral(5));
	});
	it('intersection-of-dictionaries-with-conflicting-field-is-never', () => {
		expect(and([dictionary({ a: builtinInteger }), dictionary({ a: builtinText })])).to.equal(builtinNever);
	});
	it('intersection-of-dictionaries-is-complete-if-either-side-is', () => {
		const incompleteBoth = and([dictionary({ a: builtinInteger }, false), dictionary({ b: builtinText }, false)]);
		const oneComplete = and([dictionary({ a: builtinInteger }, false), dictionary({ a: builtinInteger, b: builtinText }, true)]);
		expect(asDictionaryLiteralType(incompleteBoth)?.complete).to.equal(false);
		expect(asDictionaryLiteralType(oneComplete)?.complete).to.equal(true);
	});
	it('intersection-of-dictionary-and-disjoint-type-is-never', () => {
		expect(and([dictionary({ a: builtinInteger }), builtinText])).to.equal(builtinNever);
	});
	//#endregion Dictionary

	//#region Spread
	const spread = (left: CompileTimeType, right: CompileTimeType) =>
		spreadDictionaryTypes(left, right, (fields, complete) => createCompileTimeDictionaryLiteralType(fields, complete));
	it('spread-right-overrides-left', () => {
		const result = spread(
			dictionary({ a: builtinInteger, b: builtinText }),
			dictionary({ b: builtinBoolean, c: builtinInteger }),
		);
		expect(asDictionaryLiteralType(result)?.FieldTypes).to.deep.equal({ a: builtinInteger, b: builtinBoolean, c: builtinInteger });
	});
	it('spread-is-complete-only-if-both-sides-are', () => {
		const incomplete = spread(dictionary({ a: builtinInteger }, false), dictionary({ b: builtinText }));
		const complete = spread(dictionary({ a: builtinInteger }), dictionary({ b: builtinText }));
		expect(asDictionaryLiteralType(incomplete)?.complete).to.equal(false);
		expect(asDictionaryLiteralType(complete)?.complete).to.equal(true);
	});
	it('spread-with-empty-returns-other-side', () => {
		const dict = dictionary({ a: builtinInteger });
		expect(spread(dict, builtinEmpty)).to.equal(dict);
		expect(spread(builtinEmpty, dict)).to.equal(dict);
	});
	it('spread-of-non-dictionary-is-undefined', () => {
		expect(spread(dictionary({ a: builtinInteger }), builtinInteger)).to.equal(undefined);
	});
	it('spread-distributes-over-union', () => {
		const result = spread(
			or([dictionary({ a: builtinInteger }), dictionary({ a: builtinText })]),
			dictionary({ b: builtinBoolean }),
		);
		expect(choicesOf(result!)).to.have.length(2);
	});
	it('spread-with-undecidable-union-choice-is-undefined', () => {
		const left = or([dictionary({ a: builtinInteger }), builtinInteger]);
		expect(spread(left, dictionary({ b: builtinBoolean }))).to.equal(undefined);
	});
	it('ein Record mit einem Spread von Never ist Never', () => {
		const record = dictionary({ a: builtinInteger });
		expect(spread(record, builtinNever)).to.equal(builtinNever);
		expect(spread(builtinNever, record)).to.equal(builtinNever);
		expect(spread(builtinEmpty, builtinNever)).to.equal(builtinNever);
		expect(spread(builtinNever, builtinEmpty)).to.equal(builtinNever);
	});
	//#endregion Spread

	//#region Not
	it('not-type-rejects-excluded-literal', () => {
		expectNotAssignable(integerLiteral(0), nonZeroInteger);
	});
	it('not-type-accepts-other-values', () => {
		expectAssignable(integerLiteral(5), nonZeroInteger);
	});
	// Verboten ist alles, was X überlappt: Integer ist keine Teilmenge von 0, enthält 0 aber.
	it('not-type-rejects-set-type-overlapping-the-excluded-value', () => {
		expectNotAssignable(builtinInteger, not(integerLiteral(0)));
	});
	// Kein einzelner Choice von And(Integer GreaterInteger(0)) reicht für And(Integer Not(0)),
	// erst das Zerlegen des Ziels zeigt es.
	it('not-type-accepts-intersection-without-single-matching-choice', () => {
		expectAssignable(positiveInteger, nonZeroInteger);
	});
	it('and-type-accepts-or-target-containing-same-intersection', () => {
		expectAssignable(positiveInteger, or([builtinEmpty, positiveInteger]));
	});
	it('and-with-complement-is-not-assignable-to-unrelated-type', () => {
		expectNotAssignable(and([builtinInteger, not(integerLiteral(0))]), builtinText);
	});
	// Not(0) enthält auch Text, ist also kein Integer.
	it('complement-does-not-fit-base-type', () => {
		expectNotAssignable(not(integerLiteral(0)), builtinInteger);
	});
	// Eine ausgenommene Grenze verschiebt die Grenze: ohne die 3 bleibt höchstens 2 übrig.
	it('excluded-bound-moves-the-bound', () => {
		const type = and([builtinInteger, not(greaterInteger(3)), not(integerLiteral(3))]);
		expectAssignable(type, not(greaterInteger(2)));
	});
	// Eine ausgenommene Zahl im Inneren ist eine Lücke, kein kleinerer Bereich: die 5 bleibt drin.
	it('excluded-inner-value-does-not-move-the-bound', () => {
		const type = and([builtinInteger, not(greaterInteger(5)), not(integerLiteral(3))]);
		expectNotAssignable(type, not(greaterInteger(4)));
	});
	//#endregion Not

	//#region Not: obere Grenzen
	// Eine obere Grenze darf nur gegen eine gleich große oder größere obere Grenze passen:
	// Not(A) liegt genau dann in Not(B), wenn B in A liegt.
	it('upper-bound-fits-larger-upper-bound', () => {
		expectAssignable(not(greaterInteger(2)), not(greaterInteger(3)));
	});
	it('upper-bound-does-not-fit-smaller-upper-bound', () => {
		expectNotAssignable(not(greaterInteger(3)), not(greaterInteger(2)));
	});
	it('integer-upper-bound-fits-larger-integer-upper-bound', () => {
		expectAssignable(
			and([builtinInteger, not(greaterInteger(2))]),
			and([builtinInteger, not(greaterInteger(3))]),
		);
	});
	// Das Ziel-And wird zerlegt, für Not(GreaterInteger(2)) muss dann die Überlappung von
	// "höchstens 3" mit "größer als 2" erkannt werden: 3 liegt in beiden.
	it('integer-upper-bound-does-not-fit-smaller-integer-upper-bound', () => {
		expectNotAssignable(
			and([builtinInteger, not(greaterInteger(3))]),
			and([builtinInteger, not(greaterInteger(2))]),
		);
	});
	// Der Teilmengen-Shortcut And(A B) => A darf hier nicht greifen, sonst geht Integer verloren
	// und ein Text wäre zuweisbar.
	it('and-with-complement-keeps-both-choices', () => {
		expectNotAssignable(builtinText, and([not(integerLiteral(0)), builtinInteger]));
	});
	//#endregion Not: obere Grenzen

	//#region Grenzen
	// Blob ist ein Basistyp wie Date, kein Any.
	it('blob-rejects-integer', () => {
		expectNotAssignable(integerLiteral(5), builtinBlob);
	});
	it('greater-integer-accepts-larger-integer', () => {
		expectAssignable(integerLiteral(1), greaterInteger(0));
	});
	it('greater-integer-is-strict', () => {
		expectNotAssignable(integerLiteral(0), greaterInteger(0));
	});
	it('greater-integer-rejects-float-with-fraction', () => {
		expectNotAssignable(createFloatLiteral(1.5), greaterInteger(0));
	});
	it('less-integer-accepts-smaller-integer', () => {
		expectAssignable(integerLiteral(2), lessInteger(3));
	});
	it('less-integer-is-strict', () => {
		expectNotAssignable(integerLiteral(3), lessInteger(3));
	});
	it('literals-below-bound-fit-less-integer', () => {
		expectAssignable(or([integerLiteral(1), integerLiteral(2)]), lessInteger(3));
	});
	it('less-integer-does-not-fit-greater-integer', () => {
		expectNotAssignable(lessInteger(3), greaterInteger(0));
	});
	// Über ganze Zahlen ist > -1 dasselbe wie ≥ 0.
	it('strict-bound-fits-inclusive-bound', () => {
		expectAssignable(greaterInteger(-1), or([integerLiteral(0), greaterInteger(0)]));
	});
	it('inclusive-bound-fits-strict-bound', () => {
		expectAssignable(or([integerLiteral(0), greaterInteger(0)]), greaterInteger(-1));
	});
	it('range-fits-listed-values', () => {
		const range = and([greaterInteger(0), lessInteger(4)]);
		expectAssignable(range, or([integerLiteral(1), integerLiteral(2), integerLiteral(3)]));
	});
	it('listed-values-fit-range', () => {
		const range = and([greaterInteger(0), lessInteger(4)]);
		expectAssignable(or([integerLiteral(1), integerLiteral(2), integerLiteral(3)]), range);
	});
	it('range-does-not-fit-listed-values-with-gap', () => {
		const range = and([greaterInteger(0), lessInteger(4)]);
		expectNotAssignable(range, or([integerLiteral(1), integerLiteral(3)]));
	});
	//#endregion Grenzen

	//#region Stream, Liste, Typwert
	// FiniteStream fordert mehr als Stream und ist deshalb überall einsetzbar, wo Stream verlangt wird.
	it('finite-stream-is-assignable-to-stream', () => {
		expectAssignable(createCompileTimeStreamType(builtinInteger, true), createCompileTimeStreamType(builtinInteger, false));
	});
	it('stream-is-not-assignable-to-finite-stream', () => {
		expectNotAssignable(createCompileTimeStreamType(builtinInteger, false), createCompileTimeStreamType(builtinInteger, true));
	});
	// Eine Union aus Streams wird zu einem Stream zusammengefasst, endlich nur, wenn jeder Choice
	// endlich ist.
	it('union-of-finite-stream-and-stream-is-not-finite', () => {
		const union = or([
			createCompileTimeStreamType(builtinInteger, true),
			createCompileTimeStreamType(builtinText, false),
		]);
		expectNotAssignable(union, createCompileTimeStreamType(builtinAny, true));
		expect(typeToString(union, 0, 5)).to.equal('Stream(Or(Integer Text))');
	});
	// Gegenprobe: ohne Prädikat wird List(Or(Integer Text)) zurecht nicht als Or([] List(Integer)) akzeptiert.
	it('list-or-text-not-assignable-to-list-or-integer', () => {
		expectNotAssignable(
			createCompileTimeListType(or([builtinInteger, builtinText])),
			or([builtinEmpty, createCompileTimeListType(builtinInteger)]),
		);
	});
	// Ein Or aus zwei Typwerten, gelesen als Annotation, verteilt sich: 5 passt zum ersten Choice.
	it('value-of-union-of-type-values', () => {
		const typeValues = or([createCompileTimeTypeOfType(builtinInteger), createCompileTimeTypeOfType(builtinText)]);
		expectAssignable(integerLiteral(5), readAsType(typeValues));
	});
	//#endregion Stream, Liste, Typwert

	//#region Grenze mit unbekanntem Wert
	// GreaterInteger(add(a 1)): der Wert der Grenze steht erst zur Laufzeit fest, im Typ steht dafür
	// sein Typ (Integer) oder ein Platzhalter. Ob eine ganze Zahl darin liegt, ist dann nicht
	// entscheidbar (unknown), nur ein Nicht-Integer ist sicher nicht zuweisbar.
	const greaterThanUnknownValue = createCompileTimeBoundType('greater', 'integer', builtinInteger);
	it('integer-to-bound-with-unknown-value-is-unknown', () => {
		expect(checkAssignability(builtinInteger, greaterThanUnknownValue).assignable).to.equal('unknown');
		expect(checkAssignability(integerLiteral(5), greaterThanUnknownValue).assignable).to.equal('unknown');
		expect(checkAssignability(greaterInteger(1), greaterThanUnknownValue).assignable).to.equal('unknown');
	});
	it('parameters-stay-unknown-when-only-the-rest-is-proven', () => {
		const parameters = createParametersType(
			[{ name: 'a', type: or([builtinEmpty, greaterThanUnknownValue]) }],
			{ name: 'rest', type: or([builtinEmpty, createCompileTimeListType(builtinInteger)]) },
		);
		expect(checkAssignability(createCompileTimeListType(builtinInteger), parameters).assignable).to.equal('unknown');
	});
	it('bound-with-placeholder-value-is-unknown-for-integer', () => {
		const greaterThanParameter = createCompileTimeBoundType('greater', 'integer', createParameterReference('a', 0));
		expect(checkAssignability(builtinInteger, greaterThanParameter).assignable).to.equal('unknown');
	});
	it('text-to-bound-with-unknown-value-is-not-assignable', () => {
		expect(checkAssignability(builtinText, greaterThanUnknownValue).assignable).to.equal('no');
	});
	it('bound-with-literal-value-is-still-decided', () => {
		expect(checkAssignability(integerLiteral(5), greaterInteger(1)).assignable).to.equal('yes');
		expect(checkAssignability(integerLiteral(1), greaterInteger(1)).assignable).to.equal('no');
		expect(checkAssignability(builtinInteger, greaterInteger(1)).assignable).to.equal('no');
	});
	it('float-to-float-bound-with-unknown-value-is-unknown', () => {
		const greaterFloatThanUnknownValue = createCompileTimeBoundType('greater', 'float', builtinFloat);
		expect(checkAssignability(builtinFloat, greaterFloatThanUnknownValue).assignable).to.equal('unknown');
		expect(checkAssignability(createFloatLiteral(1.5), greaterFloatThanUnknownValue).assignable).to.equal('unknown');
		expect(checkAssignability(builtinText, greaterFloatThanUnknownValue).assignable).to.equal('no');
	});
	//#endregion Grenze mit unbekanntem Wert
	//#region Float-Grenzen
	it('float-bounds-without-common-value-are-never', () => {
		expect(and([greaterFloat(1), lessFloat(1)])).to.equal(builtinNever);
	});
	it('float-bounds-overlap', () => {
		expect(typesOverlap(lessFloat(1), greaterFloat(0))).to.equal('yes');
	});
	it('float-bounds-do-not-overlap', () => {
		expect(typesOverlap(lessFloat(0), greaterFloat(1))).to.equal('no');
	});
	// Zwischen 1 und dem nächstgrößeren Float liegt kein weiterer.
	it('float-bounds-with-adjacent-limits-are-never', () => {
		expect(and([greaterFloat(1), lessFloat(1 + Number.EPSILON)])).to.equal(builtinNever);
	});
	//#endregion Float-Grenzen
	//#region Integer und Float
	// Zur Laufzeit ist Float jede endliche number und Integer ein bigint oder eine ganzzahlige number im sicheren
	// Bereich. Die ganzen Zahlen bis ±(2^53 − 1) sind also beides.
	it('integer-and-float-overlap', () => {
		expect(typesOverlap(builtinInteger, builtinFloat)).to.equal('yes');
		expect(and([builtinInteger, builtinFloat]).julType).to.equal('and');
	});
	it('float-bound-and-integer-bound-overlap', () => {
		expect(typesOverlap(greaterFloat(0), greaterInteger(0))).to.equal('yes');
		expect(typesOverlap(greaterFloat(0), lessInteger(1))).to.equal('no');
	});
	it('integer-beyond-the-safe-range-is-no-float', () => {
		const big = createIntegerLiteral(2n ** 53n);
		expectNotAssignable(big, builtinFloat);
		expectAssignable(big, not(builtinFloat));
	});
	it('whole-number-is-not-in-not-float', () => {
		expectNotAssignable(integerLiteral(1), not(builtinFloat));
	});
	it('key-of-union-with-record-is-no-key-of-the-dictionary', () => {
		const numbers = createCompileTimeDictionaryType(builtinInteger, undefined, createFreshLengthTerm('numbers'));
		const record = dictionary({ a: builtinText });
		const keys = getKeyOfFromType(createNormalizedUnionType([numbers, record]));
		expectNotAssignable(keys, getKeyOfFromType(numbers));
		expectAssignable(getKeyOfFromType(createNormalizedUnionType([builtinEmpty, numbers])), getKeyOfFromType(numbers));
	});
	it('key-of-either-dictionary-is-no-key-of-the-first', () => {
		const first = createCompileTimeDictionaryType(builtinInteger, undefined, createFreshLengthTerm('first'));
		const second = createCompileTimeDictionaryType(builtinText, undefined, createFreshLengthTerm('second'));
		const keys = getKeyOfFromType(createNormalizedUnionType([first, second]));
		expectNotAssignable(keys, getKeyOfFromType(first));
		expectNotAssignable(keys, getKeyOfFromType(second));
	});
	it('tuples-of-different-length-are-disjoint', () => {
		const single = createCompileTimeTupleType([builtinInteger]);
		const pair = createCompileTimeTupleType([builtinInteger, builtinInteger]);
		expect(typesOverlap(single, pair)).to.equal('no');
		expect(typesOverlap(pair, pair)).to.equal('yes');
	});
	it('whole-float-literal-is-an-integer', () => {
		expectAssignable(createFloatLiteral(1), builtinInteger);
		expectNotAssignable(createFloatLiteral(1), not(builtinInteger));
	});
	it('float-literal-with-fraction-is-no-integer', () => {
		expectNotAssignable(createFloatLiteral(0.5), builtinInteger);
		expectAssignable(createFloatLiteral(0.5), not(builtinInteger));
	});
	it('float-literal-beyond-the-safe-range-is-no-integer', () => {
		expectNotAssignable(createFloatLiteral(2 ** 53), builtinInteger);
	});
	it('integer-fits-float-bound', () => {
		expectAssignable(integerLiteral(1), greaterFloat(0));
		expectNotAssignable(integerLiteral(0), greaterFloat(0));
	});
	it('integer-and-float-without-each-other-is-never', () => {
		expect(and([or([builtinInteger, builtinFloat]), not(builtinInteger), not(builtinFloat)])).to.equal(builtinNever);
	});
	it('whole-float-literal-and-integer-literal-are-the-same-value', () => {
		expect(typeEquals(createFloatLiteral(1), integerLiteral(1))).to.equal(true);
	});
	//#endregion Integer und Float
	//#region Never
	it('empty-range-is-never', () => {
		const type = and([greaterInteger(2), lessInteger(2)]);
		expect(type).to.equal(builtinNever);
		expectNotAssignable(integerLiteral(2), type);
	});
	it('empty-range-of-three-choices-is-never', () => {
		const type = and([builtinInteger, greaterInteger(2), lessInteger(2)]);
		expect(type).to.equal(builtinNever);
		expectNotAssignable(integerLiteral(2), type);
	});
	// Die leere Menge liegt in jedem Typ.
	it('never-fits-every-type', () => {
		expectAssignable(and([greaterInteger(2), lessInteger(2)]), builtinText);
	});
	//#endregion Never

	//#region Index
	it('index-out-of-tuple-range', () => {
		const tuple = createCompileTimeTupleType([integerLiteral(1), integerLiteral(2)]);
		expect(dereferenceIndexFromObject(5, tuple)).to.equal(undefined);
	});
	// Gegenprobe: ein gültiger Index liefert den Elementtyp.
	it('index-in-tuple-range', () => {
		const tuple = createCompileTimeTupleType([integerLiteral(1), integerLiteral(2)]);
		expect(dereferenceIndexFromObject(2, tuple)).to.deep.equal(integerLiteral(2));
	});
	// Eine List hat keine bekannte Länge, dort ist kein Index zu weit - die Position ist ab
	// Index 2 aber nicht beweisbar vorhanden, Empty gehört also in den Typ.
	it('index-on-list-may-be-empty', () => {
		const element = dereferenceIndexFromObject(5, createCompileTimeListType(builtinInteger));
		expect(element).to.not.equal(undefined);
		expectNotAssignable(element!, builtinInteger);
		expectAssignable(element!, or([builtinEmpty, builtinInteger]));
	});
	// List(X) schließt Empty aus, Index 1 existiert also beweisbar.
	it('index-one-on-list-adds-no-empty', () => {
		const element = dereferenceIndexFromObject(1, createCompileTimeListType(builtinInteger));
		expect(element).to.equal(builtinInteger);
	});
	// Einen Wert vom Typ Never gibt es nicht. Ein Zweig einer Verengung, der nicht vorkommen kann
	// (And(Empty TypeOf(n))), darf beim Feldzugriff nicht zu Any werden.
	it('index-of-never-is-never', () => {
		expect(dereferenceIndexFromObject(1, builtinNever)).to.equal(builtinNever);
	});
	it('field-of-never-is-never', () => {
		expect(dereferenceNameFromObject('a', builtinNever)).to.equal(builtinNever);
	});
	it('der Schnitt zweier Records derselben Deklaration behält die Deklaration', () => {
		const parsed = parseCode('Point = [x: Integer]', 'point.jul');
		const expression = (parsed.syntax.expressions![0] as ParseSingleDefinition).value as ParseDictionaryTypeLiteral;
		const declaration = { expression: expression, filePath: 'point.jul' } as TypeDeclaration;
		const point = (x: CompileTimeType) => createCompileTimeDictionaryLiteralType(toRequiredFields({ x: x }), true, declaration);
		const narrowed = asDictionaryLiteralType(and([point(greaterInteger(0)), point(lessInteger(5))]));
		expect(narrowed!.declaration).to.equal(declaration);
	});
	it('Feld einer Parameterliste ersetzen lässt die übrigen Parameter stehen', () => {
		const parameters = createParametersType([{ name: 'a', type: builtinInteger }, { name: 'b', type: builtinText }]);
		expect(valueFieldAccess.parameters!.set(parameters, 'b', builtinBoolean))
			.to.equal(createParametersType([{ name: 'a', type: builtinInteger }, { name: 'b', type: builtinBoolean }]));
		expect(valueFieldAccess.parameters!.set(parameters, 'c', builtinBoolean)).to.equal(undefined);
	});
	// Der Typ eines Felds sagt nichts über die übrigen Felder, der Elementtyp folgt nicht daraus.
	it('ein einzelnes Feld eines Dictionarys lässt sich nicht einsetzen', () => {
		expect(valueFieldAccess.dictionary!.set(createCompileTimeDictionaryType(builtinAny) as CompileTimeDictionaryType, 'b', builtinInteger)).to.equal(undefined);
	});
	//#endregion Index

	//#region Invalid
	// Invalid steht für einen Ausdruck, für den schon ein Fehler gemeldet ist. Es ist nicht Any.
	it('invalid-ist-nicht-any', () => {
		expect(typeEquals(builtinInvalid, builtinAny)).to.equal(false);
	});
	it('invalid-ist-gleich-invalid', () => {
		expect(typeEquals(builtinInvalid, builtinInvalid)).to.equal(true);
	});
	it('invalid-to-string', () => {
		expect(typeToString(builtinInvalid, 0, 1)).to.equal('Invalid');
	});
	// yes statt unknown, sonst wäre jede Verwendung eines schon gemeldeten Fehlers ein weiterer (JUL5010).
	it('invalid-als-quelle-ist-zuweisbar', () => {
		expect(checkAssignability(builtinInvalid, builtinInteger)).to.deep.equal({ assignable: 'yes' });
	});
	it('invalid-als-ziel-ist-zuweisbar', () => {
		expect(checkAssignability(builtinInteger, builtinInvalid)).to.deep.equal({ assignable: 'yes' });
	});
	// Gegenprobe: Any bleibt nachsichtig, aber unbewiesen.
	it('any-als-quelle-bleibt-unknown', () => {
		expect(checkAssignability(builtinAny, builtinInteger)).to.deep.equal({ assignable: 'unknown' });
	});
	// Ein Invalid-Operand macht Vereinigung und Schnitt ungültig, auch neben Any.
	it('or-invalid-integer-ist-invalid', () => {
		expect(or([builtinInvalid, builtinInteger])).to.equal(builtinInvalid);
	});
	it('or-integer-invalid-ist-invalid', () => {
		expect(or([builtinInteger, builtinInvalid])).to.equal(builtinInvalid);
	});
	it('or-any-invalid-ist-invalid', () => {
		expect(or([builtinAny, builtinInvalid])).to.equal(builtinInvalid);
	});
	it('and-invalid-integer-ist-invalid', () => {
		expect(and([builtinInvalid, builtinInteger])).to.equal(builtinInvalid);
	});
	it('and-any-invalid-ist-invalid', () => {
		expect(and([builtinAny, builtinInvalid])).to.equal(builtinInvalid);
	});
	it('and-invalid-not-integer-ist-invalid', () => {
		expect(and([builtinInvalid, not(builtinInteger)])).to.equal(builtinInvalid);
	});
	// Gegenprobe: Any bleibt in der Vereinigung Any.
	it('or-any-integer-bleibt-any', () => {
		expect(or([builtinAny, builtinInteger])).to.equal(builtinAny);
	});
	//#endregion Invalid
	//#region Concat
	// Jede Quelle Or([] List(X)) verdoppelt die Zahl der Fälle, wenn Concat die Quellen einzeln
	// verteilt: Bei acht Quellen sind das 256 Blätter, jedes mit eigener Union-Normalisierung samt
	// Teilmengenprüfung der Varianten. Der Aufwand muss mit der Quellenzahl wachsen, nicht mit ihrer
	// Potenz (Muster: [...a() ...b() ...c()] mit Funktionen, die Or([] List(Input)) liefern).
	it('concat-vieler-moeglicherweise-leerer-listen-bleibt-linear', () => {
		const variant = (tag: string) => createCompileTimeDictionaryLiteralType(toRequiredFields({
			type: createTextLiteral(tag),
			gameCardId: builtinInteger,
		}), true);
		const input = createNormalizedUnionType(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(variant));
		const maybeEmptyList = createNormalizedUnionType([builtinEmpty, createCompileTimeListType(input)]);
		resetCheckerStats();
		const result = concatFromTypes(Array.from({ length: 8 }, () => maybeEmptyList));
		expect(typeEquals(result, maybeEmptyList), typeToString(result, 0, 0)).to.equal(true);
		expect(checkerStats.assignabilityChecks).to.be.lessThan(5000);
	});
	// Über dem Budget fasst Concat linear zusammen. Das Ergebnis ist nur dann auch leer, wenn jede
	// Quelle leer sein kann.
	it('concat-ueber-budget-mit-nie-leerer-quelle-ist-nie-leer', () => {
		const maybeEmpty = or([builtinEmpty, createCompileTimeListType(builtinInteger)]);
		const nonEmpty = createCompileTimeListType(builtinInteger);
		const result = concatFromTypes([maybeEmpty, maybeEmpty, maybeEmpty, maybeEmpty, maybeEmpty, maybeEmpty, maybeEmpty, maybeEmpty, nonEmpty]);
		expect(typeEquals(result, nonEmpty), typeToString(result, 0, 0)).to.equal(true);
	});
	// Die Tuple-Länge geht bei der Zusammenfassung bewusst verloren, die Elemente bleiben erhalten.
	it('concat-ueber-budget-mit-tuples-wird-liste-der-elemente', () => {
		const maybeEmptyTuple = or([builtinEmpty, createCompileTimeTupleType([builtinInteger, builtinText])]);
		const result = concatFromTypes(Array.from({ length: 4 }, () => maybeEmptyTuple));
		const expected = or([builtinEmpty, createCompileTimeListType(or([builtinInteger, builtinText]))]);
		expect(typeEquals(result, expected), typeToString(result, 0, 0)).to.equal(true);
	});
	it('concat-ueber-budget-nur-empty-ist-empty', () => {
		const maybeEmpty = or([builtinEmpty, createCompileTimeTupleType([])]);
		const result = concatFromTypes(Array.from({ length: 4 }, () => or([builtinEmpty, builtinEmpty, maybeEmpty])));
		expect(result).to.equal(builtinEmpty);
	});
	// Eine Quelle, die keine Sequenz ist, lässt die Zusammenfassung aus: Es wird wie gehabt verteilt.
	it('concat-ueber-budget-mit-dictionary-quelle-faellt-auf-verteilung-zurueck', () => {
		const dictionary = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true);
		const maybeEmpty = or([builtinEmpty, createCompileTimeListType(builtinInteger)]);
		const result = concatFromTypes([maybeEmpty, maybeEmpty, maybeEmpty, maybeEmpty, dictionary]);
		// Verteilt: eine Union der 16 Kombinationen, keine zusammengefasste List
		expect(result.julType).to.equal('or');
	});
	// Unter dem Budget bleibt die Verteilung exakt, die Tuple-Länge erhalten.
	it('concat-unter-budget-behaelt-tuple-laenge', () => {
		const maybeEmptyTuple = or([builtinEmpty, createCompileTimeTupleType([builtinInteger])]);
		const result = concatFromTypes([maybeEmptyTuple, maybeEmptyTuple]);
		const expected = or([
			builtinEmpty,
			createCompileTimeTupleType([builtinInteger]),
			createCompileTimeTupleType([builtinInteger, builtinInteger]),
		]);
		expect(typeEquals(result, expected), typeToString(result, 0, 0)).to.equal(true);
	});
	it('eine Aneinanderreihung mit einer Quelle Never ist Never', () => {
		const one = createCompileTimeTupleType([integerLiteral(1)]);
		expect(concatFromTypes([one, builtinNever])).to.equal(builtinNever);
		expect(concatFromTypes([builtinNever, one])).to.equal(builtinNever);
		expect(concatFromTypes([createCompileTimeListType(builtinInteger), builtinNever])).to.equal(builtinNever);
	});
	//#endregion Concat
});

describe('Interning und Caches', () => {
	// Ein Symbol samt dem leeren Ergebnis seiner Datei: Sein Typ fehlt, bis der Test ihn setzt.
	const symbolWithoutType = (): { symbol: SymbolDefinition; result: CheckResult; } => {
		const parsed = parseCode('Pending = Integer', 'pending.jul');
		return { symbol: parsed.syntax.symbols['Pending']!, result: createCheckResult(parsed) };
	};
	it('gleiche-union-ist-dasselbe-objekt', () => {
		expect(createCompileTimeUnionType([builtinInteger, builtinText]))
			.to.equal(createCompileTimeUnionType([builtinInteger, builtinText]));
	});
	it('gleiche-literale-sind-dasselbe-objekt', () => {
		expect(createTextLiteral('a')).to.equal(createTextLiteral('a'));
		expect(createIntegerLiteral(7n)).to.equal(createIntegerLiteral(7n));
		expect(createTextLiteral('a')).to.not.equal(createTextLiteral('b'));
	});
	it('verschachtelte-gleiche-typen-sind-dasselbe-objekt', () => {
		const build = () => createCompileTimeDictionaryLiteralType(toRequiredFields({
			a: createCompileTimeListType(createTextLiteral('x')),
			b: createCompileTimeTupleType([builtinInteger]),
		}), true);
		expect(build()).to.equal(build());
	});
	it('verschiedene-reihenfolge-der-union-ist-ein-anderes-objekt-aber-gleich', () => {
		const first = createCompileTimeUnionType([builtinInteger, builtinText]);
		const second = createCompileTimeUnionType([builtinText, builtinInteger]);
		expect(first).to.not.equal(second);
		expect(typeEquals(first, second)).to.equal(true);
	});
	it('Parameterlisten sind nur mit gleichen Parametertypen gleich', () => {
		const untyped = createParametersType([{ name: 'a' }]);
		const typed = createParametersType([{ name: 'a', type: builtinInteger }]);
		expect(typeEquals(untyped, typed)).to.equal(false);
		// Andere Namen, weil das Ergebnis für beide Richtungen gemerkt wird.
		expect(typeEquals(createParametersType([{ name: 'b', type: builtinInteger }]), createParametersType([{ name: 'b' }]))).to.equal(false);
		expect(typeEquals(typed, createParametersType([{ name: 'a', type: builtinText }]))).to.equal(false);
	});
	it('Zugriff auf eine Position im Tupel vor einem offenen Rest', () => {
		const joined = createCompileTimeConcatType([
			createCompileTimeTupleType([builtinInteger, builtinText]),
			createParameterReference('rest', 0),
		]);
		expect(dereferenceIndexFromObject(2, joined)).to.equal(builtinText);
		// Dahinter hängt die Position vom offenen Rest ab, der Zugriff wartet auf ihn.
		expect(dereferenceIndexFromObject(3, joined)).to.equal(createCompileTimeAccessType(joined, 3));
	});
	it('Parameterlisten sind nur mit gleichem Rest-Typ gleich', () => {
		const integers = createCompileTimeListType(builtinInteger);
		const untyped = (name: string) => createParametersType([], { name: name });
		const typed = (name: string, type: CompileTimeType) => createParametersType([], { name: name, type: type });
		expect(typeEquals(untyped('a'), typed('a', integers))).to.equal(false);
		// Andere Namen, weil das Ergebnis für beide Richtungen gemerkt wird.
		expect(typeEquals(typed('b', integers), untyped('b'))).to.equal(false);
		expect(typeEquals(typed('c', integers), typed('c', createCompileTimeListType(builtinText)))).to.equal(false);
		// Verschiedene Objekte mit gleichem Inhalt: Gleiche Unions in anderer Reihenfolge sind nicht dasselbe Objekt.
		const firstUnion = createCompileTimeUnionType([builtinInteger, builtinText]);
		const secondUnion = createCompileTimeUnionType([builtinText, builtinInteger]);
		expect(typeEquals(typed('d', firstUnion), typed('d', secondUnion))).to.equal(true);
	});
	it('ein unreines Prädikat ist nicht einmal sich selbst gleich', () => {
		const createPredicate = (purity: 'pure' | 'impure', upperBound: CompileTimeType) => createCompileTimePredicateType(
			createCompileTimeFunctionType(createParametersType([{ name: 'a', type: builtinInteger }]), builtinBoolean, purity),
			upperBound, builtinNever, undefined);
		// Zwei Objekte, sonst entscheidet schon die Identität.
		expect(typeEquals(createPredicate('pure', builtinInteger), createPredicate('pure', positiveInteger))).to.equal(true);
		expect(typeEquals(createPredicate('impure', builtinInteger), createPredicate('impure', positiveInteger))).to.equal(false);
	});
	// Dieselbe Zahl steht in beiden Grenzen, das ist keine Rekursion.
	it('die Hülle eines Integer-Typs nutzt eine mehrfach vorkommende Grenze jedes Mal', () => {
		const ten = integerLiteral(10);
		const atMostTen = not(createCompileTimeBoundType('greater', 'integer', ten));
		const atLeastTen = not(createCompileTimeBoundType('less', 'integer', ten));
		expect(getIntegerHull(createCompileTimeIntersectionType([atMostTen, atLeastTen]), 100n)).to.deep.equal({ min: 10n, max: 10n });
	});
	// Der Vergleich nimmt an, dass das umgebende Paar gleich ist, sonst fände er kein Ende.
	it('zwei gleich gebaute rekursive Typen sind gleich', () => {
		const createNode = (name: string) => {
			const { symbol, result } = symbolWithoutType();
			const alias = createCompileTimeAliasType(name, symbol, result);
			setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(dictionary({ next: or([builtinEmpty, alias]) })) });
			return alias;
		};
		expect(typeEquals(createNode('First'), createNode('Second'))).to.equal(true);
	});
	it('dictionary-literale-mit-verschiedenem-aliasnamen-bleiben-getrennt', () => {
		const plain = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true);
		const named = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true, undefined, 'Named');
		expect(plain).to.not.equal(named);
		expect(typeEquals(plain, named)).to.equal(true);
	});
	it('unvollstaendige-und-vollstaendige-dictionaries-bleiben-getrennt', () => {
		expect(createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true))
			.to.not.equal(createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), false));
	});
	it('dictionary-literale-mit-anderer-feldreihenfolge-bleiben-getrennt', () => {
		const first = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger, b: builtinText }), true);
		const second = createCompileTimeDictionaryLiteralType(toRequiredFields({ b: builtinText, a: builtinInteger }), true);
		expect(first).to.not.equal(second);
		expect(Object.keys(asDictionaryLiteralType(first)!.Fields)).to.deep.equal(['a', 'b']);
		expect(Object.keys(asDictionaryLiteralType(second)!.Fields)).to.deep.equal(['b', 'a']);
	});
	it('dictionary-literale-mit-anderem-feldtyp-oder-feldnamen-bleiben-getrennt', () => {
		const base = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true);
		expect(createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinText }), true)).to.not.equal(base);
		expect(createCompileTimeDictionaryLiteralType(toRequiredFields({ b: builtinInteger }), true)).to.not.equal(base);
		expect(createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger, b: builtinInteger }), true)).to.not.equal(base);
		expect(createCompileTimeDictionaryLiteralType(toRequiredFields({}), true)).to.not.equal(base);
	});
	it('dictionary-literal-mit-gleichen-feldern-aus-neuem-objekt-ist-dasselbe', () => {
		const first = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true);
		const second = createCompileTimeDictionaryLiteralType(toRequiredFields({ a: builtinInteger }), true);
		expect(second).to.equal(first);
	});
	it('gleiche-funktionstypen-sind-dasselbe', () => {
		const first = createCompileTimeFunctionType(createParametersType([]), builtinInteger, 'pure');
		const second = createCompileTimeFunctionType(createParametersType([]), builtinInteger, 'pure');
		expect(second).to.equal(first);
	});
	it('funktionstypen-mit-anderer-purity-sind-verschieden', () => {
		const pure = createCompileTimeFunctionType(createParametersType([]), builtinInteger, 'pure');
		const impure = createCompileTimeFunctionType(createParametersType([]), builtinInteger, 'impure');
		expect(impure).to.not.equal(pure);
	});
	it('wert-als-typ-umschliesst-die-unveraenderte-quelle', () => {
		const reference = createCompileTimeAccessType(createParameterReference('T', 0), 'name');
		const asType = readAsType(reference);
		expect(asType.julType).to.equal('valueAsType');
		expect(asType.julType === 'valueAsType' && asType.Source).to.equal(reference);
		expect(readAsType(reference)).to.equal(asType);
	});
	it('wert-als-typ-zweimal-gelesen-bleibt-derselbe', () => {
		const asType = readAsType(createCompileTimeAccessType(createParameterReference('T', 0), 'name'));
		expect(readAsType(asType)).to.equal(asType);
	});
	// Die Funktion bekommt der Verweis erst nach dem Erzeugen: Sie muss auch über den Wert als Typ
	// erreichbar sein.
	it('wert-als-typ-eines-parameterverweises-teilt-den-verweis', () => {
		const reference = createParameterReference('T', 0);
		const asType = readAsType(reference);
		expect(asType.julType === 'valueAsType' && asType.Source).to.equal(reference);
	});
	// Ein Alias in Prüfung steht für Any, sein Hash ist aber noch nicht bekannt.
	it('union-duplikat-mit-alias-in-pruefung-im-inneren', () => {
		const { symbol, result } = symbolWithoutType();
		const inTuple = (type: CompileTimeType) => createCompileTimeTupleType([type]);
		const pending = inTuple(createCompileTimeAliasType('Pending', symbol, result));
		const any = inTuple(builtinAny);
		const text = inTuple(builtinText);
		expect(removeDuplicateChoices([text, pending, any])).to.deep.equal([text, pending]);
		expect(removeDuplicateChoices([text, any, pending])).to.deep.equal([text, any]);
	});
	it('union-duplikat-eines-alias-in-pruefung', () => {
		const { symbol, result } = symbolWithoutType();
		const first = createCompileTimeAliasType('Pending', symbol, result);
		clearTypeCaches();
		const second = createCompileTimeAliasType('Pending', symbol, result);
		expect(second).to.not.equal(first);
		expect(removeDuplicateChoices([first, builtinAny, second])).to.deep.equal([first, builtinAny]);
	});
	it('union-duplikate-rekursiver-typen', () => {
		const createNested = (createType: (self: CompileTimeType) => CompileTimeType) => {
			const { symbol, result } = symbolWithoutType();
			const alias = createCompileTimeAliasType('Pending', symbol, result);
			setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(createType(alias)) });
			return alias;
		};
		const list = () => createNested(self => createCompileTimeListType(self));
		const tuple = createNested(self => createCompileTimeTupleType([self, builtinText]));
		const first = list();
		expect(removeDuplicateChoices([first, tuple, list()])).to.deep.equal([first, tuple]);
	});
	it('nach-clear-sind-neue-typen-andere-objekte-aber-gleich', () => {
		const before = createCompileTimeListType(createTextLiteral('clear'));
		clearTypeCaches();
		const after = createCompileTimeListType(createTextLiteral('clear'));
		expect(after).to.not.equal(before);
		expect(typeEquals(before, after)).to.equal(true);
	});
	// Im Language Server wachsen die Ids über die ganze Sitzung.
	it('union-und-schnitt-werden-auch-bei-hohen-ids-gemerkt', () => {
		const integer = { ...builtinInteger, id: 2 ** 40 };
		const notZero = not(integerLiteral(0));
		const union = or([integer, builtinText]);
		const intersection = and([integer, notZero]);
		// Ohne Interning entstünde ein neues Objekt, dasselbe kommt nur aus dem Ergebnis-Cache.
		clearInternedTypes();
		expect(or([integer, builtinText])).to.equal(union);
		expect(and([integer, notZero])).to.equal(intersection);
	});
	it('zuweisbarkeit-eines-alias-in-pruefung-wird-nicht-gemerkt', () => {
		const { symbol, result } = symbolWithoutType();
		const alias = createCompileTimeAliasType('Pending', symbol, result);
		// Das Symbol wird noch geprüft: der Alias steht für Any, das Ergebnis ist unbekannt.
		expect(checkAssignability(alias, builtinInteger).assignable).to.equal('unknown');
		setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(builtinText) });
		expect(checkAssignability(alias, builtinInteger).assignable).to.equal('no');
	});
	it('schnitt-mit-alias-in-pruefung-wird-nicht-gemerkt', () => {
		const { symbol, result } = symbolWithoutType();
		const alias = createCompileTimeAliasType('PendingIntersection', symbol, result);
		expect(and([alias, builtinText])).to.not.equal(builtinNever);
		setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(builtinInteger) });
		expect(and([alias, builtinText])).to.equal(builtinNever);
	});
	it('union-mit-alias-in-pruefung-wird-nicht-gemerkt', () => {
		const { symbol, result } = symbolWithoutType();
		const alias = createCompileTimeAliasType('PendingUnion', symbol, result);
		const before = createNormalizedUnionType([alias, builtinText, createTextLiteral('x')]);
		setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(builtinText) });
		const after = createNormalizedUnionType([alias, builtinText, createTextLiteral('x')]);
		// Vorher blieb der Alias als undurchsichtige Choice stehen, danach fällt er in Text zusammen.
		expect(typeEquals(before, after)).to.equal(false);
	});
	it('anwendung-einer-typfunktion-auf-einen-alias-in-pruefung-wird-nicht-gemerkt', () => {
		const { symbol, result } = symbolWithoutType();
		const pending = createCompileTimeAliasType('PendingArgument', symbol, result);
		// WholePart = (T: Type) => And(T Integer)
		const typeFunction = symbolWithoutType();
		const identity = createFunctionIdentity(createParametersType([{ name: 'T', type: createCompileTimeTypeOfType(builtinAny) }]));
		setSymbolTypeInfo(typeFunction.result, typeFunction.symbol, {
			type: createClosedFunctionType(
				identity,
				createParametersType([{ name: 'T', type: createCompileTimeTypeOfType(builtinAny) }]),
				createCompileTimeTypeOfType(and([createParameterReference('T', 0, identity), builtinInteger])),
				'pure',
			),
		});
		const application = createCompileTimeAliasType(
			'WholePart', typeFunction.symbol, typeFunction.result, createCompileTimeTupleType([pending]));
		resolveAlias(application);
		setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(builtinText) });
		expect(resolveAlias(application)).to.equal(builtinNever);
	});
	it('aufloesung-eines-parameters-vor-dem-siegel-wird-nicht-gemerkt', () => {
		const identity = createUnsealedFunctionIdentity(builtinEmpty);
		const reference = createParameterReference('a', 0, identity);
		expect(getResolvedUpperBound(reference).julType).to.equal('any');
		sealFunctionIdentity(identity, createParametersType([{ name: 'a', type: builtinInteger }]));
		expect(getResolvedUpperBound(reference)).to.equal(builtinInteger);
	});
	it('verweise-auf-gleichnamige-parameter-verschiedener-funktionen-sind-verschieden', () => {
		const paramsType = createParametersType([{ name: 'x', type: builtinInteger }]);
		const first = createParameterReference('x', 0, createFunctionIdentity(paramsType));
		const second = createParameterReference('x', 0, createFunctionIdentity(paramsType));
		expect(typeEquals(first, second)).to.equal(false);
	});
	it('aufloesung-eines-versiegelten-parameters-ist-stabil', () => {
		const identity = createFunctionIdentity(createParametersType([{ name: 'a', type: builtinInteger }]));
		const reference = createParameterReference('a', 0, identity);
		expect(getResolvedUpperBound(reference)).to.equal(builtinInteger);
		expect(getResolvedUpperBound(reference)).to.equal(builtinInteger);
	});
});

describe('Wert-Terme', () => {
	const identity = createFunctionIdentity(createParametersType([
		{ name: 'values', type: createCompileTimeListType(builtinInteger) },
		{ name: 'd', type: createCompileTimeDictionaryType(builtinInteger) },
		{ name: 'a', type: builtinAny },
		{ name: 'x', type: builtinInteger },
	]));
	const values = createParameterReference('values', 0, identity);
	const d = createParameterReference('d', 1, identity);
	const a = createParameterReference('a', 2, identity);
	const x = createParameterReference('x', 3, identity);

	it('laenge-eines-parameters-wird-zum-term-seines-werts', () => {
		const lengthOf = createCompileTimeLengthOfType(values);
		const resolved = resolveValueTerms(lengthOf);
		expect(resolved.julType).to.equal('lengthOf');
		expect(resolved).to.not.equal(lengthOf);
		expect(typeEquals(resolved, getResolvedUpperBound(lengthOf))).to.equal(true);
	});
	it('laenge-mit-abstand-wird-zum-term-seines-werts', () => {
		const lengthOf = createCompileTimeLengthOfType(values, 1n);
		const resolved = resolveValueTerms(lengthOf);
		expect(resolved).to.not.equal(lengthOf);
		expect(typeEquals(resolved, getResolvedUpperBound(lengthOf))).to.equal(true);
	});
	it('schluessel-eines-parameters-werden-zum-term-seines-werts', () => {
		const keyOf = createCompileTimeKeyOfType(d);
		const resolved = resolveValueTerms(keyOf);
		expect(resolved.julType).to.equal('keyOf');
		expect(resolved).to.not.equal(keyOf);
		expect(typeEquals(resolved, getResolvedUpperBound(keyOf))).to.equal(true);
	});
	it('laenge-eines-feldpfads-wird-zum-term-seines-werts', () => {
		const record = dictionary({ past: createCompileTimeListType(builtinInteger) });
		const r = createParameterReference('r', 0, createFunctionIdentity(createParametersType([{ name: 'r', type: record }])));
		const lengthOf = createCompileTimeLengthOfType(createCompileTimeAccessType(r, 'past'));
		const resolved = resolveValueTerms(lengthOf);
		expect(resolved).to.not.equal(lengthOf);
		expect(typeEquals(resolved, getResolvedUpperBound(lengthOf))).to.equal(true);
	});
	it('die Länge eines Parameters liegt in sich selbst', () => {
		expectAssignable(createCompileTimeLengthOfType(values), createCompileTimeLengthOfType(values));
		// Nicht dasselbe Objekt, die Elemente stehen in anderer Reihenfolge.
		const lengthOfList = (...elements: CompileTimeType[]) =>
			createCompileTimeLengthOfType(createCompileTimeListType(createCompileTimeUnionType(elements)));
		expectAssignable(lengthOfList(builtinInteger, builtinText), lengthOfList(builtinText, builtinInteger));
	});
	it('parameter-bleibt-bei-den-wert-termen-roh', () => {
		expect(resolveValueTerms(values)).to.equal(values);
	});
	it('parameter-mit-literaltyp-wird-zum-literal', () => {
		const five = createParameterReference('n', 0, createFunctionIdentity(createParametersType([{ name: 'n', type: integerLiteral(5) }])));
		expect(resolveValueTerms(five)).to.equal(integerLiteral(5));
	});
	it('laenge-eines-parameters-ohne-term-bleibt-roh', () => {
		const lengthOf = createCompileTimeLengthOfType(a);
		expect(resolveValueTerms(lengthOf)).to.equal(lengthOf);
	});
	it('wert-term-unter-not-wird-ausgerechnet', () => {
		const lengthOf = createCompileTimeLengthOfType(values);
		const resolved = resolveValueTerms(not(createCompileTimeBoundType('greater', 'integer', lengthOf)));
		const expected = not(createCompileTimeBoundType('greater', 'integer', getResolvedUpperBound(lengthOf)));
		expect(typeEquals(resolved, expected)).to.equal(true);
	});
	it('neben-einem-wert-term-bleibt-ein-parameter-roh', () => {
		const lengthOf = createCompileTimeLengthOfType(values);
		const resolved = resolveValueTerms(or([x, lengthOf]));
		expect(typeEquals(resolved, or([x, getResolvedUpperBound(lengthOf)]))).to.equal(true);
	});
});

//#region Eigenschaften der Float-Bereiche

interface FloatRangeCase {
	type: CompileTimeType;
	/** Kleinster und größter Wert des Typs. */
	ends: [number, number];
}

function createRandomFloatTypes(seed: number) {
	const { int, pick, float } = createRandomPrimitives(seed);
	/** Float, ein Literal, eine Grenze oder And aus zwei Grenzen: Typen ohne Lücke. */
	const range = (): FloatRangeCase => {
		const first = float();
		const second = float();
		const low = Math.min(first, second);
		const high = Math.max(first, second);
		// Die Grenzen sind strikt, damit low und high selbst dazugehören, liegen sie eins daneben.
		const greater = greaterFloat(previousFloat(low));
		const less = lessFloat(nextFloat(high));
		const max = Number.MAX_VALUE;
		switch (int(4)) {
			case 0:
				return { type: builtinFloat, ends: [-max, max] };
			case 1:
				return { type: createFloatLiteral(low), ends: [low, low] };
			case 2:
				return low === -max
					? { type: builtinFloat, ends: [-max, max] }
					: { type: greater, ends: [low, max] };
			case 3:
				return high === max
					? { type: builtinFloat, ends: [-max, max] }
					: { type: less, ends: [-max, high] };
			default:
				return low === -max || high === max || low === high
					? { type: createFloatLiteral(low), ends: [low, low] }
					: { type: and([greater, less]), ends: [low, high] };
		}
	};
	/** Ein beliebig aus Or, And und Not zusammengesetzter Typ, für Checker und Laufzeit gleich gebaut. */
	const nested = (depth: number): { type: CompileTimeType; runtimeType: RuntimeType; } => {
		const value = float();
		switch (int(depth ? 6 : 3)) {
			case 0:
				return { type: builtinFloat, runtimeType: Float };
			case 1:
				return { type: createFloatLiteral(value), runtimeType: value };
			case 2:
				return { type: greaterFloat(value), runtimeType: GreaterFloat(value) };
			case 3:
				return { type: lessFloat(value), runtimeType: LessFloat(value) };
			case 4: {
				const first = nested(depth - 1);
				const second = nested(depth - 1);
				return { type: or([first.type, second.type]), runtimeType: Or(first.runtimeType, second.runtimeType) };
			}
			case 5: {
				const first = nested(depth - 1);
				const second = nested(depth - 1);
				return { type: and([first.type, second.type]), runtimeType: And(first.runtimeType, second.runtimeType) };
			}
			default: {
				const source = nested(depth - 1);
				return { type: and([builtinFloat, not(source.type)]), runtimeType: And(Float, Not(source.runtimeType)) };
			}
		}
	};
	return { int, pick, float, range, nested };
}

const expectForRandomFloatTypes = createPropertyCheck(createRandomFloatTypes, (value: unknown) =>
	typeof value === 'object' && value && 'type' in value
		? typeToString(value.type as CompileTimeType, 0, 0)
		: String(value));

const floatOperations = {
	add: (a: number, b: number) => a + b,
	subtract: (a: number, b: number) => a - b,
	multiply: (a: number, b: number) => a * b,
	divide: (a: number, b: number) => a / b,
};
const floatOperationNames = Object.keys(floatOperations) as (keyof typeof floatOperations)[];

function canOverflow(operation: keyof typeof floatOperations, first: CompileTimeType, second: CompileTimeType): boolean {
	const operands = operation === 'add' || operation === 'multiply'
		? [createCompileTimeTupleType([first, second])]
		: [first, second];
	return floatResultFromTypes(operation, operands) !== builtinFloat;
}

describe('Eigenschaften der Float-Bereiche', () => {
	it('zwischen x und nextFloat(x) liegt kein Float', () => {
		expectForRandomFloatTypes(values => {
			const value = values.float();
			const next = nextFloat(value);
			const middle = value + (next - value) / 2;
			return next > value
				&& previousFloat(next) === value
				&& (next === Infinity || middle === value || middle === next);
		});
	});
	it('ein Wert liegt genau dann in getFloatSet, wenn er zur Laufzeit den Typ erfüllt', () => {
		expectForRandomFloatTypes(values => {
			const { type, runtimeType } = values.nested(3);
			if (type === builtinNever) {
				return !_isOfType(values.float(), runtimeType);
			}
			const set = getFloatSet(type)!;
			const candidates = [
				values.float(),
				values.float(),
				...set.intervals.flatMap(({ min, max }) => [previousFloat(min), min, max, nextFloat(max)]),
			];
			return set.isFloat
				&& set.isExact
				&& candidates.every(value =>
					set.intervals.some(({ min, max }) => value >= min && value <= max) === _isOfType(value, runtimeType));
		});
	});
	// Darauf beruht, dass der Emitter a + b ohne Prüfung ausgibt.
	it('ohne Error im Rückgabetyp läuft keine Rechnung über', () => {
		let finiteCount = 0;
		expectForRandomFloatTypes(values => {
			const first = values.range();
			const second = values.range();
			const samplesOf = ({ ends: [low, high] }: FloatRangeCase) =>
				[low, high, 0, 5e-324, -5e-324, values.float(), values.float()].filter(value => value >= low && value <= high);
			const firstSamples = samplesOf(first);
			const secondSamples = samplesOf(second);
			return floatOperationNames.every(operation => {
				if (canOverflow(operation, first.type, second.type)) {
					return true;
				}
				finiteCount++;
				return firstSamples.every(a => secondSamples.every(b =>
					(operation === 'divide' && b === 0)
					|| Number.isFinite(floatOperations[operation](a, b))));
			});
		});
		// Sonst prüfte der Test unbemerkt nichts.
		expect(finiteCount).to.be.greaterThan(200);
	});
	it('mit Error im Rückgabetyp läuft eine Kombination der Enden über', () => {
		let overflowCount = 0;
		expectForRandomFloatTypes(values => {
			const first = values.range();
			const second = values.range();
			return floatOperationNames.every(operation => {
				const [low, high] = second.ends;
				// Ein Divisor ist nie 0, über die Null hinweg enden seine Teile bei ±5e-324.
				const secondEnds = operation === 'divide'
					? [low, high, 5e-324, -5e-324].filter(value => value !== 0 && value >= low && value <= high)
					: second.ends;
				if (!secondEnds.length
					|| !canOverflow(operation, first.type, second.type)) {
					return true;
				}
				overflowCount++;
				return first.ends.some(a => secondEnds.some(b =>
					!Number.isFinite(floatOperations[operation](a, b))));
			});
		});
		expect(overflowCount).to.be.greaterThan(200);
	});
});

//#endregion Eigenschaften der Float-Bereiche

//#region Gesetze der Typalgebra

/**
 * Zufällige Typen. Mit openLeaves stehen unter den Blättern auch offene Typen (Parameter, Zugriffe darauf),
 * jedes zweite Blatt ist dann einer davon.
 */
function createRandomTypes(seed: number, openLeaves?: readonly CompileTimeType[]) {
	const { int, pick } = createRandomPrimitives(seed);
	const primitives = [
		builtinInteger, builtinFloat, builtinText, builtinBoolean, builtinBlob, builtinDate, builtinError,
		builtinFraction, builtinDecimal,
	];
	const leaf = (): CompileTimeType => {
		if (openLeaves && int(1)) {
			return pick(openLeaves);
		}
		switch (int(7)) {
			case 0:
			case 1:
				return pick(primitives);
			case 2:
				return pick([builtinAny, builtinNever, builtinEmpty]);
			case 3:
				return integerLiteral(int(4) - 2);
			case 4:
				return createTextLiteral(pick(['', 'a', 'b']));
			case 5:
				return pick([createBooleanLiteral(true), createBooleanLiteral(false), createFloatLiteral(pick([0, 0.5, 1]))]);
			case 6:
				return pick([greaterInteger, lessInteger])(int(4) - 2);
			default:
				return pick([greaterFloat, lessFloat])(int(2) - 1);
		}
	};
	const type = (depth: number): CompileTimeType => {
		const inner = () => type(depth - 1);
		switch (depth ? int(10) : 0) {
			case 0:
			case 1:
				return leaf();
			case 10:
				// Unbekannt bis auf einen ausgeschlossenen Teil, wie nach dem Verengen eines Any.
				return and([builtinAny, not(inner())]);
			case 2:
				return createCompileTimeListType(inner());
			case 3:
				return createCompileTimeTupleType(pick([() => [inner()], () => [inner(), inner()]])());
			case 4:
				return createCompileTimeDictionaryType(inner());
			case 5:
				return dictionary(pick([() => ({ a: inner() }), () => ({ b: inner() }), () => ({ a: inner(), b: inner() })])());
			case 6:
				return or([inner(), inner()]);
			case 7:
				return and([inner(), inner()]);
			case 8:
				return not(inner());
			default:
				return callback(inner(), inner());
		}
	};
	return { type: () => type(2) };
}

const callback = (parameterType: CompileTimeType, returnType: CompileTimeType) =>
	createCompileTimeFunctionType(createParametersType([{ name: 'x', type: parameterType }]), returnType, 'pure');

const formatType = (type: CompileTimeType) => typeToString(type, 0, 0);

const expectForRandomTypes = createPropertyCheck(createRandomTypes, formatType);

/** Zahlen, Grenzen und ihr Not, woraus Bereiche entstehen. */
const expectForRandomNumberTypes = createPropertyCheck(seed => {
	const { int, pick } = createRandomPrimitives(seed);
	const leaves = [
		() => builtinInteger,
		() => builtinFloat,
		() => integerLiteral(int(4) - 2),
		() => createFloatLiteral(pick([-1.5, 0, 0.5, 2])),
		() => pick([greaterInteger, lessInteger, greaterFloat, lessFloat])(int(4) - 2),
	];
	const leaf = () => pick(leaves)();
	return {
		type: () => pick([leaf, leaf, () => not(leaf())])(),
		withoutNot: leaf,
	};
}, formatType);

/** Or, And und Not aus Zahlen und Grenzen: Manche Mengen entstehen dabei in mehreren Schreibweisen. */
const expectForRandomNumberSets = createPropertyCheck(seed => {
	const { int, pick } = createRandomPrimitives(seed);
	const leaves = [
		() => builtinInteger,
		() => builtinFloat,
		() => integerLiteral(int(4) - 2),
		() => createFloatLiteral(pick([-1.5, -1, 0, 0.5, 2])),
		() => pick([greaterInteger, lessInteger])(int(4) - 2),
		() => pick([greaterFloat, lessFloat])(int(4) - 2),
	];
	const type = (depth: number): CompileTimeType => {
		const inner = () => type(depth - 1);
		return depth
			? pick([
				() => pick(leaves)(),
				() => not(inner()),
				() => or([inner(), inner()]),
				() => and([inner(), inner()]),
				() => and([inner(), inner()]),
			])()
			: pick(leaves)();
	};
	return { type: () => type(2) };
}, formatType);

/** Ein Bereich ganzer Zahlen und mehrere Listen von Bedingungen, deren Schnitt er ist. */
const expectForRandomIntegerRanges = createPropertyCheck(seed => {
	const { int, pick } = createRandomPrimitives(seed);
	const createSpelling = (min: number | undefined, max: number | undefined) => {
		const isBounded = min !== undefined && max !== undefined;
		const lower = min === undefined ? [] : pick([
			() => [greaterInteger(min - 1)],
			() => [greaterInteger(min - 2), not(integerLiteral(min - 1))],
			() => [greaterInteger(min - 3), not(or([integerLiteral(min - 1), integerLiteral(min - 2)]))],
			() => [not(lessInteger(min))],
			// Float lässt die ganzen Zahlen jenseits des sicheren Bereichs weg, das gilt nur mit beiden Grenzen als dieselbe Menge.
			...isBounded ? [() => [greaterFloat(min - 0.5)], () => [not(lessFloat(min)), builtinFloat]] : [],
		])();
		const upper = max === undefined ? [] : pick([
			() => [lessInteger(max + 1)],
			() => [lessInteger(max + 2), not(integerLiteral(max + 1))],
			() => [not(greaterInteger(max))],
			...isBounded ? [() => [lessFloat(max + 1)], () => [not(greaterFloat(max)), builtinFloat]] : [],
		])();
		const conditions = [builtinInteger, ...lower, ...upper];
		return pick([conditions, [...conditions].reverse(), [and(lower), builtinInteger, and(upper)]]);
	};
	return {
		range: () => {
			const min = pick([undefined, int(6) - 3]);
			const max = pick([undefined, (min ?? 0) + int(4)]);
			return {
				expected: and([
					builtinInteger,
					...min === undefined ? [] : [greaterInteger(min - 1)],
					...max === undefined ? [] : [lessInteger(max + 1)],
				]),
				spellings: Array.from({ length: 4 }, () => createSpelling(min, max)),
			};
		},
	};
}, ({ expected, spellings }: { expected: CompileTimeType; spellings: CompileTimeType[][]; }) =>
	`${formatType(expected)}: ${spellings.map(spelling => spelling.map(formatType).join(' ')).join(' | ')}`);

const expectForRandomNumbers = createPropertyCheck(seed => {
	const { int, pick, float } = createRandomPrimitives(seed);
	const kinds: (() => number | bigint)[] = [
		() => int(20) - 10,
		() => (int(40) - 20) / 4,
		float,
		() => pick([1n, -1n]) * (2n ** 53n + BigInt(int(1000))),
	];
	return { number: () => pick(kinds)() };
});

/**
 * Parameter einer Funktion mit verschiedenen Schranken. Ein Parameter steht für das Argument eines beliebigen
 * Aufrufers, Gesetze über Teilmengen gelten für ihn genauso wie für einen festen Typ.
 */
const openParameters = (() => {
	const parameters = {
		p: builtinInteger,
		q: builtinText,
		r: or([integerLiteral(1), createTextLiteral('b')]),
		s: dictionary({ a: builtinInteger, b: builtinText }),
		t: createCompileTimeListType(builtinInteger),
		u: createCompileTimeTupleType([builtinInteger, builtinInteger]),
		w: or([builtinEmpty, createCompileTimeListType(builtinText)]),
	};
	const identity = createFunctionIdentity(createParametersType(
		Object.entries(parameters).map(([name, type]) => ({ name: name, type: type }))));
	const references = Object.fromEntries(Object.keys(parameters).map((name, index) =>
		[name, createParameterReference(name, index, identity)])) as Record<keyof typeof parameters, CompileTimeType>;
	const elementTypeOf = (collection: CompileTimeType) => createCompileTimeValueAsType(
		createCompileTimeAccessType(createCompileTimeTypeOfType(collection), 'ElementType'));
	const leaves = [
		...Object.values(references),
		createCompileTimeAccessType(references.s, 'a'),
		createCompileTimeAccessType(references.u, 1),
		elementTypeOf(references.t),
	];
	return { references, leaves, elementTypeOf };
})();

/**
 * Ein Element einer Kollektion gegen einen Typ, der Elemente und Elementtypen zweier Parameter c und d nennt,
 * dazu Argumente, die die Schranken der Parameter ausschöpfen.
 */
const expectForRandomElements = createPropertyCheck(seed => {
	const { int, pick } = createRandomPrimitives(seed);
	const one = integerLiteral(1);
	const two = integerLiteral(2);
	const letter = createTextLiteral('a');
	const tuple = createCompileTimeTupleType;
	const lists = [createCompileTimeListType(builtinInteger), tuple([one]), tuple([two]), tuple([one, two]), tuple([two, one])];
	const kinds: { bound: CompileTimeType; keys: (string | number)[]; arguments: CompileTimeType[]; }[] = [
		{ bound: lists[0]!, keys: [1, 2], arguments: lists },
		{ bound: or([builtinEmpty, lists[0]!]), keys: [1, 2], arguments: [builtinEmpty, ...lists] },
		{ bound: tuple([builtinInteger, builtinText]), keys: [1, 2], arguments: [tuple([one, letter]), tuple([two, letter]), tuple([builtinInteger, builtinText])] },
		{ bound: tuple([builtinInteger, builtinInteger]), keys: [1, 2], arguments: [tuple([one, two]), tuple([two, one]), tuple([builtinInteger, builtinInteger])] },
		{
			bound: createCompileTimeDictionaryType(builtinInteger),
			keys: ['a', 'b'],
			arguments: [createCompileTimeDictionaryType(builtinInteger), dictionary({ a: one }), dictionary({ b: two }), dictionary({ a: one, b: two }), dictionary({ a: two, b: one })],
		},
		{
			bound: dictionary({ a: builtinInteger, b: builtinInteger }),
			keys: ['a', 'b'],
			arguments: [dictionary({ a: one, b: two }), dictionary({ a: two, b: one }), dictionary({ a: builtinInteger, b: builtinInteger })],
		},
	];
	return {
		question: () => {
			const parameters = [pick(kinds), pick(kinds)];
			const references = parameters.map((_parameter, index) => createBoundParameterReference(['c', 'd'][index]!, index, 0));
			const element = () => {
				const index = int(1);
				return createCompileTimeAccessType(references[index]!, pick(parameters[index]!.keys));
			};
			const elementType = () => createCompileTimeValueAsType(
				createCompileTimeAccessType(createCompileTimeTypeOfType(pick(references)), 'ElementType'));
			const target = pick([element, elementType, elementType])();
			return {
				functionType: createCompileTimeFunctionType(
					createParametersType(parameters.map((parameter, index) => ({ name: ['c', 'd'][index]!, type: parameter.bound }))),
					builtinAny,
					'pure') as CompileTimeFunctionType,
				argumentLists: parameters[0]!.arguments.flatMap(first => parameters[1]!.arguments.map(second => tuple([first, second]))),
				source: element(),
				target: pick([() => target, () => or([builtinEmpty, target]), () => or([one, target]), () => or([builtinEmpty, builtinText, target])])(),
			};
		},
	};
}, ({ functionType, source, target }: { functionType: CompileTimeType; source: CompileTimeType; target: CompileTimeType; }) =>
	`${formatType(functionType)}: ${formatType(source)} gegen ${formatType(target)}`);

const expectForRandomOpenTypes = createPropertyCheck(seed => createRandomTypes(seed, openParameters.leaves), formatType);

/**
 * Prüft, dass eine Teilmenge nie abgelehnt wird. 'unknown' ist kein Verstoß, muss aber die Ausnahme bleiben, sonst
 * prüfte der Test unbemerkt nichts.
 */
const expectSubtypeForRandomTypes = reportAtCaller((
	getPairs: (values: ReturnType<typeof createRandomTypes>, copies: ReturnType<typeof createRandomTypes>) => [type: CompileTimeType, superType: CompileTimeType][],
	expectForValues: typeof expectForRandomTypes = expectForRandomTypes,
) => {
	const counts = { yes: 0, no: 0, unknown: 0 };
	expectForValues((values, copies) =>
		getPairs(values, copies).every(([type, superType]) => {
			const answer = subtypeRelation(type, superType);
			counts[answer]++;
			return answer !== 'no';
		}));
	expect(counts.yes).to.be.greaterThan(200);
	expect(counts.unknown).to.be.lessThan(counts.yes / 10);
});

describe('große Unions', () => {
	/** Vereinigt verschiedene Typen, davon jeden zweimal, und zählt die Vergleiche. */
	const expectFewComparisons = reportAtCaller((createType: (index: number, copy: boolean) => CompileTimeType) => {
		const count = 1000;
		const indexes = Array.from({ length: count }, (_, index) => index);
		const choices = [false, true].flatMap(copy => indexes.map(index => createType(index, copy)));
		const before = checkerStats.typeComparisons;
		const union = or(choices);
		expect(union.julType === 'or' && union.ChoiceTypes.length).to.equal(count);
		expect(checkerStats.typeComparisons - before).to.be.lessThan(count * 10);
	});
	// Gleich, aber nicht dasselbe Objekt: 1 und 1f.
	const wholeNumber = (index: number, copy: boolean) => copy ? createFloatLiteral(index) : integerLiteral(index);
	it('Zahlen', () => {
		expectFewComparisons(wholeNumber);
	});
	it('Texte', () => {
		expectFewComparisons(index => createTextLiteral(`text ${index}`));
	});
	it('Tupel', () => {
		expectFewComparisons((index, copy) => createCompileTimeTupleType([builtinText, wholeNumber(index, copy)]));
	});
	it('Listen', () => {
		expectFewComparisons((index, copy) => createCompileTimeListType(wholeNumber(index, copy)));
	});
	it('Records, die sich in einem Feld unterscheiden, in anderer Reihenfolge der Felder', () => {
		expectFewComparisons((index, copy) => copy
			? dictionary({ value: builtinInteger, type: createTextLiteral(`type ${index}`) })
			: dictionary({ type: createTextLiteral(`type ${index}`), value: builtinInteger }));
	});
	it('Records, die sich erst in einem inneren Record unterscheiden', () => {
		expectFewComparisons((index, copy) => dictionary({ inner: dictionary({ id: wholeNumber(index, copy) }) }));
	});
});

describe('Gesetze der Typalgebra', () => {
	it('typeEquals ist reflexiv, auch für einen gleich gebauten Typ', () => {
		expectForRandomTypes((values, copies) => typeEquals(values.type(), copies.type()));
	});
	it('typeEquals ist symmetrisch', () => {
		expectForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			return typeEquals(first, second) === typeEquals(second, first);
		});
	});
	it('Or ist idempotent', () => {
		expectForRandomTypes(values => {
			const first = values.type();
			const union = or([first, values.type()]);
			return typeEquals(or([first, first]), first)
				&& typeEquals(or([union, union]), union)
				&& typeEquals(or([union, first]), union);
		});
	});
	it('And ist idempotent', () => {
		expectForRandomTypes(values => {
			const first = values.type();
			const intersection = and([first, values.type()]);
			return typeEquals(and([first, first]), first)
				&& typeEquals(and([intersection, intersection]), intersection)
				&& typeEquals(and([intersection, first]), intersection);
		});
	});
	it('die Reihenfolge in Or ist egal', () => {
		expectForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			return typeEquals(or([first, second]), or([second, first]));
		});
	});
	it('Or behält neben derselben Menge die unbekannte Seite', () => {
		const known = not(createBooleanLiteral(false));
		const unknown = and([builtinAny, known]);
		expect(formatType(or([unknown, known]))).to.equal('And(Any Not(false))');
		expect(formatType(or([known, unknown]))).to.equal('And(Any Not(false))');
	});
	it('Or behält die unbekannte Seite auch in einem Tupel', () => {
		const known = not(createBooleanLiteral(false));
		const unknown = and([builtinAny, known]);
		expect(formatType(or([createCompileTimeTupleType([unknown]), createCompileTimeTupleType([known])]))).to.equal('[And(Any Not(false))]');
		expect(formatType(or([createCompileTimeTupleType([known]), createCompileTimeTupleType([unknown])]))).to.equal('[And(Any Not(false))]');
	});
	it('And behält neben derselben Menge die unbekannte Seite', () => {
		const known = not(createBooleanLiteral(false));
		const unknown = and([builtinAny, known]);
		expect(formatType(and([unknown, known]))).to.equal('And(Any Not(false))');
		expect(formatType(and([known, unknown]))).to.equal('And(Any Not(false))');
	});
	it('das Not eines Unbekannten ohne X ist X', () => {
		expect(formatType(not(and([builtinAny, not(builtinText)])))).to.equal('Text');
		expect(formatType(not(and([not(builtinText), builtinAny])))).to.equal('Text');
	});
	it('ein Unbekanntes ohne X ist mit X zusammen Any', () => {
		expect(or([and([builtinAny, not(integerLiteral(1))]), builtinInteger])).to.equal(builtinAny);
		expect(or([builtinInteger, and([builtinAny, not(integerLiteral(1))])])).to.equal(builtinAny);
	});
	it('zwei Unbekannte mit verschiedenen Ausnahmen sind zusammen Any', () => {
		expect(or([and([builtinAny, not(integerLiteral(0))]), and([builtinAny, not(integerLiteral(1))])])).to.equal(builtinAny);
	});
	// Gespeichert wird Not(Or(A B)), gelesen werden muss es wie die einzelnen Bedingungen.
	it('And(X Not(Or(A B))) liest sich wie And(X Not(A) Not(B))', () => {
		let boundedCount = 0;
		expectForRandomNumberTypes(values => {
			const base = values.withoutNot();
			// Ein Not darin entsteht beim Zusammenfassen nicht: Not(Not(A)) ist A.
			const first = values.withoutNot();
			const second = values.withoutNot();
			const target = values.type();
			const separate = createCompileTimeIntersectionType([base, not(first), not(second)]);
			const joined = createCompileTimeIntersectionType([base, createCompileTimeComplementType(createCompileTimeUnionType([first, second]))]);
			const read = (type: CompileTimeType) => inspect([
				getIntegerHull(type, undefined),
				getFloatSet(type),
				formatType(addFromTypes(createCompileTimeTupleType([type, integerLiteral(1)]))),
			], { depth: null });
			const hull = getIntegerHull(separate, undefined);
			if (hull.min !== undefined
				&& hull.max !== undefined) {
				boundedCount++;
			}
			return read(joined) === read(separate)
				&& (subtypeRelation(separate, target) !== 'yes' || subtypeRelation(joined, target) === 'yes');
		});
		expect(boundedCount).to.be.greaterThan(20);
	});
	it('And lässt aus einem Not weg, was ohnehin nicht vorkommt', () => {
		expect(formatType(and([builtinInteger, not(or([builtinText, integerLiteral(0)]))]))).to.equal('And(Integer Not(0))');
		expect(formatType(and([builtinBoolean, not(or([builtinText, createBooleanLiteral(true)]))]))).to.equal('false');
	});
	it('ein And aus zwei Not ist das Not der Vereinigung', () => {
		const first = not(integerLiteral(1));
		const second = not(builtinText);
		expect(typeEquals(and([first, second]), not(or([integerLiteral(1), builtinText])))).to.equal(true);
	});
	it('eine Union verliert dieselben Duplikate wie beim Vergleich jeder Choice mit jeder', () => {
		let duplicateCount = 0;
		expectForRandomTypes((values, copies) => {
			// Wenige verschiedene Typen, dieselben noch einmal gebaut und als Alias, damit es Duplikate gibt.
			const types = Array.from({ length: 4 }, () => values.type());
			const sameTypes = types.map(() => copies.type());
			const aliases = types.map(type => {
				const parsed = parseCode('A = Integer', 'alias.jul');
				const symbol = parsed.syntax.symbols['A']!;
				const result = createCheckResult(parsed);
				setSymbolTypeInfo(result, symbol, { type: createCompileTimeTypeOfType(type) });
				return createCompileTimeAliasType('A', symbol, result);
			});
			const inTuple = (type: CompileTimeType) => createCompileTimeTupleType([type]);
			const choices = [...types, ...aliases, ...sameTypes, ...aliases.map(inTuple), ...types.map(inTuple)];
			const expected: CompileTimeType[] = [];
			choices.forEach(choice => {
				if (!expected.some(other => typeEquals(choice, other))) {
					expected.push(choice);
				}
			});
			const actual = removeDuplicateChoices(choices);
			duplicateCount += choices.length - actual.length;
			return actual.length === expected.length
				&& actual.every((choice, index) => choice === expected[index]);
		});
		expect(duplicateCount).to.be.greaterThan(1000);
	});
	it('die Reihenfolge in And ist egal', () => {
		expectForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			return typeEquals(and([first, second]), and([second, first]));
		});
	});
	it('eine ausgeschlossene Zahl am Rand verschiebt die Grenze', () => {
		expect(formatType(and([greaterInteger(1), not(integerLiteral(2))]))).to.equal('GreaterInteger(2)');
		expect(formatType(and([not(integerLiteral(2)), greaterInteger(1)]))).to.equal('GreaterInteger(2)');
		expect(formatType(and([lessInteger(3), not(or([integerLiteral(1), integerLiteral(2)]))]))).to.equal('LessInteger(1)');
	});
	it('eine ausgeschlossene Zahl im Inneren bleibt stehen', () => {
		expect(formatType(and([greaterInteger(1), not(integerLiteral(3))]))).to.equal('And(GreaterInteger(1) Not(3))');
	});
	it('ganze Zahlen ohne die ab einer Grenze sind die unter der Grenze', () => {
		expect(formatType(and([builtinInteger, not(greaterInteger(3))]))).to.equal('LessInteger(4)');
		expect(formatType(and([not(lessInteger(3)), builtinInteger]))).to.equal('GreaterInteger(2)');
	});
	it('ganze Zahlen, die auch Float sind, haben ganzzahlige Grenzen', () => {
		expect(formatType(and([builtinInteger, greaterFloat(1.5)]))).to.equal('And(GreaterInteger(1) Float)');
		expect(formatType(and([greaterFloat(1), greaterInteger(-2)]))).to.equal('And(GreaterInteger(1) Float)');
		expect(formatType(and([lessFloat(3), greaterInteger(0)]))).to.equal('And(GreaterInteger(0) LessInteger(3))');
		expect(formatType(and([and([builtinInteger, builtinFloat]), not(greaterFloat(0))]))).to.equal('And(LessInteger(1) Float)');
	});
	it('ein ausgeschlossener Float-Bereich gilt für ganze Zahlen im sicheren Bereich', () => {
		const floatsFromOne = and([greaterInteger(0), builtinFloat]);
		expect(formatType(and([floatsFromOne, not(greaterFloat(1))]))).to.equal('1');
		expect(formatType(and([and([greaterInteger(1), builtinFloat]), not(greaterFloat(1))]))).to.equal('Never');
		expect(formatType(and([greaterInteger(-1), lessInteger(2), not(greaterFloat(-1))]))).to.equal('Never');
		// Die ganzen Zahlen ab 2^53 sind keine Floats und bleiben übrig.
		expect(formatType(and([greaterInteger(-1), not(greaterFloat(-1))]))).to.equal('GreaterInteger(9007199254740991)');
	});
	it('von Not(Or(Float LessInteger(1))) und Not(LessInteger(2)) bleibt unabhängig von der Reihenfolge dasselbe', () => {
		const first = not(or([builtinFloat, lessInteger(1)]));
		const second = not(lessInteger(2));
		expect(typeEquals(and([first, second]), and([second, first]))).to.equal(true);
	});
	it('eine ganze Zahl zwischen zwei Float-Bereichen schließt die Lücke', () => {
		expect(formatType(or([lessFloat(0), integerLiteral(0), greaterFloat(0)]))).to.equal('Float');
		expect(formatType(or([lessFloat(0), greaterFloat(0), integerLiteral(1)]))).to.equal('Or(LessFloat(0f) GreaterFloat(0f))');
	});
	it('ein Float-Bereich zwischen zwei Bereichen ganzer Zahlen schließt die Lücke', () => {
		expect(formatType(or([greaterFloat(-1), greaterInteger(0), lessInteger(0)]))).to.equal('Or(Integer GreaterFloat(-1f))');
		// Die 1 fehlt.
		expect(formatType(or([lessFloat(1), greaterInteger(1), lessInteger(0)]))).to.equal('Or(LessFloat(1f) GreaterInteger(1) LessInteger(0))');
	});
	it('And zweier Or, die alle ganzen Zahlen enthalten, ist in jeder Reihenfolge dasselbe', () => {
		const first = or([lessFloat(-1), greaterInteger(-2), not(builtinFloat)]);
		const second = or([greaterInteger(-1), lessInteger(-1), builtinFloat]);
		expect(typeEquals(and([first, second]), and([second, first]))).to.equal(true);
	});
	it('jede Schreibweise eines Bereichs ganzer Zahlen ergibt denselben Typ', () => {
		expectForRandomIntegerRanges(values => {
			const { expected, spellings } = values.range();
			return spellings.every(spelling => typeEquals(and(spelling), expected));
		});
	});
	// Ein Float ist nur im sicheren Bereich auch eine ganze Zahl. Not(GreaterFloat(2f)) lässt die ganzen Zahlen darüber stehen.
	it('ganze Zahlen ohne einen Float-Bereich haben in jeder Reihenfolge dieselbe Schreibweise', () => {
		const withoutTwo = and([builtinInteger, not(integerLiteral(2))]);
		const conditions = [greaterInteger(0), not(greaterFloat(2)), withoutTwo];
		expect(formatType(and(conditions))).to.equal('And(GreaterInteger(0) Not(GreaterFloat(1f)))');
		expect(formatType(and([...conditions].reverse()))).to.equal('And(GreaterInteger(0) Not(GreaterFloat(1f)))');
	});
	it('bleibt nur die Seite über dem sicheren Bereich, ist sie eine Grenze', () => {
		const range = and([greaterInteger(1), not(greaterFloat(2))]);
		const withoutTwo = and([builtinInteger, not(integerLiteral(2))]);
		expect(formatType(and([withoutTwo, range]))).to.equal('GreaterInteger(9007199254740991)');
		expect(formatType(and([range, withoutTwo]))).to.equal('GreaterInteger(9007199254740991)');
	});
	it('ganze Zahlen ohne Float haben in jeder Reihenfolge dieselbe Schreibweise', () => {
		const conditions = [builtinInteger, not(greaterFloat(2)), not(lessFloat(3))];
		expect(formatType(and(conditions))).to.equal('And(Integer Not(Float))');
		expect(formatType(and([...conditions].reverse()))).to.equal('And(Integer Not(Float))');
	});
	it('ganze Zahlen passen auf ein Or, das ihren Float-Teil und den Rest getrennt abdeckt', () => {
		const target = or([not(lessFloat(1)), lessFloat(0)]);
		expect(subtypeRelation(lessInteger(-1), target)).to.equal('yes');
		expect(subtypeRelation(builtinInteger, target)).to.equal('no');
	});
	it('ausgeschlossene Zahlen und Float-Bereiche stehen der Größe nach', () => {
		const conditions = [not(greaterFloat(5)), not(integerLiteral(2)), not(lessFloat(0)), not(integerLiteral(1)), builtinInteger];
		const expected = 'And(Integer Not(Or(LessFloat(0f) 1 2 GreaterFloat(5f))))';
		expect(formatType(and(conditions))).to.equal(expected);
		expect(formatType(and([...conditions].reverse()))).to.equal(expected);
	});
	it('von zwei Schreibweisen derselben Zahlen bleibt die einfachere', () => {
		const range = createCompileTimeTupleType([and([greaterInteger(-1), lessInteger(2)])]);
		const listed = createCompileTimeTupleType([or([integerLiteral(0), integerLiteral(1)])]);
		expect(formatType(and([range, listed]))).to.equal('[Or(0 1)]');
		expect(formatType(or([listed, range]))).to.equal('[Or(0 1)]');
	});
	it('von zwei Schreibweisen derselben Zahlen bleibt immer dieselbe', () => {
		expectForRandomNumberSets(values => {
			// Zwei zufällige Mengen sind selten gleich, deshalb je Runde alle Paare aus mehreren.
			const types = Array.from({ length: 6 }, () => values.type());
			return types.every((first, index) => types.slice(index + 1).every(second =>
				typeEquals(or([first, second]), or([second, first]))
				&& typeEquals(and([first, second]), and([second, first]))));
		});
	});
	it('jeder Typ ist Teilmenge von sich selbst', () => {
		expectSubtypeForRandomTypes((values, copies) => [[values.type(), copies.type()]]);
	});
	it('A und B sind Teilmenge von Or(A B)', () => {
		expectSubtypeForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			const union = or([first, second]);
			return [[first, union], [second, union]];
		});
	});
	it('And(A B) ist Teilmenge von A und B', () => {
		expectSubtypeForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			const intersection = and([first, second]);
			return [[intersection, first], [intersection, second]];
		});
	});
	it('Teilmenge ist transitiv', () => {
		expectSubtypeForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			const third = values.type();
			// Zufällige Typen liegen selten ineinander, Or und And liefern die Ketten.
			const chains = [
				[first, second, third],
				[and([first, second]), first, or([first, third])],
				[first, or([first, second]), or([first, second, third])],
			] as const;
			return chains
				.filter(([low, middle, high]) => subtypeRelation(low, middle) === 'yes' && subtypeRelation(middle, high) === 'yes')
				.map(([low, , high]) => [low, high]);
		});
	});
	it('an der Parameterposition kehrt sich die Teilmenge um', () => {
		let reversedCount = 0;
		expectForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			return [[first, second], [first, or([first, second])], [and([first, second]), second]].every(([low, high]) => {
				if (subtypeRelation(low!, high!) !== 'yes'
					|| subtypeRelation(high!, low!) !== 'no') {
					return true;
				}
				reversedCount++;
				return subtypeRelation(callback(high!, builtinText), callback(low!, builtinText)) === 'yes'
					&& subtypeRelation(callback(low!, builtinText), callback(high!, builtinText)) === 'no';
			});
		});
		expect(reversedCount).to.be.greaterThan(200);
	});
	it('für Zahlen antwortet die Typalgebra wie die Laufzeit', () => {
		const numberTypes: [type: CompileTimeType, runtimeType: RuntimeType][] = [
			[builtinInteger, Integer],
			[builtinFloat, Float],
			[not(builtinInteger), Not(Integer)],
			[not(builtinFloat), Not(Float)],
			[greaterInteger(0), GreaterInteger(0)],
			[lessInteger(0), LessInteger(0)],
			[greaterFloat(0), GreaterFloat(0)],
			[lessFloat(0.5), LessFloat(0.5)],
			[and([builtinInteger, builtinFloat]), And(Integer, Float)],
			[and([builtinFloat, not(builtinInteger)]), And(Float, Not(Integer))],
			[and([builtinInteger, not(builtinFloat)]), And(Integer, Not(Float))],
		];
		expectForRandomNumbers(({ number }) => {
			const value = number();
			// Ein bigint ist zur Laufzeit nur ohne sicheren Bereich kanonisch.
			const literal = typeof value === 'bigint'
				? createIntegerLiteral(value)
				: createFloatLiteral(value);
			return numberTypes.every(([type, runtimeType]) =>
				subtypeRelation(literal, type) === (_isOfType(value, runtimeType) ? 'yes' : 'no'));
		});
	});
	//#region Funde als Beispiele
	it('ein Not ohne Schnittmenge fällt neben einem Record weg, auch an erster Stelle', () => {
		const record = dictionary({ a: builtinInteger });
		expect(and([record, not(builtinText)])).to.equal(record);
		expect(and([not(builtinText), record])).to.equal(record);
	});
	it('Or aus einer Union und ihrem Not ist Any', () => {
		const union = or([integerLiteral(1), createTextLiteral('')]);
		expect(or([not(union), union])).to.equal(builtinAny);
	});
	it('Or aus einem Not und einer Obermenge des Ausgeschlossenen ist Any', () => {
		expect(or([not(integerLiteral(2)), greaterFloat(0)])).to.equal(builtinAny);
		expect(or([not(or([integerLiteral(2), createTextLiteral('a')])), builtinText, greaterInteger(0)])).to.equal(builtinAny);
	});
	it('Or aus einem Not und einem Teil des Ausgeschlossenen ist nicht Any', () => {
		expect(or([not(builtinInteger), integerLiteral(2)]).julType).to.equal('or');
	});
	it('ein Schnitt mit dem Not einer Union liegt in diesem Not', () => {
		const excluded = not(or([integerLiteral(1), createTextLiteral('')]));
		expectAssignable(and([builtinText, excluded]), excluded);
	});
	it('zwischen 0 und 1 liegt keine ganze Zahl, das zeigen erst beide Grenzen zusammen', () => {
		const range = and([greaterFloat(0), lessFloat(1)]);
		expectAssignable(range, not(builtinInteger));
		expectAssignable(and([not(builtinInteger), range]), not(builtinInteger));
	});
	it('ein Float-Bereich mit einer ganzen Zahl passt nicht zu Not(Integer)', () => {
		expect(subtypeRelation(and([greaterFloat(0), lessFloat(1.5)]), not(builtinInteger))).to.equal('no');
	});
	it('Records mit verschiedenen Feldern haben keinen gemeinsamen Wert, auch wenn ein Feld Empty zulässt', () => {
		expect(and([dictionary({ a: builtinEmpty }), dictionary({ b: builtinEmpty })])).to.equal(builtinNever);
	});
	it('Records mit verschiedenen Feldern überlappen nicht, auch wenn ein Feld Empty zulässt', () => {
		const withOptionalValue = dictionary({ a: builtinInteger, b: or([builtinEmpty, builtinText]) });
		expect(typesOverlap(dictionary({ a: builtinInteger }), withOptionalValue)).to.equal('no');
		expect(typesOverlap(withOptionalValue, dictionary({ a: builtinInteger }))).to.equal('no');
	});
	it('eine ganze Zahl passt über Float in Or(Float LessInteger(0))', () => {
		expectAssignable(integerLiteral(1), or([builtinFloat, lessInteger(0)]));
	});
	it('ein Record mit einem Pflichtfeld vom Typ Never hat keinen Wert', () => {
		expect(dictionary({ a: builtinNever, b: builtinText })).to.equal(builtinNever);
	});
	it('eine Liste mit Elementen vom Typ Never hat keinen Wert', () => {
		expect(createCompileTimeListType(builtinNever)).to.equal(builtinNever);
	});
	it('ein Tupel mit einer Position vom Typ Never hat keinen Wert', () => {
		expect(createCompileTimeTupleType([builtinInteger, builtinNever])).to.equal(builtinNever);
	});
	it('ein Dictionary mit Werten vom Typ Never hat keinen Wert', () => {
		expect(createCompileTimeDictionaryType(builtinNever)).to.equal(builtinNever);
	});
	it('ein doppeltes Not hebt sich auf', () => {
		expect(not(not(builtinInteger))).to.equal(builtinInteger);
	});
	it('Not(Any) ist Never und Not(Never) ist Any', () => {
		expect(not(builtinAny)).to.equal(builtinNever);
		expect(not(builtinNever)).to.equal(builtinAny);
	});
	it('And aus zwei Unions ist die engere, egal an welcher Stelle', () => {
		const narrow = or([builtinEmpty, greaterInteger(0)]);
		const wide = or([not(lessInteger(2)), createFloatLiteral(1)]);
		expect(and([narrow, wide])).to.equal(narrow);
		expect(and([wide, narrow])).to.equal(narrow);
	});
	it('ein Bereich mit genau einer ganzen Zahl ist diese Zahl', () => {
		expect(and([lessInteger(1), greaterInteger(-1)])).to.equal(integerLiteral(0));
		expect(and([and([builtinInteger, not(greaterInteger(3))]), greaterInteger(2)])).to.equal(integerLiteral(3));
	});
	it('ein Schnitt aus ganzen Zahlen und einer Float-Grenze liegt in beiden', () => {
		const integers = and([greaterInteger(-2), not(greaterInteger(1))]);
		const intersection = and([integers, not(not(lessFloat(0)))]);
		expectAssignable(intersection, integers);
		expectAssignable(intersection, lessFloat(0));
	});
	it('ein Schnitt mit einem Not liegt im Not einer Union, die alle Teile zusammen ausschließen', () => {
		const atMostMinusOne = and([builtinInteger, not(greaterInteger(-1))]);
		expectAssignable(atMostMinusOne, not(greaterFloat(0)));
		expectAssignable(atMostMinusOne, not(or([greaterFloat(0), createTextLiteral('')])));
		expectNotAssignable(atMostMinusOne, not(or([greaterFloat(-3), createTextLiteral('')])));
	});
	it('Bereiche, die zusammen alle Zahlen abdecken, sind der ganze Zahlentyp', () => {
		expect(or([greaterFloat(-1), lessFloat(0)])).to.equal(builtinFloat);
		expect(or([greaterInteger(-1), lessInteger(0)])).to.equal(builtinInteger);
		expect(or([greaterInteger(3), and([builtinInteger, not(greaterInteger(3))])])).to.equal(builtinInteger);
	});
	it('Bereiche mit einer Lücke bleiben stehen', () => {
		expect(or([greaterFloat(0), lessFloat(0)]).julType).to.equal('or');
		expect(or([greaterInteger(0), lessInteger(0)]).julType).to.equal('or');
	});
	it('Integer neben Float-Bereichen mit einer Lücke bleibt stehen', () => {
		expect(choicesOf(or([builtinInteger, greaterFloat(0), lessFloat(0)]))).to.have.length(3);
	});
	// Die 0 zwischen den Grenzen ist auch ein Float.
	it('Float neben ganzen Zahlen ohne eine ergibt alle ganzen Zahlen', () => {
		expect(or([builtinFloat, greaterInteger(0), lessInteger(0)])).to.equal(or([builtinInteger, builtinFloat]));
	});
	it('abgedeckte Zahlen neben einem anderen Typ', () => {
		expect(or([greaterFloat(-1), builtinText, lessFloat(0)])).to.equal(or([builtinFloat, builtinText]));
	});
	it('ein optionales Feld vom Typ Never lässt den Record bestehen', () => {
		const record = createCompileTimeDictionaryLiteralType({ a: { type: builtinNever, optional: true } }, true);
		expect(record.julType).to.equal('dictionaryLiteral');
	});
	//#endregion Funde als Beispiele
});

describe('Gesetze der Typalgebra mit offenen Typen', () => {
	it('jeder offene Typ ist Teilmenge von sich selbst', () => {
		expectSubtypeForRandomTypes((values, copies) => [[values.type(), copies.type()]], expectForRandomOpenTypes);
	});
	it('offene A und B sind Teilmenge von Or(A B)', () => {
		expectSubtypeForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			const union = or([first, second]);
			return [[first, union], [second, union]];
		}, expectForRandomOpenTypes);
	});
	it('And(A B) ist Teilmenge von offenen A und B', () => {
		expectSubtypeForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			const intersection = and([first, second]);
			return [[intersection, first], [intersection, second]];
		}, expectForRandomOpenTypes);
	});
	it('Teilmenge ist transitiv, auch über offene Typen', () => {
		expectSubtypeForRandomTypes(values => {
			const first = values.type();
			const second = values.type();
			const third = values.type();
			const chains = [
				[first, second, third],
				[and([first, second]), first, or([first, third])],
				[first, or([first, second]), or([first, second, third])],
			] as const;
			return chains
				.filter(([low, middle, high]) => subtypeRelation(low, middle) === 'yes' && subtypeRelation(middle, high) === 'yes')
				.map(([low, , high]) => [low, high]);
		}, expectForRandomOpenTypes);
	});
	it('was für die verengte Schranke eines Parameters bewiesen ist, gilt für den verengten Parameter', () => {
		let provenCount = 0;
		expectForRandomTypes(values => {
			const bound = values.type();
			const excluded = not(values.type());
			const parameter = createParameterReference('x', 0, createFunctionIdentity(createParametersType([{ name: 'x', type: bound }])));
			const narrowedBound = and([bound, excluded]);
			const target = or([narrowedBound, values.type()]);
			if (subtypeRelation(narrowedBound, target) !== 'yes') {
				return true;
			}
			provenCount++;
			return subtypeRelation(and([parameter, excluded]), target) === 'yes';
		});
		expect(provenCount).to.be.greaterThan(200);
	});
	it('[A ...t] ist Teilmenge der Liste aus A und den Elementen von t', () => {
		const { references, elementTypeOf } = openParameters;
		expectSubtypeForRandomTypes(values => [references.t, references.w].map(collection => {
			const first = values.type();
			return [
				createCompileTimeConcatType([createCompileTimeTupleType([first]), collection]),
				createCompileTimeListType(or([first, elementTypeOf(collection)])),
			];
		}), expectForRandomOpenTypes);
	});
	it('was in A liegt, ist für A nie unzuweisbar', () => {
		expectForRandomOpenTypes(values => {
			const first = values.type();
			const union = or([first, values.type()]);
			return !fitsNoCaller(first, first)
				&& !fitsNoCaller(first, union)
				&& !fitsNoCaller(and([first, values.type()]), first);
		});
	});
	it('was für ein Element bewiesen ist, gilt für jedes Argument, was widerlegt ist, scheitert an einem', () => {
		const answers = { yes: 0, no: 0, unknown: 0 };
		expectForRandomElements(values => {
			const { functionType, argumentLists, source, target } = values.question();
			const answer = subtypeRelation(openWithVariables(functionType, source), openWithVariables(functionType, target));
			answers[answer]++;
			const isRefuted = argumentLists.some(args =>
				subtypeRelation(
					dereferenceArgumentTypesNested(functionType, args, source),
					dereferenceArgumentTypesNested(functionType, args, target)) === 'no');
			return answer === 'unknown'
				|| isRefuted === (answer === 'no');
		});
		expect(answers.yes).to.be.greaterThan(50);
		expect(answers.no).to.be.greaterThan(50);
	});
	//#region Funde als Beispiele
	it('ein Parameter liegt in einer Union, die ihn als Zweig nennt', () => {
		const { q } = openParameters.references;
		expectAssignable(q, or([q, builtinInteger]));
	});
	it('ein Schnitt mit einem Parameter liegt in einer Union, die ihn als Zweig nennt', () => {
		const { p, u, w } = openParameters.references;
		const intersection = and([createCompileTimeAccessType(u, 1), p]);
		expectAssignable(intersection, or([w, intersection]));
	});
	// Not(And(Not(p) X)) ist Or(p Not(X)).
	it('ein Parameter liegt im Not eines Schnitts, der ihn ausschließt', () => {
		const { p } = openParameters.references;
		expectAssignable(p, not(and([not(p), or([builtinInteger, builtinText])])));
	});
	it('ein Schnitt mit einem Parameter liegt im doppelten Not des Parameters', () => {
		const { s, w } = openParameters.references;
		expectAssignable(and([not(w), s]), not(not(s)));
	});
	// Text und Or([] List(Text)) haben keinen gemeinsamen Wert, die Liste davon hat also auch keinen.
	it('ein offener Typ ohne Wert für irgendeinen Aufrufer liegt in jedem Typ', () => {
		const { q, w } = openParameters.references;
		const listWithoutValue = createCompileTimeListType(and([q, w]));
		expectAssignable(and([q, w]), builtinInteger);
		expectAssignable(listWithoutValue, builtinText);
		expectAssignable(createCompileTimeTupleType([builtinInteger, and([q, w])]), builtinText);
		expectAssignable(createCompileTimeDictionaryType(and([q, w])), builtinText);
		expectAssignable(dictionary({ a: and([q, w]) }), builtinText);
	});
	it('[x ...t] liegt in der Liste aus x und den Elementen von t', () => {
		const { q, t } = openParameters.references;
		expectAssignable(
			createCompileTimeConcatType([createCompileTimeTupleType([q]), t]),
			createCompileTimeListType(or([q, openParameters.elementTypeOf(t)])));
	});
	//#endregion Funde als Beispiele
	// Die Elemente von t sind für jeden Aufrufer Integer, ein Text liegt also immer außerhalb.
	it('Text passt für einen Aufrufer in Not(TypeOf(t)/ElementType) mit t: List(Integer)', () => {
		const { t } = openParameters.references;
		expect(fitsNoCaller(builtinText, not(openParameters.elementTypeOf(t)))).to.equal(false);
	});
	// Ein Parameter ist für einen Aufrufer jeder Wert seiner Schranke: Passt er für keinen Aufrufer, gibt es
	// keinen gemeinsamen Wert.
	it('ein Parameter passt für einen Aufrufer, wenn seine Schranke das Ziel überlappt', () => {
		expect(fitsNoCaller(openParameters.references.p, integerLiteral(1))).to.equal(false);
	});
	it('ein Feld eines Parameters passt für einen Aufrufer, wenn seine Schranke das Ziel überlappt', () => {
		expect(fitsNoCaller(createCompileTimeAccessType(openParameters.references.s, 'a'), integerLiteral(1))).to.equal(false);
	});
	it('ein Parameter passt für keinen Aufrufer, wenn seine Schranke das Ziel nicht überlappt', () => {
		expect(fitsNoCaller(openParameters.references.q, builtinInteger)).to.equal(true);
	});
});

//#endregion Gesetze der Typalgebra
