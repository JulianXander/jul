#!/usr/bin/env node
import { dirname, join } from 'path';
import { buildProgram, BuildTarget, checkProject, getOutputFolderPaths, isNativeTarget, Project } from './build.js';
import { mutateProject } from './mutate.js';
import { parseCaseCount, parseMutantCount, parseSeed, testProject } from './test-runner.js';
import { listTodos } from './todo.js';
import { isLibraryConfiguration, parseConfig } from './config.js';
import { executingDirectory, readTextFile } from '../node-util.js';
import { expandPlatforms } from '../util.js';

interface PackageJson {
	version: string;
}

/**
 * Liest und validiert die jul-config.yaml. Die Ordner sind bereits relativ zum Config-Ordner aufgelöst.
 */
function loadProjectConfig(configPathOption: string | undefined): Project {
	const configFilePath = configPathOption ?? 'jul-config.yaml';
	let configYaml: string;
	try {
		configYaml = readTextFile(configFilePath);
	}
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			throw new Error(`Config file not found: ${configFilePath}.\nProvide the path to a jul-config.yaml with --config, or run in a directory that contains one.`);
		}
		throw error;
	}
	const config = parseConfig(configYaml);
	const rootFolder = dirname(configFilePath);
	if (isLibraryConfiguration(config)) {
		return {
			type: 'library',
			configFilePath: configFilePath,
			rootFolder: rootFolder,
			targets: expandPlatforms(config.platforms).map(platform => ({ platform: platform })),
		};
	}
	return {
		type: 'program',
		configFilePath: configFilePath,
		rootFolder: rootFolder,
		targets: config.targets.map((target): BuildTarget => {
			const paths = {
				// parseConfig prüft, dass es einen Einstieg gibt.
				entryFilePath: join(rootFolder, (target.entryFilePath ?? config.entryFilePath)!),
				outputFolderPath: join(rootFolder, target.outputFolder),
			};
			return isNativeTarget(target)
				? { ...paths, platform: target.platform, hasConsole: target.console ?? true }
				: { ...paths, platform: target.platform, cli: target.cli ?? false };
		}),
		checkAssertions: config.checkAssertions ?? false,
	};
}

