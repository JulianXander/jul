import { CheckResult, getTypeInfo } from './check-result.js';
import { CompilerError, ErrorCode } from '../compiler-errors.js';
import {
	forEachChild,
	ParseExpression,
	ParseFunctionCall,
	ParseValueExpression,
	PositionedExpression,
} from '../syntax-tree.js';
import { isImportFunction } from '../parser/parser.js';
import { last } from '../util.js';
import { getInfiniteStreamPaths, mayContainStream, StreamPath } from './type-algebra.js';

/**
 * Lebensdauer von Streams, siehe docs/stream-lifetimes.md: Ein Stream aus einer Quelle, die nicht
 * von selbst endet (createStream, interval$), braucht ein complete im Rumpf, in dem er entsteht, oder
 * er wird zurückgegeben. Sonst läuft er für immer. Steht der Stream in einem Record (createStream),
 * wird er über Name und Felder verfolgt (state/value$).
 */

//#region Pfade

/** Je Name die Streams, die über ihn erreichbar sind. Der leere Pfad ist der Name selbst. */
export type StreamPathsByName = Map<string, StreamPath[]>;

/** Wo ein Wert steht: `state/value$` ist der Name state mit dem Pfad value$. */
interface NamedPath {
	readonly name: string;
	readonly path: StreamPath;
}

function getNamedPath(expression: PositionedExpression | undefined): NamedPath | undefined {
	const path: string[] = [];
	let current = expression;
	while (current?.type === 'access' && current.key?.type === 'name') {
		path.unshift(current.key.name);
		current = current.source;
	}
	return current?.type === 'reference'
		? { name: current.name.name, path: path }
		: undefined;
}

function addNamedPath(pathsByName: StreamPathsByName, namedPath: NamedPath): void {
	const paths = pathsByName.get(namedPath.name);
	if (paths) {
		paths.push(namedPath.path);
	}
	else {
		pathsByName.set(namedPath.name, [namedPath.path]);
	}
}

/** Mit einem Record sind auch die Streams darin gemeint: state deckt state/value$ ab. */
function coversPath(pathsByName: StreamPathsByName, target: NamedPath): boolean {
	const paths = pathsByName.get(target.name);
	return !!paths?.some(path => path.every((field, index) => field === target.path[index]));
}

//#endregion Pfade

//#region complete im Rumpf

/**
 * Die Streams, auf die im Rumpf irgendwo complete aufgerufen wird, auch in einem Callback:
 * `complete(x)`, `x.complete()` und `x/value$.complete()`. Syntaktisch, vor dem Ableiten der Typen,
 * damit der Typ des Symbols schon an seiner Definition feststeht. Ein Name, den ein verschachtelter
 * Rumpf neu bindet, wird nicht unterschieden.
 */
export function collectCompletedStreams(body: readonly PositionedExpression[]): StreamPathsByName {
	const completed: StreamPathsByName = new Map();
	const visit = (expression: PositionedExpression): void => {
		if (expression.type === 'functionCall') {
			const completedStream = getCompletedStream(expression);
			if (completedStream) {
				addNamedPath(completed, completedStream);
			}
		}
		forEachChild(expression, child => {
			visit(child);
			return undefined;
		});
	};
	body.forEach(visit);
	return completed;
}

/**
 * Wie collectCompletedStreams, aber für alle Rümpfe einer Datei in einem Durchlauf: je Rumpf (der
 * Datei selbst und jedes Funktionsliterals) die Streams samt denen der verschachtelten Rümpfe. Ein
 * complete-Aufruf landet bei jedem umschließenden Rumpf, die Kosten wachsen so mit der Zahl der
 * Aufrufe und nicht mit der Verschachtelungstiefe. Die Parameter eines Funktionsliterals zählen zu
 * seinem Rumpf, dort steht kein complete.
 */
export function collectCompletedStreamsByBody(fileExpressions: readonly PositionedExpression[]): Map<readonly PositionedExpression[], StreamPathsByName> {
	const completedByBody = new Map<readonly PositionedExpression[], StreamPathsByName>();
	const completedInFile: StreamPathsByName = new Map();
	completedByBody.set(fileExpressions, completedInFile);
	const enclosing: StreamPathsByName[] = [completedInFile];
	const visit = (expression: PositionedExpression): void => {
		if (expression.type === 'functionCall') {
			const completedStream = getCompletedStream(expression);
			if (completedStream) {
				enclosing.forEach(completed => addNamedPath(completed, completedStream));
			}
		}
		const isFunctionLiteral = expression.type === 'functionLiteral';
		if (isFunctionLiteral) {
			const completed: StreamPathsByName = new Map();
			completedByBody.set(expression.body, completed);
			enclosing.push(completed);
		}
		forEachChild(expression, child => {
			visit(child);
			return undefined;
		});
		if (isFunctionLiteral) {
			enclosing.pop();
		}
	};
	fileExpressions.forEach(visit);
	return completedByBody;
}

