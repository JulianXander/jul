# Mutationstest für JUL-Projekte: `jul mutate`

Idee, keine Entscheidung. Es geht um die Tests von JUL-Projekten. Für den Compiler selbst gibt es
`npm run mutate` schon ([testnetz.md](../testnetz.md)).

## Was es wäre

Ein Befehl, der kleine Fehler (Mutanten) in den Code eines Projekts einbaut und je Fehler die Tests
laufen lässt. Bleiben sie grün, hat kein Test den Fehler bemerkt.

Das beantwortet, was `jul test --coverage` offen lässt: Coverage zeigt, dass Code gelaufen ist, nicht,
dass ein `assert` sein Ergebnis prüft. Beim Compiler blieben in einer Stichprobe 53 von 180 Mutanten
unbemerkt, dahinter steckten zwei Bugs ([entscheidungen.md](../entscheidungen.md), „Mutationstest als
eigenes Skript, ohne Gate“).

## Welche Mutationen

- Literale und Grenzen ändern (`1` zu `2`, `GreaterInteger(0)` zu `GreaterInteger(1)`)
- verwandte Builtins tauschen (`add`/`subtract`, `and`/`or`, `findFirst`/`findLast`)
- eine Bedingung umdrehen
- einen Zweig entfernen

Mutiert wird nur Projektcode, nicht `*.test.jul`.

## Was für JUL spricht

- **Der Checker sortiert vor.** Ein Mutant mit einem neuen Typfehler gilt als bemerkt, ohne Testlauf.
- **Coverage grenzt ein.** Was kein Test ausführt, muss nicht mutiert werden, es steht schon im
  Coverage-Bericht. Dafür reichen die vorhandenen Zähler.
- **Wenige Konstrukte**, also auch wenige Arten von Mutationen.

## Was schwierig ist

- **Laufzeit:** Jeder Mutant braucht Check, Build und Testlauf. In einem Projekt wie yugioh geht das nur
  mit Stichprobe oder für geänderte Zeilen. Nur die Tests zu starten, die die Stelle erreichen, bräuchte
  Coverage-Zähler je Test.
- **Endlosrekursion:** Ein Mutant kann hängen. Es braucht eigene Prozesse mit Timeout, ein Timeout gilt
  als bemerkt.
- **Mutanten ohne Wirkung:** Manche ändern kein Verhalten. Das entscheidet nur ein Blick in den Code.

## Form

- **Eigener Befehl**, läuft nicht bei `jul test` mit, dafür ist er zu langsam.
- **Bericht, kein Gate und keine Zielquote**, wegen der Mutanten ohne Wirkung.
- Optionen wie im Compiler-Skript: `--changed`, `--count`, `--at`, `--seed`. Gleicher Seed und gleicher
  Code ergeben dieselben Mutanten.
- Die Quellen selbst werden nie verändert.

## Probe an yugioh (30.12.2026)

Wegwerf-Skript auf dem Syntaxbaum, Mutanten nur in Funktionen, die ein Test ausführt. Je Mutant erst
`jul check`, dann alle Tests (943). Zwei Stichproben: 102 Mutanten über das ganze Projekt (17 je Art), dazu
74 in `deck-logic.jul`, nur gegen dessen Testdatei.

| Art | Checker | Test oder Timeout | überlebt |
| --- | --- | --- | --- |
| Zweig entfernen | 9 | 6 | 2 |
| Bedingung umdrehen | 0 | 16 | 1 |
| `true`/`false` tauschen | 0 | 13 | 4 |
| Zahl um 1 erhöhen | 1 | 10 | 6 |
| Builtin tauschen | 0 | 10 | 7 |
| Grenze (`a > b` zu `a + 1 > b`) | 1 | 7 | 9 |
| **Summe** | **11** | **62** | **29** |

Die 29 Überlebenden. Die Testlücken sind mit einem Test belegt, den nur der Mutant rot macht, der Rest ist nach dem
Quelltext eingeordnet:

- **7 Testlücken** in den Spielregeln, z.B. der Grenzwert bei „höchstens Level 1“ (getestet war nur Level 4) oder
  ein Kampfschutz, wenn davor eine Zone leer ist.
- **10 in der KI**: Sie ändern meist die Spielstärke, nicht die Regeln.
- **8 ohne Wirkung**, vor allem Grenzen: Der Gleichstand ist schon vorher behandelt, der Schaden ist dann 0, oder
  keine Karte hat den Wert, der den Unterschied macht.
- **4 unklar**, das verlangt Wissen über das Spiel.

In `deck-logic.jul` überlebten 8 von 74, davon 7 ohne Wirkung und eine Lücke (Side Deck mit genau 15 Karten).

Was daraus folgt:

- **Es lohnt sich.** Der wertvollste Fund war kein fehlender Test, sondern ein zu lockerer: Szenarien, die einen
  Fehler erwarten, nahmen jeden Fehler an. Ohne die Prüfung der LP-Kosten war die Aktivierung erlaubt und brach
  erst an einer verletzten Invariante ab, der Test blieb grün. So prüften 285 Szenarien, alle aus dem richtigen
  Grund grün, jetzt verlangen sie die Ablehnung des Inputs. Coverage zeigt so etwas nicht.
- **Der Checker sortiert weniger vor als gedacht:** 11 von 102, fast nur entfernte Zweige.
- **Grenzen überleben am häufigsten**, in den Regeln waren 5 von 6 ohne Wirkung. „Bedingung umdrehen“
  ist zu grob und findet kaum etwas.
- **Ordner ausschließen:** Ein Drittel der Überlebenden steckt in der KI und übertönt den Rest.
- **Laufzeit:** 102 Mutanten in 337 s mit 9 Prozessen, während die zweite Stichprobe mit 4 Prozessen lief. Ein
  Testlauf dauerte dabei 21 s statt allein 9 s, mehr Prozesse helfen also nur begrenzt. Am meisten spart es, nur
  die Tests zu starten, die die Stelle erreichen.
- **Kein Ersatz für Property-Tests:** Er findet keine Prüfung, die im Code fehlt, und keine falschen Daten.

## Offene Fragen

- **Alle Mutanten in einem Build**, zur Laufzeit umgeschaltet, spart Check und Build je Mutant. Der
  Emitter lässt aber Prüfungen weg, die der statische Typ ausschließt, und faltet Konstanten. Ein Mutant
  kann beides ändern. Geht das trotzdem?
- **`assert` im Projektcode:** Zählt es als Test, wenn es einen Mutanten bemerkt? `jul test` prüft es mit, in
  der Probe zählte es.
- **Darstellung:** nur im Terminal oder auch im Editor, wie die Coverage?

## Reihenfolge

Nach `testProperty` ([Entscheidung](../entscheidungen.md#property-tests-mit-testproperty-30122026)): Das findet selbst Fehler, der
Mutationstest zeigt nur, wo Tests fehlen. Danach ergänzen sie sich, ein überlebender Mutant ist oft der
Hinweis auf eine fehlende Eigenschaft.
