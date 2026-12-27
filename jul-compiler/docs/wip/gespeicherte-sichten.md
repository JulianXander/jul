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
- **Schritt 2 angehalten** (27.12.2026), in einer Kopie probiert, nichts eingebaut:
  - Die vier Stellen im Checker, die das Ergebnis von `getLookupType` speichern (Feldpfad in
    `getNarrowedType`, Destructuring, Index- und Namenszugriff), lassen sich auf den rohen Zugriff
    umstellen. Die Existenz eines Felds muss dann weiter am Nachschlagetyp geprüft werden, in
    `getNarrowedType` entlang des ganzen Pfads (`l/1/m`): Auf dem offenen And liefert der Zugriff
    immer einen aufgeschobenen Knoten. Prüft man stattdessen am voll aufgelösten Typ, ist das
    strenger als bisher (32 rote Tests). Mit dieser Trennung ist die Suite grün.
  - Das reicht nicht: `q: TypeOf(v) = 5` nach `v = d/a` geht weiter durch, weil beim Einsetzen in
    die Signatur von `TypeOf` der Zugriff über das And neu ausgerechnet wird.
    `operations.access.evaluate` schlägt über `getLookupType` nach und rechnet auch bei
    unveränderten Operanden neu (`evaluateUnchanged`), so wird aus dem Zugriff die Schranke.
  - yugioh bricht schon mit den vier Checker-Stellen allein: 3 Fehler, 50 statt 0 Warnungen. Der
    rohe Zugriff über einer Verengung wird an den Verwendungsstellen ungenauer ausgewertet:
    `gameState/boards.map(…)` verliert, dass das Ergebnis nicht leer ist, `lastElement(gameState/chain)`
    bekommt `Empty` dazu, `node/turnChanges` wird in `mcts-ai.jul:198` zu `Fraction`. Ohne
    `evaluateUnchanged` und `getLookupType` in `evaluate` sind es 3 Fehler und 52 Warnungen.
    Dieselbe Wand wie Punkt 7 in [CHECKER-AUDIT.md](CHECKER-AUDIT.md).
  - Nächster Schritt: die drei yugioh-Fälle einzeln auf minimale Repros bringen und klären, warum
    die Auflösung von `access(And(TypeOf(p) X) k)` ungenauer ist als das sofortige Nachschlagen.
