import { isFunctionType, isParametersType, resolveAlias } from '../../checker/type-algebra.js';
import type { TsConversionSpec } from '../../runtime/runtime.js';
import type { CompileTimeType } from '../../syntax-tree.js';
import { isDefined } from '../../util.js';

/**
 * Wie ein Wert dieses Typs an der Grenze zu TypeScript umgewandelt wird (runtime.ts, TsConversionSpec).
 * undefined: keine Umwandlung nötig, der Wert enthält keinen Integer.
 */
export function getTsConversionSpec(rawType: CompileTimeType | undefined, visited: Set<CompileTimeType> = new Set()): TsConversionSpec | undefined {
	if (!rawType
		|| visited.has(rawType)) {
		return undefined;
	}
	visited.add(rawType);
	try {
		// TS-Typ CanonicalInteger: Die TS-Funktion verarbeitet kanonische Integer selbst (core-lib.jul)
		if (rawType.julType === 'alias'
			&& rawType.name === 'CanonicalInteger') {
			return undefined;
		}
		const type = resolveAlias(rawType);
		switch (type.julType) {
			case 'integer':
			case 'integerLiteral':
				return 'i';
			case 'bound':
				return type.Family === 'integer'
					? 'i'
					: undefined;
			case 'list': {
				const elementSpec = getTsConversionSpec(type.ElementType, visited);
				return elementSpec && ['l', elementSpec];
			}
			case 'dictionary': {
				const elementSpec = getTsConversionSpec(type.ElementType, visited);
				return elementSpec && ['m', elementSpec];
			}
			case 'tuple': {
				const elementSpecs = type.ElementTypes.map(elementType => getTsConversionSpec(elementType, visited) ?? null);
				return elementSpecs.some(spec => spec)
					? ['t', elementSpecs]
					: undefined;
			}
			case 'dictionaryLiteral': {
				const fieldSpecs: { [field: string]: TsConversionSpec; } = {};
				let hasSpec = false;
				for (const [field, fieldType] of Object.entries(type.FieldTypes)) {
					const fieldSpec = getTsConversionSpec(fieldType, visited);
					if (fieldSpec) {
						fieldSpecs[field] = fieldSpec;
						hasSpec = true;
					}
				}
				return hasSpec
					? ['d', fieldSpecs]
					: undefined;
			}
			case 'or':
			case 'and': {
				const choiceSpecs = type.ChoiceTypes
					.map(choiceType => getTsConversionSpec(choiceType, visited))
					.filter(isDefined);
				if (!choiceSpecs.length) {
					return undefined;
				}
				return choiceSpecs.length === 1
					? choiceSpecs[0]
					: ['u', choiceSpecs];
			}
			default: {
				if (!isFunctionType(type)) {
					return undefined;
				}
				const paramsType = resolveAlias(type.ParamsType);
				const paramSpecs = isParametersType(paramsType)
					? paramsType.singleNames.map(parameter => getTsConversionSpec(parameter.type, visited) ?? null)
					: [];
				const restSpec = isParametersType(paramsType) && paramsType.rest
					? getTsConversionSpec(paramsType.rest.type, visited) ?? null
					: null;
				// Rest-Parameter sind eine Liste: je Argument gilt der Elementtyp
				const restElementSpec = restSpec && typeof restSpec !== 'string' && restSpec[0] === 'l'
					? restSpec[1]
					: restSpec;
				const returnSpec = getTsConversionSpec(type.ReturnType, visited) ?? null;
				return paramSpecs.some(spec => spec) || restElementSpec || returnSpec
					? ['f', paramSpecs, restElementSpec, returnSpec]
					: undefined;
			}
		}
	}
	finally {
		visited.delete(rawType);
	}
}
