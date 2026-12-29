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
- Ein `Any` an einem `Integer`-Parameter war nur eine Warnung (JUL5010), geprüft wird zur Laufzeit nichts.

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

Untersucht an yugioh (`assume` in einer Kopie entfernt, geprüft mit Checker und `jul test`):

| Stelle | Beweisbar |
|---|---|
| `getElapsedMs` | ja, umgestellt: erst runden, dann ganzzahlig abziehen |
| zwei Stellen in `deck-logic.test.jul` | `assume` war überflüssig, entfernt |
| `memoizeGameStateSearch` | ja, mit einer anderen Schnittstelle zu TypeScript, siehe unten |
| `toCardDataId` (Tests) | im Prinzip, der Checker kennt die Schlüssel der großen Kartendatei nicht |
| `setGameCard` | mit `map` statt `setElement`, eine falsche Id bliebe dann aber still ohne Wirkung. Deshalb `crash` |
| `getGameCard` | bei der Erzeugung der Id ja, nach dem Speichern im `GameState` nein, siehe unten |
| `loadTestScenario`, übrige Tests | nein: Ob ein Szenario lädt oder ein Zug gilt, zeigt erst die Ausführung |

**Die `GameCardId`:** Der Checker beweist heute, dass `cards.map((value index) => index)` nur gültige Indizes von `cards` liefert, und
`getElement` liefert damit eine Karte ohne Empty. Verloren geht der Beweis beim Speichern: Ein Feld kann sich im Typ nicht auf das
Nachbarfeld `cards` beziehen. Mit fester Kartenzahl im Typ (Tupel) ist auch der Zugriff über den gespeicherten Bereich beweisbar, die
Zahl hängt aber von den Decks ab. Es bräuchte einen `GameState` mit der Kartenzahl als Parameter, den jede Signatur weiterreicht,
und einen Listentyp mit bekannter Länge.

**`memoizeSearch` (gelöst):** TypeScript bekam den State und reichte ihn an einen Callback zurück, dort kam er als `Any` an. Jetzt bekommt
es ihn nur noch als Schlüssel, dazu eine Funktion ohne Parameter, die bei einem Fehltreffer rechnet
(`getTableScore(nodeState nodeDepth () => …)`). Der Typ bleibt in JUL, die Suche ist gleich schnell. Verworfen:
- **Verzweigung mit `crash` im Callback:** prüft je Suchknoten den ganzen `GameState`, 7,5 statt 1,8 s je Durchgang.
- **`memoize` in der core-lib:** Ein allgemeiner Schlüssel kennt die Regel von yugioh nicht, `effect` und `cardData` wegzulassen.
- **Neue Regeln für Typparameter aus TypeScript** (Typ als Argument, Parametertypen mit Bezug auf sich selbst): nicht mehr nötig.

`crash` ist rein (`->`): Gleiche Eingabe bricht immer gleich ab, und kein Code kann darauf reagieren. Als unrein machte es über
`getGameCard` fast die ganze Spiellogik unrein. Folge: Ein Aufruf mit unbenutztem Ergebnis darf wegfallen, als Prüfung ohne Ergebnis
taugt `crash` nicht, dafür gibt es `assert`.

Schritte:
1. Beweisen, was geht: `getElapsedMs` und die zwei überflüssigen `assume` (erledigt), `memoizeSearch` (erledigt).
2. `crash(message: Text) -> Never` in core-lib und Runtime (erledigt). Die Quellposition steht im Stacktrace, `jul test` nennt sie.
   Offen: Ein Test kann nicht erwarten, dass etwas abbricht.
3. Soundness-Generator um `crash` erweitern (erledigt).
4. yugioh umstellen (erledigt): `getGameCard`, `setGameCard`, die Testhilfen und die Tests. Den Tests genügt eine Hilfsfunktion
   `expectValue`, die Empty und Error ausschließt, den Ergebnistyp leitet der Checker ab. Suchzeit unverändert.
5. `jul-examples` und Homepage umstellen, `assume` samt Laufzeitprüfung, Fehlercodes und Tests entfernen (erledigt). `assert` bleibt.

**Entschieden und umgesetzt:** Eine unbewiesene Stelle (JUL5010, JUL5011) ist ein Fehler, für jedes Ziel. Der Ausweg ist eine
Verzweigung, wo nötig mit `crash`.

**Entschieden (29.12.2026), umzusetzen mit dem Ziel `native`** (Begründung in [entscheidungen.md](../entscheidungen.md)):
- Für native hält jeder Fehler den Build auf.
- Stapelüberlauf und Speichermangel enden nativ wie `crash`: Abbruch mit Meldung, nie ein falscher Speicherzugriff.
- Funktionen von außen brauchen an der Grenze einen festen Typ, `Any` ist dort ein Fehler.

## Architektur

### A1 Es gibt keine Schicht zwischen Syntaxbaum und JS (größter Punkt)

