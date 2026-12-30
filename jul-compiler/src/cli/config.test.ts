import { expect } from 'chai';
import { join } from 'path';
import { Library } from '../project/project-loader.js';
import { Platform } from '../util.js';
import { createConfigHost, isLibraryConfiguration, parseConfig, TargetConfiguration } from './config.js';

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
			expect(parseTargets('entryFilePath: main.jul\ntargets:\n  - platform: native\n    system: linux\n    processor: arm64\n    outputFolder: out')).to.deep.equal([
				{ platform: 'native', system: 'linux', processor: 'arm64', outputFolder: 'out' },
			]);
		});
		it('config-target-native-without-machine-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: native\n    outputFolder: out')).to.throw(`must have required property 'system'`);
		});
		it('config-target-without-console', () => {
			expect(parseTargets('entryFilePath: main.jul\ntargets:\n  - platform: native\n    system: windows\n    processor: x64\n    console: false\n    outputFolder: out')).to.deep.equal([
				{ platform: 'native', system: 'windows', processor: 'x64', console: false, outputFolder: 'out' },
			]);
		});
		it('config-target-console-on-linux-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: native\n    system: linux\n    processor: x64\n    console: false\n    outputFolder: out')).to.throw('/targets/0/console is not allowed here');
		});
		it('config-target-console-on-node-is-rejected', () => {
			expect(() => parseConfig(`entryFilePath: main.jul\n${nodeTarget}\n    console: false`)).to.throw('/targets/0/console is not allowed here');
		});
		it('config-target-system-on-node-is-rejected', () => {
			expect(() => parseConfig(`entryFilePath: main.jul\n${nodeTarget}\n    system: linux`)).to.throw('/targets/0/system is not allowed here');
		});
		it('config-target-cli-on-native-is-rejected', () => {
			expect(() => parseConfig('entryFilePath: main.jul\ntargets:\n  - platform: native\n    system: linux\n    processor: x64\n    outputFolder: out\n    cli: true')).to.throw('/targets/0/cli is not allowed here');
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
				platforms: ['native'],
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
			}, 'game/jul-config.yaml', ['native'], 'node');
			expect(libraries(join('game/main.jul')).get('window')).to.have.deep.property('platforms', ['native', 'node']);
			expect(platforms(join('window/window.jul'))).to.deep.equal(['native']);
		});
		it('Läuft jul in der Bibliothek selbst, gelten alle Ziele des Laufs', () => {
			const { platforms } = createHost({ 'window/jul-config.yaml': 'platforms: [native]' }, 'window/jul-config.yaml', ['native', 'node']);
			expect(platforms(join('window/window.jul'))).to.deep.equal(['native', 'node']);
		});
		//#endregion Config einer Datei
	});
});
