# Mutationstest für JUL-Projekte: `jul mutate`

Plan, entschieden am 30.12.2026 nach der Probe unten. Es geht um die Tests von JUL-Projekten. Für den Compiler
selbst gibt es `npm run mutate` schon ([testnetz.md](../testnetz.md)).

**Stand:** Schritt 1 bis 7 sind umgesetzt.

## Was es ist

Ein Befehl, der kleine Fehler (Mutanten) in den Code eines Projekts einbaut und je Fehler die Tests laufen lässt.
Bleiben sie grün, hat kein Test den Fehler bemerkt.

Das beantwortet, was `jul test --coverage` offen lässt: Coverage zeigt, dass Code gelaufen ist, nicht, dass ein
`assert` sein Ergebnis prüft. `testProperty` findet selbst Fehler, der Mutationstest zeigt, wo Tests fehlen oder zu
locker sind.

## Festlegungen

- **Eigener Befehl**, läuft nicht bei `jul test` mit, dafür ist er zu langsam.
- **Bericht, kein Gate und keine Zielquote**: Ein Teil der Mutanten ändert kein Verhalten, das entscheidet nur ein
  Blick in den Code. Exit-Code 1 nur, wenn der Lauf ohne Mutation schon scheitert oder Fehler meldet.
- **Die Quellen werden nie verändert.** Der geänderte Text liegt nur im Speicher, eine Kopie des Projekts braucht es
  nicht.
- **Bemerkt** ist ein Mutant durch einen neuen Fehler des Checkers (keine Warnung), einen roten Test, ein verletztes
  `assert` im Projektcode oder einen Timeout. Nach dem ersten roten Test ist Schluss.
- **Mutiert wird** nur Code, den ein Test ausführt, nicht `*.test.jul`. Der Rest steht im Coverage-Bericht. Nicht
  mutiert werden Typen (auch in Definitionen wie `Level = Or(1 2 3)`), Texte und Aufrufe von `assert`.
- **Gleicher Seed und gleicher Code ergeben dieselben Mutanten**, Standard ist wie bei `jul test` ein fester Seed.
- **Ausgabe nur im Terminal**: Datei und Zeile (klickbar), die Zeile, die Änderung. Der Editor kommt nicht dazu,
  solange niemand ihn vermisst.
- **Nicht alle Mutanten in einem Build** mit Umschalter zur Laufzeit: Der Emitter lässt Prüfungen weg, die der Typ
  ausschließt, ein Mutant kann aber den Typ ändern. Ein eigenes Bündel je Mutant ist schnell genug, siehe unten.

### Mutationen

| Art | Beispiel | Warum |
| --- | --- | --- |
| ganze Zahl um 1 erhöhen | `level = 4` zu `5` | findet fehlende Grenzwerte |
| Builtin tauschen | `and`/`or`, `add`/`subtract`, `exists`/`all`, `findFirst`/`findLast` | die meisten Überlebenden mit Wirkung |
| `true`/`false` tauschen | Ergebnis eines Zweigs | |
| Zweig entfernen | nur, wenn danach noch einer bleibt. Beim einzigen Zweig vor dem Rest eines Blocks fällt der ganze Wächter weg | fand die zu lockeren Szenarien |

Nicht dabei: **Bedingung umdrehen** (16 von 17 bemerkt, zu grob) und **Grenze verschieben** (`a > b` zu
`a + 1 > b`, in den Regeln waren 5 von 6 Überlebenden ohne Wirkung). Beide lassen sich nachrüsten.

### Aufruf

```
jul mutate                          Stichprobe von 100 Mutanten
jul mutate --count 300 --seed 7
jul mutate --at src/game-logic      nur dieser Ordner, diese Datei oder Zeile (datei.jul:12), wiederholbar
jul mutate --changed HEAD           nur Zeilen, die sich gegenüber dem Commit geändert haben
```

Mit `--at` auf eine Datei oder Zeile und mit `--changed` laufen alle passenden Mutanten, sonst eine Stichprobe,
gleichmäßig über die Arten verteilt. `--at` auf Ordner löst auch das Problem, dass die KI in yugioh den Rest übertönt.

## Laufzeit

Der größte Hebel ist, nur die Tests zu starten, die die Stelle erreichen. Gemessen an yugioh, 948 Tests und die 102
Mutanten der Probe (ein Prozess, ein Lauf):

| | Dauer |
| --- | --- |
| Projekt laden und prüfen, einmal | 1,8 s |
| eine Datei neu prüfen (`game-logic.jul`, die größte) | 0,3 s, dazu die Importeure |
| bündeln und laden | 0,8 s |
| alle Tests | 5,3 s |
| nur die erreichenden Tests | Median 0,7 s (16 Tests), im Mittel 1,2 s |