`emitter.ts` (3628 Zeilen) erzeugt aus dem Syntaxbaum direkt Strings. Darin steckt Sprachlogik, die jedes Ziel braucht:
Endrekursion als Schleife, Auswertungsreihenfolge und Vorziehen, `and`/`or` kurzschließend, Zuordnung benannter Argumente,
ausgelassene Argumente, Listenfunktionen als Schleife, Wahl des Branch-Tests, wegfallende `assert`. Ein zweiter Emitter
müsste alles nachbauen und bei jeder Sprachänderung mitziehen.

**Vorschlag:** eine typisierte Zwischendarstellung mit festgelegter Auswertungsreihenfolge, ohne JS-Begriffe. Der JS-Emitter wird
zuerst darauf umgestellt, ohne neues Ziel, abgesichert durch Suite, Soundness-Test und `bench-runtime`. Das macht einen Teil von
[backlog/emitter-js-ast.md](../backlog/emitter-js-ast.md) überflüssig, davor lohnt sich dieser Umbau nicht.
Ausgearbeitet zusammen mit A2 und A4 in [zwischendarstellung.md](zwischendarstellung.md).

### A2 Übergänge zwischen Typen stehen nirgends

Geht ein Wert von einem Typ in einen anderen über (`Integer` an `Any`, einstelliger Callback an einen zweistelligen Parameter),
muss native verpacken oder die Stelligkeit anpassen. JS braucht nichts davon. Prüfen muss native nichts: Ein unbewiesener Übergang
(`Any` an `Integer`) ist ein Fehler.

**Vorschlag:** Der Checker schreibt je Übergang Quelle und Ziel ins `CheckResult`, die Zwischendarstellung liest sie dort.

### A3 Die core-lib hängt an einer JS-Runtime

Die Implementierung der Builtins sind rund 5000 Zeilen `runtime.ts`. Jedes weitere Ziel bräuchte sie alle noch einmal.

**Vorschlag:**
1. JS-Text aus der core-lib entfernen, `native` nennt nur noch den Typ (erledigt). „Gehe zu Implementierung“ zeigt die Runtime.
2. Trennen, was ein Ziel wirklich selbst liefern muss (Zahlen, Text, Listen- und Dictionary-Zugriff, Streams), und was sich in JUL
   schreiben lässt (`findFirst`, `exists`, `mapDictionary` …). Dafür muss die core-lib emittiert werden, bisher wird sie nur
   geprüft. Laufzeit und Bundle vorher messen.
3. Zwei Schichten, getrennt danach, ob es etwas auf jedem Ziel gibt:
   - **core-lib:** für jedes Ziel gleich. Jede Signatur steht einmal in JUL, der Rumpf ist JUL (`findFirst`, `exists` …) oder
     `native`. Für `native` liefert jedes Ziel seine Implementierung, oder der Compiler übersetzt es selbst (`import`, `assert`).
   - **Bibliothek je Ziel:** was es nur dort gibt (HTTP und `runJs` für JS, später Bild und Tasten für den R36S).

   Die Implementierungen sind echte Dateien je Ziel (TypeScript, C) statt Text in der core-lib, der Editor springt von der Signatur
   dorthin. Ein Test meldet je Ziel jede fehlende Funktion.

   Verworfen: den Kern (was der Compiler kennt oder das Ziel liefert) von der in JUL geschriebenen Bibliothek trennen. Beide sind für
   jedes Ziel gleich, der Unterschied steht schon an der Definition (`native` oder Rumpf), und wechselt ein Builtin wegen der
   Laufzeit die Seite, müsste es umziehen.

### A4 JS-Laufzeitarten im Checker

`checker/branch-dispatch.ts` rechnet mit `JsKind` (`number`, `bigint`, `object`). Welcher Zweig gilt, ist Sprachlogik, wie man testet,
Sache des Ziels. Trennen, am besten zusammen mit A1.

### A5 Plattformen gibt es nur für Bundles

`Platform` ist `node` oder `browser`. `runJs`, `httpTextRequest$`, `httpBlobRequest$` und `Blob` stehen überall zur Verfügung, `.ts`-Importe
ebenso. Für native fehlen ein Fehler bei Unverfügbarem und eine Einbindung von C-Bibliotheken. Den Sprachteil (Importe, Verzweigen über
das Ziel, Bibliotheken je Ziel) behandelt der Entwurf [backlog/ziele-und-importe.md](../backlog/ziele-und-importe.md).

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

1. A3, Schritt 1 (erledigt).
2. A1 mit A2 und A4, nur mit JS als Ziel ([zwischendarstellung.md](zwischendarstellung.md)).
   Danach über Audit-Punkt 3 entscheiden: Falten auf der Zwischendarstellung statt auf erzeugtem JS.
3. A5 und A6, dann ein erster nativer Durchstich mit einem Programm ohne Streams, Regex und Netz.
