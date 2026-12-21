# CLAUDE.md

## Was ist das hier

Monorepo mit fünf Projekten für die selbst entwickelte Programmiersprache **JUL**
(`jul-compiler`, `jul-language-server`, `jul-examples`, `vscode-jul-language-service`,
`jul-homepage`), ein Git-Repo für alle. Jedes Projekt hat seine eigene `package.json` und sein
eigenes `node_modules`, es gibt keine Root-`package.json` und keine npm workspaces, npm-Befehle immer
im Unterprojekt ausführen. Veröffentlicht wird je Projekt.

```
jul-compiler  ──file:──▶  jul-language-server  ──file:──▶  vscode-jul-language-service
(Sprachkern)              (LSP-Server)                     (VSCode-Extension = LSP-Client)
```

Der Language Server importiert die **kompilierten** Artefakte des Compilers (`jul-compiler/out`),
Compiler-Änderungen wirken dort erst nach einem Build.

## Befehle

Alle Build-Skripte liegen in `jul-compiler` (`build`, `build-all`, `build-all-and-deploy`),
maßgeblich ist die `package.json`. Einmaliges Setup steht in `jul-compiler/README.md`.

```bash
cd jul-compiler
node --run test                      # Mocha über src/**/*.test.ts, kein Build nötig
node --run test -- --grep "name"     # gefiltert
npm run typecheck                    # Quellen und Tests, ohne Emit
npm run test-update-snapshot         # Checker-Snapshot + Zähler-Baseline neu schreiben

cd jul-language-server
npm test                             # Unit-Tests, kein Build nötig
npm run test-snapshot                # LSP-Antworten gegen scripts/snapshot.baseline.txt
```

`test-snapshot` und `bench` des Language Servers messen den **gebauten** Stand, vorher
`npm run build-all` im Compiler.

CLI auf einem JUL-Projekt (`jul-examples/<name>`): `node ../../jul-compiler/out/cli/cli.js
[check|test|todo]`. Gelesen wird die `jul-config.yaml` im aktuellen Ordner, nie die Quelldatei.

