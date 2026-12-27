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
4. **Quellen roh lesen.** Ein Concat als Quelle wird in `checkAssignability` aufgelöst
   (`checkAssignabilityForParameters` und die beiden Fälle in der Zuweisung): `[x ...ws]` gegen
   `List(Or(TypeOf(x) Integer))` meldet „Can not assign Text to TypeOf(x)“. Ebenso lösen
   `narrowExpectedTypeByFields` und `hasExpectedTypeError` die Quelle von `fitsNoCaller` selbst
   auf, beim erwarteten Typ eines Dictionary-Literals kann so ein Zweig der Union wegfallen. Seit
   Schritt 1 gehört auch `(p: [Integer Integer]) :> [TypeOf(p)/1 TypeOf(p)/2 Integer] => [...p 1]`
   dazu: Bisher passte es nur, weil `TypeOf(p)/1` `invalid` war, jetzt meldet die aufgelöste Quelle
   „Can not assign Integer to TypeOf(p)/1“.
5. **`upperBoundOf` nicht mehr exportieren.** Die verbleibenden Zugriffe (Felder, Elemente der
   Schranke) als Funktionen der Typalgebra anbieten, die roh nehmen. Dann kann außerhalb der
   Typalgebra niemand eine Sicht erzeugen, und die Marke `UpperBoundView` wird überflüssig.

## Schritt 5: Einteilung

Eine Sicht direkt zu speichern verhindert TypeScript schon (`TypeInfo.type: NoUpperBoundView`). Die
gespeicherten Sichten entstanden über Ableitungen: Ein Feld, ein Element, ein Alias einer Sicht oder das
Ergebnis von `dereference…` auf ihr ist ein gewöhnlicher `CompileTimeType` ohne Marke. Gegen solche
Ableitungen hilft nur, dass außerhalb der Typalgebra keine Sicht entsteht.

**Grundsatz:** Die Typalgebra gibt nach außen nur rohe Typen und Antworten. Wer die Gestalt eines offenen
Typs braucht, bekommt sie beschrieben: oben die Form der Schranke, darunter Zugriffe auf genau diesen
Wert (`describeCollectionByAccesses`, erweitert um Funktionen und Streams). So ein Typ ist roh und darf
gespeichert werden. Wer eine Antwort braucht (ist es eine Funktion, ein Literal, passt es in Boolean),
fragt die Typalgebra mit dem rohen Typ.

Stand 27.12.2026, 45 Aufrufe außerhalb von `type-algebra.ts` (ohne Tests):

1. **Lecks: Eine Ableitung der Sicht kann gespeichert werden.** Zuerst, mit rotem Test je Stelle.
   - `checker.ts`, Index- und Namenszugriff: Ohne Treffer auf dem rohen Typ wird auf der Sicht
     nachgeschlagen (`?? dereferenceIndexFromObject(…, sourceType)`), das Ergebnis wird der Typ des
     Ausdrucks.
   - `checker.ts`, Spread in einem Dictionary-Typ (`[...T]`): Die Felder der Schranke werden Felder des
     Literals.
   - `checker.ts`, `getSubjectNarrowedType`: Der verengte Typ des Subjekts entsteht aus der Sicht und wird
     zum Typ des Parameters im Zweig.
   - `checker.ts`, Funktionstyp eines offenen Verweises (`getCalledFunctionType`, Fall „anderer offener
     Verweis“): Die Funktion der Schranke wird zurückgegeben, ihr Rückgabetyp wird zum Typ des Aufrufs.
     Beschrieben wäre er `TypeOf(f)/ReturnType`.
   - Branch-Abdeckung (`createBranchCoverage` an zwei Stellen in `checker.ts`, `branch-coverage.ts`): Der
     Rest vor einem Zweig entsteht aus der Sicht der Argumente und verengt die Parameter im Zweig.
