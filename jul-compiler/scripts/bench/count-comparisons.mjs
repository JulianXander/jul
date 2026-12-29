// Zählt zur Laufzeit, wie oft jede Vergleichsstelle eines JUL-Programms nach Inhalt vergleicht und wie viele Werte
// dabei verglichen werden. Findet teure equal-Aufrufe, die man dem Quelltext nicht ansieht.
//
// Vorgehen:
//   1. Das Programm mit JUL_COUNT_COMPARISONS=1 bauen. Der Emitter leitet dann die Operanden jedes equal, das er
//      nicht als === schreibt, durch globalThis._julCountComparison(stelle, a, b).
//   2. node scripts/bench/count-comparisons.mjs <bundle.js> [argumente des programms]
//
// Beispiel yugioh (PowerShell, im yugioh-Repo):
//   $env:JUL_COUNT_COMPARISONS = '1'; node ..\JUL\jul-compiler\out\cli\cli.js --config bench.jul-config.yaml
//   Remove-Item Env:JUL_COUNT_COMPARISONS
//   node ..\JUL\jul-compiler\scripts\bench\count-comparisons.mjs out-bench\bundle.js 1
//
// Je Stelle: Aufrufe, Anteil mit demselben Objekt (kostet nur ein ===), Anteil mit gleichem Inhalt und die Zahl der
// verglichenen Werte (ein Paar je Feld bzw. Element, bis zum ersten Unterschied), das beste Maß für die Kosten.
// Vergleiche innerhalb der Runtime (Streams) zählen nicht. Die Zeiten des Programms sind mit dem Zähler nicht
// aussagekräftig.

import { resolve } from 'path';
import { pathToFileURL } from 'url';

const [bundlePath, ...programArgs] = process.argv.slice(2);
if (!bundlePath) {
	console.error('Aufruf: node scripts/bench/count-comparisons.mjs <bundle.js> [argumente]');
	process.exit(1);
}

/** @type {Map<string, { calls: number; same: number; equal: number; values: number; }>} */
const sites = new Map();
let comparedValues = 0;

globalThis._julCountComparison = (site, first, second) => {
	let entry = sites.get(site);
	if (!entry) {
		entry = { calls: 0, same: 0, equal: 0, values: 0 };
		sites.set(site, entry);
	}
	entry.calls++;
	comparedValues = 0;
	const isSame = first === second;
	if (compare(first, second)) {
		entry.equal++;
	}
	if (isSame) {
		entry.same++;
	}
	entry.values += comparedValues;
	return [first, second];
};

/** Geht wie equal der Runtime vor und zählt die Paare. Klassen wie Date bleiben außen vor, sie haben keine Felder. */
function compare(first, second) {
	comparedValues++;
	if (first === second) {
		return true;
	}
	if (typeof first !== 'object' || typeof second !== 'object'
		|| !first || !second
		|| Array.isArray(first) !== Array.isArray(second)) {
		return false;
	}
	const keys = Object.keys(first);
	return keys.length === Object.keys(second).length
		&& keys.every(key => key in second && compare(first[key], second[key]));
}

process.on('exit', () => {
	report();
});

process.argv = [process.argv[0], resolve(bundlePath), ...programArgs];
await import(pathToFileURL(resolve(bundlePath)).href);

function report() {
	if (!sites.size) {
		console.error('Kein Vergleich gezählt. Mit JUL_COUNT_COMPARISONS=1 gebaut?');
		return;
	}
	const entries = [...sites];
	const sum = key => entries.reduce((total, [, entry]) => total + entry[key], 0);
	const percent = (part, total) => `${(100 * part / total).toFixed(1)} %`;
	const totalValues = sum('values');
	console.error(`\nVergleiche nach Inhalt gesamt ${sum('calls')}, verglichene Werte gesamt ${totalValues}`);
	console.error('\nTeuerste Stellen (nach verglichenen Werten):');
	entries.sort((a, b) => b[1].values - a[1].values).slice(0, 30).forEach(([site, entry]) => {
		console.error(`  ${percent(entry.values, totalValues).padStart(7)}  ${String(entry.calls).padStart(9)}x`
			+ `  Werte je Aufruf ${(entry.values / entry.calls).toFixed(1).padStart(7)}`
			+ `  dasselbe Objekt ${percent(entry.same, entry.calls).padStart(7)}`
			+ `  gleich ${percent(entry.equal, entry.calls).padStart(7)}  ${site}`);
	});
}
