# Aufbau des Compilers

Übersicht über Pipeline, Ordner und Grenzen in `src/`. Beschrieben ist nur, was sich selten ändert:
Ordner, ihre Zuständigkeit und die Regeln dazwischen, keine einzelnen Funktionen. Wer Ordner, Pipeline
oder Modulgrenzen umbaut, passt dieses Dokument im selben Commit an.

## Pipeline

```mermaid
flowchart TB
	subgraph load["loadFile (project/), je Datei"]
		direction LR
		parse["1 parsen (parser/)"] --> deps["2 Importe laden (project/)"] --> check["3 prüfen (checker/)"]
		deps -- je Import --> parse
		check -. Constant Folding .-> translator["Übersetzer (lowering/ und emitter/, über initCoreLib)"]
	end
	subgraph build[Ausgabe erzeugen]
		direction LR
		lower["4 absenken je Modul (lowering/)"] -- IrModule, die Zwischendarstellung --> emitFile["5 JS je Modul (emitter/js/)"] --> bundler["6 bündeln (emitter/js/)"] --> output[JS-Bundle]
		runtime["runtime.ts (runtime/)"] -.-> bundler
		lower -- IrModule --> convert["Typwechsel einsetzen (lowering/)"] -- ConvertedIrModule --> toC["5 C für das ganze Projekt (emitter/c/)"] --> zig["6 übersetzen mit zig cc (cli/)"] --> program[natives Programm]
		runtimeC["runtime.c (runtime/)"] -.-> zig
	end
	load -- ParsedDocuments --> build
```

Die Phasen in ihrer Reihenfolge:

1. **Parsen** (`parser/`): Quelltext → Syntaxbaum.
2. **Importe laden** (`project/`): Jede importierte Datei durchläuft rekursiv die Phasen 1 bis 3.
3. **Prüfen** (`checker/`): Syntaxbaum → `CheckResult`.
4. **Absenken** (`lowering/`): Syntaxbaum und `CheckResult` → Zwischendarstellung.
5. **JS erzeugen** (`emitter/js/`): Zwischendarstellung → JS.
6. **Bündeln** (`emitter/js/`): JS aller Module und die Runtime → ein JS-Bundle.

Für native Plattformen (`linux/x64`, `windows/x64`, …) sind die letzten beiden Phasen andere:

5. **C erzeugen** (`emitter/c/`): Zwischendarstellung mit eingesetzten Typwechseln → eine C-Datei für das ganze Projekt, nur mit
   den Funktionen, die das Programm erreicht.
6. **Übersetzen** (`cli/native-build.ts`): Die C-Datei bindet `runtime.c` ein, `zig cc` macht daraus das Programm.

Die Phasen 1 bis 3 laufen je Datei in `loadFile`. Erst wenn alle Dateien geladen sind, folgen für JS 4 und 5
je Modul und 6 einmal für das ganze Projekt, für native 4 je Modul und 5 und 6 einmal.

Den Einstieg bildet immer `loadFile` (`project/project-loader.ts`), derselbe
Weg für CLI, Language Server, Playground, Bench und Tests. Zu einer Datei mit `native(Typ)` lädt er wie einen Import die
gleichnamigen `.ts`/`.js`-Dateien daneben, die sie je Ziel implementieren. Der Checker prüft jede davon, der Bundler nimmt die seines
Ziels. Für welche Plattformen eine Datei gilt, sagt der `ProjectHost`: die der Config, in einem Zielordner (`browser/`, `native/`) nur dessen. Der
Loader vergleicht das bei jedem Import. Hat jedes Ziel einen eigenen Einstieg, wird jeder geladen und jedes Ziel von seinem aus gebaut.
Wer `loadFile` aufruft, entscheidet, ob danach emittiert wird: der Language Server nie, `jul check` nie, `jul`, `jul test` und der
Playground auch bei Fehlern im Code, außer für `native`: Dort hält jeder Fehler den Build auf.

Zwischen den Schritten liegen vier Datenstrukturen:

- **`ParsedFile`** (`syntax-tree.ts`): der Syntaxbaum einer Datei, mit Ids, die der Parser je Datei
  vergibt. Nach dem Parsen unverändert.
- **`CheckResult`** (`checker/check-result.ts`): Typen, aufgelöste Aufrufe, Symboltypen und Fehler
  einer Datei aus einem Checker-Lauf, indiziert über die Ids des Baums. Hängt als
  `ParsedFile.checkResult` an der Datei, ein neuer Lauf (`recheckFile`) ersetzt es ohne Neuparsen.
- **`ParsedDocuments`**: alle geladenen Dateien nach Pfad. Der Checker liest darüber die
  Ergebnisse importierter Dateien, der Bundler die Module.