function getCompletedStream(call: ParseFunctionCall): NamedPath | undefined {
	const functionExpression = call.functionExpression;
	if (functionExpression?.type !== 'reference'
		|| functionExpression.name.name !== 'complete') {
		return undefined;
	}
	return getNamedPath(call.prefixArgument ?? getFirstListArgument(call));
}

function getFirstListArgument(call: ParseFunctionCall): PositionedExpression | undefined {
	const args = call.arguments;
	return args?.type === 'list'
		? args.values[0]
		: undefined;
}

//#endregion complete im Rumpf

//#region Warnung

/**
 * Meldet jeden Stream, der nicht endet: eine Quelle ohne Zusage, dass sie endet, auf die im Rumpf
 * kein complete steht und die weder zurückgegeben noch in einer Liste oder einem Dictionary
 * weitergegeben wird. Auch auf oberster Ebene, ein gewollt ewiger Stream wird dort abgeschaltet.
 * Ableitungen einer Quelle deckt die Warnung an der Quelle mit ab.
 */
export function reportStreamsWithoutEnd(checkResult: CheckResult, fileExpressions: readonly ParseExpression[] | undefined, errors: CompilerError[]): void {
	if (!fileExpressions) {
		return;
	}
	reportInBody(checkResult, fileExpressions, false, errors, collectCompletedStreamsByBody(fileExpressions));
}

/** Wohin der Wert eines Ausdrucks geht, undefined: Er bleibt ohne Namen. */
type Destination =
	/** Der Aufrufer des Rumpfs bekommt den Wert. */
	| { readonly type: 'returned'; }
	| { readonly type: 'name'; readonly name: string; }
	/** Nur diese Felder gehen weiter: Destructuring oder ein Feldzugriff. */
	| { readonly type: 'fields'; readonly fields: ReadonlyMap<string, Destination>; }
	| undefined;

/** Folgt dem Pfad eines Streams im Wert bis zu dem Namen, über den er erreichbar ist. */
function resolveDestination(destination: Destination, path: StreamPath): 'returned' | NamedPath | undefined {
	switch (destination?.type) {
		case 'returned':
			return 'returned';
		case 'name':
			return { name: destination.name, path: path };
		case 'fields': {
			const [field, ...rest] = path;
			return field === undefined
				? undefined
				: resolveDestination(destination.fields.get(field), rest);
		}
		default:
			return undefined;
	}
}

/** Wohin der Wert des Kindes geht, wenn der Wert von expression nach destination geht. */
function getChildDestination(expression: PositionedExpression, child: PositionedExpression, destination: Destination): Destination {
	switch (expression.type) {
		case 'definition':
			if (child !== expression.value) {
				return undefined;
			}
			return destination ?? { type: 'name', name: expression.name.name };
		case 'destructuring':
			return child === expression.value
				? {
					type: 'fields',
					fields: new Map(expression.fields.fields.map(field => [
						field.source?.name ?? field.name.name,
						{ type: 'name', name: field.name.name },
					])),
				}
				: undefined;
		case 'access':
			return child === expression.source && expression.key?.type === 'name'
				? { type: 'fields', fields: new Map([[expression.key.name, destination]]) }
				: undefined;
		// Mit einem zurückgegebenen Literal gehen auch die Werte darin an den Aufrufer.
		case 'dictionary':
		case 'list':
		case 'singleDictionaryField':
		case 'spread':
			return destination?.type === 'returned'
				? destination
				: undefined;
		default:
			return undefined;
	}
}

