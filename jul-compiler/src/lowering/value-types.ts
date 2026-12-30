import {
	createNormalizedUnionType,
	dereferenceIndexFromObject,
	dereferenceNameFromObject,
	getElementTypeAtIndex,
	getErasedType,
	getUpperBoundChoices,
	isFunctionType,
	isParametersType,
	resolveAlias,
	typeEquals,
} from '../checker/type-algebra.js';
import {
	builtinAny,
	builtinEmpty,
	type CompileTimeFunctionType,
	type CompileTimeType,
	createCompileTimeBoundType,
	createIntegerLiteral,
	getOwnField,
	type ResolvedType,
	type UpperBoundView,
} from '../syntax-tree.js';
import type { IrExpression, IrField, IrListElement, IrSpread } from './ir.js';
import { withoutConversions } from './ir-util.js';

/**
 * Welchen Typ ein Wert an seiner Stelle haben muss, abgelesen an der Zwischendarstellung selbst. Die Absenkung wandelt
 * danach um (convert), der Prüfer verlangt danach. undefined heißt: Die Stelle legt keinen Typ fest, der Wert behält
 * seinen.
 */

export const anyValueType = getErasedType(builtinAny);
/** Ein Index in eine Liste, 1-basiert */
export const positionType = getErasedType(createCompileTimeBoundType('greater', 'integer', createIntegerLiteral(0n)));

/** Trägt der Wert zur Laufzeit denselben Typ? */
export function isSameValueType(first: CompileTimeType, second: CompileTimeType): boolean {
	return first === second
		|| typeEquals(getErasedType(first), getErasedType(second));
}

/** Der Typ ohne Alias. Hinter einem Alias steht wieder ein roher Typ. */
function resolveValueType(type: CompileTimeType): ResolvedType {
	const erased = getErasedType(type);
	return erased.julType === 'alias'
		? resolveValueType(resolveAlias(erased))
		: erased;
}

//#region Aufruf

/** undefined, wenn die Funktion erst zur Laufzeit feststeht: Dann sind Argumente und Ergebnis Any. */
function getSignature(calleeType: CompileTimeType): CompileTimeFunctionType | undefined {
	const type = resolveValueType(calleeType);
	return isFunctionType(type)
		? type
		: undefined;
}

/** Steht die Funktion fest, zählt ihre Signatur, nicht der Typ, unter dem sie hier bekannt ist (Any im eigenen Rumpf). */
export function getKnownCallee(callee: IrExpression): IrExpression {
	const known = withoutConversions(callee);
	return known.type && getSignature(known.type)
		? known
		: callee;
}

export function getResultType(calleeType: CompileTimeType): UpperBoundView {
	const signature = getSignature(calleeType);
	return signature
		? getErasedType(signature.ReturnType)
		: anyValueType;
}

/** Je Argument der Typ seines Parameters. undefined auch bei einem Argument ohne Parameter und hinter einem Spread, dort ist die Position offen. */
export function getArgumentTypes(calleeType: CompileTimeType, args: readonly IrListElement[]): (UpperBoundView | undefined)[] {
	const firstSpreadIndex = args.findIndex(argument => argument.kind === 'spread');
	return args.map((argument, index) => argument.kind === 'spread'
		? undefined
		: getArgumentType(calleeType, index, firstSpreadIndex >= 0 && index > firstSpreadIndex ? firstSpreadIndex : undefined));
}

function getArgumentType(calleeType: CompileTimeType, index: number, spreadIndex: number | undefined): UpperBoundView | undefined {
	const signature = getSignature(calleeType);
	if (!signature) {
		return anyValueType;
	}
	const params = resolveValueType(signature.ParamsType);
	if (!isParametersType(params)) {
		return spreadIndex === undefined
			? getErasedType(getElementTypeAtIndex(params, index) ?? builtinAny)
			: undefined;
	}
	const { singleNames, rest } = params;
	if ((spreadIndex ?? index) >= singleNames.length) {
		// Hinter einem Spread im Rest ist nur die Position im Rest offen, bei einer Liste haben alle denselben Typ.
		return rest && (spreadIndex === undefined || resolveAlias(rest.type ?? builtinAny).julType === 'list')
			? getErasedType(getElementTypeAtIndex(rest.type, index - singleNames.length) ?? builtinAny)
			: undefined;
	}
	return spreadIndex === undefined
		? getErasedType(singleNames[index]!.type ?? builtinAny)
		: undefined;
}

/**
 * Je Argument sein Typ, auch bei einem Rest-Parameter mit fester Länge ([Integer Integer]). undefined, wenn die Funktion erst zur
 * Laufzeit feststeht oder beliebig viele Argumente nimmt.
 */