- **Die Auswahl kommt aus den vorhandenen Zählern der Coverage:** Nach jedem Test werden sie gelesen und auf 0
  gesetzt. Ein Test, der die Funktion ohne Mutation nicht erreicht, erreicht sie auch danach nicht, weil bis dahin alles
  gleich läuft. In der Probe lag kein roter Test außerhalb der Auswahl.
- **Code, der beim Laden läuft** (oberste Ebene, Konstanten), betraf 25 der 102 Mutanten. Dort laufen alle Tests.
- **Geschätzt 2 bis 4 s je Mutant und Prozess**, statt rund 11 s mit `jul check` und `jul test` als eigenen
  Prozessen. Das ist gerechnet, nicht gemessen.

## Aufbau

- **`src/mutation/`**: sucht die Mutanten im Syntaxbaum und liefert Stelle, Ersatz und Art. Ohne Dateisystem, der
  Syntaxbaum bleibt unverändert, geändert wird der Text.
- **`cli/test-runner.ts`** wird zerlegt in Laden, Bündeln und Ausführen, damit `jul test` und `jul mutate` denselben
  Weg nehmen.
- **Neuprüfung im Speicher:** ein `ProjectHost`, der für eine Datei den geänderten Text liefert, danach
  `recheckFile` für die Importeure. Deren Reihenfolge bestimmt heute `stale-files.ts` im Language Server, das zieht in den
  Compiler.
- **Arbeitsprozesse:** Ein Mutant kann endlos laufen, und Node gibt geladene Module nie frei. Deshalb laufen die Mutanten
  in Kindprozessen, die je mehrere abarbeiten. Bei einem Timeout und nach einer festen Zahl von Mutanten wird der Prozess
  ersetzt.

## Schritte

Jeder Schritt endet mit grüner Suite.

1. **Mutanten finden** (`src/mutation/`), mit Tests je Art und für das, was nicht mutiert wird.
2. **`test-runner.ts` zerlegen**, ohne Änderung am Verhalten von `jul test`.
3. **Erreichte Funktionen je Test** aus den Zählern, dazu die Auswahl der Tests für eine Stelle.
4. **Einen Mutanten im Speicher ausführen:** Neuprüfung samt Importeuren, Bündel, ausgewählte Tests, Abbruch nach dem ersten
   roten.
5. **Kindprozesse mit Timeout** und die Zahl der Prozesse. In der Probe bremsten 13 gleichzeitige stark, der Standard
   wird gemessen.
6. **Befehl `jul mutate`** mit Optionen und Ausgabe.
7. **Abnahme an yugioh:** Jeder Überlebende läuft einmal gegen alle Tests. Wird dabei einer rot, ist die Auswahl falsch.
   Laufzeit gegen die Schätzung oben.
8. **Doku:** Handbuch auf der Homepage, `architektur.md` (neuer Ordner, im Commit von Schritt 1), `testnetz.md`. Danach
   wird dieser Plan aufgelöst.

## Risiken

- **Nur im Typ verwendete Aufrufe:** Wirkt eine Funktion nur über ihren Typ auf eine andere Datei, zählt der Zähler sie nicht.
  Schritt 7 prüft, ob das vorkommt.
- **Tests, die nicht deterministisch sind** (Uhrzeit, TS-Code), ergeben schwankende Ergebnisse. Das ist schon bei
  `jul test` so.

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

## Abnahme an yugioh (30.12.2026)

500 Mutanten in getestetem Code, gleichmäßig über die Arten, 948 Tests, 7 Prozesse. Bemerkt wurden 356 (Checker 92, Test
253, Testdatei lädt nicht 11), 144 überlebten.

- **Die Auswahl der Tests stimmt:** Kein Überlebender wurde gegen alle Tests rot. Aussagekräftig sind davon 106, bei den
  übrigen 38 waren schon alle Tests ausgewählt, weil der Code beim Laden läuft.
- **Code, den kein Test ausführt**, wird zu Recht ausgelassen: Von 150 Mutanten dort machte keiner einen Test rot. 18
  meldete der Checker, dass nur der Typ einer Funktion auf einen Test wirkt, kam nicht vor.
- **Laufzeit:** 245 s, also 0,5 s je Mutant und 3,4 s je Mutant und Prozess, innerhalb der Schätzung von 2 bis 4 s. Der
  Standardlauf mit 100 Mutanten dauert samt Laden und Testlauf 67 s.
- **Grenze:** Es ist eine Stichprobe aus rund 6400 Mutanten in einem Projekt, seltene Fehler der Auswahl schließt sie nicht aus.
