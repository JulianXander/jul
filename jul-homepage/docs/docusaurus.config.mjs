// @ts-check
import { readFileSync } from 'node:fs';
import rehypeShiki from '@shikijs/rehype';
import julPlaygroundPlugin, { julGrammarPath } from './plugins/jul-playground/index.mjs';
import remarkLivePlayground from './plugins/jul-playground/remark-live-playground.mjs';

/**
 * Die Grammatik kommt direkt aus der VSCode-Extension, damit Editor und Homepage
 * dieselbe Hervorhebung verwenden.
 */
const julGrammar = JSON.parse(readFileSync(julGrammarPath, 'utf8'));

/** @type {[typeof rehypeShiki, import('@shikijs/rehype').RehypeShikiOptions]} */
const shikiPlugin = [
	rehypeShiki,
	{
		// Die Seite ist immer dunkel, wie der Editor in VSCode.
		theme: 'github-dark',
		langs: [
			{ ...julGrammar, name: 'jul' },
			'html',
			'shell',
			'ts',
			'yaml',
		],
		// Blöcke ohne Sprachangabe sind auf dieser Seite JUL
		defaultLanguage: 'jul',
		fallbackLanguage: 'text',
	},
];

/** @type {import('@docusaurus/types').Config} */
const config = {
	title: 'JUL',
	tagline: 'Die Universalsprache für Code, dem man vertrauen kann.',
	favicon: 'img/favicon.svg',

	url: 'https://julianxander.github.io',
	baseUrl: '/',

	organizationName: 'JulianXander',
	projectName: 'jul-homepage',

	onBrokenLinks: 'throw',
	markdown: {
		hooks: {
			onBrokenMarkdownLinks: 'warn',
		},
	},

	i18n: {
		defaultLocale: 'de',
		locales: [
			'de',
			'en',
		],
	},

	plugins: [julPlaygroundPlugin],

	presets: [
		[
			'classic',
			/** @type {import('@docusaurus/preset-classic').Options} */
			({
				docs: {
					sidebarPath: './sidebars.js',
					beforeDefaultRemarkPlugins: [remarkLivePlayground],
					beforeDefaultRehypePlugins: [shikiPlugin],
				},
				blog: false,
				pages: {
					beforeDefaultRemarkPlugins: [remarkLivePlayground],
					beforeDefaultRehypePlugins: [shikiPlugin],
				},
				theme: {
					customCss: './src/css/custom.css',
				},
			}),
		],
	],

	themes: [
		[
			'@easyops-cn/docusaurus-search-local',
			/** @type {import('@easyops-cn/docusaurus-search-local').PluginOptions} */
			({
				// Der Index entsteht beim Build und wird im Browser durchsucht, ohne Server.
				hashed: true,
				language: ['de', 'en'],
				// Die Startseite hat außer dem Snippet nichts zu finden.
				indexPages: false,
				indexBlog: false,
				highlightSearchTermsOnTargetPage: true,
				explicitSearchResultPath: true,
			}),
		],
	],

	themeConfig:
		/** @type {import('@docusaurus/preset-classic').ThemeConfig} */
		({
			// Nur dunkel: Logo und Farben sind für dunklen Grund gemacht.
			colorMode: {
				defaultMode: 'dark',
				disableSwitch: true,
				respectPrefersColorScheme: false,
			},
			navbar: {
				title: 'JUL',
				logo: {
					alt: 'JUL Logo',
					src: 'img/favicon.svg',
				},
				items: [
					{
						type: 'docSidebar',
						sidebarId: 'tutorialSidebar',
						position: 'left',
						label: 'Tutorial',
					},
					{
						type: 'docSidebar',
						sidebarId: 'examplesSidebar',
						position: 'left',
						label: 'Beispiele',
					},
					{
						type: 'docSidebar',
						sidebarId: 'gettingStartedSidebar',
						position: 'left',
						label: 'Erste Schritte',
					},
					{
						type: 'docSidebar',
						sidebarId: 'documentationSidebar',
						position: 'left',
						label: 'Dokumentation',
					},
					{
						href: 'https://github.com/JulianXander/jul',
						label: 'GitHub',
						position: 'right',
					},
					{
						type: 'localeDropdown',
						position: 'right',
					},
				],
			},
			footer: {
				style: 'dark',
				links: [],
			},
		}),
};

export default config;
