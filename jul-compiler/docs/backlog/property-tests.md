# Property-Tests in JUL: `testProperty`

Idee, keine Entscheidung. Es geht um Tests, die JUL-Projekte selbst schreiben, nicht um die
Property-Tests der Compiler-Suite ([testnetz.md](../testnetz.md)).

## Was es wäre

Ein Test, der eine Regel für viele Werte prüft statt für ein Beispiel. Der Callback hat Parameter,
`jul test` erzeugt die Werte dafür aus den Parametertypen:

```jul
testProperty(
	§add ist kommutativ§
	(a: Integer b: Integer) => assert(§gleich§ equal(add(a b) add(b a)))
)
```

Bestanden ist der Test, wenn für keinen Wert ein `assert` oder `assume` verletzt ist und nichts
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

## Stufen

### 1. Zufällige Werte

- **Generator aus dem Typ**, Randwerte bevorzugt: 0, ±1, die Grenzen eines Bereichs, ±2^53 (Wechsel
  von `number` zu `bigint`), kurze Listen, leerer Text.
- **Läuft bei jedem `jul test` mit**, wie jeder andere Test, auch mit `--file` und `--name`.
- **Fester Seed**, damit ein Lauf wiederholbar ist. Neue Seeds nur auf Wunsch. Näheres unter
  „Herkunft des Seeds“ und „Determinismus“.
- **Verkleinern:** Gemeldet wird das kleinste gefundene Gegenbeispiel mit Seed und Werten, dazu
  die Zwischenwerte des `assert` wie heute.
- **Nicht erzeugbare Typen sind ein Fehler**, kein stilles Überspringen: `Any`, Funktionen, Streams,
  Blobs, beliebige Prädikate als Typ. Ein Test, der nichts prüft, darf nicht grün sein.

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
eine Eigenschaft: Bei beliebigen legalen Zügen bricht keine Invariante. Stufe 1 ist gut genug, wenn sie
sich so ausdrücken lässt (`playChoices` ist neu und ersetzt `runFuzzGame`):

```jul
testProperty(
	§keine Zugfolge verletzt eine Invariante§
	(gameSeed: Integer choices: List(PositiveInteger)) =>
		assert(§kein Fehler§ playChoices(deck gameSeed choices)/error.equal())
)
```

Der Parameter ist die **Liste der Entscheidungen**, nicht ein Seed für den Zufallsspieler: Jede Zahl wählt
per Modulo einen der gerade legalen Züge. Eine kürzere Liste ist damit ein kürzeres Spiel, und Verkleinern
wirkt. Ein kleinerer Seed wäre dagegen nur ein anderes Spiel. Das Muster passt überall, wo die erlaubten
Werte vom bisherigen Verlauf abhängen und kein Typ sie beschreibt.

Dafür nötig:

- **Anzahl der Fälle je Test einstellbar**, dazu eine Option für lange Läufe (etwa `--cases 5000`).
- **Länge der Listen einstellbar.** Der Fuzzer spielt bis zu 400 Schritte, mit lauter kurzen Listen käme
  er nie über die ersten Züge hinaus.
- **Listen blockweise verkleinern**, danach einzelne Einträge. Nach dem Entfernen eines Zugs können die
  folgenden Zahlen andere Züge wählen, das Ergebnis ist also kurz, aber nicht sicher das kürzeste.

In yugioh fallen damit der Zufallszustand des Agenten und die Seed-Listen weg, voraussichtlich auch der
eigene Einstieg für lange Läufe (`run-fuzz.js`, `fuzz-run.jul`), weil `jul test` `assert` und `assume`
schon prüft. Es bleiben die Schrittlogik, die Invarianten und `randomInteger` aus TypeScript, mit dem das
Spiel mischt. Bekannte Funde müssen als Zugfolge neu aufgezeichnet werden, die alten Seeds ergeben mit der
neuen Auswahl andere Spiele.

Nicht abgedeckt ist Fuzzing, das sich an der Coverage orientiert. Der Fuzzer des Compilers bleibt, wie er
ist: Er mutiert Quelltext und ist in TypeScript geschrieben.

