// @ts-check

/**
 * Macht aus Codeblöcken mit `live` im Meta einen Playground:
 *
 * ```jul live
 * log(§Hallo§)
 * ```
 *
 * Mehrere Dateien sind aufeinanderfolgende `live`-Blöcke, jeder mit `title`. Sie werden zu einem
 * Playground zusammengefasst, `readonly` sperrt eine Datei gegen Änderungen:
 *
 * ```jul live title="main.jul"
 * (double) = import(§./math.jul§)
 * ```
 * ```jul live title="math.jul" readonly
 * double = (x: Integer) => x.multiply(2)
 * ```
 *
 * Ein einzelner JUL-Block ohne title, der Tests enthält (`test(` am Zeilenanfang), heißt intern
 * main.test.jul, weil `test` nur in Testdateien steht. Sichtbar ist der Name nicht.
 *
 * Normale Codeblöcke bleiben statisch.
 */

/** Dateiendung zur Sprachangabe des Blocks, für den Namen einer einzelnen Datei ohne title. */
const extensionByLanguage = {
	jul: 'jul',
	yaml: 'yaml',
	json: 'json',
	ts: 'ts',
	js: 'js',
};

/**
 * @typedef {{ name: string; language: string; code: string; readOnly: boolean; hideName: boolean; }} PlaygroundFile
 */

export default function remarkLivePlayground() {
	return (/** @type {any} */ tree) => {
		visitParents(tree);
	};
}

/**
 * Geht alle Knoten mit Kindern durch und ersetzt dort die live-Blöcke.
 */
function visitParents(/** @type {any} */ node) {
	if (!Array.isArray(node.children)) {
		return;
	}
	node.children.forEach(visitParents);
	/** @type {any[]} */
	const children = [];
	for (let index = 0; index < node.children.length; index++) {
		const child = node.children[index];
		const live = parseLiveMeta(child);
		if (!live) {
			children.push(child);
			continue;
		}
		/** @type {PlaygroundFile[]} */
		const files = [toFile(child, live)];
		// Folgeblöcke mit title gehören zum selben Playground, wenn auch der erste einen hat.
		while (live.title !== undefined) {
			const next = node.children[index + 1];
			const nextLive = parseLiveMeta(next);
			if (!nextLive || nextLive.title === undefined) {
				break;
			}
			files.push(toFile(next, nextLive));
			index++;
		}
		children.push(createPlaygroundNode(files));
	}
	node.children = children;
}

/**
 * @returns undefined, wenn der Knoten kein live-Block ist
 */
function parseLiveMeta(/** @type {any} */ node) {
	if (node?.type !== 'code' || !node.meta || !/(^|\s)live(\s|$)/.test(node.meta)) {
		return undefined;
	}
	const meta = String(node.meta);
	return {
		title: /title="([^"]*)"/.exec(meta)?.[1],
		readOnly: /(^|\s)readonly(\s|$)/.test(meta),
	};
}

/**
 * @returns {PlaygroundFile}
 */
function toFile(/** @type {any} */ node, /** @type {{ title?: string; readOnly: boolean; }} */ live) {
	const language = node.lang ?? 'jul';
	const extension = extensionByLanguage[/** @type {keyof typeof extensionByLanguage} */ (language)];
	if (!extension) {
		throw new Error(`live-Block mit unbekannter Sprache ${language}`);
	}
	const isTest = language === 'jul' && /^test\(/m.test(node.value);
	return {
		name: live.title ?? (isTest ? 'main.test.jul' : `main.${extension}`),
		language: language,
		code: node.value,
		readOnly: live.readOnly,
		hideName: live.title === undefined,
	};
}

function createPlaygroundNode(/** @type {PlaygroundFile[]} */ files) {
	return {
		type: 'mdxJsxFlowElement',
		name: 'JulPlayground',
		attributes: [
			{
				type: 'mdxJsxAttribute',
				name: 'files',
				value: JSON.stringify(files),
			},
		],
		children: [],
	};
}
