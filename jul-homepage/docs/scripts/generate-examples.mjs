// @ts-check
/**
 * Erzeugt die Beispielseiten unter docs/examples aus den Projekten in jul-examples.
 *
 * Ein Projekt kommt auf die Seite, wenn sein Ordner eine README.md mit Frontmatter hat:
 *
 * ---
 * category: Einstieg
 * files: fizz-buzz.jul            (optional, sonst alle Quelldateien des Ordners)
 * html: index.html                (nur Oberflächen: die Seite, die das Bundle lädt)
 * height: 16rem                   (optional, Höhe der eingebetteten Seite)
 * ---
 * # Titel
 *
 * Aufgabe, der erste Satz steht auch in der Übersicht.
 *
 * Jedes Projekt wird gebaut, ausgeführt und, falls es Testdateien hat, getestet. Schlägt eines
 * davon fehl, bricht das Skript ab, damit kein veraltetes Beispiel auf die Seite kommt.
 * Konsolenbeispiele stehen als Playground da, Oberflächen als Code mit der gebauten Seite im iframe.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteDirectory = fileURLToPath(new URL('..', import.meta.url));
const examplesDirectory = fileURLToPath(new URL('../../../jul-examples', import.meta.url));
const compilerDirectory = fileURLToPath(new URL('../../../jul-compiler', import.meta.url));
const cliPath = join(compilerDirectory, 'out', 'compiler', 'cli.js');
const docsOutput = join(siteDirectory, 'docs', 'examples');
const staticOutput = join(siteDirectory, 'static', 'examples');
const sourceBaseUrl = 'https://github.com/JulianXander/jul-examples/tree/master';

/** Reihenfolge der Kategorien in Sidebar und Übersicht, unbekannte kommen danach. */
const categoryOrder = ['Einstieg', 'Kollektionen', 'Text', 'Oberfläche'];

const languageByExtension = {
	'.jul': 'jul',
	'.ts': 'ts',
	'.js': 'js',
	'.yaml': 'yaml',
	'.json': 'json',
};

const compilerVersion = JSON.parse(readFileSync(join(compilerDirectory, 'package.json'), 'utf8')).version;

/**
 * @typedef {{
 * 	slug: string;
 * 	directory: string;
 * 	title: string;
 * 	task: string;
 * 	summary: string;
 * 	category: string;
 * 	files: string[];
 * 	html?: string;
 * 	height: string;
 * }} Example
 */

const examples = findReadmes(examplesDirectory)
	.map(readExample)
	.filter(example => example !== undefined);
checkUniqueSlugs(examples);

/**
 * Alle Ausgabedateien mit Inhalt. Geschrieben wird erst am Ende und nur, was sich geändert hat:
 * Ein laufendes `docusaurus start` beobachtet die Ordner, und gleichzeitige Änderungen an vielen
 * Dateien hinterlassen in seinem Cache (.docusaurus) kaputte JSON-Dateien.
 * @type {Map<string, string | Buffer>}
 */
const outputs = new Map();
const categories = groupByCategory(examples);
categories.forEach(({ category, examples: categoryExamples }, index) => {
	const categoryDirectory = join(docsOutput, `${String(index + 1).padStart(2, '0')}-${slugify(category)}`);
	outputs.set(join(categoryDirectory, '_category_.json'), JSON.stringify({ label: category, position: index + 1 }, null, '\t') + '\n');
	categoryExamples.forEach(example => {
		verify(example);
		outputs.set(join(categoryDirectory, `${example.slug}.mdx`), renderPage(example));
		if (example.html) {
			addUi(example);
		}
	});
});
outputs.set(join(docsOutput, 'index.mdx'), renderOverview(categories));
const changedCount = syncOutputs();
console.log(`${examples.length} Beispiele erzeugt (jul-compiler ${compilerVersion}), ${changedCount} Dateien geändert`);

//#region Lesen

/**
 * @returns {string[]} Pfade aller README.md, ohne out und node_modules
 */
function findReadmes(/** @type {string} */ directory) {
	return readdirSync(directory).flatMap(name => {
		const path = join(directory, name);
		if (name === 'out' || name === 'node_modules' || name.startsWith('.')) {
			return [];
		}
		if (statSync(path).isDirectory()) {
			return findReadmes(path);
		}
		return name === 'README.md' ? [path] : [];
	});
}

/**
 * @returns {Example | undefined} undefined bei einer README ohne Frontmatter, die nicht für die Seite gedacht ist
 */