### 2. Kleine Wertebereiche vollständig

Hat der Parametertyp nur wenige Werte (`Boolean`, eine Union aus Literalen, ein enger
Integer-Bereich, Records daraus), laufen alle statt einer Stichprobe. Für einen reinen Callback ist
das ein Beweis, ganz ohne Solver. Die Ausgabe sollte beides unterscheiden, etwa „alle 12 Fälle“ und
„500 Fälle“.

### 3. Ausblick: `jul prove`

Ein eigener Befehl, der dieselben `testProperty`-Aufrufe einem SMT-Solver (etwa Z3) gibt. Drei
mögliche Antworten:

- **bewiesen**
- **Gegenbeispiel**, vor der Meldung durch Ausführen bestätigt
- **unbekannt**, dann bleibt es beim Zufallstest

JUL bringt gute Voraussetzungen mit: unveränderliche Bindungen, inferierte Reinheit, Integer ohne
Überlauf. Stark wäre er bei nicht rekursiven Funktionen mit Integer-Logik und Fallunterscheidungen,
wo der Zufall einen einzelnen Randwert leicht verfehlt.

**Er ersetzt die Property-Tests nicht:**

- Rekursion und Listen brauchen Induktion mit Invarianten, die der Solver meist nicht selbst findet.
- `native` und TS-Importe haben kein JUL im Rumpf. Jedes Builtin bräuchte ein logisches Modell, und ob
  es zur Runtime passt, muss wieder ein Test prüfen.
- Nichtlineare Arithmetik, Regex, Text und Floats enden oft in „unbekannt“ oder im Timeout.
- Bewiesen wird das Modell, nicht das erzeugte JS. Fehler in Emitter und Runtime sieht nur ein Test,
  der den Code ausführt.
- Große Zustände wie ein Spielstand in yugioh sind für automatische Beweise praktisch zu groß.

Der Solver gehört nicht in den Checker, siehe
[predicate-types-and-filter-narrowing.md](predicate-types-and-filter-narrowing.md): Ob ein Programm
fehlerfrei ist, hinge sonst an Timeouts und Heuristiken.

## Offene Fragen

- **Vorbedingungen**, die kein Typ ausdrückt (`a` kleiner als `b`): Eine Verzweigung im Callback geht
  immer, verwirft aber still Fälle. Braucht es ein eigenes Mittel, das verworfene Fälle zählt und
  meldet, wenn kaum welche übrig bleiben?
- **Eigene Generatoren:** Eine zufällige Kartenliste ergibt kein gültiges Deck. Reicht die Liste der
  Entscheidungen (siehe „Prüfstein“), aus der der Test den Wert selbst baut, oder braucht es
  Generatoren als Argument?
- **Abhängige Parametertypen** (`(a: Integer b: GreaterInteger(a))`): Die Werte müssten der Reihe nach
  entstehen.
- **Wo Anzahl der Fälle und Listenlänge stehen:** als Argument von `testProperty` oder in der
  `jul-config.yaml`? Der Standardwert muss für kleine Funktionen passen, eine ganze Partie verträgt
  keine 500 Läufe.
- **Parameter ohne Typ:** Fehler schon im Checker?

## Was es berührt

- `core-lib.jul` (Deklaration) und `test-runtime.ts` (Generator, Verkleinern, Ausgabe). In einen
  normalen Build darf davon nichts gelangen.
- Checker: die Regeln für `test`, die heute am Namen `test` hängen, und die Prüfung, ob der
  Parametertyp erzeugbar ist.
- Emitter: die Stelle des Aufrufs, wie bei `test`.
- Language Server: Test-Erkennung und Hervorhebung.

## Wann es sich lohnt

Stufe 1 und 2 bringen den größten Teil des Nutzens. Welche Eigenschaften in einer Suite noch fehlen,
zeigt ein Mutationstest ([mutationstest.md](mutationstest.md)). Stufe 3 erst, wenn es in echten Projekten genug
Eigenschaften gibt, um zu messen, wie oft der Solver „unbekannt“ antwortet.
