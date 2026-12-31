# Code je Ziel: Plattformen und Zielordner

Angelegt am 30.12.2026. **Stand:** Entschieden, Schritt 1 und 2 sind umgesetzt.

Anlass ist Tic-Tac-Toe: eine Spiellogik, zwei Oberflächen (DOM im Browser, `window` in nativen Programmen). Heute sind das zwei Projekte mit je
einer `jul-config.yaml`, weil eine Config genau einen Einstieg hat und jede Datei für alle Ziele geprüft wird. `native(Typ)` hilft nur, wo eine
einzelne Funktion je Ziel anders ist und ihre Fassung in TypeScript oder C steht, nicht bei ganzen Programmteilen in JUL.

## Entschieden

### Plattformen

- **Eine Plattform ist `browser`, `node` oder ein System mit Prozessor,** etwa `linux/arm64`. Die Felder `system` und `processor` entfallen,
  `console` gibt es nur bei Windows. Ein Ziel nennt genau eine Plattform.
- **Oberkategorien nennen, wofür Code geht:** `js` (`browser`, `node`), `linux` und `windows` (jeder Prozessor), `native` (beide Systeme) und `all`.
  Sie stehen bei Bibliotheken und als Zielordner, nicht im Ziel. Aufgelöst werden sie beim Lesen der Config, dahinter gibt es nur Plattformen.
- **`all` ist für völlig unabhängigen Code,** etwa eine Bibliothek mit Typen für Frontend und Backend. Sie gilt auch für Plattformen, die
  später dazukommen.
- **Begründung:** Windows und Linux haben eigene Schnittstellen wie Browser und Node, und manche C-Bibliothek gibt es nur für einen Prozessor.
  So lassen sich auch einzelne Kombinationen nennen, und eine ungültige lässt sich nicht hinschreiben.
- **Grenze:** „arm64 auf jedem System“ braucht je System einen Eintrag.

### Zielordner

- **Ein Ordner direkt neben der `jul-config.yaml`, der wie eine Plattform oder Oberkategorie heißt,** gilt nur dafür, mit allem darin: `js/`,
  `browser/`, `node/`, `native/`, `linux/`, `windows/`, auch `linux/arm64/`. Tiefer sind es gewöhnliche Ordner (`parser/node/`).
- **Alles andere gilt für alle Ziele der Config,** ohne eigenen Ordner. Gemeinsame Typen von Frontend und Backend liegen in einem Projekt also
  einfach daneben, in zwei Projekten in einer Bibliothek mit `platforms: [all]`.
- **Der Ort entscheidet, nicht der Importeur,** wie bei `x.browser.ts`. Sonst hinge die Prüfung einer Datei davon ab, wer sie zuerst lädt, und
  der Editor kennt beim Öffnen keinen Importeur.
- **Eine Datei importiert nur, was es für alle ihre Ziele gibt.** Das ist die Regel, die für Bibliotheken schon gilt (JUL3191). Gemeinsamer
  Code eines Projekts für Browser und Windows kann also weder aus `browser` noch aus `native` importieren, und diese beiden nicht voneinander.

### Einstieg je Ziel

- **Ein Ziel kann `entryFilePath` nennen,** sonst gilt der gemeinsame Einstieg der Config. Fehlt beides, ist die Config ungültig.
- Löst „Mehrere Einstiege bleiben mehrere Configs“ ab (`entscheidungen.md`, „Ziele in der Config“). Das bleibt der Weg für verschiedene Programme.
  Hier ist es dasselbe Programm je Ziel.

```yaml
targets:
  - platform: browser
    entryFilePath: browser/main.jul
    outputFolder: out/browser
  # Zum Ausprobieren am PC
  - platform: windows/x64
    console: false
    entryFilePath: native/main.jul
    outputFolder: out/windows-x64
  # Handheld mit Linux, etwa ein R36S
  - platform: linux/arm64
    entryFilePath: native/main.jul
    outputFolder: ports/tictactoe
```

### Verworfen

- **Eigene Felder für System und Prozessor.** Eine Bibliothek nur für x64 bräuchte ein weiteres Feld, und „arm64 nur unter Linux“ ließe sich nicht
  sagen.
- **Die Oberkategorie in jeder Plattform** (`js/browser`, `native/linux/arm64`). Ein Vergleich von vorn ersparte die Tabelle der Oberkategorien, im Ziel
  sagt der Vorsatz aber nichts Neues: `linux` ist immer nativ. `browser` hieße außerdem anders als in `x.browser.ts`.