function readExample(/** @type {string} */ readmePath) {
	const text = readFileSync(readmePath, 'utf8').replace(/\r\n/g, '\n');
	const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
	if (!match) {
		return undefined;
	}
	const frontMatter = parseFrontMatter(match[1]);
	const directory = dirname(readmePath);
	if (!frontMatter.category) {
		throw new Error(`${readmePath}: category fehlt`);
	}
	const body = text.slice(match[0].length).trim();
	const titleMatch = /^# (.+)\n/.exec(body);
	if (!titleMatch) {
		throw new Error(`${readmePath}: Überschrift fehlt`);
	}
	const task = body.slice(titleMatch[0].length).trim();
	return {
		slug: basename(directory),
		directory: directory,
		title: titleMatch[1].trim(),
		task: task,
		summary: firstSentence(task),
		category: frontMatter.category,
		files: frontMatter.files
			? frontMatter.files.split(',').map(file => file.trim())
			: findSourceFiles(directory),
		html: frontMatter.html,
		height: frontMatter.height ?? '12rem',
	};
}

/**
 * Nur flache Einträge `key: value`, mehr braucht die README nicht.
 * @returns {Record<string, string>}
 */
function parseFrontMatter(/** @type {string} */ text) {
	return Object.fromEntries(text
		.split('\n')
		.filter(line => line.trim())
		.map(line => {
			const separatorIndex = line.indexOf(':');
			return [line.slice(0, separatorIndex).trim(), line.slice(separatorIndex + 1).trim()];
		}));
}

/**
 * Die Einstiegsdatei zuerst, dann die übrigen Quelldateien, Testdateien zuletzt.
 */
