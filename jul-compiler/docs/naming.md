# Namenskonventionen

Internes Arbeitsdokument, keine Doku. Es legt fest, wie Builtins in `src/runtime/core-lib.jul`
heißen. Die Regeln folgen aus den [Designprinzipien](design-principles.md), vor allem
**Einheitlichkeit** (eine Sache, ein Name) und **Klarheit** (der Name sagt, was die Funktion tut),
und gelten für neue Builtins ohne erneute Diskussion.

## Schreibweise

- **PascalCase** für Typen und Typfunktionen (`Integer`, `NonZeroInteger`, `TypeOf`, `LengthOf`),
  **camelCase** für Werte und Funktionen (`getElement`, `parseJson`). Die Ausnahmen sind
  `true` und `false`.
- Ein Parameter ist genau dann PascalCase, wenn er einen Typ nimmt (`Type`, `Or([] Type)`, `List(Type)`):
  `GreaterInteger(value: Integer)`, aber `createStream(ValueType: Type)`.
- **Finnish Notation** für Streams: Ein Name endet auf `$`, wenn sein Wert ein Stream ist, also
  Variablen und Parameter vom Typ `Stream` (`stream$`, `source$`, `until$`) und Funktionen, die
  einen Stream liefern (`interval$`, `map$`, `textRequest$`). Maßgeblich ist der
  Rückgabewert: `complete`, `subscribe` und `getCurrentValue` nehmen einen Stream an, liefern aber
  keinen, `createStream` liefert ihn in einem Record. Sie tragen kein `$`. Die Typen `Stream` und `FiniteStream` bleiben ohne `$`.
  Die Stream-Variante einer Listenfunktion heißt wie diese mit `$` (`map` → `map$`). Ein Callback-Parameter
  folgt seinem Rückgabetyp (`transform` liefert in `map$` einen Wert, `transform$` in `flatMergeMap$` einen Stream).
  Dieselbe Regel gilt für Programme, dort warnt der Checker (JUL2601).
- Kommentare in der core-lib sind deutsch, Bezeichner englisch.

## Typfunktion zu Wertfunktion

Berechnet eine Wertfunktion ihren Rückgabetyp aus den Argumenttypen, gibt es dafür eine
Typfunktion, die in PascalCase heißt und den Stamm der Wertfunktion trägt: `add` → `Add`,
`length` → `LengthOf`. Die Wertfunktion verwendet sie im Rückgabetyp. Beide Namen stehen für
dieselbe Operation, die eine auf Werten, die andere auf Typen.

## Präfixe

| Präfix | Bedeutung | Beispiele |
|---|---|---|
| `get` / `set` / `remove` | Zugriff auf Element oder Feld, `set` und `remove` ohne Mutation | `getElement`, `setField`, `removeField` |
| `find` | Suche mit Prädikat, liefert Wert, Index oder Key, sonst Empty | `findFirst`, `findLastIndex`, `findField`, `findKey` |
| `parse` | Text zu Wert, Fehlerfall ist `Error` im Rückgabetyp | `parseFloat`, `parseJson` |
| `to` | dieselbe Sache in anderer Darstellung, `Error` nur, wenn es nicht für jeden Wert geht. Der Name nennt nur das Ziel, die Quelle steht im Parameter | `toList`, `toFloat`, `toInteger` |
| `is` / `has` | Prüfung mit Ergebnis Boolean | `hasField` |
| `create` | etwas Neues mit eigenem Zustand | `createStream`, `createTestClock` |

## Welche Namen erlaubt sind

- **Eine Funktion heißt nach einem Verb** aus der Liste in `src/runtime/core-lib-naming.test.ts`. Ein neues Verb ist erlaubt,
  aber eine bewusste Ergänzung. Ein Nomen ist nur eine reine Ableitung (`length`, `range`) oder erzeugt einen Stream ohne
  Quelle (`interval$`). Was unrein einen Wert holt, ist ein Verb (`getCurrentDate`, `getEntries`).
- **Ein Prädikat beginnt mit `is` oder `has`.** Ausgenommen sind die Vergleiche, Verknüpfungen und Quantoren, sie stehen an
  der Stelle von Operatoren: `equal`, `greaterInteger`, `greaterFloat`, `not`, `and`, `or`, `all`, `exists`.
- **Der kürzeste Name ist der Normalfall,** eine Variante nennt nur ihren Unterschied: `add` rechnet exakt, `addFloat` nicht.
- **Reihenfolge:** Verb, Auswahl, Objekt, Darstellung (`findLastIndex`, `toIsoDateText`).
- **Callbacks** heißen nach ihrer Rolle: `transform` (Wert zu Wert), `predicate` (liefert Boolean), `compare` (liefert
  `Ordering`), sonst `callback`. Eine eigene Rolle darf einen eigenen Namen haben (`listener`, `getKey`).

## Neue Namen finden

Ziele sind **Klarheit** und **Kürze**, Klarheit ist wichtiger. Ein Name ist nur dann kürzer zu
machen, wenn er dadurch nicht unklarer wird. Der Preis: Namen werden länger, wo ein kürzerer
mehrdeutig wäre (`findFirstIndex` statt `firstIndex`).

- **Ausgeschrieben, keine Abkürzungen.** Ein Name wird gelesen, bevor er geschrieben wird, und
  eine Abkürzung muss der Leser auflösen. Erlaubt sind nur allgemein bekannte Abkürzungen, die
  ausgeschrieben länger oder weniger verständlich wären (`JSON`, `URL`, `HTTP`, `regex`). Im
  Zweifel ausschreiben. Auch Einheiten: `delayMilliseconds`.
- **Der bessere Name schlägt die Konvention anderer Sprachen.** Ein Name wird danach gewählt, was
  die Funktion tut und wie sie sich zu den übrigen Builtins verhält, nicht danach, wie sie in
  JavaScript, Haskell oder Rust heißt. Übernommen wird ein fremder Name, wenn er der beste ist
  (`map`, `filter`), nicht weil er fremd bekannt ist. Der Preis: Umsteiger müssen einzelne Namen
  neu lernen.
- **Funktionen sind Verben, Typen eher Nomen.** Eine Funktion tut etwas und heißt danach
  (`getElement`, `parseJson`, `filter`), ein Typ beschreibt, was ein Wert ist (`Integer`,
  `PositiveInteger`, `Dictionary`). Eine Typfunktion trägt den Stamm ihrer Wertfunktion und
  bleibt damit ein Verb (`Add`, `Concat`).
- **Ein Wort pro Begriff.** Hat das Wort für eine Sache schon einen Namen in der core-lib, wird er
  wiederverwendet, kein Synonym. Gegenstücke heißen symmetrisch (`get`/`set`, nicht `get`/`put`).

## Begriffe der Container

List hat **Elemente** mit einem **Index**, Dictionary hat **Felder** mit einem **Key**. Der Name
einer Funktion nennt den Begriff des Containers, auf dem sie arbeitet (`getElement`, `getField`).
Funktionen, die für beide gelten, nennen den gemeinsamen Begriff nur, wenn es einen gibt.

`ElementType` und die Typfunktionen mit „Element“ im Namen (`MapElements`, `ElementAt`) gelten für beide Container:
„Element“ meint in Typen die Werte einer List oder eines Dictionary.

Eine Typfunktion darf ohne passende Wertfunktion allein stehen (`Concat`).
