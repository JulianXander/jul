# Audit: Was vor Native Binaries aufgeräumt werden muss

Erhoben am 29.12.2026. Ziel ist eine Plattform `native` für Linux, als konkretes Gerät ist der R36S (aarch64, ArkOS)
im Gespräch. Untersucht ist, was im Compiler heute an JS hängt. Das Backend selbst (C oder LLVM, Speicherverwaltung) ist
nicht entschieden und hier nicht Thema.

## Was schon passt

Gemessen an yugioh ohne Tests:

- **Die Typen sind genau genug für feste Darstellungen.** Von 3192 Parametern enthalten 16 irgendwo `Any`, 24 mischen
  mehrere Laufzeitarten (etwa Text und Record).
- **2253 von 2260 Verzweigungen** entscheidet der Emitter mit einem billigen Test, nur 7 brauchen den vollen Typcheck.
- **Records sind geschlossen,** ihre Felder stehen also beim Übersetzen fest.
- **Werte sind unveränderlich.** Zyklen entstehen nur über Funktionen und Streams, Referenzzählung ist damit möglich.
- **Integer:** Bei 362 von 1009 Integer-Parametern ist bewiesen, dass sie in 64 Bit passen, die übrigen brauchen eine
  Überlaufprüfung.

## Punkte aus dem Typsystem-Audit

Nummern wie in [typsystem-audit.md](typsystem-audit.md).

| Punkt | Bedeutung für native | Wann |
|---|---|---|
| 1 Caches bei jeder Prüfung geleert | keine, betrifft nur den Editor | unabhängig |
| 2 Vergleiche rekursiver Typen ungecacht | keine | unabhängig |
| 3 Zuweisbarkeit führt Nutzercode aus | Gefaltet wird mit der JS-Laufzeit. Rechnet native anders, hängt ein Ergebnis davon ab, ob gefaltet wurde | mit der Zwischendarstellung (A1) |
| 5 Anzeigedaten im Interning-Schlüssel | Gleiche Records mit verschiedenem Aliasnamen sind zwei Typen und bekämen zwei Layouts. Ein eigener Schlüssel fürs Layout genügt | mit dem Backend |

## Sprachregeln, die heute aus JS kommen

Zu entscheiden, bevor es ein zweites Ziel gibt. Danach ist jede Änderung an zwei Stellen fällig.

S1 (Grenze zwischen Integer und Float), S2 (Text als Codepoints) und S3 (Schlüssel im Dictionary sortiert) sind umgesetzt, siehe
[entscheidungen.md](../entscheidungen.md).

### S4 Regex

Syntax und Verhalten sind die von JavaScript, die Gültigkeit prüft `new RegExp`. Native braucht eine Engine mit demselben Dialekt
oder JUL einen eigenen, kleineren. Kann warten, solange ein Projekt für native ohne Regex auskommt.

### S5 Was an unbewiesenen und fehlerhaften Stellen passiert

- `broken: Integer = §text§` meldet einen Fehler, das Bundle entsteht trotzdem.
- Ein `Any` an einem `Integer`-Parameter ist nur eine Warnung (JUL5010), geprüft wird zur Laufzeit nichts.
- `assume` prüft nur `jul test` oder ein Build mit `checkAssertions`.

In JS folgt ein falscher Wert oder eine Exception. In native würde ein Text als Zahl gelesen: falsche Speicherzugriffe.

**Entschieden (29.12.2026): `crash` löst `assume` ab, für jedes Ziel.** Begründung und verworfene Varianten stehen in
[entscheidungen.md](../entscheidungen.md). Kein Typ wird mehr behauptet: Eine Verzweigung beweist ihn, der unmögliche Zweig bricht ab.

```jul
getGameCard = (gameState: GameState gameCardId: GameCardId) :> GameCard =>
	gameCard = gameState/cards.getElement(gameCardId)
	gameCard ?
		[[]] => crash(§GameCardId outside of cards§)
		[GameCard] => gameCard
```

Eine Probe mit dem heutigen Checker (`crash` als `native` mit dem Rückgabetyp `Not(Any)`) beweist so ein Listenelement, einen Index
und ein Float-Ergebnis. Ausgeführt wurde sie nicht.

Schritte:
1. `crash(message: Text)` in core-lib und Runtime. Bricht in jedem Build mit Meldung und Quellposition ab. Zu klären:
   - Der leere Typ hat in JUL keinen Namen, `Not(Any)` ist schlecht lesbar.
   - `crash` muss in einer reinen Funktion (`=>`) erlaubt sein, der Checker darf es beim Falten aber nicht ausführen.
2. Soundness-Generator um `crash` erweitern.
3. yugioh umstellen: 6 `assume` außerhalb der Tests, 56 Zeilen mit `assume` in den Tests. Fünf der sechs werden eine Verzweigung.
   `memoizeGameStateSearch` geht so nicht, ein Funktionstyp lässt sich zur Laufzeit nicht prüfen. Es braucht ein `memoize` in der
   core-lib oder die eigene Transpositionstabelle.
4. `jul-examples` und Homepage umstellen, dann `assume` samt Laufzeitprüfung, Fehlercodes und Tests entfernen. `assert` bleibt.

**Vorschlag, noch nicht entschieden:**
- Eine unbewiesene Stelle (JUL5010) ist ein Fehler, für jedes Ziel. Schreibaufwand zählt nicht, und yugioh hat keine solche Stelle.
  Der Ausweg ist eine Verzweigung, wo nötig mit `crash`.
- Für native hält jeder Fehler den Build auf.
- Funktionen von außen brauchen an der Grenze einen festen Typ.

## Architektur

### A1 Es gibt keine Schicht zwischen Syntaxbaum und JS (größter Punkt)

