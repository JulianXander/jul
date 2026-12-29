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

## Offene Fragen

- **Alle Mutanten in einem Build**, zur Laufzeit umgeschaltet, spart Check und Build je Mutant. Der
  Emitter lässt aber Prüfungen weg, die der statische Typ ausschließt, und faltet Konstanten. Ein Mutant
  kann beides ändern. Geht das trotzdem?
- **`assert` im Projektcode:** Zählt es als Test, wenn es einen Mutanten bemerkt? `jul test` prüft es mit.
- **Darstellung:** nur im Terminal oder auch im Editor, wie die Coverage?

## Reihenfolge

Nach `testProperty` ([Entscheidung](../entscheidungen.md#property-tests-mit-testproperty-30122026)): Das findet selbst Fehler, der
Mutationstest zeigt nur, wo Tests fehlen. Danach ergänzen sie sich, ein überlebender Mutant ist oft der
Hinweis auf eine fehlende Eigenschaft.
