# Property-Tests in JUL: `testProperty`

Plan, entschieden am 29.12.2026. Es geht um Tests, die JUL-Projekte selbst schreiben, nicht um die
Property-Tests der Compiler-Suite ([testnetz.md](../testnetz.md)).

**Stand (29.12.2026):** Schritte 1 bis 8 fertig, `testProperty` läuft in `jul test` und im Browser-Bündel. Offen ist 9.

## Was es wäre

Ein Test, der eine Regel für viele Werte prüft statt für ein Beispiel. Der Callback hat Parameter,
`jul test` erzeugt die Werte dafür aus den Parametertypen:

```jul
testProperty(
	§add ist kommutativ§
	(a: Integer b: Integer) => assert(§gleich§ equal(add(a b) add(b a)))
)
```

Bestanden ist der Test, wenn für keinen Wert ein `assert` verletzt ist und nichts
wirft, also dieselbe Regel wie bei `test`. Sonst gelten auch dessen Einschränkungen: nur in
`*.test.jul`, nur auf oberster Ebene, der Name ist ein Literal und in der Datei eindeutig.

## Warum es passt

- **Der Parametertyp beschreibt den Generator schon.** `GreaterInteger(0)`, `Or(§a§ §b§)` und
  geschlossene Records sagen genau, welche Werte erlaubt sind. Andere Sprachen brauchen dafür
  eigene Generatoren neben den Typen.
- **Die Typen sind zur Laufzeit da.** `_createFunction` hält die Parameterliste fest, sobald ein
  Parameter einen Typ hat.
- **Der Bedarf ist belegt.** yugioh hat sich mit `fuzz.jul` einen eigenen Zufallstest mit Seeds
  gebaut, der echte Fehler gefunden hat.

## Name

`testProperty`, nicht `property`: Funktionen sind Verben, und der Stamm `test` ist für das
Registrieren eines Tests schon vergeben ([naming.md](../naming.md)). `property` allein ließe sich
auch als Feld eines Dictionarys lesen.

`test` soll nicht selbst umschalten, wenn der Callback Parameter hat: Ein versehentlich
geschriebener Parameter machte aus einem Beispieltest still einen Zufallstest.

## Entwurf

### Zufällige Werte

- **Generator aus dem Typ**, Randwerte bevorzugt: 0, ±1, die Grenzen eines Bereichs, ±2^53 (Wechsel
  von `number` zu `bigint`), kurze Listen, leerer Text.
- **Läuft bei jedem `jul test` mit**, wie jeder andere Test, auch mit `--file` und `--name`.
- **Fester Seed**, damit ein Lauf wiederholbar ist. Neue Seeds nur auf Wunsch. Näheres unter
  „Herkunft des Seeds“ und „Determinismus“.
- **Verkleinern:** Gemeldet wird das kleinste gefundene Gegenbeispiel mit Seed und Werten, dazu
  die Zwischenwerte des `assert` wie heute.
- **Nicht erzeugbare Typen sind ein Fehler**, kein stilles Überspringen, siehe „Festlegungen“. Ein Test,
  der nichts prüft, darf nicht grün sein.

#### Herkunft des Seeds

- **Normalfall:** eine feste Zahl als Konstante in der Test-Runtime. Im Testcode steht sie nicht.
- **`jul test --seed 123`:** selbst vorgegeben, etwa um einen Fund nachzustellen.
- **`jul test --seed random`:** `jul test` würfelt einmal beim Start einen Seed und gibt ihn aus. Nur
  dieser Wert ist echt zufällig, alles danach folgt daraus.

Bei einem Fehlschlag steht der Seed in der Meldung, `--seed` mit dieser Zahl liefert denselben Fall.

Der Preis des festen Werts: Ein normaler Lauf prüft immer dieselben Fälle und findet ohne Codeänderung
nichts Neues. Dafür ist `--seed random` da, etwa nach einem Umbau.

#### Determinismus

Gleicher Seed, gleicher Parametertyp und gleiche Compiler-Version ergeben dieselben Werte in derselben
Reihenfolge. Dafür braucht es:

