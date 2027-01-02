# CLAUDE.md

## Was ist das hier

Monorepo mit sechs Projekten für die selbst entwickelte Programmiersprache **JUL**
(`jul-compiler`, `jul-language-server`, `jul-examples`, `jul-libraries`, `vscode-jul-language-service`,
`jul-homepage`), ein Git-Repo für alle. Jedes Projekt außer `jul-examples` und `jul-libraries` (Bibliotheken in JUL, je Ordner eine) hat seine eigene `package.json` und sein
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
maßgeblich ist die `package.json`. Einmaliges Setup steht in `README.md`.

```bash
cd jul-compiler
node --run test                      # Mocha über src/**/*.test.ts, kein Build nötig
node --run test -- --grep "name"     # gefiltert
npm run typecheck                    # Quellen und Tests, ohne Emit, danach check-ternary
npm run test-update-snapshot         # Checker-Snapshot + Zähler-Baseline neu schreiben

cd jul-language-server
npm test                             # Unit-Tests, kein Build nötig
npm run test-snapshot                # LSP-Antworten gegen scripts/snapshot.baseline.txt
```

`test-snapshot` und `bench` des Language Servers messen den **gebauten** Stand, vorher
`npm run build-all` im Compiler.

CLI auf einem JUL-Projekt (`jul-examples/<name>`): `node ../../jul-compiler/out/cli/cli.js
[check|test|mutate|todo]`. Gelesen wird die `jul-config.yaml` im aktuellen Ordner, nie die Quelldatei.