try {
	const args = process.argv.slice(2);
	// Eine Quelle für Validierung und help, damit ein neues Kommando bzw. eine neue Option nur an
	// einer Stelle einzutragen ist. build steht nicht in knownCommands: Der Build ist der Aufruf ohne
	// Kommando, seine Optionen stehen in buildOptions.
	// help und version sind Kommandos, keine Flags - sie sind eigene Aktionen, keine Abwandlung.
	// repeatable: darf mehrfach stehen, die Werte sammeln sich. Sonst ist eine Wiederholung ein
	// Fehler, weil unklar wäre, welcher Wert gilt. Ohne value ist die Option ein Schalter ohne Wert.
	const knownOptions: Record<string, { value?: string; description: string; repeatable?: true; }> = {
		'--config': {
			value: '<path>',
			description: 'Path to the jul-config.yaml. Default: jul-config.yaml in the current directory.',
		},
		'--file': {
			value: '<path>',
			description: 'Run only the tests in this *.test.jul file. Repeatable.',
			repeatable: true,
		},
		'--name': {
			value: '<name>',
			description: 'Run only the tests with exactly this name. Repeatable.',
			repeatable: true,
		},
		'--report': {
			value: '<path>',
			description: 'Write one JSON line per test result to this file, for tools like the VSCode Test Explorer.',
		},
		'--coverage': {
			description: 'Count how often each function and each branch of the *.jul files (without tests) ran, and report the share that ran at least once.',
		},
		'--seed': {
			value: '<number|random>',
			description: 'Generate other values for testProperty. The same number gives the same values, random picks a new one and prints it. For mutate: pick other mutants. Default: 1.',
		},
		'--count': {
			value: '<number>',
			description: 'Run at most this many mutants. Default: 100, all of them for --changed and for --at with files.',
		},
		'--at': {
			value: '<path[:row]>',
			description: 'Mutate only this folder, file or row. Repeatable.',
			repeatable: true,
		},
		'--changed': {
			value: '<commit>',
			description: 'Mutate only rows that changed since this git commit, e.g. HEAD.',
		},
		'--cases': {
			value: '<number>',
			description: 'Run every testProperty with this many cases, instead of its own setting.',
		},
		'--hints': {
			description: 'Also print hints (e.g. JUL5156), which otherwise only the editor shows.',
		},
	};
	const buildOptions: string[] = ['--config', '--hints'];
	// satisfies statt Annotation, damit Command die Union der Kommandonamen ist und der switch unten
	// ein neues Kommando ohne case beim Typecheck meldet.
	const knownCommands = {
		check: {
			description: 'Only parse and check, without emitting or bundling output.',
			options: ['--config', '--hints'],
		},
		test: {
			description: 'Check and run all *.test.jul files below the config folder, without writing output.',
			options: ['--config', '--file', '--name', '--report', '--coverage', '--seed', '--cases', '--hints'],
		},
		mutate: {
			description: 'Put small errors (mutants) into the code, in memory only, and list those that no test notices.',
			options: ['--config', '--at', '--changed', '--count', '--seed'],
		},
		todo: {
			description: 'List all #TODO comments in the *.jul files below the config folder, with clickable positions.',
			options: ['--config'],
		},
		help: {
			description: 'Print this help text.',
			options: [],
		},
		version: {
			description: 'Print the compiler version.',
			options: [],
		},
	} satisfies Record<string, { description: string; options: string[]; }>;
	type Command = keyof typeof knownCommands;
	// Object.hasOwn statt in: in fände auch geerbte Schlüssel wie toString.
	const isCommand = (value: string): value is Command => Object.hasOwn(knownCommands, value);
	const optionValues: Record<string, string[]> = {};
	const positionalArgs: string[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index]!;
		if (!arg.startsWith('--')) {
			positionalArgs.push(arg);
			continue;
		}
		// Werte gehen als --config pfad und als --config=pfad.
		const separatorIndex = arg.indexOf('=');
		const name = separatorIndex === -1 ? arg : arg.slice(0, separatorIndex);
		const option = knownOptions[name];
		// Ein Tippfehler im Flag-Namen (z.B. --confg) soll auffallen statt still ignoriert zu werden.
		if (!option) {
			throw new Error(`Unknown option: ${name}. Known options: ${Object.keys(knownOptions).join(', ')}`);
		}
		let value: string | undefined;
		if (option.value === undefined) {
			if (separatorIndex !== -1) {
				throw new Error(`Option ${name} takes no value.`);
			}
			value = 'true';
		}
		else {
			value = separatorIndex === -1
				? args[++index]
				: arg.slice(separatorIndex + 1);
			if (!value || value.startsWith('--')) {
				throw new Error(`Missing value for option ${name}.`);
			}
		}
		const values = optionValues[name];
		if (!values) {
			optionValues[name] = [value];
		}
		else if (option.repeatable) {
			values.push(value);
		}
		else {
			throw new Error(`Option ${name} given more than once.`);
		}
	}
	// Jedes positionale Argument ist ein Kommando. Ein Tippfehler (z.B. chekc) schlägt deshalb fehl,
	// statt als Pfad gelesen zu werden.
	if (positionalArgs.length > 1) {
		throw new Error(`Too many arguments: ${positionalArgs.join(', ')}. Expected at most one command.`);
	}
	const commandArg = positionalArgs[0];
	if (commandArg !== undefined && !isCommand(commandArg)) {
		throw new Error(`Unknown command: ${commandArg}. Known commands: ${Object.keys(knownCommands).join(', ')}`);
	}
	const command: Command | undefined = commandArg;
	// Eine Option, die das Kommando nicht kennt, würde sonst still ignoriert.
	const allowedOptions: string[] = command === undefined
		? buildOptions
		: knownCommands[command].options;
	const commandText = command === undefined
		? 'Build (without command)'
		: `Command ${command}`;
	const unexpectedOptions = Object.keys(optionValues).filter(name => !allowedOptions.includes(name));
	if (unexpectedOptions.length) {
		throw new Error(allowedOptions.length
			? `${commandText} does not take option ${unexpectedOptions.join(', ')}. Allowed options: ${allowedOptions.join(', ')}`
			: `${commandText} takes no options: ${unexpectedOptions.join(', ')}.`);
	}
	switch (command) {
		case undefined: {
			const project = loadProjectConfig(optionValues['--config']?.[0]);
			if (project.type === 'library') {
				throw new Error(`${project.configFilePath} configures a library. There is nothing to build, the project that uses it builds it. Use jul check or jul test.`);
			}
			buildProgram(project, !!optionValues['--hints']);
			break;
		}
		case 'check': {
			checkProject(loadProjectConfig(optionValues['--config']?.[0]), !!optionValues['--hints']);
			break;
		}
		case 'test': {
			const seedText = optionValues['--seed']?.[0];
			const seed = seedText === undefined ? undefined : parseSeed(seedText);
			const caseCountText = optionValues['--cases']?.[0];
			const caseCount = caseCountText === undefined ? undefined : parseCaseCount(caseCountText);
			await testProject(loadProjectConfig(optionValues['--config']?.[0]), {
				files: optionValues['--file'],
				names: optionValues['--name'],
				reportPath: optionValues['--report']?.[0],
				coverage: !!optionValues['--coverage'],
				seed: seed,
				caseCount: caseCount,
				hints: !!optionValues['--hints'],
			});
			break;
		}
		case 'mutate': {
			const seedText = optionValues['--seed']?.[0];
			const countText = optionValues['--count']?.[0];
			await mutateProject(loadProjectConfig(optionValues['--config']?.[0]), {
				seed: seedText === undefined ? undefined : parseSeed(seedText),
				count: countText === undefined ? undefined : parseMutantCount(countText),
				at: optionValues['--at'],
				changed: optionValues['--changed']?.[0],
			});
			break;
		}
		case 'todo': {
			const project = loadProjectConfig(optionValues['--config']?.[0]);
			listTodos(project.rootFolder, getOutputFolderPaths(project));
			break;
		}
		case 'help': {
			const printEntries = (entries: [string, string][]) => {
				const width = Math.max(...entries.map(([name]) => name.length)) + 2;
				for (const [name, description] of entries) {
					console.log(`  ${name.padEnd(width)}${description}`);
				}
			};
			const withOptions = (description: string, options: string[]) => options.length
				? `${description} Options: ${options.join(', ')}`
				: description;
			console.log('\nUsage: jul [command] [options]');
			console.log(`\n${withOptions('Without command, the project is checked once, then emitted and bundled for each target into its output folder.', buildOptions)}`);
			console.log('\nCommands:');
			printEntries(Object.entries(knownCommands).map(([name, knownCommand]) =>
				[name, withOptions(knownCommand.description, knownCommand.options)]));
			console.log('\nOptions:');
			printEntries(Object.entries(knownOptions).map(([name, option]) =>
				[option.value === undefined ? name : `${name} ${option.value}`, option.description]));
			break;
		}
		case 'version': {
			// package.json liegt nicht unter src/ (rootDir in tsconfig.build.json) und lässt sich deshalb
			// nicht per JSON-Import einbinden - stattdessen zur Laufzeit relativ zur ausgeführten Datei
			// gelesen, wie runtime.js in build.ts.
			const packageJson: PackageJson = JSON.parse(readTextFile(join(executingDirectory, '..', 'package.json')));
			console.log(packageJson.version);
			break;
		}
		default: {
			const unhandledCommand: never = command;
			throw new Error(`Unhandled command: ${unhandledCommand}`);
		}
	}
}
catch (error) {
	// Nur die Message ausgeben, kein Stack Trace - der ist für Nutzer der CLI nicht hilfreich.
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
}