- **Einen eigenen Zufallsgenerator mit Seed** in der Test-Runtime. `Math.random` nimmt keinen Seed an.
- **Eine eigene Folge je Test**, der Startwert ist ein Hash aus Seed, Datei (relativ zum Projekt)
  und Testname. Bei einer gemeinsamen Folge bekäme ein Test andere Werte, sobald davor einer dazukommt oder
  `--name` filtert, und ein Fund wäre einzeln nicht nachstellbar.
- **Verkleinern mit begrenzter Schrittzahl**, nicht mit Zeitlimit. Sonst hinge das gemeldete
  Gegenbeispiel von der Geschwindigkeit des Rechners ab.

Grenzen:

- Wird ein Test umbenannt oder seine Datei verschoben, bekommt er andere Werte.
- Der Code unter Test kann selbst nicht deterministisch sein (Uhrzeit, TS-Import). Dann liefert
  derselbe Seed eventuell verschiedene Ergebnisse.
- Ändert sich der Parametertyp oder der Generator, ergibt ein alter Seed andere Werte. Ein gefundenes
  Gegenbeispiel kommt deshalb zusätzlich als gewöhnlicher `test` in die Datei.

#### Prüfstein: der Fuzzer in yugioh

`fuzz.jul` lässt Zufallsspieler legale Züge machen und prüft nach jedem Schritt die Invarianten. Das ist
eine Eigenschaft: Bei beliebigen legalen Zügen bricht keine Invariante. Der Entwurf ist gut genug, wenn sie
sich so ausdrücken lässt (`playChoices` ist neu und ersetzt `runFuzzGame`):

```jul
testProperty(
	§keine Zugfolge verletzt eine Invariante§
	(gameSeed: Integer choices: List(PositiveInteger)) =>
		assert(§kein Fehler§ playChoices(deck gameSeed choices)/error.equal())
)
```

Der Parameter ist die **Liste der Entscheidungen**, nicht ein Seed für den Zufallsspieler: Jede Zahl wählt
per Modulo einen der gerade legalen Züge. So hat Verkleinern etwas zum Angreifen, ein kleinerer Seed wäre
nur ein anderes Spiel. Das Muster passt überall, wo die erlaubten Werte vom bisherigen Verlauf abhängen und
kein Typ sie beschreibt.

Eine Probe mit handgeschriebenem Generator (29.12.2026, Kopie von yugioh mit `playChoices` und
`checkAssertions`, zwei Decks, zwei absichtlich eingebaute Fehler, meist 200 Fälle je Messung) ergab:

- **Dauer:** rund 10 ms je Fall mit 400 Entscheidungen, 200 Fälle also rund 2 s.
- **Listenlänge entscheidet.** Funde in 200 Fällen beim häufigeren Fehler: immer 400 Einträge 138 und 37
  (je Deck), gleichverteilt bis 400 101 und 17, kurze Listen (im Mittel 10) 4 und 0.
- **Seltene Fehler brauchen viele Fälle.** Der zweite Fehler kam in 200 Fällen auf einem Deck 3-mal vor,
  zuerst in Fall 81, auf dem anderen nie. 20 Fälle wären zu wenig.
- **Randwerte stören nicht.** Ob 0, 10, 30 oder 60 % der Entscheidungen Randwerte waren, änderte die Zahl
  der Funde nicht erkennbar. Entscheidungen brauchen keine eigene Verteilung.
- **Verkleinern kürzt die Liste nur mäßig** (366 auf 28, aber auch 342 auf 136 und 393 auf 381): Fällt ein
  Zug weg, bedeuten alle folgenden Zahlen etwas anderes. Die Auswahl nach Anteil statt Modulo half nicht.
  Dafür werden fast alle Einträge zum kleinsten Wert: Beim häufigeren Fehler blieben meist 3 bis 17
  abweichende Entscheidungen, beim seltenen 31 bis 57.
