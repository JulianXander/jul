import type { CompileTimeAliasType, CompileTimeType, ResolvedType } from '../syntax-tree.js';
import { containsPlaceholder, isUnnamedParameters, resolveAlias, typeToString } from './type-algebra.js';

/**
 * Warum testProperty für einen Parameter dieses Typs keine Werte erzeugen kann, als Satz für die Meldung.
 * undefined, wenn es geht. Der Generator steht in runtime/test-runtime.ts (_createValueGenerator): Was hier
 * erlaubt ist, muss er erzeugen können. generatable-type.test.ts vergleicht beide.
 */
export function getUngeneratableReason(type: CompileTimeType): string | undefined {
	if (containsPlaceholder(type)) {
		return 'Its type depends on another parameter.';
	}
	return findReason(type, new Set());
}

/**
 * @param visited Die rekursiven Typen auf dem Weg hierher. Kommt einer wieder vor, ist er schon geprüft.
 */
function findReason(type: CompileTimeType, visited: Set<CompileTimeType>): string | undefined {
	if (type.julType === 'alias') {
		if (visited.has(type)) {
			return undefined;
		}
		visited.add(type);
		return hasFiniteValue(type, [])
			? findReason(resolveAlias(type), visited)
			: `Every value of type ${typeToString(type, 0, 1)} is infinite.`;
	}
	const findFirstReason = (types: readonly CompileTimeType[]): string | undefined => {
		for (const part of types) {
			const reason = findReason(part, visited);
			if (reason !== undefined) {
				return reason;
			}
		}
		return undefined;
	};
	switch (type.julType) {
		case 'empty':
		case 'booleanLiteral':
		case 'integerLiteral':
		case 'floatLiteral':
		case 'textLiteral':
		case 'fractionLiteral':
		case 'boolean':
		case 'integer':
		case 'float':
		case 'fraction':
		case 'decimal':
		case 'text':
		case 'date':
		case 'error':
		case 'bound':
		case 'typeOf':
		case 'keyOf':
			return undefined;
		// Schon als Fehler gemeldet
		case 'invalid':
			return undefined;
		case 'list':
		case 'dictionary':
			return findReason(type.ElementType, visited);
		case 'tuple':
			return findFirstReason(type.ElementTypes);
		case 'dictionaryLiteral':
			return findFirstReason(Object.values(type.Fields).map(field => field.type));
		case 'or':
			return findFirstReason(type.ChoiceTypes);
		case 'and': {
			// Ein Teil liefert die Werte, die übrigen prüfen sie nur.
			const reasons = type.ChoiceTypes.map(choice => findReason(choice, visited));
			return reasons.includes(undefined)
				? undefined
				: reasons[0];
		}
		case 'predicate': {
			// Gezogen wird aus dem Parametertyp, das Prädikat prüft. And(Integer isEven) kommt hier als isEven an, wenn
			// isEven nur Integer annimmt.
			const paramsType = resolveAlias(type.FunctionType.ParamsType);
			const parameter = paramsType.julType === 'parameters' && !isUnnamedParameters(paramsType)
				? paramsType.singleNames[0]
				: undefined;
			return parameter?.type && findReason(parameter.type, visited) === undefined
				? undefined
				: getNoValuesReason(type);
		}
		// Ein einzelnes Not sagt nicht, was der Wert ist.
		case 'not':
		case 'never':
		case 'any':
		case 'blob':
		case 'regex':
		case 'stream':
		case 'function':
		case 'type':
		case 'parameters':
		// Offene Rechnungen, die auch ohne Parameter nicht aufgehen
		case 'lengthOf':
		case 'indexRange':
		case 'access':
		case 'add':
		case 'subtract':
		case 'floatResult':
		case 'concat':
		case 'mapElements':
		case 'withElementAt':
		case 'conditional':
		case 'valueAsType':
		case 'parameterReference':
			return getNoValuesReason(type);
		default: {
			const assertNever: never = type;
			throw new Error(`Unexpected julType ${(assertNever as CompileTimeType).julType}`);
		}
	}
}

function getNoValuesReason(type: CompileTimeType): string {
	return `No values can be generated for type ${typeToString(type, 0, 1)}.`;
}

/**
 * Gibt es einen Wert, der ohne unendliche Wiederholung auskommt? `[next: Endless]` für Endless selbst hat keinen,
 * `[next?: Node]` für Node schon. Alles, was kein Bestandteil eines Werts ist, gilt als endlich.
 *
 * @param path Die rekursiven Typen, die gerade aufgelöst werden. Ein kleinster Wert enthält sich nie selbst.
 */
function hasFiniteValue(type: CompileTimeType, path: readonly CompileTimeAliasType[]): boolean {
	if (type.julType === 'alias') {
		return !path.includes(type)
			&& hasFiniteValue(resolveAlias(type), [...path, type]);
	}
	const resolvedType: ResolvedType = type;
	switch (resolvedType.julType) {
		case 'list':
		case 'dictionary':
			return hasFiniteValue(resolvedType.ElementType, path);
		case 'tuple':
			return resolvedType.ElementTypes.every(elementType => hasFiniteValue(elementType, path));
		case 'dictionaryLiteral':
			return Object.values(resolvedType.Fields).every(field => field.optional || hasFiniteValue(field.type, path));
		case 'or':
			return resolvedType.ChoiceTypes.some(choice => hasFiniteValue(choice, path));
		case 'and':
			return resolvedType.ChoiceTypes.every(choice => hasFiniteValue(choice, path));
		default:
			return true;
	}
}
