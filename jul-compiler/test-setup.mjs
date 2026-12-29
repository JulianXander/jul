import { createRequire } from 'node:module';

import { use } from 'chai';
import chaiAsPromised from 'chai-as-promised';

use(chaiAsPromised);

// Mocha setzt das Limit auf Infinity, Node hat 10. Jedes Error-Objekt zeichnet dann den ganzen
// Stack auf, und das Constant Folding einer nicht terminierenden Rekursion läuft 1000 Ebenen tief -
// ein einzelner Test brauchte dadurch über 100 ms statt 5 ms. So laufen die Tests wie CLI und
// Language Server.
Error.stackTraceLimit = 10;

// Die Zugriffe auf das CheckResult prüfen, ob der Knoten zur Datei des Ergebnisses gehört (siehe
// checker/check-result.ts). Vor dem ersten Import des Checkers, der das Flag beim Laden liest.
process.env.JUL_VERIFY_NODE_OWNERSHIP = '1';

// Eine lose gebundene Referenz wirft (siehe checker/type-algebra.ts), statt still für ihre Schranke
// zu stehen.
process.env.JUL_VERIFY_BOUND_REFERENCES = '1';

// Jedes gemerkte Ergebnis der Typalgebra wird nach dem Test neu berechnet (siehe checker/result-cache.ts).
process.env.JUL_VERIFY_RESULT_CACHES = '1';

// Prüft die core-lib und setzt TypeScript, für alle Tests, die Code über createInMemoryHost laden.
await import('./src/project/node-host.ts');

// Mocha lädt die Testdateien über require, der Import oben ist eine andere Instanz derselben Module. Die Caches,
// die ein Test füllt, liegen in der Instanz von require.
const { verifyResultCaches } = createRequire(import.meta.url)('./src/checker/type-algebra.ts');

export const mochaHooks = {
	afterEach() {
		verifyResultCaches();
	},
};