`emitter.ts` (3628 Zeilen) erzeugt aus dem Syntaxbaum direkt Strings. Darin steckt Sprachlogik, die jedes Ziel braucht:
Endrekursion als Schleife, Auswertungsreihenfolge und Vorziehen, `and`/`or` kurzschließend, Zuordnung benannter Argumente,
ausgelassene Argumente, Listenfunktionen als Schleife, Wahl des Branch-Tests, wegfallende `assert`. Ein zweiter Emitter
müsste alles nachbauen und bei jeder Sprachänderung mitziehen.

**Vorschlag:** eine typisierte Zwischendarstellung mit festgelegter Auswertungsreihenfolge, ohne JS-Begriffe. Der JS-Emitter wird
zuerst darauf umgestellt, ohne neues Ziel, abgesichert durch Suite, Soundness-Test und `bench-runtime`. Das macht einen Teil von
[backlog/emitter-js-ast.md](../backlog/emitter-js-ast.md) überflüssig, davor lohnt sich dieser Umbau nicht.

### A2 Übergänge zwischen Typen stehen nirgends

Geht ein Wert von einem Typ in einen anderen über (`Integer` an `Any`, einstelliger Callback an einen zweistelligen Parameter,
`Any` an `Integer`), muss native verpacken, die Stelligkeit anpassen oder prüfen. JS braucht nichts davon. Der Checker kennt diese
Stellen, `reportUnknown` macht daraus aber nur eine Warnung und auch das nur mit `warnUnknown`.

**Vorschlag:** Der Checker schreibt je Übergang Quelle, Ziel und die Antwort (`yes`, `unknown`) ins `CheckResult`. Warnung und
Zwischendarstellung lesen dieselbe Angabe.

### A3 Die Builtins gibt es doppelt, eine Fassung ist veraltet

`core-lib.jul` enthält JS-Text zu 108 Builtins. Er läuft nie und muss laut Kommentar von Hand synchron bleiben. Er ist es nicht:
43 Zeilen rechnen noch mit `bigint`, `length` liefert dort `BigInt(values.length)`. Die echte Implementierung sind 4933 Zeilen
`runtime.ts`. Mit native käme eine dritte Fassung dazu.

**Vorschlag:**
1. JS-Text aus der core-lib entfernen, `native` nennt nur noch den Typ.
2. Trennen, was ein Ziel wirklich selbst liefern muss (Zahlen, Text, Listen- und Dictionary-Zugriff, Streams), und was sich in JUL
   schreiben lässt (`findFirst`, `exists`, `mapDictionary` …). Dafür muss die core-lib emittiert werden, bisher wird sie nur
   geprüft. Laufzeit und Bundle vorher messen.
3. Die core-lib in drei Schichten aufteilen:
   - **Kern:** `import`, `native`, `crash`, `assert`, `test` und die Typen, für jedes Ziel gleich.
   - **Gemeinsame Bibliothek:** in JUL geschrieben (`findFirst`, `exists` …), für jedes Ziel gleich.
   - **Je Ziel:** die Implementierungen der Grundfunktionen und eigene Bibliotheken (HTTP und `runJs` für JS, später Bild und
     Tasten für den R36S).

   Die Signatur steht nur einmal. Die Implementierungen sind echte Dateien je Ziel (TypeScript, C) statt Text in der
   core-lib, der Editor springt von der Signatur dorthin. Ein Test meldet je Ziel jede fehlende Funktion.

### A4 JS-Laufzeitarten im Checker

`checker/branch-dispatch.ts` rechnet mit `JsKind` (`number`, `bigint`, `object`). Welcher Zweig gilt, ist Sprachlogik, wie man testet,
Sache des Ziels. Trennen, am besten zusammen mit A1.

### A5 Plattformen gibt es nur für Bundles

`Platform` ist `node` oder `browser`. `runJs`, `httpTextRequest$`, `httpBlobRequest$` und `Blob` stehen überall zur Verfügung, `.ts`-Importe
ebenso. Für native fehlen ein Fehler bei Unverfügbarem und eine Einbindung von C-Bibliotheken. Der Sprachteil (Verzweigen über das Ziel,
Bibliotheken je Ziel) steht schon in der [TODO](../../TODO) unter „multi target compilation paradigm“.

### A6 Tests laufen nur in Node

`jul test` und der Soundness-Test führen JS im eigenen Prozess aus. Für ein zweites Ziel fehlt ein Lauf, der dasselbe Programm auf
beiden baut und die Ausgaben vergleicht. Das ist die wichtigste Absicherung, der Generator dafür existiert.

## R36S

Der Plan dafür steht in [r36s-target.md](r36s-target.md).

- Prozessor RK3326, aarch64. Die glibc-Version des Geräts am Gerät prüfen (`ldd --version`), das Binary darf keine neuere verlangen.
- Bild, Ton und Eingabe gehen über C-Bibliotheken (üblich ist SDL2), das hängt an A5.
- Die Oberfläche von yugioh baut auf dem DOM auf (`dom.ts`, 1427 Zeilen) und läuft dort nicht. Übertragbar sind Spiellogik und KI,
  abgesehen von `native-util.ts` (417 Zeilen), das ersetzt werden muss.

## Vorgeschlagene Reihenfolge

1. A3, Schritt 1.
2. S5: `crash` statt `assume` umsetzen, den Rest entscheiden. Danach A2.
3. A1 mit A4, nur mit JS als Ziel. Danach Audit-Punkt 3: Falten auf der Zwischendarstellung statt auf erzeugtem JS.
4. A5 und A6, dann ein erster nativer Durchstich mit einem Programm ohne Streams, Regex und Netz.
