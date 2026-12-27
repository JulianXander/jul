# Plan: Gespeicherte Sichten auflösen

Entschieden am 27.12.2026. Fortsetzung von „Schranken-Sicht vom Typ getrennt“ in
[entscheidungen.md](../entscheidungen.md).

## Problem

Für manche Ausdrücke speichert der Checker im `CheckResult` die obere Schranke eines Parameters statt
des rohen Typs. Als Quelle ist das nur ungenau, es entstehen Falschfehler. Über `TypeOf(v)` wird der
gespeicherte Typ aber zum Ziel, und dann nimmt die Sicht zu viel an: Falscher Code geht ohne Meldung
durch. Ziel ist, dass im `CheckResult` nur rohe Typen stehen und dass TypeScript das erzwingt.

## Schritte

Jeder Schritt mit rotem Test vorher, Bench vorher und nachher, yugioh und Beispiele.

1. **Eine Form je Feld und Position.** `d/a` ist `access(d a)`, `TypeOf(d)/a` war
   `valueAsType(access(TypeOf(d) a))`. Zwischen beiden gab es keine Regel, deshalb war
   `(d: [a: Integer]) :> TypeOf(d)/a => d/a` unbewiesen (JUL5010). Für eine Position fehlte der
   Zugriff auf einen Typwert ganz: `TypeOf(p)/1` wurde ohne Meldung zu `invalid` und ließ jeden Wert
   zu. Neu: Ein Feld oder eine Position eines offenen Typwerts ist `TypeOf(access(d a))`, als Typ
   gelesen also derselbe Typ wie `d/a`. Eigenschaften des Typs (`ElementType`, `ValueType`, …) bleiben
   Zugriffe auf den Typwert.
2. **Nachschlagen nach einer Verengung roh.** `getLookupType` (auch `dereferenceFromIntersection`)
   liefert nach einer Verengung die Sicht: `d ? [[a: Integer]] => v = d/a`, dann geht
   `q: TypeOf(v) = 5` durch, ebenso über einen Index. Ohne Verengung meldet derselbe Code JUL5000.
3. **Dictionary-Spread eines Parameters speichert Zugriffe.** `e = [...d b = 1]` mit
   `d: [a: Integer]` speichert die Schranke, `q: TypeOf(e) = [a = 5 b = 1]` geht durch. Die Felder
   eines Records sind bekannt und lassen sich als `d/a` speichern (wie `describeBoundByAccesses` für
   `ElementType`).
4. **Quellen roh lesen.** Ein Concat als Quelle wird in `isTypeAssignable` aufgelöst
   (`isTypeAssignableForParameters` und die beiden Fälle in der Zuweisung): `[x ...ws]` gegen
   `List(Or(TypeOf(x) Integer))` meldet „Can not assign Text to TypeOf(x)“. Ebenso lösen
   `narrowExpectedTypeByFields` und `hasExpectedTypeError` die Quelle von `isNeverAssignable` selbst
   auf, beim erwarteten Typ eines Dictionary-Literals kann so ein Zweig der Union wegfallen. Seit
   Schritt 1 gehört auch `(p: [Integer Integer]) :> [TypeOf(p)/1 TypeOf(p)/2 Integer] => [...p 1]`
   dazu: Bisher passte es nur, weil `TypeOf(p)/1` `invalid` war, jetzt meldet die aufgelöste Quelle
   „Can not assign Integer to TypeOf(p)/1“.
5. **`resolvePlaceholders` nicht mehr exportieren.** Die verbleibenden Zugriffe (Felder, Elemente der
   Schranke) als Funktionen der Typalgebra anbieten, die roh nehmen. Dann kann außerhalb der
   Typalgebra niemand eine Sicht erzeugen, und die Marke `UpperBoundView` wird überflüssig.

## Stand

- **Schritt 1 umgesetzt** (27.12.2026). `accessOpenTypeValue` in `checker/type-algebra.ts`, für Namen
  aus `dereferenceNameFromObjectType`, für Positionen aus dem neuen `dereferenceIndexFromObjectType`
  (Fall `typeOf` in `dereferenceIndexFromObject`). Ob ein Name ein Feld ist, entscheidet die Menge
  `typePropertyNames`: Außer diesen Namen kennt `typePropertyAccess` nur Felder eines Records und
  Parameter, und die hat der Wert genauso.
  - Verworfen: die Schranke lesen und nur bei einem Record vereinheitlichen. `resolvePlaceholders`
    ohne den Kontext der laufenden Traversierung wirft bei einem gebundenen Parameter (Callback in
    der Signatur von `combine$`), und am Aufruf fehlt ihm der Kontext des geöffneten Callbacks.
  - Messung gepaart gegen HEAD (`a0a79725`), je drei Läufe: 26,9 / 26,3 / 26,5 s gegen
    26,5 / 26,2 / 26,5 s, Zähler gleich. yugioh und die Beispiele unverändert.
  - Nicht enthalten: `xs/1` gegen `TypeOf(xs)/ElementType` bei einer List ist dasselbe Element, gilt
    aber weiter als unbekannt (Inkonsistenz in [typsystem-audit.md](typsystem-audit.md)).