- **Schrittgrenze:** 1000 Versuche dauern 0,1 bis 8 s je Fund. 4000 brachten wenig mehr.

Dafür nötig:

- **Anzahl der Fälle und Länge der Listen je Test einstellbar**, dazu eine Option für lange Läufe (etwa
  `--cases 5000`). Eine gesetzte Länge wird auch ausgeschöpft, nicht nur selten erreicht.
- **Verkleinern in zwei Schritten:** Listen blockweise und dann einzeln kürzen, danach jeden Eintrag auf den
  kleinsten Wert setzen.
- **Die Meldung kürzt gleiche Einträge ab**, sonst gehen die wenigen abweichenden in einer langen Liste unter.

In yugioh fallen damit der Zufallszustand des Agenten und die Seed-Listen weg, voraussichtlich auch der
eigene Einstieg für lange Läufe (`run-fuzz.js`, `fuzz-run.jul`), weil `jul test` `assert`
schon prüft. Es bleiben die Schrittlogik, die Invarianten und `randomInteger` aus TypeScript, mit dem das
Spiel mischt. Bekannte Funde müssen als Zugfolge neu aufgezeichnet werden, die alten Seeds ergeben mit der
neuen Auswahl andere Spiele.

Nicht abgedeckt ist Fuzzing, das sich an der Coverage orientiert. Der Fuzzer des Compilers bleibt, wie er
ist: Er mutiert Quelltext und ist in TypeScript geschrieben.

### Kleine Wertebereiche vollständig

Hat der Parametertyp nur wenige Werte (`Boolean`, eine Union aus Literalen, ein enger
Integer-Bereich, Records daraus), laufen alle statt einer Stichprobe. Für einen reinen Callback ist
das ein Beweis, ganz ohne Solver. Die Ausgabe sollte beides unterscheiden, etwa „alle 12 Fälle“ und
„500 Fälle“.

## Festlegungen

- **Einstellungen als optionales drittes Argument**, etwa `[cases = 200 maxListLength = 400]`. Weggelassen
  gilt der Standard: 100 Fälle, Listen bis 20 Einträge. Nicht in der `jul-config.yaml`: Die Werte sind je Test verschieden.
- **Erzeugt werden** Zahlen, `Boolean`, `Text`, `Date`, `Error`, Literale, `Or`, Listen, Tupel, Records
  und Dictionarys.
- **`And` und `Not`** durch Erzeugen und Verwerfen unpassender Werte. Bleiben zu wenige übrig, ist das ein
  Fehler. Zahlenbereiche werden vorher geschnitten. Mindestens ein Teil muss erzeugbar sein, die übrigen
  prüfen nur, `Not` allein ist deshalb ein Fehler.
- **Prädikate** werden aus dem Typ ihres Parameters erzeugt und gefiltert: `(a: isSmall)` mit
  `isSmall = (x: Integer) => …` bekommt ganze Zahlen, für die `isSmall` gilt. Zuerst sollten sie allein ein
  Fehler sein. Das ging nicht, weil der Checker `And(Integer isSmall)` zu `isSmall` vereinfacht und beide
  Schreibweisen damit nicht unterscheidet. Ein Prädikat ohne Parametertyp ist ein Fehler.
- **Rekursive Typen** mit begrenzter Tiefe. Ein Typ ohne endlichen Wert ist ein Fehler.
- **Ein Fehler sind** `Any`, Funktionen, Streams, Blobs, `Regex`, `Type`, Prädikate ohne Parametertyp, vorerst
  auch Parametertypen, die einen anderen Parameter nennen (`(a: Integer b: GreaterInteger(a))`).
- **Ein Parameter ohne Typ** ist schon im Checker ein Fehler.
- **Vorbedingungen**, die kein Typ ausdrückt, prüft in der ersten Fassung eine Verzweigung im Callback. Sie
  verwirft Fälle still, das gehört in die öffentliche Doku.
- **Keine eigenen Generatoren als Argument.** Werte, die kein Typ beschreibt, baut der Test aus einer Liste
  von Entscheidungen.
