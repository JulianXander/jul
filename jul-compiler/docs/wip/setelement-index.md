# setElement verlangt einen Index in der Liste

Entschieden am 27.12.2026, noch nicht fertig umgesetzt.

## Anlass

`setElement` verlängert die Liste, wenn der Index hinter dem Ende liegt, und füllt die Lücke mit Empty. Kennt der
Checker den Index nicht, steht das nicht im Typ: `[1 2].setElement(i §x§)` mit `i: PositiveInteger` ist
`[Or(1 §x§) Or(2 §x§)]`, mit `i = 5` hat der Wert fünf Elemente. `List(Integer)` bleibt `List(Integer)`, obwohl Empty
darin stehen kann.

## Entscheidung

Der Parameter `index` hat den Typ `And(PositiveInteger Not(GreaterInteger(length(values))))`. `setElement` ersetzt also
nur, die Länge bleibt gleich. Angehängt wird mit dem Spread (`[...values x]`). Das folgt `modulo` und `divide`, die
einen Divisor ungleich 0 verlangen: Der Fehler wird am Argument gemeldet, das Ergebnis ist immer eine Liste.

- Ein unbewiesener Index ist eine Warnung (JUL5010) wie jeder unbewiesene Typ, ein sicher falscher ein Fehler.
- `getElement` nimmt weiter jeden `PositiveInteger`: Empty heißt beim Lesen „hier steht nichts“.

## Verworfen

- **Empty im Elementtyp** (`List(Or([] X))`, verlängern wie bisher): 49 Fehler in yugioh, alle beim Ersetzen einer
  Karte über ihre Id. Jedes spätere Lesen müsste mit Lücken rechnen. In den Tests von yugioh liegen alle 98.907
  Aufrufe innerhalb der Liste.
- **Empty als Ergebnis** (`Or([] List(X))`): nicht unterscheidbar von einer leeren Liste. Wo die Liste leer sein darf
  (`chain` in yugioh), ginge ihr Inhalt bei einem falschen Index still verloren.
- **Error als Ergebnis:** richtig, meldet den Fehler aber erst, wo das Ergebnis verwendet wird.
- **Außerhalb nichts ändern** (wie Elm und Roc): Ein falscher Index bliebe still.
- **Grenze `length + 1`:** Ein Index um eins daneben bliebe unbemerkt, und die Länge stünde nicht mehr fest.

## Schritte

1. **Beweise in der Zuweisungsprüfung: erledigt.** Bewiesen ist ein Index nach der Prüfung
   `index.greaterInteger(values.length())`, `values.length()` selbst (auch mit abgezogener Konstante) und `1` auf
   einer Liste, die nicht leer sein kann. Ein Parametertyp kennt die Typen der Parameter vor ihm, und ein falsches
   Argument wird an seiner eigenen Stelle gemeldet.
2. **`setElement`: erledigt.** `values` ist jetzt `List(Any)`, nicht mehr `Or([] List(Any))`: Eine leere Liste hat
   keinen gültigen Index, der Fehler zeigt so auf die Liste statt auf den Index. `WithElementAt` ergibt für eine
   Position, die es nicht gibt, Never.
3. **yugioh:** `setGameCard` mit einem `assume` auf die Id, die Aufrufe mit einer Karten-Id nutzen sie.
4. **Abschluss:** Entscheidung nach `entscheidungen.md`, Punkt 13 in `CHECKER-AUDIT.md` und dieses Dokument löschen.