2. **Antworten über die Gestalt.** Ersetzt durch Fragen an die Typalgebra mit rohem Typ:
   ist eine Funktion (`checker.ts` dreimal, Vervollständigung), ist ein unendlicher Stream (`checker.ts`,
   `stream-lifetime.ts`), Gruppen einer Regex, kann Felder neben Empty haben, hat Elemente für einen Spread,
   ist sicher keine Kollektion, ist ein einzelner Wert, ist ein Boolean-Literal, Parameterliste für die
   Prüfung überzähliger Argumente, Feldsymbole für die Navigation, Laufzeittests des Branchings
   (`branch-dispatch.ts` dreimal), Feld eines importierten Moduls und Integer-Grenzen im Emitter.
3. **Quelle gegen ein festes Ziel** (`subtypeRelation(upperBoundOf(r), Boolean)`, Import gegen seinen
   deklarierten Typ, Typguard gegen Type, Funktion gegen eine beliebige Funktion, Integer und Float im
   Emitter): Ein Ja der Schranke gilt für jeden Wert, das ist korrekt. Die Typalgebra vergleicht einen
   offenen Parameter als Quelle ohnehin über seine Schranke, die Stellen übergeben den rohen Typ. Wo eine
   Rechnung als Quelle dann unbekannt bleibt, bekommt die Typalgebra die Regel, nicht der Aufrufer.
4. **Anzeige** (Meldungen JUL5010 und Dereferenzierung, Aufruftext für Meldungen, Hover und
   Vervollständigung im Language Server, Checker-Snapshot): eine Funktion, die den rohen Typ nimmt und den
   Text der Schranke liefert. Kein Typ verlässt sie.

Stand der Lecks (1):
- Index- und Namenszugriff: Der Rückfall auf die Sicht ist entfernt. Er griff weder in der Suite noch in
  yugioh noch in den Beispielen (gezählt in einer Kopie), ein roter Test war deshalb nicht möglich. Die
  Sicht bleibt dort nur für Fehlermeldung und die Prüfung, ob ein Feld nachweislich fehlt.
- Spread in einem Record-Typ: behoben, `[...TypeOf(x)]` hat die Felder als Zugriffe auf x.
- `getSubjectNarrowedType`: behoben, verengt wird der rohe Typ.
- `getCalledFunctionType`: behoben (Entscheidung „Wert- und Typ-Platzhalter, Identität am Wert“ in
  [entscheidungen.md](../entscheidungen.md)).
  Ein Parameter und ein Feld davon liefern ihren deklarierten Funktionstyp roh
  (`getCalledFunctionTypeOfOpen`), sonst antwortet die Typalgebra über die Schranke. Der Aufruf liefert
  zusätzlich `TypeOf(f)/ReturnType`. Die Prüfung überzähliger Argumente nimmt dieselbe Parameterliste.
- Branch-Abdeckung: kein Leck. `narrowArgumentType` schneidet jeden Teil mit dem rohen Typ des Arguments,
  das Ergebnis bleibt Teilmenge davon. Test `branch-rest-of-parameter-stays-this-parameter` als Wächter.

Stand von (3), (2) und (4):
- (3) umgesetzt: Die Relationen gegen Boolean, Import, Typguard und Funktion bekommen den rohen Typ. Integer
  und Float im Emitter fragen `isProvenSubtype`: Ein Ja gilt dort nur ohne Invalid in der Schranke, das
  `containsAnyType` des Emitters entfällt (Any als Quelle ist ohnehin unbekannt). Keine Regel fehlte.
- (2) umgesetzt, soweit die Antwort kein Typ ist: Region „Antworten über einen rohen Typ“ in
  `type-algebra.ts` (Stream ohne Ende, kann Stream enthalten, Any, Regex-Gruppen, Boolean-Literal, als Liste
  spreadbar, Felder neben Empty, Einzelwert, sicher keine Kollektion, Feld oder Position fehlt nachweislich,
  Prädikat in einem Typ, Integer-Hülle für den Emitter mit der Listenlänge des Targets als Parameter). Die
  Helfer dafür zogen aus Checker, Emitter und `stream-lifetime.ts` um. Ein beendeter Stream wird über
  `describeCollectionByAccesses` gelesen, der Sonderfall für Parameter entfällt.