- **Der Checker prüft den Callback mit einer eigenen Regel.** Die core-lib kann „Funktion mit beliebigen
  Parametern“ nicht ausdrücken: Wegen der Kontravarianz müsste der Parametertyp leer sein. Mit
  `(...args: Any) :> []` oder `(...args: Not(Any)) :> []` meldet jeder Callback mit Parametern JUL5010. Mit
  einzelnen Parametern vom Typ `Not(Any)` passen Callbacks bis zu dieser Anzahl, ein falscher Rückgabetyp
  wie bei `(a: Integer) => a` fällt dann aber nicht auf. Die Regel prüft Rückgabetyp und Erzeugbarkeit der
  Parametertypen zusammen.

## Schritte

Jeder Schritt beginnt mit den Tests und lässt Suite und `typecheck` grün.

1. **Generator und Verkleinern**, fertig: `_createValueGenerator` und `_shrinkValue` in
   `test-runtime.ts`, noch ohne Anbindung. Kein eigenes Modul, weil Bundler und Tree-Shaking genau zwei
   Laufzeitdateien kennen und dort nur den Import von `runtime.js` zulassen.
   - Die Parameter eines Tests werden als Tupel erzeugt und verkleinert.
   - Ein nicht erzeugbarer Typ liefert einen `Error`, der den Teil nennt. Findet sich für ein `And` in 1000
     Versuchen kein Wert, wirft der Generator. `_runTests` muss beides als Fehlschlag melden.
   - Ein Viertel der Listen hat die Höchstlänge. Listen in Listen sind kürzer (Wurzel der Höchstlänge).
2. **Deklaration und Checker**, fertig: `testProperty` in `core-lib.jul` mit den Einstellungen `cases` und
   `maxListLength`. Die Regeln JUL2700 bis JUL2704 gelten für beide Namen, und beide teilen sich einen
   Namensraum, weil `--name` und der Test Explorer nur den Namen kennen.
   - `callback` ist als `Any` deklariert, geprüft wird er im Checker: JUL2705 (keine passende Funktion),
     JUL2706 (kein Parameter), JUL2707 (Parameter ohne Typ oder nicht erzeugbar).
   - Ob ein Typ erzeugbar ist, entscheidet `checker/generatable-type.ts`. Ein Property-Test vergleicht das mit
     dem Generator.
3. **Emitter**, fertig: ein eigener Knoten `registerProperty` in der Zwischendarstellung. Die Stelle des Aufrufs steht
   als viertes Argument hinter den optionalen Einstellungen. Mit Typ am Parameter bleibt die Parameterliste zur
   Laufzeit erhalten (`needsRuntimeParameters`), dort holt sich der Generator die Typen. Native
   Programme lehnen `testProperty` ab wie `test`.
4. **Ausführen**, fertig, in `test-runtime.ts`: Startwert je Test aus Seed, Datei und Name, beim ersten Bruch wird
   verkleinert, höchstens 1000 Versuche.
   - Ein Kandidat zählt nur, wenn er am selben Fehler scheitert: am selben `assert`, bei einer Exception an
     derselben Art und Stelle. Bei `RangeError` zählt die Stelle nicht, eine endlose Rekursion bricht irgendwo ab.
   - Beim Verkleinern sind Stacktraces auf 10 Zeilen begrenzt, das einfachste Beispiel läuft danach noch einmal mit
     vollem Stacktrace. Scheitert es dabei nicht, stehen die ersten Werte in der Meldung, ohne „simplified“.
   - Die Meldung endet mit `case 3 of 100, seed 1, simplified:` und den Werten je Parameter. Ab vier gleichen
     Einträgen hintereinander steht `(17× 0)`.
   - Gemessen: 200 Fälle mit Listen bis 400 Einträgen samt Verkleinern 35 ms, die übrigen Proben 2 bis 30 ms.