Die Homepage (`jul-homepage/docs`, `npm start` bzw. `npm run build`) bündelt Compiler und
Language Server aus `jul-compiler/out` und `jul-language-server/out` für ihre Playgrounds
(` ```jul live` in Markdown, `src/components/JulPlayground`), vorher also `build-all` im Compiler.

`syntaxes/jul.tmLanguage.yaml` in der Extension ist die Quelle, die `.json` daneben wird per
`npm run convert-grammar` erzeugt.

### Performance messen

`npm run bench -- --save --note "grund"` in `jul-compiler` (parse + check) und in
`jul-language-server` (Server-Latenzen), `npm run bench-runtime` für den erzeugten Code. Das `--`
ist nötig, sonst erreicht `--save` das Skript nicht. **Vor und nach jedem Umbau** an Checker,
Parser, Server, Emitter oder Runtime messen, mit `--save`: Es gibt keine CI, und einzelne Umbauten
bleiben unter der Alarmschwelle und summieren sich trotzdem. Das Ziel ist `C:\Projects\privat\yugioh`,
`jul-examples` ist zu klein und schwankt stärker als die Schwelle.

Die Benches sind kein Test-Gate. In der Suite laufen zwei deterministische Gates: der
Checker-Snapshot und das Zähler-Gate (`checker-snapshot.test.ts`). Eine neu geschriebene Baseline
ist anzusehen, nicht blind zu übernehmen.

Nach jeder Änderung an `runtime.ts` oder `test-runtime.ts` `npm run check-runtime-purity` in
`jul-compiler` aufrufen: Es meldet Seiteneffekte beim Laden (nachgestellte `_createFunction`-Aufrufe,
Aufrufe ohne `/*#__PURE__*/`), die das Tree-Shaking still kaputt machen, ohne dass ein Test rot wird.

## Architektur

### Compiler (`jul-compiler/src`)

Pro Datei: parse → Abhängigkeiten rekursiv laden → check → emit → bundle. Die Ordner folgen dieser
Pipeline: `parser/`, `project/` (Loader, Resolver, Host), `checker/`, `emitter/` (samt Bundler),
dazu `runtime/`, `testing/` (Coverage, Stack-Positionen) und `cli/` (CLI, Config, Build, Testlauf,
Konsolenausgabe). Geladen wird immer über `loadFile` (`project/project-loader.ts`), derselbe Weg für
CLI, Language Server, Bench und Tests.

- **Parser, Checker, Loader und Emitter greifen nicht aufs Dateisystem zu** und laufen auch im
  Browser (Einstieg `src/browser.ts`, Playground der Homepage). Gelesen wird nur über den
  `ProjectHost` (`createFileSystemHost` in `project/node-host.ts`, in Tests `createInMemoryHost`).
  Die core-lib bekommt der Checker über `initCoreLib`: Unter Node prüft `node-host.ts` sie beim
  Laden und setzt TypeScript (`typescript-module.ts`), jeder Node-Einstieg importiert es daher vor
  dem ersten `loadFile`. Node-Builtins nur in `cli/` und in Dateien `node-*.ts`, und nur diese
  importieren aus `cli/` oder eine `node-*.ts`. Pfade sonst über `path-util.ts` (unter Node das
  eingebaute `path`, im Browser POSIX). `npm run check-browser` (Teil von `build-all`) prüft diese
  Grenze im Quelltext, bündelt `out/browser.js` mit webpack und schlägt sonst fehl. `node-util.ts`
  bleibt im Wurzelordner: `executingDirectory` ist sein Ordner, also `out/`.
- Der JUL-Parser ist **zeilen- und einrückungsbasiert** (`rows`, `rowIndex`, `columnIndex`,
  `indent`). `.json`/`.yaml`/`.ts`/`.js` werden in denselben Syntaxbaum übersetzt.
- Geprüft wird **jede** Datei, nicht nur `.jul`, sonst kommt beim Importeur `Any` an.
- **Der Syntaxbaum (`ParsedFile.syntax`) bleibt nach dem Parsen unverändert.** Der Checker schreibt
  Typen, aufgelöste Aufrufe, Symboltypen und Fehler in ein `CheckResult` je Datei und Lauf
  (`ParsedFile.checkResult`), gelesen nur über `checker/check-result.ts`, indiziert über Ids, die der
  Parser je Datei vergibt. Das Ergebnis gilt nur für Knoten und Symbole der eigenen Datei: Für eine
  andere Datei deren Ergebnis nehmen (Import: `importedDocument.checkResult`, core-lib:
  `getSymbolResult`, Typen tragen es als `literalResult`, `TypeDeclaration.result`, `symbolResult`).
  In den Tests prüft jeder Zugriff das (`JUL_VERIFY_NODE_OWNERSHIP`). Ein Recheck ohne Neuparsen:
  `recheckFile`. Hintergrund: `jul-compiler/docs/backlog/immutable-syntax-tree.md`.
- Die Typalgebra (`checker/type-algebra.ts`) importiert nichts aus `checker.ts`, Emitter und
  Language Server nutzen sie direkt. Der Checker gehört nicht in einen Importzyklus, weil er beim
  Laden die core-lib prüft. `checker/` importiert nichts aus dem Emitter: Constant folding
  übersetzt Nutzerfunktionen mit dem Emitter, bekommt ihn aber über `initCoreLib` herein.
- Emittiert wird auch bei Fehlern (`jul`, `jul test`, Playground), nur `jul check`, Projektfehler
  (Einstieg fehlt) und Fehler mit `blocksBuild` in `errorInfos` (zyklischer
  Import, JUL3180) halten den Build auf, der Exit-Code ist bei Fehlern 1.
  Parser und Checker tolerieren unvollständige Ausdrücke absichtlich, damit der Language Server beim
  Tippen weiterarbeitet. Der Emitter sieht deshalb auch unvollständige Bäume und Fehlerstellen: Er
  darf dort nicht werfen und muss gültiges JS erzeugen, eine Lücke wird `undefined`. Was das JS
  dort tut, ist offen. Tests: „Emitter mit Fehlern im Code“ in `emitter.test.ts`.
- Das Tree-Shaking der Runtime setzt voraus, dass jede Definition in `runtime.ts` seiteneffektfrei
  geschrieben ist (`/*#__PURE__*/`), siehe „Runtime im Compiler zuschneiden“ in `jul-compiler/docs/entscheidungen.md`.

### Sprachkern: core-lib und runtime

`src/runtime/runtime.ts` enthält die Laufzeit-Helper für generiertes JS und die Implementierung der
Builtins, `core-lib.jul` die in JUL geschriebene Standardbibliothek, die sie über
`native(Typ §js ... §)` einbindet. Ein neues Builtin braucht daher meist **beide**
Seiten: Implementierung in `runtime.ts` und Deklaration mit Typ in `core-lib.jul`.

**Die Klammer kodiert die Rolle.** Runde Klammern sind Bindungsstellen, und zwar genau drei: die
Argumentliste eines Aufrufs (`f(1 2)`), die Parameterliste (`(a: Integer) => a`) und das
Destructuring-Ziel (`(a b) = [4 5]`). Eckige Klammern sind Daten: List, Dictionary, DictionaryType,
Empty (`[1 2 3]`, `[a = 1]`, `[a: Integer]`, `[]`). Ein rundes Datenliteral ist ein Fehler. Im AST
heißen die unaufgelösten Knoten `binding` und `data`. Die Argumentliste wird rund geschrieben, ihr
Inhalt ist aber eine Kollektion und wird zu `list`/`dictionary`/`empty` aufgelöst.

Werte und Typen leben im selben Namensraum (`Integer`, `List(Type)`, `Or`, `And`, `Not`, `TypeOf`).
Zahlen sind Integer, Float oder Fraction. Integer sind zur Laufzeit `number` im sicheren Bereich (±2^53 − 1), sonst `bigint` (`jul-compiler/docs/integer-darstellung.md`). Text steht zwischen `§`-Zeichen. `?` ist der
Branching-Operator, dessen Branches Funktionen sind, die per Parametertyp matchen.

**`Empty` ist ein eigener Typ, keine leere Kollektion.** `List(X)`, Tuple und Dictionary schließen
das Leere aus, wer beides will, schreibt `Or([] List(X))`. `Empty` gehört in einen Rückgabetyp nur,
wenn die Eingabe empty sein kann **oder** die Implementierung selbst empty erzeugt (`slice` ja,
`map` nein).

**Record und Tupel sind geschlossen, nur die Parameterliste ist offen.** Ein Record-Typ nennt alle
seine Felder, jedes andere Feld ist Empty: `[a: Integer]` akzeptiert `[a = 1 b = []]`, aber nicht
`[a = 1 b = 2]`, und Fehlendes ist ein Fehler, auch bei einem Feld, dessen Typ Empty zulässt: `b: Or([] X)`
muss als Schlüssel dastehen (`b = []`). Nur `b?: X` darf im Wert fehlen, ist es da, muss es zu `X` passen.
Damit ist ein fehlender Schlüssel (JSON ohne `b`) von Empty (JSON `null`) unterscheidbar, und alle Werte eines
Typs haben dieselbe Schlüsselmenge (stabile Objektformen).
`?` gibt es nur im Dictionary-Typ. Ein Teil-Record taugt deshalb nicht als
Muster, ein Branch-Kopf nennt die ganze Variante. Eine Schreibweise für offene Records gibt es nicht,
`...Any` im Typ ist ein Fehler und bleibt für später frei. `[Integer Integer]` hat ebenfalls genau
zwei Elemente, `[1 2 3]` und `List(Integer)` passen nicht. **Eine Parameterliste ist offen**, auch ein Kopf, der als Listenliteral
geschrieben ist (`[Integer] => …`, ein Branch-Arm): Er prüft die Positionen, die er nennt, und lässt
weitere Argumente zu. Er hat intern den Typ `parameters` mit Positionen ohne Namen, ein Kopf über
einen Typ (`Any =>`, ein Alias auf ein Tupel) beschreibt dagegen die ganze Kollektion. An der
Parameterposition kehrt sich die Richtung um (Kontravarianz): `[Text] :> Boolean` ist **Teilmenge**
von `[Text Text] :> Boolean`. Darauf beruht, dass ein einstelliger Callback auf den zweistelligen Typ
von `map` passt. Die Zuweisung schneidet nichts weg, nur der Aufruf verwirft überzählige Argumente,
und nur dafür warnt `JUL2500`.

### Language Server (`jul-language-server/src`)

`server.ts` ist die Verdrahtung der LSP-Handler und soll schrumpfen. **Neue Logik gehört in ein
eigenes Modul** (wie `completion`, `auto-import`, `references`, `hover`, `symbol-lookup`,
`test-discovery`, `util`), das nicht an der LSP-Verbindung hängt und eigene Unit-Tests hat (Code
über `createInMemoryHost` laden). Was noch in `server.ts` steht, deckt nur der Snapshot ab.

Die Feature-Module, die `src/browser.ts` einbindet, laufen auch im Browser (Compiler-Worker des
Playgrounds): keine Node-Builtins und kein `vscode-languageserver` darin, Typen aus
`vscode-languageserver-types`, Pfade über `path-util.ts` des Compilers. `npm run check-browser`
(Teil von `build-all` im Compiler) bündelt den Einstieg und schlägt sonst fehl.

Der Server hält dieselbe Pipeline im Speicher (`parsedDocuments`, gefüllt über `loadFile` mit dem
Editor-Inhalt). Alle Sprachfeatures arbeiten auf dem Syntaxbaum: über Zeile/Spalte den Ausdruck an
der Cursorposition suchen und dessen `TypeInfo` / `SymbolDefinition` aus dem `CheckResult` der Datei
auswerten. Importeure einer geänderten Datei prüft er mit `recheckFile` neu, ohne zu parsen.
Dateien über `maxTypedFileSize` (1 MB, `project-loader.ts`) werden übersprungen (`skipped` im Host,
kein Fehler, der Import liefert `Any`). Ein Import mit Typ (`import(§…§ T)`) liefert dort `T`
ungeprüft, die CLI prüft den Wert (JUL3170).

### Beispiele und yugioh

`jul-examples` sind lauffähige Projekte und die De-facto-Testsuite für Sprachfeatures von Hand:
beim Ändern von Parser, Checker oder Emitter ein paar davon neu bauen. `jul-compiler/TODO` ist die
aktive Aufgaben- und Ideenliste.

`C:\Projects\privat\yugioh` ist ein zweites, deutlich größeres JUL-Projekt (eigenes Git-Repo), das
**ungepinnt** am global installierten Compiler hängt und bei jeder gebauten Sprachänderung bricht,
bei Syntaxänderungen also mitmigrieren. Dafür gibt es in `jul-compiler/scripts` je Umstellung ein
AST-basiertes Migrationswerkzeug (`migrate-*.mjs`), dessen Kopfkommentar das Vorgehen beschreibt.

## Konventionen

- **Keine Quick Fixes, keine technischen Schulden.** Gelöst wird an der Ursache, nicht am Symptom:
  Verlangt ein Fix einen Umbau (Datenmodell, Zuständigkeit eines Moduls, Signatur), wird umgebaut,
  auch wenn der lokale Patch kleiner wäre. Keine Sonderfälle für einzelne Aufrufer, keine Flags oder
  Kopien, um eine Stelle zu umgehen, kein „vorerst“. Ist der saubere Weg unklar oder zu groß für
  die Aufgabe, erst nachfragen statt provisorisch umsetzen. Umfang ist kein Gegenargument
  (vgl. Prinzip „Endzustand“ in `design-principles.md`, hier für den Code statt für die Sprache).
- Code und Kommentare sind **deutsch**, Bezeichner englisch. Codeabschnitte mit
  `//#region ... //#endregion`.
- Einrückung mit **Tabs** (in TS und in `.jul`), Zeilenenden `\n`.
- ESM überall, relative Imports enden auf `.js`, auch aus `.ts` heraus.
- Positionen sind intern 0-basiert und werden erst bei der Ausgabe auf 1 umgerechnet.
- Tests: Mocha + Chai, ein `it` pro Fall, keine Tabellen mit `forEach`. Gleichartige Fälle teilen
  einen Prüf-Helfer (`expectCheck`, `expectParse`), erzeugt mit `reportAtCaller` aus
  `src/test-util.ts`, damit ein roter Fall seine eigene Zeile meldet, nicht die im Helfer.
- Tests bleiben ohne IO: Code über `createInMemoryHost` laden (Ausnahme: `core-lib.jul`). Die Suite
  läuft in ~0,35 s und wird bei jeder Änderung aufgerufen, ein neuer Test darf sie nicht spürbar
  verlangsamen. Teure Fälle gehören in den Bench oder in eigene Skripte.
- Bugfix per Test: erst den Test schreiben, der mit dem ungefixten Code fehlschlägt, und laufen
  lassen. Er muss aus dem erwarteten Grund rot sein (die Behauptung schlägt fehl, kein Lade- oder
  Tippfehler), erst dann kommt der Fix, ohne Pause dazwischen. Der rote Output gehört in den
  Bericht an den Nutzer. Produktivcode wird nicht vorab zum Ausprobieren geändert, Machbarkeit wird
  über Skripte im Scratchpad belegt.

### Welches Dokument wofür

`jul-compiler/docs/design-principles.md` ist normativ: Es beschreibt, *wie* entschieden wird, und
ändert sich nur, wenn eine Entscheidung ein Prinzip belegt, widerlegt oder ergänzt. Keine
Statuslisten, offenen Fragen oder Verweise auf Frage-Dokumente, die veralten.

`jul-compiler/docs/naming.md` ist ebenfalls normativ und legt die Namen von Builtins in der
core-lib fest. Es folgt aus den Prinzipien und enthält nur geltende Regeln, Abweichungen davon
stehen in `docs/backlog/builtin-namen.md`.

`jul-compiler/docs/entscheidungen.md` sammelt getroffene Entscheidungen, vor allem **verworfene
Ideen**, je mit Begründung (bei Performance mit Messung). Ein Eintrag steht für sich, auch wenn sein
Backlog-Dokument später gelöscht wird. Wird eine Idee verworfen oder ein Umbau zurückgenommen, kommt
sie sofort dorthin. Vor einem neuen Entwurf dort nachsehen, ob er schon verworfen wurde.

Flüchtiges gehört in Dateien, die sich ohnehin ändern: `jul-compiler/TODO` für offene Punkte,
`jul-compiler/docs/wip/CHECKER-AUDIT.md` für offene Checker-Lücken, `jul-compiler/docs/backlog/` für
Ideen und Entwürfe ohne Entscheidung (je Thema ein Dokument, nie in `design-principles.md`).
Verlinkt wird von dort auf die Prinzipien, nicht umgekehrt.

Pläne in Arbeit (entschieden, aber noch nicht fertig umgesetzt, auch laufende Audits) liegen in
`jul-compiler/docs/wip/`, je Vorhaben ein Dokument mit Schritten und Stand. Ein neuer Plan kommt
dorthin. Die Grenze zu `backlog/` ist die Entscheidung: Was dort liegt, ist offen, ob und wie es
kommt. Fällt die Entscheidung für eine Idee, wird ihr Dokument zum Plan und zieht nach `wip/`. Wird
sie verworfen, kommt das nach `entscheidungen.md`, und das Backlog-Dokument kann weg.

Ist ein Plan umgesetzt, bleibt er nicht als Plan liegen, auch nicht direkt in `jul-compiler/docs/`.
Seine Entscheidungen und verworfenen Varianten kommen nach `entscheidungen.md`, seine offenen Punkte
nach `jul-compiler/TODO`, dann wird er gelöscht. Was er über den Aufbau sagt, steht im Code und
veraltet als Doku still. Als eigenes Dokument in `jul-compiler/docs/` bleibt nur, was der Code an
keiner einzelnen Stelle zeigt: eine Invariante oder ein Konzept, auf das sich viele Stellen verlassen
(wie `integer-darstellung.md`). Direkt in `jul-compiler/docs/` liegen damit nur `design-principles.md`,
`naming.md`, `entscheidungen.md` und solche Dokumente.

`jul-homepage/docs` ist die **öffentliche** Doku und beschreibt ausschließlich das Verhalten der
Sprache: was gilt, mit Beispiel. Keine Designentscheidungen, keine Begründungen, keine Verweise auf
interne Dokumente. Vorlage sind die Fehlercode-Abschnitte: Sie sagen, was der Fall ist, und hören
dann auf.