- (4) umgesetzt im Compiler: `upperBoundToString`.
- Zähler core-lib: `upperBoundOf` 3762 → 2421, `assignabilityChecks` 6412 → 6445 (+0,5 %, rohe Quellen
  laufen über `describeBoundByAccesses`). Beispiele (JS und Meldungen), yugioh und Language-Server-Snapshot
  unverändert.
- Branch-Abdeckung umgesetzt: `createBranchCoverage` bekommt den rohen Typ der Argumente, die Stellen
  bleiben roh (eine offene Kollektion über `describeCollectionByAccesses`). Unerreichbar heißt „für keinen
  Aufrufer“ und fragt `upperBoundsOverlap`. Ob ein Kopf nur noch abgefangene Zweige der Quelle trifft,
  beantwortet `missesUncaughtChoices` über die Zweige der Schranke. `mapBoundType` löst keinen Platzhalter
  mehr auf. Typ-Snapshot, Beispiele, yugioh und Language-Server-Snapshot unverändert, Zähler core-lib
  `assignabilityChecks` +0,6 %, yugioh +0,9 % bei gleicher Laufzeit (je ein Lauf).
  - Verworfen: jede Stelle nach den Zweigen ihrer Schranke zerlegen (`Or(And(x []) And(x Integer))`), damit
    die Abdeckung die Zweige ohne Schranke sieht. Richtig, aber in yugioh `assignabilityChecks` +21 %,
    `upperBoundOf` +75 %, Laufzeit +11 %.
- Laufzeittests des Branchings umgesetzt: `branch-dispatch.ts` bekommt den rohen Typ und liest die Zweige
  der Schranke über `getUpperBoundChoices`, mit der Marke `UpperBoundView`. Die Gründe für den Rückfall
  auf `_branch` tragen Text statt Typen, der Kopf eines `assume` bleibt roh, das Ziel einer Relation ist
  dort als `NoUpperBoundView` getippt. Ein Feld eines Zweigs trägt die Marke nicht mehr. Der Dispatch
  liest daraus nur Literalwerte, das bleibt Disziplin. Zähler, Snapshots, Beispiele und das yugioh-Bundle
  unverändert.
- Feldsymbole für die Navigation umgesetzt: `getDeclaredFieldSymbols` liest bei einem Parameter die Zweige
  der Schranke über `getUpperBoundChoices`, gespeichert werden daraus nur Fundstellen.
- Language Server umgesetzt: `getResolvedType` liefert die Schranke ohne Alias mit der Marke
  (`getResolvedUpperBound`), die Vervollständigung zeigt Typen über `upperBoundToString`. Der Filter für
  Infix-Kandidaten bekommt den Wert vor dem Cursor roh, auch hinter dem Punkt, wo der Server bisher von
  Hand den deklarierten Typ eines Parameters einsetzte. Zwei neue Wächtertests in `completion.test.ts`.
- Messung gepaart, `511339cf` (vor Schritt 5) gegen `348288ae`, je drei Läufe abwechselnd an yugioh:
  29,5 / 32,5 / 31,3 s gegen 31,7 / 30,2 / 29,1 s, der Unterschied liegt im Rauschen. Zähler:
  `upperBoundOf` 5,15 → 1,84 Mio. (−64 %), `assignabilityChecks` 5,344 → 5,394 Mio. (+0,9 %), `inferType`
  gleich. Language Server gegen den letzten gespeicherten Lauf: tippen → diagnostics 412 → 395 ms,
  completion 2,37 → 2,30 ms.
- `getCalledFunctionType` und die Prüfung überzähliger Argumente brauchen `upperBoundOf` nicht mehr
  (`getCalledFunctionTypeOfOpen`). Außerhalb der Typalgebra ruft keine Produktivdatei
  `upperBoundOf` mehr auf.
- Offen: die Tests der Funktion selbst in `type-algebra.test.ts`, die Typen vergleichen statt Text.
  `checker.test.ts` und der Checker-Snapshot zeigen über `upperBoundToString` an.