- **Schritt 2 umgesetzt** (27.12.2026). Vier Ursachen, alle nötig:
  - Die vier Stellen im Checker, die das Ergebnis von `getLookupType` speicherten (Feldpfad in
    `getNarrowedType`, Destructuring, Index- und Namenszugriff), speichern den Zugriff auf den rohen
    Typ (`dereferenceKeyFromRawSource`). Ob es den Schlüssel gibt, prüft weiter der Nachschlagetyp, in
    `getNarrowedType` entlang des ganzen Pfads (`l/1/m`). Am voll aufgelösten Typ zu prüfen war
    strenger als bisher (32 rote Tests).
  - `operations.access.evaluate` schlug über `getLookupType` nach und rechnete auch bei unveränderten
    Operanden neu (`evaluateUnchanged`). Beim Einsetzen in eine Signatur (`TypeOf(v)`) wurde so aus dem
    Zugriff die Schranke. Jetzt wird nur bei geänderten Operanden neu gerechnet, auf dem eingesetzten
    Typ.
  - Ein Feld oder eine Position von `Never` ist `Never`, nicht `undefined` (das zu `Any` wurde). Nach
    einem frühen Rücksprung ist ein Parameter eine Union aus Schnitten, einer davon `And(Empty
    TypeOf(n))`. Sein Feld war `Any`, damit die ganze Union (in yugioh 50 Warnungen, 2 Fehler).
  - `getParameterAccessPath` sieht durch einen Schnitt aus einer Verengung: Er ändert den Wert nicht.
    Sonst bekam eine Liste hinter `And(TypeOf(s) …)/chain` keinen Längenterm, und `lastElement` danach
    verlor, dass das letzte Element da ist (ein Fehler in yugioh).
  - Damit ist auch Punkt 7 aus CHECKER-AUDIT gelöst: `name([name = §Bob§])` hat den Typ `§Bob§`.
  - Zähler in yugioh: `resolvePlaceholders` 4,99 → 5,12 Mio. (+2,6 %), `getTypeError` 4,91 → 5,05 Mio.
    (+2,9 %). Laufzeit gepaart messen, wenn alle Schritte fertig sind.
- **Schritt 3 umgesetzt** (27.12.2026). `describeRecordByAccesses` in `checker/type-algebra.ts`, beim
  Dictionary-Spread einer Quelle mit Platzhalter. Jedes Feld der Schranke wird zum Zugriff auf die
  Quelle. In einer Union von Records behält ein Zweig für die Felder, die nicht in allen Zweigen mit
  demselben Typ stehen, zusätzlich seinen Feldtyp (`And(TypeOf(s)/a Integer)`). Sonst wäre jeder
  Zugriff die Union aller Zweige, und die Zweige wären nicht mehr zu unterscheiden.
  - Zähler: core-lib +2 % (`resolvePlaceholders` 3708 → 3786), im Stressmuster `stateMachine`
    `getTypeError` 651 → 1390 gegenüber HEAD. Die Zugriffe laufen einzeln gegen jeden Zweig von
    `UiState`. Das And für Felder, die in allen Zweigen gleich sind, wegzulassen, brachte nur 1490 →
    1390. yugioh, Beispiele und Language-Server-Snapshot unverändert.
- **Schritt 4 umgesetzt** (27.12.2026). Die Teile einer offenen Quelle werden als Zugriffe auf
  sie gelesen (`describeCollectionByAccesses`), für Record, Tupel, Liste, Dictionary und Stream. Damit
  liest `isTypeAssignable` eine Aneinanderreihung als Quelle (`describeOperationSource`), ebenso
  `isTypeAssignableForParameters` und den Spread eines Parameters als Argumentliste.
  - Die Form einer Quelle entscheidet in `concatFromTypes`, nicht ob sie Platzhalter enthält
    (`hasOpenShape`): `[x]` mit offenem x hat eine feste Form.
  - `concatFromTypes` las jede Quelle mit `valueOf`, gemeint war nur, die TypeOf-Hülle zu entfernen. Aus
    dem Parameter x in `[x]` wurde so der Typwert x, aus einem Funktionstyp ein Prädikat
    (`resolveConcatSource`).
  - Älterer Fehler: Ein Platzhalter als Quelle gegen eine offene Union wurde nur über seine Schranke
    verglichen, `(x: Text) :> Or(TypeOf(x) Integer) => x` meldete einen Fehler. Jetzt zuerst roh gegen
    jeden Zweig.
  - `[x ...ws]` gegen `List(TypeOf(x))` ist nur unbekannt: Für `TypeOf(ws)/ElementType` gegen
    `TypeOf(x)` fehlt eine Regel über disjunkte Schranken (TODO).
  - `isNeverAssignable` behandelt eine offene Quelle selbst: Bewiesen ist „für keinen Aufrufer“, wenn
    sich die Schranken nicht überlappen und die Quelle einen Wert hat. `narrowExpectedTypeByFields` und
    `hasExpectedTypeError` übergeben die Quelle roh, die Empty-Prüfung in `narrowExpectedTypeByFields`
    geht denselben Weg. Damit ist Schritt 4 fertig.
  - Das Gesetz „was in A liegt, ist für A nie unzuweisbar“ fand zwei weitere Fehler: Auf Typebene wurde
    eine Eigenschaft von `Never` zu `Any` (ein Parameter unter `Not` wurde nach unten zu allem), und
    Typen ohne Wert (`List(Never)`, `[Never]`) waren nicht `Never` (siehe entscheidungen.md, „Ein Typ
    ohne Wert ist Never“).
  - Die Gesetze der Typalgebra laufen jetzt auch mit offenen Typen (Parameter verschiedener Schranken
    und Zugriffe darauf als Blätter des Generators). Gegen HEAD `a14c8d07` schlagen drei davon in Runde 3
    fehl. Sie fanden einen weiteren Fehler: Ein Schnitt mit Platzhaltern als Quelle gegen eine Union bekam
    das Nein der aufgelösten Schranke, bevor das Ziel in seine Zweige zerlegt wurde
    (`And(x Integer)` gegen `Or(Text And(x Integer))`).
  - Zähler: core-lib gleich wie nach Schritt 3, `stateMachine` `getTypeError` 1390 → 1502. yugioh,
    Beispiele und Language-Server-Snapshot unverändert.