- **`IrModule`** (`lowering/ir.ts`): die Zwischendarstellung einer Datei, ein Baum aus Anweisungen und
  Ausdrücken. Die Sprachlogik ist darin entschieden: Reihenfolge der Auswertung, Verzweigungen,
  Endrekursion, Listenschleifen, Zuordnung der Argumente. Dem Backend bleiben Namen, Klammern und die
  Wahl der Operatoren. Sie lebt nur, bis der Zielcode erzeugt ist. Für ein Backend, bei dem der Typ die
  Darstellung eines Werts bestimmt, macht `insertConversions` daraus ein `ConvertedIrModule`, in dem jeder Wechsel
  des Typs als `convert` dasteht. Der native Build und der Prüfer (`verify-ir.ts`) rufen das auf, der JS-Build nicht.

## Bausteine quer zur Pipeline

Zwei Teile von `checker/` sind keine eigenen Schritte. Im Diagramm steht nur der gestrichelte Pfeil
des Constant Folding, die Typalgebra nutzen zu viele Stellen für einen Pfeil:

- **Typalgebra** (`checker/type-algebra.ts`): die Typen zur Compilezeit (`CompileTimeType`) und die
  Operationen darauf, etwa Teilmenge (`subtypeRelation`), Vereinigung, Schnitt, Feldzugriff und
  Darstellung als Text. Der Checker rechnet mit ihr, Absenkung und Emitter entscheiden mit ihr über das
  erzeugte JS (etwa ob ein Operand laut Typ sicher ein Integer ist), der Language Server zeigt mit ihr
  Typen in Hover und Completion an. Damit alle sie direkt nutzen können, importiert sie nichts aus
  `checker.ts`. Ihre Konzepte und Invarianten stehen in [typsystem.md](typsystem.md).
- **Constant Folding** (`checker/constant-folding.ts`): Der Checker berechnet Werte schon zur
  Compilezeit, wenn alle Eingaben bekannt sind, und das Ergebnis wird zum Literaltyp. Für
  Nutzerfunktionen führt er sie dazu wirklich aus: Er übersetzt die Funktion mit dem Emitter in JS
  und ruft sie auf. Hier läuft die Pipeline also rückwärts, der Checker braucht den Emitter. Damit
  `checker/` trotzdem nichts aus `emitter/` importiert, bekommt er den Übersetzer über `initCoreLib`
  von außen herein.

## Ordner

Ordner der Phasen, in Reihenfolge:

| Phase | Ordner | Zuständigkeit |
|---|---|---|
| 1 | `parser/` | Quelltext → Syntaxbaum. JUL zeilen- und einrückungsbasiert, dazu `.json`, `.yaml`, `.ts` und `.js` in denselben Baum. Aus `.json` und `.yaml` entsteht zuerst ein Wert (`ParsedFile.data`), den die Backends ohne Umweg über den Baum ausgeben. Anweisungen in Kommentaren (`#ignore`). |
| 2 | `project/` | Laden eines Projekts: `loadFile`/`recheckFile`, Auflösen von Importen (`module-resolver.ts`), Neuprüfen der Importeure einer geänderten Datei (`stale-files.ts`, `replace-source.ts`), der `ProjectHost` als einziger Zugang zu Dateien und zu dem, was der Loader aus der `jul-config.yaml` braucht (Plattformen, Bibliotheken). `node-host.ts` ist der Host fürs Dateisystem, `createInMemoryHost` der für Tests und Browser. |
| 3 | `checker/` | Typprüfung und alles, was dafür am Typ hängt: Typalgebra, Branch-Dispatch, Constant Folding, Stream-Lebensdauer, Regex-Analyse, Referenzindex für den Language Server. |
| 4 | `lowering/` | Syntaxbaum + `CheckResult` → Zwischendarstellung (`ir.ts`), in der die Sprachlogik für jedes Backend schon entschieden ist, dazu der Durchgang, der jeden Typwechsel sichtbar macht (`insert-conversions.ts`), und der Prüfer (`verify-ir.ts`), der nur in Tests und Fuzzer läuft. |
| 5, 6 | `emitter/` | Je Backend ein Unterordner. `js/`: Zwischendarstellung → JS (`ir-to-js.ts`), der Weg dorthin je Modul (`emitter.ts`, `emit-file.ts`), Bündeln samt Importen fremder Module (`bundler.ts`). `c/`: Zwischendarstellung → C (`ir-to-c.ts`), das ganze Programm (`native-program.ts`), Datendateien (`data-to-c.ts`), die Darstellung der Werte nach ihrem Typ (`value-representation.ts`). |

Übrige Ordner:

| Ordner | Zuständigkeit |
|---|---|
| `runtime/` | `runtime.ts` (Laufzeit-Helper und Builtins), `test-runtime.ts`, `core-lib.jul` (Standardbibliothek in JUL), `runtime-shaking.ts` (schneidet die Runtime aufs Benutzte zu), `runtime.c` (Laufzeit nativer Programme). |
| `testing/` | Bausteine für `jul test`, die auch im Browser laufen: Coverage, Stack-Positionen. |
| `mutation/` | Sucht im geprüften Syntaxbaum die Stellen für den Mutationstest von JUL-Projekten und ändert den Quelltext. Ermittelt aus den Zählern der Coverage, welche Tests eine Stelle erreichen. |
| `formatter/` | Formatieren von Klammerlisten, genutzt vom Language Server. |
| `cli/` | Befehle `jul`, `jul check`, `jul test`, `jul mutate`, `jul todo`: Config samt den Bibliotheken darin (`config.ts`, auch vom Language Server gelesen), Build, Testlauf, Konsolenausgabe. |