Reihenfolge: erst die Lecks (1), dann (3), (2) und (4), danach `upperBoundOf` nicht mehr exportieren. Die
Marke `UpperBoundView` bleibt innerhalb der Typalgebra, solange sie dort Verwechslungen verhindert.

## Stand

- **Schritt 1 umgesetzt** (27.12.2026). `accessOpenTypeValue` in `checker/type-algebra.ts`, für Namen
  aus `dereferenceNameFromObjectType`, für Positionen aus dem neuen `dereferenceIndexFromObjectType`
  (Fall `typeOf` in `dereferenceIndexFromObject`). Ob ein Name ein Feld ist, entscheidet die Menge
  `typePropertyNames`: Außer diesen Namen kennt `typePropertyAccess` nur Felder eines Records und
  Parameter, und die hat der Wert genauso.
  - Verworfen: die Schranke lesen und nur bei einem Record vereinheitlichen. `upperBoundOf`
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
  - Zähler in yugioh: `upperBoundOf` 4,99 → 5,12 Mio. (+2,6 %), `assignabilityChecks` 4,91 → 5,05 Mio.
    (+2,9 %). Laufzeit gepaart messen, wenn alle Schritte fertig sind.
- **Schritt 3 umgesetzt** (27.12.2026). `describeRecordByAccesses` in `checker/type-algebra.ts`, beim
  Dictionary-Spread einer Quelle mit Platzhalter. Jedes Feld der Schranke wird zum Zugriff auf die
  Quelle. In einer Union von Records behält ein Zweig für die Felder, die nicht in allen Zweigen mit
  demselben Typ stehen, zusätzlich seinen Feldtyp (`And(TypeOf(s)/a Integer)`). Sonst wäre jeder
  Zugriff die Union aller Zweige, und die Zweige wären nicht mehr zu unterscheiden.
  - Zähler: core-lib +2 % (`upperBoundOf` 3708 → 3786), im Stressmuster `stateMachine`
    `assignabilityChecks` 651 → 1390 gegenüber HEAD. Die Zugriffe laufen einzeln gegen jeden Zweig von
    `UiState`. Das And für Felder, die in allen Zweigen gleich sind, wegzulassen, brachte nur 1490 →
    1390. yugioh, Beispiele und Language-Server-Snapshot unverändert.
- **Schritt 4 umgesetzt** (27.12.2026). Die Teile einer offenen Quelle werden als Zugriffe auf
  sie gelesen (`describeCollectionByAccesses`), für Record, Tupel, Liste, Dictionary und Stream. Damit
  liest `checkAssignability` eine Aneinanderreihung als Quelle (`describeOperationSource`), ebenso
  `checkAssignabilityForParameters` und den Spread eines Parameters als Argumentliste.
  - Die Form einer Quelle entscheidet in `concatFromTypes`, nicht ob sie Platzhalter enthält
    (`hasOpenShape`): `[x]` mit offenem x hat eine feste Form.
  - `concatFromTypes` las jede Quelle mit `readAsType`, gemeint war nur, die TypeOf-Hülle zu entfernen. Aus
    dem Parameter x in `[x]` wurde so der Typwert x, aus einem Funktionstyp ein Prädikat
    (`resolveConcatSource`).
  - Älterer Fehler: Ein Platzhalter als Quelle gegen eine offene Union wurde nur über seine Schranke
    verglichen, `(x: Text) :> Or(TypeOf(x) Integer) => x` meldete einen Fehler. Jetzt zuerst roh gegen
    jeden Zweig.
  - `[x ...ws]` gegen `List(TypeOf(x))` ist nur unbekannt: Für `TypeOf(ws)/ElementType` gegen
    `TypeOf(x)` fehlt eine Regel über disjunkte Schranken (TODO).
  - `fitsNoCaller` behandelt eine offene Quelle selbst: Bewiesen ist „für keinen Aufrufer“, wenn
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
  - Zähler: core-lib gleich wie nach Schritt 3, `stateMachine` `assignabilityChecks` 1390 → 1502. yugioh,
    Beispiele und Language-Server-Snapshot unverändert.
