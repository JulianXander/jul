# Plan: Ein `equal` nach Wert statt `equal` und `deepEqual`

Stand 28.12.2026: in Arbeit.

## Ziel

- `equal` vergleicht Werte: Zahlen, Texte und Booleans wie bisher, Brüche, Listen und Dictionaries nach Inhalt.
- `deepEqual` entfällt. Einen Vergleich nach Referenz gibt es in JUL nicht mehr.
- Der Emitter schreibt `===`, wo der Typ zeigt, dass es dasselbe Ergebnis liefert.

## Ausgangslage

`equal` ist zur Laufzeit `===`, `deepEqual` vergleicht den Inhalt.

- **Brüche fallen heraus:** `equal(0.5 0.5)` ist `false`, weil ein Bruch ein Objekt ist. Der Zweigkopf `[0.5]`
  und `deepEqual` vergleichen dagegen den Wert. Integer sind auch als `bigint` nach Wert gleich.
- **Immer falsch ohne Meldung:** `input.equal([type = §pass§])` ist nie `true`. Die Stelle steht so in
  `src/checker/stress-fixtures.ts`.
- **Die Identität ist beobachtbar:** Der Emitter darf gleiche Literale nicht zusammenlegen (Punkt 3 in
  [js-performance-plan.md](js-performance-plan.md)), und das Constant Folding braucht einen Sonderfall, weil es die
  Identität nicht kennt.

## Andere Sprachen

| Sprache | Normaler Vergleich | Brüche und große Zahlen | Listen und Records | Vergleich nach Identität | Funktionen |
|---|---|---|---|---|---|
| Haskell | `==` nach Wert | nach Wert | nach Wert | nicht vorgesehen | Typfehler |
| Elm | `==` nach Wert | nach Wert | nach Wert | nicht vorgesehen | Laufzeitfehler |
| Roc | `==` nach Wert | `Dec` nach Wert, `F32` und `F64` haben kein `==` | nach Wert | nicht vorgesehen | Typfehler |
| Lean 4 | `==` nach Wert, je Typ abgeleitet (`BEq`), dazu `=` als Aussage im Beweis | nach Wert | nach Wert | nur `unsafe` (`ptrEq`), sicher als Abkürzung `withPtrEq` | Typfehler, Gleichheit nur beweisbar |
| F# | `=` nach Wert | nach Wert | nach Wert | `LanguagePrimitives.PhysicalEquality` | Typfehler |
| OCaml | `=` nach Wert | bei Zarith eigene Funktion | nach Wert | `==` | Laufzeitfehler |
| Clojure | `=` nach Wert | nach Wert | nach Wert | `identical?` | nach Identität |
| Python | `==` nach Wert | nach Wert | nach Wert | `is` | nach Identität |
| Kotlin | `==` ruft `equals` | nach Wert (`BigDecimal` mit Skala) | nach Wert bei Listen und `data class` | `===` | nach Identität |
| Rust | `==` nach Wert, je Typ eingeschaltet | nach Wert | nach Wert | `ptr::eq`, `Rc::ptr_eq` | Closures: Typfehler |
| Ada | `=` nach Wert, für `limited`-Typen keins | nach Wert | nach Wert, Feld für Feld | `=` auf Zeigern (`access`) | nur als Zeiger, nach Identität |
| Scheme | `eqv?` | nach Wert | nach Identität, `equal?` nach Wert | `eq?` | nach Identität |
| Java | `==` | **nach Identität**, `equals` nach Wert | nach Identität, `equals` nach Wert | `==` | nach Identität |
| JavaScript | `===` | `bigint` nach Wert, Brüche gibt es nicht | nach Identität | `===` | nach Identität |
| **JUL heute** | `equal` | `bigint` nach Wert, **Brüche nach Identität** | nach Identität, `deepEqual` nach Wert | `equal` | nach Identität |
| **JUL danach** | `equal` nach Wert | nach Wert | nach Wert | nicht vorgesehen | offen, siehe unten |

Sprachen mit unveränderlichen Werten vergleichen im Normalfall nach Wert. Nach Identität vergleichen vor allem
Sprachen mit veränderlichen Objekten: Dort ist „dasselbe Objekt“ eine sinnvolle Frage, weil eine Änderung an dem
einen am anderen sichtbar wird. In JUL gibt es diese Frage nicht. Ada zeigt, dass es auch mit veränderlichen
Werten anders geht: Records und Arrays sind dort Werte, nach Identität vergleicht nur, wer ausdrücklich Zeiger
verwendet.

Am nächsten an diesem Plan ist **Lean** mit `withPtrEq`: Der Vergleich der Adresse ist dort nur eine Abkürzung für
den Vergleich nach Wert, und ein Beweis verlangt, dass sie am Ergebnis nichts ändert. Dieselbe Bedingung stellt
Schritt 3 an das `===` des Emitters, hier als Property-Test statt als Beweis. **Roc** ist das Vorbild für die
strengere Antwort auf die offene Frage unten: Funktionen lassen sich dort nicht vergleichen, der Compiler meldet es.

## Abwägung

| | A: wie heute | B: nur Brüche nach Wert (`eqv?`) | C: nach Wert, dazu `equalReference` | D: nur nach Wert |
|---|---|---|---|---|
| `equal(0.5 0.5)` | falsch | richtig | richtig | richtig |
| `equal([1] [1])` | `false`, Falle | `false`, Falle | `true` | `true` |
| Zahl der Gleichheiten | 2 | 2 | 2 | 1 |
| Kosten am Aufruf sichtbar | ja | ja | teils | nein |
| Compiler darf gleiche Werte zusammenlegen | nein | nein | nein | ja |
| Umbau in yugioh | keiner | keiner | Umbenennung | Umbenennung und drei Stellen in der KI |