Im Wurzelordner liegen Querschnittliches (`syntax-tree.ts`, `compiler-errors.ts`, `util.ts`,
`path-util.ts`, `typescript-module.ts`), die Einstiege `browser.ts` (Playground) und `node-util.ts`.
`node-util.ts` bleibt dort, weil sein Ordner (`out/`) die Basis der Pfade zu core-lib und Runtime ist.

## Grenzen

**Browser und Node.** Parser, Checker, Loader und Emitter greifen nicht aufs Dateisystem zu, gelesen
wird nur über den `ProjectHost`. Node-Builtins stehen nur in `cli/` und in Dateien `node-*.ts`, und
nur diese importieren aus `cli/` oder eine `node-*.ts`. Pfade gehen sonst über `path-util.ts`.
`npm run check-browser` prüft das im Quelltext und bündelt `out/browser.js` mit webpack.

**core-lib und TypeScript.** Der Checker bekommt die core-lib über `initCoreLib`, unter Node ruft
`node-host.ts` das beim Laden auf und setzt das TypeScript-Paket (`typescript-module.ts`). Jeder
Node-Einstieg importiert `node-host.ts` daher vor dem ersten `loadFile`, der Browser-Einstieg ruft
`initCoreLib` selbst auf.

**Importrichtungen.** Ein Pfeil heißt „importiert aus“:

```mermaid
flowchart LR
	cli[cli/] --> middle["emitter/ ⇄ project/"] --> lowering[lowering/] --> checker[checker/] --> parser[parser/] --> runtime[runtime/]
```

- `parser/` importiert aus dem Compiler nur `runtime/`.
- `checker/` importiert nur `parser/` und `runtime/`, nichts aus `emitter/` oder `project/`.
  Constant Folding übersetzt Nutzerfunktionen mit dem Emitter, bekommt ihn aber über `initCoreLib`
  herein.
- `lowering/` importiert nichts aus `emitter/` oder `project/`: Die Zwischendarstellung kennt kein JS.
- Backends in `emitter/` importieren nichts voneinander. Was sie gemeinsam brauchen, gehört in `lowering/`.
- `emitter/` und `project/` stehen auf derselben Stufe und importieren sich gegenseitig (`⇄`): Der
  Emitter löst Importe fremder Module über
  `project/module-resolver.ts` auf, `project/node-host.ts` reicht den Emitter an `initCoreLib`.
- `checker/type-algebra.ts` importiert nichts aus `checker.ts`, Emitter und Language Server nutzen
  sie direkt. Der Checker gehört in keinen Importzyklus, weil er beim Laden die core-lib prüft.

**Zugriff auf die Umgebung.** Uhr, Netz, Zufall, Ausgabe, Dateien und DOM darf nur der Einstieg verwenden, alles andere bekommt sie als
Parameter. Der Checker führt je Datei die Namen, die auf die Umgebung zugreifen (`CheckResult.environmentSymbols`): aus der core-lib mit
`native(… isEnvironment = true)`, sonst unreine `native` und TypeScript-Funktionen ohne `@pure`, auch über Importe. Im Typ steht davon
nichts, ein Service ist ein gewöhnlicher Wert.

**Besitz der Ergebnisse.** Ein `CheckResult` gilt nur für Knoten und Symbole der eigenen Datei. Für
eine andere Datei wird deren Ergebnis genommen (`importedDocument.checkResult`, für die core-lib
`getSymbolResult`, Typen tragen es als `literalResult`, `TypeDeclaration.result`, `symbolResult`).
In den Tests prüft jeder Zugriff das (`JUL_VERIFY_NODE_OWNERSHIP`).

**Unvollständiger Code.** Parser und Checker tolerieren unvollständige Ausdrücke, damit der Language
Server beim Tippen weiterarbeitet. Der Emitter sieht deshalb auch Fehlerstellen, wirft dort nicht und
erzeugt gültiges JS, eine Lücke wird `undefined`. Den Build halten nur Projektfehler und Fehler mit
`blocksBuild` auf (`hasBuildBlockingError`).

**Runtime.** Jede Definition in `runtime.ts` ist seiteneffektfrei geschrieben (`/*#__PURE__*/`),
sonst schneidet `runtime-shaking.ts` nichts weg. `npm run check-runtime-purity` prüft das.

## Nutzer außerhalb des Compilers

- **Language Server** (`jul-language-server`): importiert `out/` des Compilers, hält
  `ParsedDocuments` im Speicher und arbeitet nur auf Syntaxbaum und `CheckResult`, ohne Emitter.
- **Playground der Homepage**: `browser.ts` im Worker, mit `createInMemoryHost`, emittiert und
  bündelt im Browser.