- **`-` als Trennzeichen** (`linux-arm64`). `/` zeigt die Ebenen und passt zu den Ordnern.
- **Importe in den Zweigen einer Verzweigung über das Ziel** (wie Zig). `game-view.jul` importiert selbst `window` und bliebe für den Browser ein
  Fehler, außer sie erbt ihr Ziel vom Importeur. Außerdem müsste der Compiler diese eine Verzweigung schon beim Laden auswerten.
- **Das Ziel im Dateinamen für JUL-Dateien** (`ui.native.jul`). Jede Hilfsdatei bräuchte die Endung.
- **Zielordner in der Config nennen.** Feste Namen sind dieselbe Regel wie `x.browser.ts`, und zwei native Ziele teilen sich `native/`
  von selbst. Ein zufällig so genannter Ordner fällt durch den Fehler am Import auf.
- **Ordner je Gerät** (`r36s`). Bildschirm und Eingabe kennt nur das Projekt, für den Compiler ist ein Raspberry Pi dasselbe Ziel. Dafür reicht
  ein eigener Einstieg.

## Schritte

1. **Plattformen umstellen (erledigt).** Die Plattformen und Oberkategorien stehen in `util.ts`, ein Test hält das Schema dazu gleich. Meldungen
   nennen eine Oberkategorie statt aller ihrer Plattformen.
2. **Einstieg je Ziel (erledigt).** Geladen und geprüft werden alle Einstiege in einem Lauf, gebaut wird jedes Ziel von seinem Einstieg aus.
   - Fehler halten ein Ziel nur auf, wenn sie in einer Datei stehen, die sein Einstieg erreicht. Sonst verhindert ein Fehler in der
     Browser-Oberfläche den nativen Build. Das gilt auch für Fehler mit `blocksBuild`.
3. **Zielordner.** Die Plattformen einer Datei sind die der Config, geschnitten mit denen ihres Zielordners. Die Regel steht an einer Stelle in
   `config.ts`, die CLI (`createConfigHost`) und der Language Server (`readPlatforms`) verwenden sie beide.
   - Der Loader vergleicht bei jedem Import die Plattformen beider Dateien, in `.jul` und in `.ts`/`.js`. Dafür kommt ein neuer Fehlercode mit
     Abschnitt in `error-codes.md`.
   - Unter `jul test` kommt `node` zu jeder Datei dazu, auch in `browser` und `native`. Ihre reinen Teile laufen dort wie heute die Tests in `device`.
     Der Vergleich beim Import nimmt nur die Ziele, nicht die Testumgebung.
4. **Tic-Tac-Toe auf eine Config bringen:** `browser/` (heute `tic-tac-toe.jul`, `dom.ts`, `index.html`), `native/` (heute `device`), die Logik darüber.
   - `generate-examples.mjs` der Homepage liest `entryFilePath` mit einem regulären Ausdruck aus der Config und zeigt nur Dateien direkt im
     Ordner. Für dieses Beispiel muss es das Ziel `browser` nehmen und auch dessen Unterordner zeigen.
   - Mitziehen: `.gitignore` in `jul-examples`, beide READMEs, Beispiele der Homepage, Snapshots von Checker und Language Server.
5. **Dokumentieren.** Handbuch der Homepage (Ziele, Zielordner, Bibliotheken), `architektur.md`. Die Entscheidungen oben nach `entscheidungen.md`, dort
   auch den Eintrag „Ziele in der Config“ anpassen, dann dieses Dokument löschen.

Tests zuerst je Schritt, in `config.test.ts` und `project-loader.test.ts`. Vor und nach Schritt 1 bis 3 `npm run bench -- --save`, danach
`compare-native` und `check-window`. `compare-emitted` darf keinen Unterschied zeigen.

## Offen

- **Einstieg im falschen Ordner:** `platform: browser` mit `entryFilePath: native/main.jul`. Neigung: Fehler in der Config beim Parsen.
- **Zielordner in Bibliotheken:** Neigung: dieselbe Regel, eine Bibliothek hat ihre eigene Config und damit ihre eigenen Zielordner.
- **Zielordner ohne Ziel:** `node/` in einem Projekt nur für den Browser. Die Datei hat dann keine Plattform, geprüft würde sie nur im Editor.
  Neigung: ohne Meldung, ein Import daraus ist ohnehin ein Fehler.