Die Homepage (`jul-homepage/docs`, `npm start` bzw. `npm run build`) bündelt Compiler und
Language Server aus `jul-compiler/out` und `jul-language-server/out` für ihre Playgrounds
(` ```jul live` in Markdown, `src/components/JulPlayground`), vorher also `build-all` im Compiler.

`syntaxes/jul.tmLanguage.yaml` in der Extension ist die Quelle, die `.json` daneben wird per
`npm run convert-grammar` erzeugt.

### Performance messen

`npm run bench -- --save --note "grund"` in `jul-compiler` (parse + check, emit) und in
`jul-language-server` (Server-Latenzen), `npm run bench-runtime` für den erzeugten Code, `npm run bench-native` für native Programme
(`engine-bench` von yugioh gegen Node, gut eine Minute, braucht Zig), `npm run bench-native-runtime` für einzelne Operationen nativ samt angelegtem Speicher
(die Fälle von `bench-runtime`, braucht Zig). Das `--`
ist nötig, sonst erreicht `--save` das Skript nicht. **Vor und nach jedem Umbau** an Checker,
Parser, Server, Emitter oder Runtime messen, mit `--save`: Es gibt keine CI, und einzelne Umbauten
bleiben unter der Alarmschwelle und summieren sich trotzdem. Das Ziel ist `C:\Projects\privat\yugioh`,
`jul-examples` ist zu klein und schwankt stärker als die Schwelle.

Nach jeder Änderung an `runtime.ts` oder `test-runtime.ts` `npm run check-runtime-purity` in
`jul-compiler` aufrufen: Es meldet Seiteneffekte beim Laden (nachgestellte `_createFunction`-Aufrufe,
Aufrufe ohne `/*#__PURE__*/`), die das Tree-Shaking still kaputt machen, ohne dass ein Test rot wird.

### Fuzzer

`npm run fuzz -- --seed 42 --seconds 20 [ordner]` in `jul-compiler` mutiert echte `.jul`-Dateien
(Standard: `jul-examples`) und sucht Eingaben, bei denen Parser, Checker oder Emitter werfen, hängen,
Positionen außerhalb der Datei melden, das Faltbudget überziehen, ungültiges JS erzeugen oder in
fehlerfreiem Code einen undefinierten Namen verwenden oder dort die Zwischendarstellung unvollständig ist oder ein Typwechsel fehlt. Ob ein Ergebnis **richtig** ist, prüft er
nicht, dafür sind Tests da. Er ist kein Test-Gate: nach einem Umbau an Parser, Checker oder Emitter aufrufen, mit
mehreren Seeds. Funde liegen verkleinert in `scripts/fuzz-findings/` (nicht im Git), ein behobener Fund
kommt als Test in die Suite (Regel „Bugfix per Test“ unter „Tests“).

### JS vergleichen

`npm run compare-emitted -- --against <commit>` in `jul-compiler` vergleicht das erzeugte JS mit dem eines früheren Stands
(Standard: `HEAD`) und zeigt die Unterschiede. Nach jedem Umbau am Emitter aufrufen, der das JS nicht ändern soll.

### Native Programme vergleichen

`npm run compare-native` in `jul-compiler` baut die Programme aus `scripts/native/native-programs` für Node und als natives Programm und
vergleicht Ausgabe und Exit-Code, danach dasselbe mit erzeugten Programmen (`-- --seed 42 --seconds 10`). Es prüft auch, ob die
Programme allen Speicher freigeben. Nach jeder Änderung an `emitter/c/`, `lowering/` oder `runtime.c` aufrufen, vorher `npm run build`. Es braucht
Zig, `JUL_ZIG` nennt den Pfad, sonst gilt das `zig` aus dem PATH. Programme mit `jul-libraries/window` brauchen SDL2, `JUL_NATIVE_LIBRARIES` nennt
den Ordner dafür (Aufbau in `cli/native-libraries.ts`).

`npm run check-window` prüft `jul-libraries/window` ohne Bildschirm (Tasten, Klicks, Bildpunkte, Speicher), nach jeder Änderung an der Bibliothek
oder an der Ereignisschleife in `runtime.c` aufrufen. Es braucht Zig und SDL2 wie oben.

### Property-Tests mit neuen Seeds

`npm run properties -- --seed 42 --seconds 20` in `jul-compiler` lässt die Property-Tests der Suite mit immer
neuen Seeds laufen und nennt je verletzter Eigenschaft Seed, Runde und Werte des kürzesten Funds. In der Suite
ist der Seed fest. Nach einem Umbau an Typalgebra oder Runtime und nach einer neuen Eigenschaft aufrufen. Ein
neuer Property-Test läuft von selbst mit, wenn er `createPropertyCheck` verwendet.

### Soundness

`npm run soundness -- --seed 42 --seconds 20` in `jul-compiler` erzeugt nach Typen gesteuerte Programme,
führt die fehlerfreien aus und meldet Ergebnisse, die nicht zu ihrem geprüften Typ passen, verkleinert und
nach Ursache gruppiert. Nach einem Umbau an Checker, Emitter, Runtime oder core-lib mit mehreren neuen Seeds
aufrufen, in der Suite laufen nur 150 Programme mit festem Seed (`src/soundness.test.ts`). Ein neues Builtin
kommt in den Generator (`scripts/soundness/soundness-programs.ts`).

### Mutationstest

`npm run mutate` in `jul-compiler` baut kleine Fehler in Kopien des Compilers ein und meldet die, die
kein Test bemerkt. Ohne Optionen eine Stichprobe über alle Bereiche (gut eine Minute), nach einem Umbau
`-- --changed [ref]` für die geänderten Zeilen, `-- --at src/…/datei.ts:zeile` für eine Stelle. Kein
Test-Gate und keine Zielquote: Ein überlebender Mutant ist entweder eine Testlücke, überflüssiger Code
oder ohne Wirkung, das entscheidet ein Blick in den Quelltext (`jul-compiler/docs/testnetz.md`).

## Architektur

### Compiler (`jul-compiler/src`)

Pipeline, Ordner, Datenstrukturen und Grenzen stehen mit Diagramm in
`jul-compiler/docs/architektur.md`, dort vor einem Umbau nachlesen. Kurz: parse → Abhängigkeiten
rekursiv laden → check → lower → emit → bundle (für `native`: lower → C → `zig cc`), Einstieg immer `loadFile` (`project/project-loader.ts`).
Konzepte und Invarianten der Typalgebra stehen in `jul-compiler/docs/typsystem.md`, vor einer Änderung
an `checker/` lesen. Die Regeln, die beim Schreiben von Code ständig gelten:

- **Kein Dateisystem in Parser, Checker, Loader und Emitter**, gelesen wird nur über den
  `ProjectHost`. Node-Builtins nur in `cli/` und in Dateien `node-*.ts`, Pfade sonst über
  `path-util.ts`. `npm run check-browser` (Teil von `build-all`) prüft das.
- Geprüft wird **jede** Datei, nicht nur `.jul`, sonst kommt beim Importeur `Any` an.
- **Der Syntaxbaum bleibt nach dem Parsen unverändert.** Der Checker schreibt in ein `CheckResult`
  je Datei und Lauf, gelesen nur über `checker/check-result.ts`. Es gilt nur für Knoten und Symbole
  der eigenen Datei, für eine andere Datei deren Ergebnis nehmen (`JUL_VERIFY_NODE_OWNERSHIP` prüft
  das in den Tests).
- `checker/` importiert nichts aus `emitter/`, `lowering/` oder `project/`, `lowering/` nichts aus `emitter/` oder `project/`, `checker/type-algebra.ts` nichts aus
  `checker.ts`. Der Checker gehört in keinen Importzyklus, weil er beim Laden die core-lib prüft.
- Für `native` hält jeder Fehler den Build auf, ein falscher Typ wäre dort ein falscher Speicherzugriff.
- **Sprachlogik gehört in `lowering/`**, nicht in den Emitter: `emitter/js/ir-to-js.ts` entscheidet nur, was für JS eigen ist
  (Namen, Klammern, Operator oder Builtin). `lowering/` kennt kein JS.
- Emittiert wird auch bei Fehlern (`jul`, `jul test`, Playground), nur `jul check`, Projektfehler
  (Einstieg fehlt) und Fehler mit `blocksBuild` in `errorInfos` (zyklischer Import, JUL3180) halten
  den Build auf, der Exit-Code ist bei Fehlern 1. Der Emitter sieht deshalb auch unvollständige
  Bäume: Er darf dort nicht werfen und muss gültiges JS erzeugen, eine Lücke wird `undefined`. Was
  das JS dort tut, ist offen. Tests: „Emitter mit Fehlern im Code“ in `emitter.test.ts`.
- Jede Definition in `runtime.ts` ist seiteneffektfrei geschrieben (`/*#__PURE__*/`), sonst bricht
  das Tree-Shaking der Runtime, siehe „Runtime im Compiler zuschneiden“ in
  `jul-compiler/docs/entscheidungen.md`.

### Sprachkern: core-lib und runtime

`src/runtime/runtime.ts` enthält die Laufzeit-Helper für generiertes JS und die Implementierung der
Builtins, `core-lib.jul` ihre Typen (`native(Typ)`). Ein neues Builtin braucht daher meist **beide**
Seiten: Implementierung in `runtime.ts` und Deklaration mit Typ in `core-lib.jul`.

**Die Klammer kodiert die Rolle.** Runde Klammern sind Bindungsstellen, und zwar genau drei: die
Argumentliste eines Aufrufs (`f(1 2)`), die Parameterliste (`(a: Integer) => a`) und das
Destructuring-Ziel (`(a b) = [4 5]`). Eckige Klammern sind Daten: List, Dictionary, DictionaryType,
Empty (`[1 2 3]`, `[a = 1]`, `[a: Integer]`, `[]`). Ein rundes Datenliteral ist ein Fehler. Im AST
heißen die unaufgelösten Knoten `binding` und `data`. Die Argumentliste wird rund geschrieben (Knoten
`arguments`) und ist immer eine Liste: Ein Name (`f(a = 1 2)`) beschriftet ein Argument, die Zuordnung zu
den Parametern steht in `parser/argument-binding.ts`, danach zählen nur Positionen.

Werte und Typen leben im selben Namensraum (`Integer`, `List(Type)`, `Or`, `And`, `Not`, `TypeOf`).
Zahlen sind Integer, Float oder Fraction. Integer sind zur Laufzeit `number` im sicheren Bereich
(±2^53 − 1), sonst `bigint` (`jul-compiler/docs/integer-darstellung.md`). Text steht zwischen
`§`-Zeichen. `?` ist der Branching-Operator, dessen Branches Funktionen sind, die per Parametertyp
matchen.

**Zugriff auf die Umgebung ist ein Parameter.** Uhr, Netz, Zufall und Ausgabe sind Services der core-lib (`Clock`, `Http`, `Random`, `Log`),
gewöhnliche Records aus Funktionen. Die echten (`systemClock`, …), `runJs`, unreines `native` und TypeScript ohne `@pure` darf nur der Einstieg
verwenden (JUL3152), Tests übergeben eigene (`createTestClock`, `createTestLog`, `createTestHttp`). Ein neues Builtin, das auf die Umgebung
zugreift, bekommt `native(… isEnvironment = true)` und gehört in einen Service.

**`Empty` ist ein eigener Typ, keine leere Kollektion.** `List(X)`, Tuple und Dictionary schließen
das Leere aus, wer beides will, schreibt `Or([] List(X))`. `Empty` gehört in einen Rückgabetyp nur,
wenn die Eingabe empty sein kann **oder** die Implementierung selbst empty erzeugt (`slice` ja,
`map` nein).

**Record und Tupel sind geschlossen, nur die Parameterliste ist offen.**

- **Record:** Ein Record-Typ nennt alle seine Felder. Ein weiteres Feld ist ein Fehler, auch mit dem Wert
  Empty: `[a: Integer]` akzeptiert weder `[a = 1 b = 2]` noch `[a = 1 b = []]`.
- **Fehlende Felder:** Ein Pflichtfeld muss als Schlüssel dastehen, auch wenn sein Typ Empty zulässt
  (`b: Or([] X)` braucht `b = []`). Nur `b?: X` darf im Wert fehlen, ist es da, muss es zu `X` passen.
  `?` gibt es nur im Dictionary-Typ. So ist ein fehlender Schlüssel (JSON ohne `b`) von Empty (JSON
  `null`) unterscheidbar, und alle Werte eines Typs ohne `?` haben dieselbe Schlüsselmenge (stabile
  Objektformen).
- **Kein offener Record:** Ein Teil-Record taugt nicht als Muster, ein Branch-Kopf nennt die ganze
  Variante. `...Any` im Typ ist ein Fehler und bleibt für später frei.
- **Tupel:** `[Integer Integer]` hat genau zwei Elemente, `[1 2 3]` und `List(Integer)` passen nicht.
- **Parameterliste:** offen, auch ein Kopf, der als Listenliteral geschrieben ist (`[Integer] => …`, ein
  Branch-Arm). Er prüft die Positionen, die er nennt, und lässt weitere Argumente zu (intern der Typ
  `parameters` mit Positionen ohne Namen). Ein Kopf über einen Typ (`Any =>`, ein Alias auf ein Tupel)
  beschreibt dagegen die ganze Kollektion.
- **Kontravarianz:** An der Parameterposition kehrt sich die Richtung um, `[Text] :> Boolean` ist
  **Teilmenge** von `[Text Text] :> Boolean`. Darauf beruht, dass ein einstelliger Callback auf den
  zweistelligen Typ von `map` passt.
- **Überzähliges:** Die Zuweisung schneidet nichts weg, nur der Aufruf verwirft überzählige Argumente, und
  nur dafür warnt `JUL2500`.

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
bei Syntaxänderungen also mitmigrieren. Dafür gibt es in `jul-compiler/scripts/migrations` je Umstellung ein
AST-basiertes Migrationswerkzeug (`migrate-*.mjs`), dessen Kopfkommentar das Vorgehen beschreibt.

## Konventionen

- **Keine Quick Fixes, keine technischen Schulden.** Gelöst wird an der Ursache, nicht am Symptom:
  Verlangt ein Fix einen Umbau (Datenmodell, Zuständigkeit eines Moduls, Signatur), wird umgebaut,
  auch wenn der lokale Patch kleiner wäre. Keine Sonderfälle für einzelne Aufrufer, keine Flags oder
  Kopien, um eine Stelle zu umgehen, kein „vorerst“. Ist der saubere Weg unklar oder zu groß für
  die Aufgabe, erst nachfragen statt provisorisch umsetzen. Umfang ist kein Gegenargument
  (vgl. „Umstellungskosten zählen nicht“ in `design-principles.md`, hier für den Code statt für die Sprache).
- **TS-Typen statt Disziplin.** Gilt eine Regel nur per Kommentar oder Konvention und lässt sie
  sich mit dem TypeScript-Typsystem erzwingen (eigene Typen für Sichten wie `UpperBoundView`,
  String-Unions statt `boolean | undefined`), wird sie eingebaut, sofern der Bench keinen
  Performanceverlust zeigt. Disziplin ist unzuverlässig.
- Code und Kommentare sind **deutsch**, Bezeichner englisch. Codeabschnitte mit
  `//#region ... //#endregion`.
- Einrückung mit **Tabs** (in TS und in `.jul`), Zeilenenden `\n`.
- ESM überall, relative Imports enden auf `.js`, auch aus `.ts` heraus.
- Positionen sind intern 0-basiert und werden erst bei der Ausgabe auf 1 umgerechnet.

### Tests

Aufrufe stehen oben unter „Befehle“. Welche Prüfung welche Fehler findet, was Gate ist und wo Lücken
sind, steht in `jul-compiler/docs/testnetz.md`.

- **Form:** Mocha + Chai, ein `it` pro Fall, keine Tabellen mit `forEach`. Gleichartige Fälle teilen
  einen Prüf-Helfer (`expectCheck`, `expectParse`), erzeugt mit `reportAtCaller` aus
  `src/test-util.ts`, damit ein roter Fall seine eigene Zeile meldet, nicht die im Helfer.
- **Ohne IO und schnell:** Code über `createInMemoryHost` laden (Ausnahme: `core-lib.jul`). Die Suite
  läuft in ~2 s und wird bei jeder Änderung aufgerufen, ein neuer Test darf sie nicht spürbar
  verlangsamen. Teure Fälle gehören in den Bench oder in eigene Skripte.
- **Property-Tests, wo eine Regel für alle Werte gilt**, zusätzlich zu den Beispielen: Hin- und Rückweg
  (`parseJson(toJson(x))`), Rechengesetze, Vergleich mit einer einfachen Referenz, und jede Zusage, auf
  die sich eine andere Stelle ungeprüft verlässt (der Emitter lässt eine Prüfung weg, weil der Typ sie
  ausschließt). Nicht, wenn die Eigenschaft nur die Implementierung nachbaut. Ein `it` je Eigenschaft,
  fester Seed, Randwerte im Generator, keine Library. Vorlage: „Eigenschaften“ in `runtime.test.ts`.
  Ein gefundener Fehler kommt zusätzlich als Beispiel in die Suite.
- **Bugfix per Test:** erst den Test schreiben, der mit dem ungefixten Code fehlschlägt, und laufen
  lassen. Er muss aus dem erwarteten Grund rot sein (die Behauptung schlägt fehl, kein Lade- oder
  Tippfehler), erst dann kommt der Fix, ohne Pause dazwischen. Der rote Output gehört in den
  Bericht an den Nutzer. Produktivcode wird nicht vorab zum Ausprobieren geändert, Machbarkeit wird
  über Skripte im Scratchpad belegt.
- **Zufallsfund: Fehlerklasse schließen.** Findet kein Test und kein Generator einen Fehler, sondern der
  Zufall (beim Lesen, beim Bauen von etwas anderem, durch den Nutzer), gehört zum Fix die Frage, warum das
  Testnetz ihn nicht fand und was die ganze Klasse künftig abfängt. Mittel in dieser Reihenfolge: unmöglich
  machen (TS-Typ, Datenmodell, Modulgrenze), automatisch finden (Generator, Property-Test, Fuzzer, Gate),
  sonst die Lücke in `docs/testnetz.md` eintragen. Gegenprobe: Die neue Prüfung findet den Fehler am
  ungefixten Stand. Ist die Maßnahme größer als der Fix, kommt sie in die TODO und in den Bericht.
- **Fehlerprotokoll:** Jeder behobene Fehler, der schon committet war, bekommt im Commit mit dem Fix eine Zeile in
  `jul-compiler/docs/bug-log.tsv`, auch wenn ein Werkzeug ihn fand. Spalten und erlaubte Werte stehen in
  `docs/testnetz.md` unter „Fehlerprotokoll“.
- **Gates:** In der Suite laufen zwei deterministische Gates, der Checker-Snapshot und das Zähler-Gate
  (`checker-snapshot.test.ts`). Eine neu geschriebene Baseline ist anzusehen, nicht blind zu übernehmen.
  Benches, Fuzzer, Mutationstest und `properties` sind kein Gate.

### Welches Dokument wofür

`jul-compiler/docs/design-principles.md` ist normativ: Es beschreibt, *wie* entschieden wird, und
ändert sich nur, wenn eine Entscheidung ein Prinzip belegt, widerlegt oder ergänzt. Keine
Statuslisten, offenen Fragen oder Verweise auf Frage-Dokumente, die veralten.

`jul-compiler/docs/naming.md` ist ebenfalls normativ und legt die Namen von Builtins in der
core-lib fest. Es folgt aus den Prinzipien und enthält nur geltende Regeln, `core-lib-naming.test.ts`
prüft sie samt den Ausnahmen.

`jul-compiler/docs/entscheidungen.md` sammelt getroffene Entscheidungen, vor allem **verworfene
Ideen**, je mit Begründung (bei Performance mit Messung). Ein Eintrag steht für sich, auch wenn sein
Backlog-Dokument später gelöscht wird. Wird eine Idee verworfen oder ein Umbau zurückgenommen, kommt
sie sofort dorthin. Vor einem neuen Entwurf dort nachsehen, ob er schon verworfen wurde.

`jul-compiler/docs/sprachvergleich.md` vergleicht JUL mit anderen Sprachen, mit Datum. Was JUL dort nicht meldet oder nicht
kann, wird nach einer Änderung daran angepasst.

Flüchtiges gehört in Dateien, die sich ohnehin ändern: `jul-compiler/TODO` für offene Punkte,
auch für Checker-Lücken, `jul-compiler/docs/backlog/` für Ideen und Entwürfe ohne Entscheidung (je Thema ein Dokument, nie in `design-principles.md`).
Verlinkt wird von dort auf die Prinzipien, nicht umgekehrt.

Pläne in Arbeit (entschieden, aber noch nicht fertig umgesetzt, auch laufende Audits) liegen in
`jul-compiler/docs/wip/`, je Vorhaben ein Dokument mit Schritten und Stand. Ein neuer Plan kommt
dorthin. Die Grenze zu `backlog/` ist die Entscheidung: Was dort liegt, ist offen, ob und wie es
kommt. Fällt die Entscheidung für eine Idee, wird ihr Dokument zum Plan und zieht nach `wip/`. Wird
sie verworfen, kommt das nach `entscheidungen.md`, und das Backlog-Dokument kann weg.

Ist ein Plan umgesetzt, bleibt er nicht als Plan liegen, auch nicht direkt in `jul-compiler/docs/`.
Seine Entscheidungen und verworfenen Varianten kommen nach `entscheidungen.md`, seine offenen Punkte
nach `jul-compiler/TODO`, dann wird er gelöscht. Was er über einzelne Dateien und Funktionen sagt,
steht im Code und veraltet als Doku still. Als eigenes Dokument in `jul-compiler/docs/` bleibt nur,
was der Code an keiner einzelnen Stelle zeigt: eine Invariante oder ein Konzept, auf das sich viele
Stellen verlassen (wie `integer-darstellung.md` oder `testnetz.md`). Direkt in `jul-compiler/docs/` liegen damit nur
`design-principles.md`, `naming.md`, `entscheidungen.md`, `architektur.md`, `sprachvergleich.md`, `bug-log.tsv` und solche Dokumente.

`jul-compiler/docs/architektur.md` beschreibt den Aufbau des Compilers auf der Ebene von Ordnern,
Pipeline, Datenstrukturen und Modulgrenzen, ohne einzelne Funktionen. Wer davon etwas ändert (Ordner
anlegen, verschieben oder auflösen, einen Pipeline-Schritt umbauen, eine Importrichtung oder die
Browser/Node-Grenze ändern), passt das Dokument **im selben Commit** an, auch den Kurzüberblick unter
„Architektur“ in dieser Datei.

`jul-homepage/docs` ist die **öffentliche** Doku und beschreibt ausschließlich das Verhalten der
Sprache: was gilt, mit Beispiel. Keine Designentscheidungen, keine Begründungen, keine Verweise auf
interne Dokumente. Vorlage sind die Fehlercode-Abschnitte: Sie sagen, was der Fall ist, und hören
dann auf.
