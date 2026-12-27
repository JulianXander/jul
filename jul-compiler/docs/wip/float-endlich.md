# Plan: Float ist immer endlich

Stand 2026-12-27: geplant, noch nichts umgesetzt.

## Ziel

Ein Wert vom Typ `Float` ist eine endliche 64-Bit-Zahl, nie `NaN` oder `±Infinity`. Geprüft wird nur dort, wo ein
solcher Wert entstehen kann. Alles, was Floats nur liest (Vergleiche, `maxFloat`, `floatToInteger`), verlässt sich
darauf. Ob eine Rechnung überlaufen kann, entscheidet der Bereich der Operanden zur Compilezeit: Nur dann steht `Error`
im Rückgabetyp, und nur dann prüft die Laufzeit.

Die Typregeln setzen das heute schon voraus (`Not(GreaterFloat(y))` ist über Floats dasselbe wie `Or(y LessFloat(y))`),
die Laufzeit hält es nicht ein.

## Die Lücken

| Quelle | Problem | Lösung |
|---|---|---|
| `divideFloat` | `1e308 / 1e-10` ist `Infinity`, der Typ sagt `Float` | `Or(Float Error)`, wenn der Bereich es nicht ausschließt |
| `parseFloat` | `§1e999§` und `§Infinity§` gehen durch, geprüft wird nur `NaN` | `Number.isFinite`, der Typ ist schon `Or(Float Error)` |
| `rationalToFloat` | `10^400` wird `Infinity`, ein Bruch aus zwei solchen Zahlen `NaN` | siehe „Umwandlung aus Rational“ |
| Float-Literal | eine sehr lange Ziffernfolge wird `Infinity` | Fehler im Parser |
| `_isOfType` | `float` und `bound` der Familie `float` nehmen `NaN` bzw. `±Infinity` an | `Number.isFinite` |
| Import aus TS/JS | `number` kommt ungeprüft als `Float` an | Vertrag statt Prüfung, siehe „Die TS-Grenze“ |

`addFloat`, `subtractFloat` und `multiplyFloat` prüfen schon. Es reicht, das Endergebnis zu prüfen: Aus einem
nicht endlichen Zwischenergebnis wird bei `+`, `−` und `×` mit endlichen Zahlen nie wieder eine endliche Zahl.

## Bereiche

`Float` ist selbst ein Bereich: `[−MAX, MAX]` mit `MAX = Number.MAX_VALUE`. Der Checker rechnet mit den Bereichsenden.
Bleiben sie endlich, kann die Rechnung nicht überlaufen, und der Rückgabetyp ist `Float` ohne `Error`.

- **Gerechnet wird mit normaler Float-Arithmetik.** Die Rundung ist monoton, das gerundete Ergebnis liegt also zwischen
  den gerundeten Enden. Aufrunden nach außen ist nicht nötig.
- **Alle Enden sind inklusive.** Floats sind diskret, `GreaterFloat(y)` beginnt beim nächstgrößeren Float. Ein
  `inclusive`-Flag entfällt, und `GreaterFloat(0f)` beginnt bei `5e-324`.
- **Produkt und Quotient:** kleinster und größter Wert über die vier Kombinationen der Enden. Ein Divisor-Bereich, der
  über die Null geht, wird in den negativen und den positiven Teil zerlegt, die bei `∓5e-324` enden (0 ist durch
  `NonZeroFloat` ausgeschlossen).
- **Mehr als zwei Argumente** werden von links nach rechts gerechnet, wie zur Laufzeit. Bei einem Spread unbekannter
  Länge bleibt `Or(Float Error)`.
- **Integer-Argumente**, die an `Float` passen, liegen im sicheren Bereich und haben damit einen Float-Bereich.

| Aufruf, `x` und `y` vom Typ `Float` | Rückgabetyp |
|---|---|
| `addFloat(x 1f)` | `Float` (`MAX + 1` rundet auf `MAX`) |
| `multiplyFloat(x 0.5f)` | `Float` |
| `divideFloat(x 2f)` | `Float` |
| `subtractFloat(a b)` mit `a` und `b` ab 0 | `Float` |
| `addFloat(x y)`, `multiplyFloat(x 2f)` | `Or(Float Error)` |
| `divideFloat(x y)` mit `y: NonZeroFloat` oder `GreaterFloat(0f)` | `Or(Float Error)` |

Der Ergebnistyp ist `Float` ohne engere Grenzen, siehe „Nicht Teil dieses Plans“.

## Umwandlung aus Rational

`rationalToFloat` liefert `Float`, wenn der Betrag laut Typ begrenzt ist: ein Literal oder ein Integer mit beiden
Grenzen, deren Umwandlung endlich ist. Sonst `Or(Float Error)`.