5. **Kleine Wertebereiche vollständig**, fertig, sobald es höchstens so viele Werte wie Fälle gibt.
   - Gezählt werden alle Kombinationen der Parameter. `--cases` hebt die Grenze mit an.
   - Bei `And` mit `Not` oder einem Prädikat werden bis zu 1000 Kandidaten durchgesehen, es zählen nur die passenden.
   - Listen und Dictionarys bleiben Stichproben: Ihre Höchstlänge ist eine Einstellung und steht nicht im Typ, „alle“ wäre
     falsch.
   - Ausgabe: `✓ name - all 12 cases` oder `✓ name - 100 cases`, im `--report` das Feld `cases`. Ein Fund heißt dort
     `case 3 of all 12`, ohne Seed.
6. **CLI**, fertig: `--seed <Zahl|random>` und `--cases <Zahl>` für `jul test`.
   - Ist `--seed` angegeben, steht der Seed am Anfang des Laufs und im `--report` im Ereignis `finished`, bei
     `random` der gewürfelte.
   - `--cases` geht vor die Einstellung `cases` des Tests. Die ersten Fälle bleiben dieselben, ein Fund ist also
     auch ohne die Option nachstellbar, wenn seine Nummer klein genug ist.
7. **Language Server und Extension**, fertig: Test-Erkennung für den Test Explorer, Hervorhebung wie `test`
   (Semantic Tokens und Grammatik). Im Test Explorer von VSCode selbst noch nicht ausprobiert.
8. **Prüfstein yugioh:** Der Fuzzer wird auf `testProperty` umgestellt (eigenes Repo). Erwartet: zwei
   eingebaute Fehler werden gefunden wie in der Probe. `run-fuzz.js` fällt weg.
   Ergebnis:
   - Mit Seed 1 und 40 Fällen je Test werden beide Fehler gefunden. Den Wechsel der Kontrolle ohne Entfernen der Karte
     melden schon die Tests mit einem Deck (Fall 1 und 4), negative LP nur der Test mit zwei beliebigen Decks (Fall 3).
   - Unveränderter Code: 4000 neue Spiele (500 je Test) in 19 s ohne Fund.
   - Die 19 früheren Funde sind als Entscheidungen festgehalten und ergeben dieselben Spiele wie vorher.
   - Verkleinern dauerte erst 23 bis 51 s je Fund: Jede Meldung schrieb die ganze Spielhistorie als Text aus und kürzte
     sie dann auf 200 Zeichen. `valueToString` hört jetzt an der Grenze auf, ein ganzer Lauf mit Funden dauert 9 bis 14 s.
   - Anders als `run-fuzz.js` meldet ein Lauf je Test nur den ersten Fund.
9. **Doku und Beispiel:** Handbook (auch `--seed` und `--cases`) und Fehlercodes auf der Homepage, README, ein Projekt in `jul-examples`, Eintrag
   in `testnetz.md`. Danach Entscheidungen nach `entscheidungen.md`, Offenes in die TODO, dieser Plan wird
   gelöscht.

Die Schritte 1 bis 4 ergeben die erste nutzbare Fassung, 5 bis 7 sind danach voneinander unabhängig.

## Prüfungen beim Umbau

- `check-runtime-purity` und `check-browser`: Der Generator läuft auch im Playground und darf in keinen
  normalen Build gelangen.
- Benches vor und nach Schritt 2 bis 4 mit `--save`. Ein Projekt ohne `testProperty` darf nichts merken.
- Fuzzer und Soundness mit mehreren Seeds nach Schritt 2 und 3.

## Offen

- **Playground:** Der Lauf endet dort nach 3 s. Bei einfachen Tests reicht das mit dem Standard weit (wenige ms in
  Node gemessen), im Browser selbst ist es noch nicht ausprobiert.
- **Verworfene Fälle:** ein Mittel für Vorbedingungen, das sie zählt und meldet, wenn kaum welche übrig
  bleiben. Erst wenn es in echten Tests fehlt.

Ideen, die darauf aufbauen: [mutationstest.md](../backlog/mutationstest.md) und
[jul-prove.md](../backlog/jul-prove.md).
