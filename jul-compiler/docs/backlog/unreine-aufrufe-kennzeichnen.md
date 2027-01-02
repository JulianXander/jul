# Unreine Aufrufe im Text kennzeichnen

Idee vom 02.01.2027, nicht entschieden. Ob der Mehrwert die Kosten trägt, ist offen.

## Anlass

Dass ein Aufruf unrein ist, zeigt nur der Editor (kursiv). In einem Diff, im Terminal und für ein LLM fehlt die Information: Man muss die
Signatur nachschlagen, und bei abgeleiteter Reinheit den Rumpf.

## Idee

Ein unreiner Aufruf trägt `!` zwischen Name und Klammer. Endet der Name der aufgerufenen Funktion auf `$`, entfällt es.

```jul
total = xs.map(double).sum()   # rein
push!(5)                       # unrein
xs.map!(log/write)             # unrein durch den Callback
ticks$ = interval$(1000f clock)   # $ genügt
callback = push                # kein Aufruf, kein !
```

- Der Checker meldet ein fehlendes und ein überflüssiges `!`, der Build läuft trotzdem. Der Editor ergänzt oder entfernt es.
- Ruft eine Funktion nur ihren eigenen Callback auf, steht dort kein `!`. Markiert wird beim Aufrufer, der den unreinen Callback übergibt.
- `$` heißt „hat mit Streams zu tun, nicht als rein lesen“. Eine reine Funktion, die nur einen vorhandenen Stream herausgibt, trägt es auch.
- Es zählt nur der Name der aufgerufenen Funktion. Ein Stream als Argument macht einen Aufruf nicht unrein: `complete!(source$)`.

Voraussetzung ist, dass Funktionen mit Stream-Ergebnis verlässlich auf `$` enden. Das prüft der Checker (JUL2601).

## Mehrwert

- **Review:** Ein Diff zeigt, dass eine bisher reine Stelle jetzt einen Effekt hat, auch wenn die Ursache in einer anderen Datei liegt.
- **Umbauen:** Man sieht, welche Aufrufe man verschieben, zusammenfassen oder weglassen darf, ohne nachzuschlagen.
- **Callbacks:** `map!` zeigt, dass der übergebene Callback etwas tut. Das steht sonst nirgends an der Stelle.
- **Geprüft:** Anders als eine Namenskonvention kann die Markierung nicht veralten.

Was er nicht bringt: Es werden keine neuen Fehler im Verhalten gefunden. Wo Reinheit zugesichert sein soll, prüft das schon `->` (JUL5101). Wer `http`
oder `clock` übergibt, zeigt die Abhängigkeit schon am Argument ([services.md](../wip/services.md)). Neu sichtbar werden vor allem `push`, `complete`,
`getCurrentValue`, festgehaltene Services und TypeScript-Funktionen ohne `@pure`.

## Kosten

- **Diffs wachsen:** Wird eine Funktion tief unten unrein, ändern sich alle Aufrufe darüber. Das gilt auch für ein `log` zum Debuggen.
  Mit den Services trifft es sich teilweise: Ein neuer Service ändert dieselben Aufrufe ohnehin.
- **Abhängigkeit vom Ableiten:** Ob `!` stehen muss, hängt am Rumpf einer anderen Funktion. Eine genauere oder gröbere Ableitung in einer neuen
  Compiler-Version ändert, was in bestehendem Code richtig ist.
- **Falsche Markierungen:** Was nicht beweisbar rein ist, zählt als unrein. TypeScript ohne `@pure` bekommt `!`, auch wenn es rein ist.
- **Eine Regel mehr:** neue Syntax und zwei Zeichen (`!` und `$`) für verwandte Aussagen.
- **Umsetzung:** Parser, Checker, Meldungen, Korrektur im Editor, Grammatik der Extension, Homepage, Migration von `jul-examples` und yugioh.

### Erste Zahlen

Textsuche in yugioh am 02.01.2027 (55 Dateien, rund 15 500 Stellen der Form `name(`): Direkte Aufrufe bekannter unreiner Funktionen (`log`,
`getCurrentValue`, `push`, `subscribe`, DOM, Speicher, Zeit) sind es rund 280, also knapp 2 %. Nicht enthalten sind Aufrufe eigener Funktionen, die dadurch
unrein sind, etwa `updateGameUi`. Die genaue Zahl kann nur der Checker liefern. Aufrufe mit `$` gibt es dort nur fünf.

## Verworfen

- **`!` als Teil des Namens:** Ob `map` rein ist, hängt am Callback. Es bräuchte `map` und `map!` als zwei Funktionen.
- **`!` auch an Stream-Funktionen:** In `jul-examples/concurrency` stünde es an fast jedem Aufruf und würde nichts mehr unterscheiden.

## Alternativen ohne neue Syntax

- **Alles bleibt,** mit der Pflicht für `$`.
- **Ausgabe auf Abruf:** Ein CLI-Befehl listet die unreinen Aufrufe einer Datei oder eines Diffs. Hilft beim Review und einem Agenten, kostet den
  Quelltext nichts, aber man muss daran denken.

## Wie es sich entscheidet

Erst nach den Services, deren offene Schritte noch ändern, welche Aufrufe unrein sind. Dann den Checker in yugioh und `jul-examples` zählen lassen:

1. Wie viele Aufrufe bekämen ein `!`, direkt und weitergereicht?
2. Wie viele davon sind nicht schon an einem Service-Argument erkennbar? Sind es wenige, lohnt sich die Syntax nicht.
3. Wie viele Zeilen hätten die letzten Commits in yugioh zusätzlich geändert?