Ein Bruch mit sehr großem Zähler und Nenner kann einen kleinen Wert haben (`(10^400 + 1) / 10^400` ist rund 1). Heute
entsteht `Infinity / Infinity`, also `NaN`. Die Umwandlung muss dafür zuerst skalieren, ein `Error` wäre hier falsch.
Der schnelle Weg bleibt für Zähler und Nenner, die einzeln endlich sind.

## Die TS-Grenze

Es gilt dieselbe Regel wie für das leere Array: Der Compiler übersetzt den Typ wörtlich und prüft den Wert nicht. `T[]`
wird `List(T)` ohne Empty, eine TS-Funktion, die leer liefern kann, gibt `undefined` zurück und annotiert das mit
`| undefined`. Ebenso wird `number` zu `Float`: Eine TS-Funktion, die `NaN` oder `±Infinity` liefern kann, gibt
stattdessen `undefined` zurück und annotiert `number | undefined`, in JUL also `Or([] Float)`.

Das kostet zur Laufzeit nichts und ändert am Compiler nichts. Der Preis: Ein Verstoß fällt nicht auf, ein `NaN` läuft
als `Float` weiter. Das Ziel oben gilt damit unter der Annahme, dass TS-Signaturen stimmen, wie bei jedem anderen
TS-Typ. Eine Prüfung zum Debuggen wäre ein Fall für den Debug-Modus aus der `TODO`, dann für alle Typen.

## Schritte

Je Schritt erst der rote Test, dann die Änderung. 1 bis 5 kommen **zusammen** heraus: Schritt 4 ohne 1 bis 3
machte auch `divideFloat(x 2f)` zu `Or(Float Error)`.

1. **`LessFloat`** in `core-lib.jul` und `runtime.ts`, gefaltet wie `GreaterFloat`.
2. **Bereichssicht `getFloatRange`** in `type-algebra.ts` neben `getIntegerRange`, mit den Enden als `number`. Sie liest
   `Float`, Float- und Integer-Literale, Grenzen, `Not`, `And` und `Or`. Wie bei Integer liest sonst niemand die Felder
   von `bound`. Für die Überlauffrage genügt die Hülle: Ein Typ mit Lücken (`Or(1f 3f)`) wird zu `[1, 3]`. Für die
   Zuweisbarkeit gilt das nicht, dort bleiben Lücken unlesbar.
   Tests: `And(GreaterFloat(0f) LessFloat(1f))` passt an `GreaterFloat(-1f)`, `LessFloat(1f)` und `GreaterFloat(0f)`
   überlappen, `GreaterFloat(0f)` und `GreaterInteger(0)` sind disjunkt.
3. **Rückgabetyp aus dem Bereich** für die vier Rechenfunktionen und `rationalToFloat`. Wie bei `Add` und `Subtract`
   muss die Rechnung mit offenen Operanden (`TypeOf(x)` im Rumpf) aufgeschoben werden können. Vorschlag: **ein** Knoten
   mit der Operation als String-Union statt fünf Knoten, die jeder Switch der Typ-Algebra kennen müsste.
   Tests: jede Zeile der Tabelle oben, dazu `1f / GreaterFloat(0f)`, drei Argumente und ein Spread. Dazu die Eigenschaften
   zu Bereichen, siehe „Property-Tests“.
4. **Quellen dicht machen** wie in der Tabelle der Lücken. Jede Funktion an beiden Stellen ändern, `runtime.ts` und die
   JS-Fassung in `core-lib.jul`. Dabei prüfen, dass das Constant Folding einen Überlauf als `Error` faltet.
   Dazu die Eigenschaften der Runtime, siehe „Property-Tests“.
5. **Emitter:** Zwei Operanden werden direkt ausgegeben (`a + b`), wenn der Rückgabetyp kein `Error` enthält, sonst über
   einen Helfer mit zwei Parametern. Die variadische Fassung bleibt für Spread und Funktionswerte.
6. **Nachziehen:** Handbuch (Abschnitt Float: Rückgabetypen, `LessFloat`), Fehlercode für das zu große Literal in
   `error-codes.md`, yugioh (`src/ai/engine-bench.jul` nutzt `subtractFloat` mit `assume`), `jul-examples`.

Vor Schritt 1 und nach Schritt 5 `npm run bench` und `npm run bench-runtime` mit `--save`, dazu
`npm run check-runtime-purity`. Am Ende kommen Entscheidungen und Verworfenes nach
[entscheidungen.md](../entscheidungen.md), Offenes in die `TODO`, und dieses Dokument wird gelöscht.

## Property-Tests

Beispiele treffen die Ränder nur dort, wo jemand an sie gedacht hat. Die Regeln dieses Plans gelten für alle Floats und
werden deshalb zusätzlich über zufällige Werte geprüft, mit `createRandomValues` und `expectForRandomValues` aus
`runtime.test.ts` (fester Seed, 500 Runden, ein `it` je Eigenschaft).