function findSourceFiles(/** @type {string} */ directory) {
	const entryFile = /entryFilePath:\s*(\S+)/.exec(readFileSync(join(directory, 'jul-config.yaml'), 'utf8'))?.[1];
	const rank = (/** @type {string} */ name) => name === entryFile ? 0 : name.includes('.test.') ? 2 : 1;
	return readdirSync(directory)
		.filter(name => extname(name) in languageByExtension)
		.filter(name => name !== 'jul-config.yaml' && name !== 'package.json')
		.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function firstSentence(/** @type {string} */ text) {
	const paragraph = text.split('\n\n')[0].replace(/\n/g, ' ');
	return /^.*?[.!?](\s|$)/.exec(paragraph)?.[0].trim() ?? paragraph;
}

function checkUniqueSlugs(/** @type {Example[]} */ allExamples) {
	const seen = new Map();
	allExamples.forEach(example => {
		const other = seen.get(example.slug);
		if (other) {
			throw new Error(`Zwei Beispiele heißen ${example.slug}: ${other} und ${example.directory}`);
		}
		seen.set(example.slug, example.directory);
	});
}

function groupByCategory(/** @type {Example[]} */ allExamples) {
	const names = [...new Set(allExamples.map(example => example.category))];
	const rank = (/** @type {string} */ name) => {
		const index = categoryOrder.indexOf(name);
		return index === -1 ? categoryOrder.length : index;
	};
	return names
		.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
		.map(category => ({
			category: category,
			examples: allExamples
				.filter(example => example.category === category)
				.sort((a, b) => a.title.localeCompare(b.title)),
		}));
}

//#endregion Lesen

//#region Prüfen

/**
 * Baut das Projekt, führt Konsolenbeispiele aus und lässt vorhandene Tests laufen.
 * Oberflächen brauchen ein DOM und werden nur gebaut.
 */
function verify(/** @type {Example} */ example) {
	const name = relative(examplesDirectory, example.directory);
	run(name, example.directory, [cliPath]);
	if (!example.html) {
		run(name, example.directory, [join('out', 'bundle.js')]);
	}
	if (example.files.some(file => file.endsWith('.test.jul'))) {
		run(name, example.directory, [cliPath, 'test']);
	}
}

function run(/** @type {string} */ name, /** @type {string} */ directory, /** @type {string[]} */ args) {
	try {
		execFileSync(process.execPath, args, { cwd: directory, stdio: 'pipe', timeout: 10_000 });
	}
	catch (error) {
		const output = [error.stdout, error.stderr].filter(Boolean).join('\n');
		throw new Error(`Beispiel ${name}: node ${args.map(arg => relative(directory, arg) || arg).join(' ')} schlug fehl\n${output}`);
	}
}

//#endregion Prüfen

//#region Schreiben

function renderPage(/** @type {Example} */ example) {
	const sourceUrl = `${sourceBaseUrl}/${relative(examplesDirectory, example.directory).replace(/\\/g, '/')}`;
	const blocks = example.files.map(file => {
		const code = readFileSync(join(example.directory, file), 'utf8').replace(/\r\n/g, '\n').trimEnd();
		const language = languageByExtension[/** @type {keyof typeof languageByExtension} */ (extname(file))];
		const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`{3,}/g)].map(m => m[0].length + 1)));
		// Oberflächen laufen nicht im Playground, er hat kein DOM.
		return example.html
			? `**${file}**\n\n${fence}${language}\n${code}\n${fence}`
			: `${fence}${language} live title="${file}"\n${code}\n${fence}`;
	});
	const frame = example.html
		? `<iframe\n\tsrc="/examples/${example.slug}/index.html"\n\ttitle=${JSON.stringify(example.title)}\n\tstyle={{ width: '100%', height: '${example.height}', border: 'none', borderRadius: '8px', background: '#fff' }}\n/>\n\n`
		: '';
	return `---
title: ${JSON.stringify(example.title)}
description: ${JSON.stringify(example.summary)}
---
{/* Erzeugt von scripts/generate-examples.mjs aus jul-examples, nicht von Hand ändern. */}

# ${example.title}

${example.task}

${frame}${blocks.join('\n\n')}

[Quelle](${sourceUrl}), geprüft mit jul-compiler ${compilerVersion}.
`;
}

function renderOverview(/** @type {ReturnType<typeof groupByCategory>} */ groups) {
	const sections = groups.map(({ category, examples: categoryExamples }, index) => {
		const directory = `${String(index + 1).padStart(2, '0')}-${slugify(category)}`;
		const items = categoryExamples.map(example =>
			`- [${example.title}](./${directory}/${example.slug}.mdx): ${example.summary}`);
		return `## ${category}\n\n${items.join('\n')}`;
	});
	return `---
sidebar_position: 0
title: Übersicht
---
{/* Erzeugt von scripts/generate-examples.mjs aus jul-examples, nicht von Hand ändern. */}

# Beispiele

${sections.join('\n\n')}
`;
}

/**
 * Die HTML-Seite als index.html und das Bundle, auf das sie verweist, nach static.
 */
function addUi(/** @type {Example} */ example) {
	const target = join(staticOutput, example.slug);
	const html = /** @type {string} */ (example.html);
	outputs.set(join(target, 'index.html'), readFileSync(join(example.directory, html)));
	const bundlePath = join(example.directory, 'out', 'bundle.js');
	if (!existsSync(bundlePath)) {
		throw new Error(`Beispiel ${example.slug}: out/bundle.js fehlt`);
	}
	outputs.set(join(target, 'out', 'bundle.js'), readFileSync(bundlePath));
}

/**
 * Schreibt geänderte und neue Ausgabedateien, löscht verwaiste samt leerer Ordner.
 * @returns Zahl der geschriebenen und gelöschten Dateien
 */
function syncOutputs() {
	let changedCount = 0;
	[docsOutput, staticOutput].forEach(root => {
		listFiles(root)
			.filter(path => !outputs.has(path))
			.forEach(path => {
				rmSync(path);
				changedCount++;
			});
		removeEmptyDirectories(root);
	});
	outputs.forEach((content, path) => {
		const expected = typeof content === 'string' ? Buffer.from(content) : content;
		if (existsSync(path) && readFileSync(path).equals(expected)) {
			return;
		}
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, expected);
		changedCount++;
	});
	return changedCount;
}

/**
 * @returns {string[]}
 */
function listFiles(/** @type {string} */ directory) {
	if (!existsSync(directory)) {
		return [];
	}
	return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
		const path = join(directory, entry.name);
		return entry.isDirectory() ? listFiles(path) : [path];
	});
}

function removeEmptyDirectories(/** @type {string} */ directory) {
	if (!existsSync(directory)) {
		return;
	}
	readdirSync(directory, { withFileTypes: true })
		.filter(entry => entry.isDirectory())
		.forEach(entry => removeEmptyDirectories(join(directory, entry.name)));
	if (readdirSync(directory).length === 0) {
		rmSync(directory, { recursive: true });
	}
}

function slugify(/** @type {string} */ text) {
	return text
		.toLowerCase()
		.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
}

//#endregion Schreiben