Gewählt ist **D**. Der Preis: Ein `equal` auf großen, fast gleichen Werten kann teuer sein, ohne dass man es dem
Aufruf ansieht. Wer „hat sich etwas geändert?“ wissen will, lässt es sich von der Funktion sagen, die geändert hat,
und wer „dasselbe Ding“ meint, vergleicht eine Id.

## Messung in yugioh (28.12.2026)

1330 Aufrufe von `equal`, davon 18 mit Kollektionen oder `Any` auf beiden Seiten. 218 Aufrufe von `deepEqual`,
davon 25 mit einfachen Werten.

Suchzeit der KI mit `ab-search.js`, zwei Varianten desselben Bundles im Wechsel, 10 Runden, Ergebnis der Suche
immer gleich. Die geänderten Stellen vergleichen erst mit `===`, dann nach Inhalt:

| Wertvergleich an | Suchzeit | 95-%-Intervall |
|---|---|---|
| allen Stellen im Such-Bundle | +11,8 % | +8,9 bis +15,5 % |
| Kollektionen samt `GameState` | +9,0 % | +7,0 bis +11,5 % |
| Kollektionen ohne `GameState` | +0,4 % | −0,9 bis +1,6 % |
| nur `elementExists` und `removeElement` (`Any`) | +0,5 % | −1,9 bis +3,1 % |

Teuer ist also nur `next.equal(gameState)`. Nicht gemessen sind die Oberfläche und der Umbau dieser Stellen.

## Schritte

Jeder Schritt beginnt mit den roten Tests. Bench vor Schritt 1 und nach Schritt 3.

1. **yugioh: die drei Vergleiche des ganzen `GameState` ersetzen** (`greedy-ai.jul:155`, `lookahead-ai.jul:91`,
   `mcts-ai.jul:122`). Die Funktion davor liefert, ob sich etwas geändert hat. Das geht unabhängig vom Compiler,
   Nachweis mit `ab-search.js` und gleichem `inputs_hash`.
2. **Runtime und core-lib:** `equal` bekommt das Verhalten von `deepEqual`, `deepEqual` entfällt. Der Rückgabetyp
   bleibt `Is(first TypeOf(second))`. Alle Aufrufe in Compiler-Tests, `jul-examples` und Homepage ziehen mit um.
3. **Emitter:** `===` bzw. `!==`, wenn eine Seite nachweislich nur Empty, Boolean, Text, Integer oder Float ist, sonst
   der Vergleich nach Inhalt, der mit `===` beginnt. Ein Unterschied zwischen beiden Wegen darf nicht beobachtbar
   sein: Property-Test über zufällige Werte und ihre Typen.
4. **Checker:** Ein Bruch-Literal zählt beim Verengen wieder als genau ein Wert (`isSingletonValue`). Beim Constant
   Folding entfällt der Sonderfall für gleiche Kollektionen und Brüche (`foldingEqual`, `keepsEqualCalls`), soweit ihn
   Funktionen nicht noch brauchen.
5. **`assert`:** Die Anzeige der Unterschiede gilt einheitlich für `equal`, die Unterscheidung von `deepEqual`
   entfällt.
6. **Zähler je Vergleichsstelle:** Mit `JUL_COUNT_COMPARISONS=1` gebaut, zählt jede Stelle, die nach Inhalt
   vergleicht, ihre Aufrufe, wie oft es dasselbe Objekt war und wie viele Werte verglichen wurden. Vorbild ist
   `JUL_COUNT_COPIES` mit `scripts/count-copies.mjs`.
7. **yugioh migrieren:** Ein Skript `migrate-equal.mjs` benennt `deepEqual` um und listet die Aufrufe von `equal` mit
   Kollektionen auf, denn dort ändert sich das Verhalten. Bekannt ist `deck.equal(activeDeck)`
   (`deck-builder.jul:107`): Zwei Decks mit gleichem Inhalt wären beide markiert, dort muss eine Id verglichen
   werden.
8. **Prüfen:** Suite, `properties`, `soundness` und `fuzz` mit neuen Seeds, `mutate -- --changed`, `test-all`, Bench
   von Compiler und Runtime, in yugioh Tests, `ab-search.js` und der Zähler.
9. **Doku:** Homepage (Handbuch, Tutorial 2, 5 und 6), Entscheidung nach `entscheidungen.md`, Punkt 3 in
   `js-performance-plan.md` anpassen, dieses Dokument auflösen.

## Offen

- **Funktionen und Streams:** Ihr Inhalt lässt sich nicht vergleichen. `deepEqual` vergleicht sie heute nach
  Identität. Bleibt es dabei, ist die Identität an dieser Stelle weiter beobachtbar. Die Alternative ist ein Fehler im
  Checker wie in Haskell, F# und Roc. Vorschlag: vorerst Identität, denn auch in einer verglichenen Kollektion kann eine
  Funktion stecken, und der Fehler lässt sich später ergänzen.
- **Name:** `equal` bleibt. Ob Prädikate `is…` heißen, ist eine eigene Frage, siehe
  [backlog/builtin-namen.md](../backlog/builtin-namen.md).

## Nicht vorgesehen

- **Warnung bei teuren Vergleichen:** Der Checker sieht nur Typen. Ob ein Vergleich teuer ist, hängt davon ab, ob es
  dasselbe Objekt ist und wie früh der erste Unterschied kommt. In yugioh träfe eine Warnung 18 Stellen, messbar
  teuer sind drei.
- **`equalsByReference` und `equalsByValue`:** Der häufigste Vergleich bekäme den längsten Namen, und Zahlen, Texte und
  Booleans haben in JUL keine Referenz. `equalsByReference(0.5 0.5)` bliebe `false`.
