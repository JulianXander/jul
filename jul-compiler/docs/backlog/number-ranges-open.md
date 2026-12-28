# Zahlenbereiche: offene Teile

Was von den Zahlenbereichen noch fehlt. Integer und Float sind umgesetzt,
diese Entscheidungen gelten dabei weiter:

- Jede Grenze gehört zu genau einer Familie, die im Namen steht: `GreaterInteger`, `LessInteger`,
  `GreaterFloat`, `LessFloat`. Ein Vergleich über Integer und Float ergibt keinen Sinn, sie sind
  disjunkt. Die Grundformen sind strikt, inklusive Grenzen werden mit `Or` ausgeschrieben
  (`Or(start GreaterInteger(start))`). Kurzformen (`AtLeast`, `AtMost`, `IntegerRange`) kommen erst,
  wenn Nutzercode sie braucht.
- Die Grenzen sind **ein** Knoten `bound` mit `Relation` und `Family`. Außer `getIntegerRange`,
  `getFloatSet` und `getTypeFamily` liest niemand diese Felder, sonst behandelt eine vergessene Unterscheidung
  `LessInteger` still wie `GreaterInteger`.
- Es gibt keinen eigenen Knoten für Bereiche. `getIntegerRange` liest einen Typ als Bereich
  (`Integer`, Literale, Grenzen, `Not`, `And`, `Or`, wenn die Vereinigung wieder ein Bereich ist),
  und alle Regeln fragen nur diese Funktion. Ein Knoten bräuchte Fälle in rund fünfzehn Switches.
  Bereiche mit Löchern bleiben unlesbar, ein leerer Bereich wird `Never`.
- Ändert eine Normalisierung die Menge nicht, gibt sie den geschriebenen Typ zurück statt des
  aufgelösten, damit der Alias in der Anzeige bleibt (`And(Pos Integer)` zeigt `Pos`). Ein `And` nur aus Grenzen
  ganzer Zahlen wird vereinheitlicht, eine geschriebene Grenze behält dabei ihren Namen.

## Anzeige

Der Alias überlebt die Normalisierung, wo die Menge gleich bleibt. Was bleibt, ist die
**Rückübersetzung** eines normalisierten Typs in eine Kurzform:

- `And(Integer GreaterInteger(0))` zeigt `GreaterInteger(0)`, nicht `PositiveInteger`, weil der
  Name nie geschrieben wurde. Das ist der TODO-Punkt „And(Integer Greater(0)) als
  PositiveInteger wiedererkennen".
- `And(PositiveInteger Or(5 LessInteger(5)))` zeigt `Or(5 And(PositiveInteger LessInteger(5)))`.
  Als Bereich gelesen wäre das `[1, 5]`.
- Eine Fehlermeldung zeigt `LessInteger(PositiveInteger)`, also einen Typ als Grenzwert, wenn die
  Grenze aus einer noch unbekannten Zahl folgt (`range(0 n)` mit `n: PositiveInteger`).

Dagegen spricht, dass die Rückübersetzung eine Heuristik mit vielen Sonderfällen ist (welcher
Alias gewinnt, wenn mehrere auf dieselbe Menge passen; inklusive oder strikte Grenzen) und den
Nutzer überraschen kann, der `And(GreaterInteger(0) LessInteger(4))` schreibt und `Or(1 2 3)`
zurückbekommt. Andere Sprachen (TypeScript, Ada, Scala *refined*, Liquid Haskell) merken sich, was
der Nutzer geschrieben hat, und rechnen keine kürzeste Schreibweise aus dem Normalisierten zurück.

Vor einer Umsetzung die Snapshot-Diffs der Meldungen ansehen: Sind sie nicht schlechter lesbar
geworden, entfällt der Punkt. Wird die Anzeige für normalisierte Typen nicht mehr zuverlässig vom
Original ableitbar, lohnt ein eigener Knoten für Bereiche statt der Sicht `getIntegerRange`.
