import { expect } from 'chai';
import { join } from 'path';
import { Library } from '../project/project-loader.js';
import { allPlatforms, Platform, platformCategories } from '../util.js';
import { createConfigHost, createWorkspaceConfigHost, isLibraryConfiguration, parseConfig, TargetConfiguration } from './config.js';
import configSchema from './jul-config-schema.json' with { type: 'json' };

const nodeTarget = 'targets:\n  - platform: node\n    outputFolder: out';

function parseTargets(configYaml: string): TargetConfiguration[] {
	const config = parseConfig(configYaml);
	if (isLibraryConfiguration(config)) {
		throw new Error('Bibliothek statt Programm');
	}
	return config.targets;
}

describe('Config', () => {
	it('config-minimal', () => {
		expect(parseConfig(`entryFilePath: main.jul\n${nodeTarget}`)).to.deep.equal({
			entryFilePath: 'main.jul',
			targets: [{ platform: 'node', outputFolder: 'out' }],
		});
	});
	it('config-unknown-field-is-rejected', () => {
		expect(() => parseConfig(`entryFilePath: main.jul\n${nodeTarget}\nwarnSomething: false`)).to.throw('does not match schema');
	});

	describe('Ziele', () => {
		it('config-targets-missing', () => {
			expect(() => parseConfig('entryFilePath: main.jul')).to.throw(`must have required property 'targets'`);
		});
		it('config-targets-empty', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets: []')).to.throw('does not match schema');
		});
		it('config-old-output-folder-is-rejected', () => {
			expect(() => parseConfig(`entryFilePath: main.jul\n${nodeTarget}\noutputFolder: out`)).to.throw('outputFolder');
		});
		it('config-target-unknown-platform', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: deno\n    outputFolder: out')).to.throw('does not match schema');
		});
		it('config-target-with-own-entry', () => {
			expect(parseTargets('targets:\n  - platform: node\n    entryFilePath: node/main.jul\n    outputFolder: out')).to.deep.equal([
				{ platform: 'node', entryFilePath: 'node/main.jul', outputFolder: 'out' },
			]);
		});
		it('config-target-without-any-entry-is-rejected', () => {
			expect(() => parseConfig(nodeTarget)).to.throw('Target 1 (node) has no entryFilePath, and the configuration has none for all targets');
			expect(() => parseConfig('targets:\n  - platform: node\n    entryFilePath: main.jul\n    outputFolder: out/a\n  - platform: browser\n    outputFolder: out/b')).to.throw('Target 2 (browser)');
		});
		it('config-target-entry-in-folder-of-other-platform-is-rejected', () => {
			const parseEntry = (platform: string, entry: string) => parseConfig(`entryFilePath: ${entry}\ntargets:\n  - platform: ${platform}\n    outputFolder: out`);
			expect(() => parseEntry('browser', 'native/main.jul')).to.throw('Target 1 (browser) can not use native/main.jul as entryFilePath, that folder is only for platform native.');
			expect(() => parseEntry('linux/x64', './linux/arm64/main.jul')).to.throw('that folder is only for platform linux/arm64');
			expect(() => parseEntry('linux/arm64', 'native/main.jul')).not.to.throw();
			expect(() => parseEntry('browser', 'src/native/main.jul')).not.to.throw();
		});
		it('config-target-entry-other-extension-is-rejected', () => {
			expect(() => parseConfig(`${nodeTarget}\n    entryFilePath: main.ts`)).to.throw('/targets/0/entryFilePath must match pattern');
		});
		it('config-target-output-folder-missing', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: node')).to.throw(`must have required property 'outputFolder'`);
		});
		it('config-target-cli-on-node', () => {
			expect(parseTargets(`entryFilePath: main.jul\n${nodeTarget}\n    cli: true`)).to.deep.equal([
				{ platform: 'node', outputFolder: 'out', cli: true },
			]);
		});
		it('config-target-cli-on-browser-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: out\n    cli: false')).to.throw('/targets/0/cli is not allowed here');
		});
		it('config-target-native', () => {
			expect(parseTargets('entryFilePath: main.jul\ntargets:\n  - platform: linux/arm64\n    outputFolder: out')).to.deep.equal([
				{ platform: 'linux/arm64', outputFolder: 'out' },
			]);
		});
		it('config-target-native-without-machine-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: native\n    outputFolder: out')).to.throw('/targets/0/platform must be equal to one of the allowed values: node, browser, linux/x64, linux/arm64, windows/x64, windows/arm64');
		});
		it('config-schema-knows-every-platform', () => {
			expect(configSchema.properties.targets.items.properties.platform.enum).to.deep.equal(allPlatforms);
			expect(configSchema.properties.platforms.items.enum).to.deep.equal([...Object.keys(platformCategories), ...allPlatforms]);
		});
		it('config-target-without-console', () => {
			expect(parseTargets('entryFilePath: main.jul\ntargets:\n  - platform: windows/x64\n    console: false\n    outputFolder: out')).to.deep.equal([
				{ platform: 'windows/x64', console: false, outputFolder: 'out' },
			]);
		});
		it('config-target-console-on-linux-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: linux/x64\n    console: false\n    outputFolder: out')).to.throw('/targets/0/console is not allowed here');
		});
		it('config-target-console-on-node-is-rejected', () => {
			expect(() => parseConfig(`entryFilePath: main.jul\n${nodeTarget}\n    console: false`)).to.throw('/targets/0/console is not allowed here');
		});
		it('config-target-system-on-node-is-rejected', () => {
			expect(() => parseConfig(`entryFilePath: main.jul\n${nodeTarget}\n    system: linux`)).to.throw('must NOT have additional properties: system');
		});
		it('config-target-cli-on-native-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: linux/x64\n    outputFolder: out\n    cli: true')).to.throw('/targets/0/cli is not allowed here');
		});
		it('config-two-targets', () => {
			expect(parseTargets('entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: out/main\n  - platform: node\n    outputFolder: out/cli\n    cli: true')).to.deep.equal([
				{ platform: 'browser', outputFolder: 'out/main' },
				{ platform: 'node', outputFolder: 'out/cli', cli: true },
			]);
		});
		it('config-same-output-folder-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: out\n  - platform: node\n    outputFolder: ./out/')).to.throw('Output folders out and ./out/');
		});
		it('config-same-output-folder-other-case-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: out\n  - platform: node\n    outputFolder: Out')).to.throw('Output folders out and Out');
		});
		it('config-nested-output-folder-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: out/cli\n  - platform: node\n    outputFolder: out')).to.throw('Output folders out/cli and out');
		});
		it('config-output-folders-with-common-prefix', () => {
			expect(parseTargets('entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: out\n  - platform: node\n    outputFolder: out2')).to.have.length(2);
		});
	});

	describe('Bibliotheken', () => {
		it('config-library', () => {
			expect(parseConfig('platforms: [native, node]')).to.deep.equal({ platforms: ['native', 'node'] });
		});
		it('config-library-with-categories', () => {
			expect(parseConfig('platforms: [all]')).to.deep.equal({ platforms: ['all'] });
			expect(parseConfig('platforms: [js, linux, windows/x64]')).to.deep.equal({ platforms: ['js', 'linux', 'windows/x64'] });
		});
		it('config-library-with-unknown-platform-is-rejected', () => {
			expect(() => parseConfig('platforms: [arm64]')).to.throw('/platforms/0 must be equal to one of the allowed values: all, js, native, linux, windows, node');
		});
		it('config-library-without-platform-is-rejected', () => {
			expect(() => parseConfig('platforms: []')).to.throw('/platforms must NOT have fewer than 1 items');
		});
		it('config-library-with-entry-is-rejected', () => {
			expect(() => parseConfig('platforms: [node]\nentryFilePath: main.jul')).to.throw('/entryFilePath is not allowed here');
		});
		it('config-library-with-targets-is-rejected', () => {
			expect(() => parseConfig(`platforms: [node]\n${nodeTarget}`)).to.throw('/targets is not allowed here');
		});
		it('config-dependencies', () => {
			const dependencies = { window: { path: '../window' } };
			expect(parseConfig(`entryFilePath: main.jul\n${nodeTarget}\ndependencies:\n  window:\n    path: ../window`).dependencies).to.deep.equal(dependencies);
			expect(parseConfig('platforms: [node]\ndependencies:\n  window:\n    path: ../window').dependencies).to.deep.equal(dependencies);
		});
		it('config-dependency-without-path-is-rejected', () => {
			expect(() => parseConfig('platforms: [node]\ndependencies:\n  window: {}')).to.throw(`/dependencies/window must have required property 'path'`);
		});
		it('config-dependency-name-with-slash-is-rejected', () => {
			expect(() => parseConfig('platforms: [node]\ndependencies:\n  a/b:\n    path: ../window')).to.throw('/dependencies must match pattern');
		});

		it('config-native-libraries', () => {
			expect(parseConfig('platforms: [native]\nnativeLibraries: [SDL2]')).to.have.deep.property('nativeLibraries', ['SDL2']);
		});
		it('config-native-library-with-path-is-rejected', () => {
			expect(() => parseConfig('platforms: [native]\nnativeLibraries: [../SDL2]')).to.throw('/nativeLibraries/0 must match pattern');
		});

		//#region Config einer Datei
		const program = `entryFilePath: main.jul\n${nodeTarget}`;
		function createHost(configs: { [filePath: string]: string; }, projectConfigFilePath: string, platforms: Platform[] = ['node'], testPlatform?: Platform) {
			const contents = new Map(Object.entries(configs).map(([filePath, content]) => [join(filePath), content]));
			return createConfigHost(join(projectConfigFilePath), platforms, testPlatform, filePath => contents.get(filePath));
		}
		function getLibrary(configs: { [filePath: string]: string; }): Library | undefined {
			return createHost({
				'game/jul-config.yaml': `${program}\ndependencies:\n  window:\n    path: ../window`,
				...configs,
			}, 'game/jul-config.yaml').libraries(join('game/src/main.jul')).get('window');
		}
		it('Der Ordner einer Bibliothek ist relativ zur Config und bleibt relativ', () => {
			expect(getLibrary({ 'window/jul-config.yaml': 'platforms: [native]' })).to.deep.equal({
				type: 'library',
				folder: 'window',
				platforms: ['linux/x64', 'linux/arm64', 'windows/x64', 'windows/arm64'],
			});
		});
		it('Eine Bibliothek ohne jul-config.yaml', () => {
			expect(getLibrary({})).to.deep.equal({ type: 'invalid', message: `File not found: ${join('window/jul-config.yaml')}` });
		});
		it('Eine jul-config.yaml über dem Ordner macht ihn nicht zur Bibliothek', () => {
			expect(getLibrary({ 'jul-config.yaml': 'platforms: [native]' })).to.deep.equal({
				type: 'invalid',
				message: `File not found: ${join('window/jul-config.yaml')}`,
			});
		});
		it('Eine Bibliothek mit ungültiger jul-config.yaml', () => {
			const library = getLibrary({ 'window/jul-config.yaml': 'platforms: [deno]' });
			expect(library).to.have.property('type', 'invalid');
			expect(library).to.have.property('message').that.includes(`${join('window/jul-config.yaml')}: Configuration file does not match schema`);
		});
		it('Ein Programm ist keine Bibliothek', () => {
			expect(getLibrary({ 'window/jul-config.yaml': program })).to.have.property('message').that.includes('configures a program');
		});
		it('Die Namen einer Bibliothek gelten nur in ihr', () => {
			const { libraries } = createHost({
				'game/jul-config.yaml': `${program}\ndependencies:\n  window:\n    path: ../window`,
				'window/jul-config.yaml': 'platforms: [node]\ndependencies:\n  image:\n    path: ../image',
				'image/jul-config.yaml': 'platforms: [node]',
			}, 'game/jul-config.yaml');
			expect([...libraries(join('game/main.jul')).keys()]).to.deep.equal(['window']);
			expect([...libraries(join('window/src/window.jul')).keys()]).to.deep.equal(['image']);
			expect([...libraries(join('image/image.jul')).keys()]).to.deep.equal([]);
		});
		it('Eine mit --config gewählte Datei gilt statt der jul-config.yaml daneben', () => {
			const { libraries } = createHost({
				'game/jul-config.yaml': program,
				'game/debug.yaml': `${program}\ndependencies:\n  window:\n    path: ../window`,
				'window/jul-config.yaml': 'platforms: [node]',
			}, 'game/debug.yaml');
			expect([...libraries(join('game/src/main.jul')).keys()]).to.deep.equal(['window']);
		});
		it('Aus einem Projektordner heraus geht die Suche auch bei relativen Pfaden nach oben', () => {
			const { libraries } = createHost({
				'jul-config.yaml': `${program}\ndependencies:\n  window:\n    path: ../window`,
				'../window/jul-config.yaml': 'platforms: [node]\ndependencies:\n  image:\n    path: ../image',
				'../image/jul-config.yaml': 'platforms: [node]',
			}, 'jul-config.yaml');
			expect(libraries(join('src/main.jul')).get('window')).to.have.property('folder', join('../window'));
			expect(libraries(join('../window/src/a.jul')).get('image')).to.have.property('folder', join('../image'));
			// Dort gibt es keine Config, die des Projekts liegt nicht darüber.
			expect([...libraries(join('../other/a.jul')).keys()]).to.deep.equal([]);
		});
		it('Eine Datei der Bibliothek gilt nur für die Ziele, für die es sie gibt', () => {
			const { platforms } = createHost({
				'game/jul-config.yaml': program,
				'window/jul-config.yaml': 'platforms: [native, node]',
			}, 'game/jul-config.yaml', ['node', 'browser']);
			expect(platforms(join('game/main.jul'))).to.deep.equal(['node', 'browser']);
			expect(platforms(join('window/window.jul'))).to.deep.equal(['node']);
		});
		it('Eine Oberkategorie steht für alle ihre Plattformen', () => {
			const getPlatforms = (libraryPlatforms: string) => createHost({
				'game/jul-config.yaml': program,
				'window/jul-config.yaml': `platforms: [${libraryPlatforms}]`,
			}, 'game/jul-config.yaml', ['browser', 'linux/arm64', 'windows/x64']).platforms(join('window/window.jul'));
			expect(getPlatforms('all')).to.deep.equal(['browser', 'linux/arm64', 'windows/x64']);
			expect(getPlatforms('js')).to.deep.equal(['browser']);
			expect(getPlatforms('native')).to.deep.equal(['linux/arm64', 'windows/x64']);
			expect(getPlatforms('linux')).to.deep.equal(['linux/arm64']);
			expect(getPlatforms('windows/arm64, js')).to.deep.equal(['browser']);
		});
		it('Ein Zielordner neben der Config gilt nur für seine Plattformen', () => {
			const { platforms, folderPlatforms } = createHost({ 'game/jul-config.yaml': program }, 'game/jul-config.yaml', ['browser', 'linux/arm64', 'windows/x64']);
			expect(platforms(join('game/browser/main.jul'))).to.deep.equal(['browser']);
			expect(platforms(join('game/js/ui/main.jul'))).to.deep.equal(['browser']);
			expect(platforms(join('game/native/main.jul'))).to.deep.equal(['linux/arm64', 'windows/x64']);
			expect(platforms(join('game/linux/main.jul'))).to.deep.equal(['linux/arm64']);
			expect(platforms(join('game/windows/x64/main.jul'))).to.deep.equal(['windows/x64']);
			expect(platforms(join('game/windows/arm64/main.jul'))).to.deep.equal([]);
			expect(platforms(join('game/node/main.jul'))).to.deep.equal([]);
			expect(folderPlatforms(join('game/windows/ui/main.jul'))).to.deep.equal(['windows/x64', 'windows/arm64']);
		});
		it('Andere Ordner sind keine Zielordner', () => {
			const { platforms, folderPlatforms } = createHost({ 'game/jul-config.yaml': program }, 'game/jul-config.yaml', ['browser', 'linux/arm64']);
			for (const file of ['main.jul', 'native.jul', 'src/native/main.jul', 'arm64/main.jul', 'constructor/main.jul', 'Native/main.jul']) {
				expect(platforms(join('game', file)), file).to.deep.equal(['browser', 'linux/arm64']);
				expect(folderPlatforms(join('game', file)), file).to.equal(undefined);
			}
		});
		it('Ein Zielordner einer Bibliothek steht neben ihrer Config', () => {
			const { platforms } = createHost({
				'game/jul-config.yaml': program,
				'window/jul-config.yaml': 'platforms: [all]',
			}, 'game/jul-config.yaml', ['browser', 'linux/arm64']);
			expect(platforms(join('window/native/window.jul'))).to.deep.equal(['linux/arm64']);
			expect(platforms(join('window/window.jul'))).to.deep.equal(['browser', 'linux/arm64']);
		});
		it('Unter jul test kommt node auch zu den Zielordnern dazu', () => {
			const { platforms, folderPlatforms } = createHost({ 'game/jul-config.yaml': program }, 'game/jul-config.yaml', ['browser', 'linux/arm64'], 'node');
			expect(platforms(join('game/native/main.jul'))).to.deep.equal(['linux/arm64', 'node']);
			expect(folderPlatforms(join('game/browser/main.jul'))).to.deep.equal(['browser', 'node']);
		});
		it('C-Bibliotheken gelten für die .c-Dateien neben der Config, die sie nennt', () => {
			const { nativeLibraries } = createHost({
				'game/jul-config.yaml': program,
				'window/jul-config.yaml': 'platforms: [native]\nnativeLibraries: [SDL2]',
			}, 'game/jul-config.yaml');
			expect(nativeLibraries(join('window/src/window.c'))).to.deep.equal(['SDL2']);
			expect(nativeLibraries(join('game/util.c'))).to.deep.equal([]);
		});
		it('Unter jul test kommt node zu den Zielen dazu', () => {
			const { platforms } = createHost({ 'game/jul-config.yaml': program }, 'game/jul-config.yaml', ['browser'], 'node');
			expect(platforms(join('game/main.jul'))).to.deep.equal(['browser', 'node']);
		});
		it('node steht auch unter jul test nur einmal da', () => {
			const { platforms } = createHost({ 'game/jul-config.yaml': program }, 'game/jul-config.yaml', ['node'], 'node');
			expect(platforms(join('game/main.jul'))).to.deep.equal(['node']);
		});
		it('Eine Bibliothek nur für native lässt sich unter jul test importieren, Implementierungen für node braucht sie nicht', () => {
			const { libraries, platforms } = createHost({
				'game/jul-config.yaml': `${program}\ndependencies:\n  window:\n    path: ../window`,
				'window/jul-config.yaml': 'platforms: [native]',
			}, 'game/jul-config.yaml', ['linux/arm64'], 'node');
			expect(libraries(join('game/main.jul')).get('window')).to.have.deep.property('platforms', ['linux/x64', 'linux/arm64', 'windows/x64', 'windows/arm64', 'node']);
			expect(platforms(join('window/window.jul'))).to.deep.equal(['linux/arm64']);
		});
		it('Läuft jul in der Bibliothek selbst, gelten alle Ziele des Laufs', () => {
			const { platforms } = createHost({ 'window/jul-config.yaml': 'platforms: [native]' }, 'window/jul-config.yaml', ['linux/arm64', 'node']);
			expect(platforms(join('window/window.jul'))).to.deep.equal(['linux/arm64', 'node']);
		});

		describe('Language Server', () => {
			it('Für jede Datei gelten die Ziele der nächsten Config, im Zielordner nur dessen', () => {
				const configs = new Map([
					[join('game/jul-config.yaml'), 'entryFilePath: main.jul\ntargets:\n  - platform: browser\n    outputFolder: a\n  - platform: linux/x64\n    outputFolder: b'],
					[join('window/jul-config.yaml'), 'platforms: [native]'],
				]);
				const { platforms, folderPlatforms } = createWorkspaceConfigHost(filePath => configs.get(filePath));
				expect(platforms(join('game/src/main.jul'))).to.deep.equal(['browser', 'linux/x64']);
				expect(platforms(join('game/native/main.jul'))).to.deep.equal(['linux/x64']);
				expect(folderPlatforms(join('game/browser/main.jul'))).to.deep.equal(['browser']);
				expect(platforms(join('window/window.jul'))).to.deep.equal(['linux/x64', 'linux/arm64', 'windows/x64', 'windows/arm64']);
				expect(platforms(join('other/main.jul'))).to.deep.equal([]);
			});
			it('Jede Config wird einmal gelesen, auch eine fehlende', () => {
				const readPaths: string[] = [];
				const { platforms, folderPlatforms, libraries } = createWorkspaceConfigHost(filePath => {
					readPaths.push(filePath);
					return filePath === join('game/jul-config.yaml') ? program : undefined;
				});
				platforms(join('game/src/a.jul'));
				platforms(join('game/src/b.jul'));
				folderPlatforms(join('game/src/b.jul'));
				libraries(join('game/src/b.jul'));
				expect(readPaths).to.deep.equal([join('game/src/jul-config.yaml'), join('game/jul-config.yaml')]);
			});
		});
		//#endregion Config einer Datei
	});
});