function reportInBody(
	checkResult: CheckResult,
	body: readonly ParseExpression[],
	isFunctionBody: boolean,
	errors: CompilerError[],
	completedByBody: Map<readonly PositionedExpression[], StreamPathsByName>,
): void {
	const completed = completedByBody.get(body) ?? collectCompletedStreams(body);
	const returned = isFunctionBody ? last(body) : undefined;
	const passedOn = collectPassedOnStreams(body);
	const returnedStream = getNamedPath(returned?.type === 'definition' ? returned.value : returned);
	if (returnedStream) {
		addNamedPath(passedOn, returnedStream);
	}
	const visit = (expression: PositionedExpression, destination: Destination): void => {
		if (expression.type === 'functionLiteral') {
			reportInBody(checkResult, expression.body, true, errors, completedByBody);
			return;
		}
		if (expression.type === 'functionCall') {
			getSourcePaths(checkResult, expression).forEach(path => {
				const target = resolveDestination(destination, path);
				if (target === 'returned'
					|| (target && (coversPath(completed, target) || coversPath(passedOn, target)))) {
					return;
				}
				errors.push({
					code: ErrorCode.streamNeverCompleted,
					message: target
						? `Stream '${[target.name, ...target.path].join('/')}' is never completed. Call complete on it or return it.`
						: 'Stream is never completed. Assign it to a name and call complete on it, or return it.',
					startRowIndex: expression.startRowIndex,
					startColumnIndex: expression.startColumnIndex,
					endRowIndex: expression.endRowIndex,
					endColumnIndex: expression.endColumnIndex,
				});
			});
		}
		forEachChild(expression, child => {
			visit(child, getChildDestination(expression, child, destination));
			return undefined;
		});
	};
	body.forEach(expression => visit(expression, expression === returned ? { type: 'returned' } : undefined));
}

/**
 * Die Streams, die dieser Aufruf als Quelle liefert: ohne Zusage, dass sie enden, und ohne dass er
 * selbst einen Stream als Argument bekommt. Mit Stream-Argument ist er eine Ableitung und endet mit
 * seinen Quellen. Ein Import liefert die Streams der anderen Datei, dort entstehen sie auch.
 */
function getSourcePaths(checkResult: CheckResult, call: ParseFunctionCall): readonly StreamPath[] {
	if (call.functionExpression && isImportFunction(call.functionExpression)) {
		return [];
	}
	const callType = getTypeInfo(checkResult, call)?.type;
	const paths = callType
		? getInfiniteStreamPaths(callType)
		: [];
	if (!paths.length) {
		return paths;
	}
	const argumentValues = [
		...(call.prefixArgument ? [call.prefixArgument] : []),
		...getArgumentValues(call.arguments),
	];
	const isDerived = argumentValues.some(argument => {
		const argumentType = getTypeInfo(checkResult, argument)?.type;
		return !!argumentType && mayContainStream(argumentType);
	});
	return isDerived
		? []
		: paths;
}

function getArgumentValues(args: ParseFunctionCall['arguments']): ParseValueExpression[] {
	switch (args?.type) {
		case 'list':
			return args.values.map(value => value.type === 'spread' ? value.value : value);
		case 'dictionary':
			return args.fields.flatMap(field => {
				const value = field.value;
				return value ? [value] : [];
			});
		default:
			return [];
	}
}

/**
 * Streams, die als Wert in einer Liste oder einem Dictionary stehen: Der Stream ist damit
 * weitergegeben, wer die Kollektion bekommt, kann ihn beenden.
 */
function collectPassedOnStreams(body: readonly PositionedExpression[]): StreamPathsByName {
	const passedOn: StreamPathsByName = new Map();
	const addValue = (value: PositionedExpression | undefined): void => {
		const namedPath = getNamedPath(value);
		if (namedPath) {
			addNamedPath(passedOn, namedPath);
		}
	};
	// Eine Argumentliste ist im Baum ebenfalls list oder dictionary. Ein Argument ist aber nur
	// geliehen, nicht weitergegeben.
	const argumentLists = new Set<PositionedExpression>();
	const visit = (expression: PositionedExpression): void => {
		if (expression.type === 'functionLiteral') {
			return;
		}
		if (expression.type === 'functionCall' && expression.arguments) {
			argumentLists.add(expression.arguments);
		}
		const isLiteral = !argumentLists.has(expression);
		if (isLiteral && expression.type === 'list') {
			expression.values.forEach(addValue);
		}
		else if (isLiteral && expression.type === 'dictionary') {
			expression.fields.forEach(field => {
				if (field.type === 'singleDictionaryField') {
					addValue(field.value);
				}
			});
		}
		forEachChild(expression, child => {
			visit(child);
			return undefined;
		});
	};
	body.forEach(visit);
	return passedOn;
}

//#endregion Warnung