export function getFixedArgumentTypes(calleeType: CompileTimeType): UpperBoundView[] | undefined {
	const signature = getSignature(calleeType);
	const params = signature && resolveValueType(signature.ParamsType);
	if (!params || !isParametersType(params)) {
		return undefined;
	}
	const restType = params.rest && resolveAlias(params.rest.type ?? builtinAny);
	return !restType || restType.julType === 'tuple'
		? [...params.singleNames.map(({ type }) => type ?? builtinAny), ...restType?.ElementTypes ?? []].map(getErasedType)
		: undefined;
}

/** Was der Kopf eines Zweigs verlangt, mit rohen Typen: Prüfen lässt sich nur, was der Kopf wirklich nennt, keine Schranke. */
export type HeadTypes =
	| { readonly kind: 'parameters'; readonly single: readonly CompileTimeType[]; readonly rest: CompileTimeType | undefined; }
	/** Der Typ aller Argumente zusammen */
	| { readonly kind: 'collection'; readonly type: ResolvedType; };

/** undefined, wenn die Funktion erst zur Laufzeit feststeht */
export function getHeadTypes(branchType: CompileTimeType): HeadTypes | undefined {
	const type = resolveAlias(branchType);
	if (!isFunctionType(type)) {
		return undefined;
	}
	const params = resolveAlias(type.ParamsType);
	return isParametersType(params)
		? {
			kind: 'parameters',
			single: params.singleNames.map(parameter => parameter.type ?? builtinAny),
			rest: params.rest && (params.rest.type ?? builtinAny),
		}
		: { kind: 'collection', type: params };
}

//#endregion Aufruf

//#region Literale

/** Je Element der Typ seiner Position. Bei einem Tupel sind nur die Positionen vor dem ersten und nach dem letzten Spread bekannt. */
export function getListElementTypes(listType: CompileTimeType, elements: readonly IrListElement[]): (UpperBoundView | undefined)[] {
	const type = resolveValueType(listType);
	switch (type.julType) {
		case 'list': {
			const elementType = getErasedType(type.ElementType);
			return elements.map(element => element.kind === 'spread' ? undefined : elementType);
		}
		case 'tuple': {
			const firstSpreadIndex = elements.findIndex(element => element.kind === 'spread');
			const lastSpreadIndex = elements.findLastIndex(element => element.kind === 'spread');
			return elements.map((_, index) => {
				const position = firstSpreadIndex < 0 || index < firstSpreadIndex
					? index
					: index > lastSpreadIndex
						? type.ElementTypes.length - elements.length + index
						: undefined;
				const elementType = position === undefined
					? undefined
					: type.ElementTypes[position];
				return elementType && getErasedType(elementType);
			});
		}
		default:
			return elements.map(() => undefined);
	}
}

/** Je Feld sein Typ. Vor einem Spread ist er offen: Der Spread kann das Feld überschreiben. */
export function getFieldTypes(dictionaryType: CompileTimeType, fields: readonly (IrField | IrSpread)[]): (UpperBoundView | undefined)[] {
	const type = resolveValueType(dictionaryType);
	const lastSpreadIndex = fields.findLastIndex(field => field.kind === 'spread');
	return fields.map((field, index) => {
		if (field.kind === 'spread'
			|| index < lastSpreadIndex) {
			return undefined;
		}
		const fieldType = type.julType === 'dictionaryLiteral'
			? getOwnField(type.FieldTypes, field.key)
			: type.julType === 'dictionary'
				? type.ElementType
				: undefined;
		return fieldType && getErasedType(fieldType);
	});
}

//#endregion Literale

//#region Zugriff

/** undefined, wenn die Quelle das Feld laut Typ nicht hat (fehlerhafter Code). */
export function getFieldAccessType(sourceType: CompileTimeType, key: string): UpperBoundView | undefined {
	const type = dereferenceNameFromObject(key, getErasedType(sourceType));
	return type && getErasedType(type);
}

export function getElementAccessType(sourceType: CompileTimeType, index: number): UpperBoundView | undefined {
	const type = dereferenceIndexFromObject(index, getErasedType(sourceType));
	return type && getErasedType(type);
}

/** Der gemeinsame Typ aller Elemente, Empty hat keine. undefined, wenn eine Möglichkeit keine Liste ist. */
export function getCommonElementType(listType: CompileTimeType): UpperBoundView | undefined {
	const elementTypes = getUpperBoundChoices(getErasedType(listType)).flatMap((choice): (CompileTimeType | undefined)[] => {
		switch (choice.julType) {
			case 'empty':
				return [];
			case 'list':
				return [choice.ElementType];
			case 'tuple':
				return choice.ElementTypes;
			default:
				return [undefined];
		}
	});
	const knownTypes = elementTypes.filter(type => type !== undefined);
	return knownTypes.length && knownTypes.length === elementTypes.length
		? getErasedType(createNormalizedUnionType(knownTypes))
		: undefined;
}

/** Was builtList aus einem listBuilder dieses Typs macht */
export function getBuiltListType(builderType: CompileTimeType): UpperBoundView {
	return getErasedType(createNormalizedUnionType([builtinEmpty, builderType]));
}

//#endregion Zugriff
