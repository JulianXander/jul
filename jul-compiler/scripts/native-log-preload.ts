import { valuesToLine } from './native-log.js';

// Wird vor dem JS-Programm geladen (node --import), das compare-native ausführt.
console.log = (...values: unknown[]) => {
	process.stdout.write(`${valuesToLine(values)}\n`);
};