**Generator:** `float()` mischt Randwerte (`0`, `-0`, `±1`, `±5e-324`, `±MAX`, die sichere Integer-Grenze) mit Werten,
deren Exponent gleichmäßig über den ganzen Bereich verteilt ist. Gleichverteilte Werte aus `[0, 1)` liefen nie über.

**Runtime** (`runtime.test.ts`, mit Schritt 4):

- Jede der vier Rechenfunktionen liefert genau dann `Error`, wenn das Ergebnis der JS-Rechnung nicht endlich ist, sonst
  genau dieses Ergebnis. Bei `divideFloat` ist der Divisor nicht 0.
- `rationalToFloat` liefert für beliebige Brüche, auch mit Zähler und Nenner um `10^400`, einen endlichen Float oder
  `Error`, nie `NaN`.
- Ein Float, exakt als Bruch geschrieben, ergibt über `rationalToFloat` wieder denselben Float (außer `-0`).
- `parseFloat(String(x))` ist `x`.

**Bereiche** (Tests des Checkers, mit Schritt 2 und 3): Zufällige Enden ergeben einen Typ (`Float`, Literal, eine Grenze,
`And` aus zwei Grenzen).

- **Hülle:** Jeder Wert, der den Typ erfüllt, liegt in `getFloatRange`.
- **Kein vergessener `Error`:** Enthält der Rückgabetyp für zwei Operandentypen kein `Error`, läuft die Rechnung mit
  keinem Wertepaar aus diesen Typen über. Gezogen werden immer auch die Enden. Das ist die wichtigste Eigenschaft: Auf
  ihr beruht, dass der Emitter `a + b` ohne Prüfung ausgibt.
- **Kein überflüssiger `Error`:** Enthält er `Error`, läuft mindestens eine Kombination der Enden über. Das gilt für zwei
  Operanden ohne Lücken im Typ, weil die Enden inklusive sind. Bei einem Divisor über die Null hinweg zählen `±5e-324`
  als Enden.

Die Tests zu Bereichen rufen die Typfunktionen direkt auf, ohne je Runde Code zu parsen, damit die Suite schnell bleibt.
Generator und Helfer brauchen dann zwei Testdateien und ziehen nach `src/test-util.ts` um, soweit sie nicht an der
Runtime hängen.

## Messung

Mikrobenchmark (Node 24, je Variante ein eigener Prozess, bestes von 15, zwei Läufe), Funktion inline, der Aufrufer
verzweigt auf `Error`:

| Variante | ns je Aufruf |
|---|---|
| Division ohne Prüfung | 0,86 / 1,01 |
| Division mit `Number.isFinite` | 0,88 / 1,04 |
| Addition mit zwei Parametern und Prüfung | 0,50 / 0,50 |
| Addition mit `...args`, `reduce` und Prüfung (heute) | 2,02 / 2,01 |

Die Prüfung ist nicht messbar, teuer ist die variadische Form. Der Gewinn der Bereiche liegt deshalb weniger in der
Laufzeit als darin, dass man keinen `Error` behandeln muss, der nie eintritt.

## Verworfen

- **`NaN` und `±Infinity` gehören zu `Float`** (wie in den meisten Sprachen): ohne Kosten, aber mit `NaN` ist die
  Verengung über `greaterFloat` falsch, und `floatToInteger` müsste scheitern können.
- **Auf `±MAX` begrenzen:** Der Rückgabetyp bliebe überall `Float`, das Ergebnis wäre aber still falsch.
- **Nur zur Laufzeit prüfen, ohne Bereiche:** Jede Division bekäme einen `Error`, auch die durch `2f`.
- **Sonderregel „Divisor mindestens 1“:** folgt aus der Bereichsrechnung.
- **`number` an der TS-Grenze prüfen** (Laufzeitfehler, dazu ein ungeprüfter Typ wie `CanonicalInteger`): Die Kosten
  wachsen mit der Größe von Listen und Records, und `number` wäre der einzige TS-Typ, dessen Inhalt geprüft wird. Bei
  `bigint` ist die Arbeit an der Grenze eine Umwandlung der Darstellung, keine Prüfung.
- **`number` immer als `Or(Float Error)` übersetzen:** Jeder Aufruf müsste einen Fall behandeln, den fast keine
  Funktion hat.

## Nicht Teil dieses Plans

- **Bereiche im Ergebnistyp weitertragen** (`addFloat` zweier Werte aus `[0, 1]` ergibt `[0, 2]`): macht die angezeigten
  Typen länger, erst wenn echter Code es braucht. Bis dahin wirkt ein Bereich nur für eine Rechnung.
- **Summen über Listen und Rekursion:** Die Zahl der Schritte ist unbekannt, es bleibt beim `Error`.
