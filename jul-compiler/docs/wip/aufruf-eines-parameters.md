# Aufruf eines Parameters: Rückgabetyp des Arguments statt der Schranke

Plan, entschieden am 27.12.2026 (Entscheidungen unten). Angestoßen von der Schranken-Sicht: Seit der Rumpf und die Argumente
roh geprüft werden (für jeden Aufrufer), zeigt sich die Lücke als Warnung in
`jul-examples/ui/dynamic-form`.

## Lücke

Ein Aufruf, dessen Aufgerufener ein Parameter ist, bekommt den Rückgabetyp der Schranke, mit den
Argumenten eingesetzt (`getCalledFunctionType` auf der Schranke). Die Verbindung zum übergebenen
Argument geht dabei verloren (JUL5010 in `jul-examples/ui/dynamic-form` seit der rohen
Argumentprüfung):

```jul
f = (element read: (input: Any) :> Any) =>
	create$(TypeOf(read)/ReturnType element.read())
```

`element.read()` ist hier `Any`, nicht `TypeOf(read)/ReturnType`. Gegen das rohe Ziel
`TypeOf(read)/ReturnType` lässt sich `Any` nicht beweisen, JUL5010. Dieselbe Lücke:

- `value$.push(element.read())` in derselben Funktion, mit `value$` vom Typ
  `Stream(TypeOf(read)/ReturnType)`: Seit der Empfänger roh gelesen wird, verlangt `push` den Werttyp
  des rohen Streams, `element.read()` ist aber `Any` (JUL5010, Zeile 18 in dynamic-form).
- `x: TypeOf(read)/ReturnType = read(1)` ist unbewiesen (JUL5010, auch vor der Schranken-Sicht).
- `jul-examples/core-lib/aggregate` gibt `fn(prev values.getElement(index) index)` gegen den
  deklarierten Rückgabetyp `TypeOf(fn)/ReturnType` zurück (JUL5010 seit der rohen Rumpfprüfung). Dort
  steckt zusätzlich ein echter Fund: Der erste Arm gibt `curr` zurück, das ohne Typ nichts mit dem
  Rückgabetyp von `fn` zu tun hat.
- Mit `read: (input: Any) :> Integer` meldet `create$(TypeOf(read)/ReturnType read(1))` einen
  Fehler (JUL5050, `Can not assign Integer to TypeOf(read)/ReturnType`). Das ist ein Falschfehler:
  Für jeden Aufrufer liefert `read(1)` einen Wert vom Rückgabetyp des übergebenen Arguments.

## Erster Versuch, zurückgenommen

Der Aufruf eines Parameters lieferte `And(Rückgabe der Schranke TypeOf(read)/ReturnType)`. Die Regel
selbst ist richtig: Eine Probe mit `(input) => input` als Argument ergab für `ReturnType` dessen
Schranke (`Any`, bei `(input: Integer) => input` `Integer`), also eine echte obere Schranke. Drei
Folgen zeigten aber, dass ihr Fundament fehlt:

- `KeyOf(make())` an zwei Stellen (`k: KeyOf(make())`, Rückgabe `KeyOf(make())`) galt als derselbe
  Typ, zwei Aufrufe hätten damit dieselben Schlüssel. Vorher bekam `KeyOf(Dictionary(Integer))` je
  Aufruf einen frischen Term (`getKeyOfFromType`), über den Platzhalter `TypeOf(make)/ReturnType`
  nicht mehr.
- `x: Text = p([1 2])` mit `p: (values: List(Any)) :> TypeOf(values)/ElementType` meldete nur noch
  unbewiesen: `And(Or(1 2) TypeOf(p)/ReturnType)` gegen `Text` ergibt kein sicheres Nein, weil der
  Platzhalter-Choice unbekannt bleibt.
- Die Regel galt nur für einen Parameter als Aufgerufenen, nicht für `obj/cb(x)` oder einen anderen
  Aufgerufenen, dessen Typ ein Platzhalter ist.

Die Flicken dafür (ein frischer Term für `KeyOf` über `valueAsType`, „ein disjunkter Choice macht
den Schnitt unpassend“) waren nicht sauber: Der frische Term entsteht bei jeder Auswertung neu, und
die Schnitt-Regel setzt stillschweigend voraus, dass der Schnitt für einen Aufrufer nicht leer ist.

## Ursache

Der Checker unterscheidet nicht zwischen Platzhaltern, die genau einen Wert bezeichnen, und solchen,
die einen Typ mit vielen Werten bezeichnen:

- einen Wert: `TypeOf(d)` (ein Parameter), ein Feld davon
- einen Typ: `TypeOf(read)/ReturnType`, `TypeOf(values)/ElementType`, `TypeOf(s$)/ValueType`

`KeyOf`, die Längen-Terme ([laengen-terme.md](../backlog/laengen-terme.md)) und `resolveValueTerms` lesen jeden
Platzhalter als Identität eines Werts. Solange ein Aufrufergebnis nur die Schranke trug, fiel das
nicht auf.

## Entscheidungen

1. **Wert oder Typ entscheidet der Pfad.** Ein Platzhalter bezeichnet genau einen Wert, wenn er ein
   Parameter ist oder ein Feld- bzw. Index-Zugriff auf einen solchen Wert (`TypeOf(d)`, `TypeOf(d)/name`,
   `TypeOf(d)/1`). Läuft sein Pfad über eine Eigenschaft des Typs (`ElementType`, `ValueType`,
   `ReturnType`, `ParamsType`, die Menge `typePropertyNames`), bezeichnet er einen Typ mit vielen
   Werten. Nur ein Wert-Platzhalter hat eine Identität: gleiche Schlüssel (`KeyOf`), gleiche Länge,
   ein Wert-Term in `resolveValueTerms`. Ein Typ-Platzhalter verhält sich wie ein Typ ohne Term.
2. **Ein Platzhalter kann seine ganze Schranke sein.** Für eine Relation mit einem Schnitt aus festem Teil
   und Platzhalter als Quelle (`And(Or(1 2) TypeOf(p)/ReturnType)` gegen `Text`) gilt: Ein Aufrufer kann
   ein Argument übergeben, das die Schranke voll ausschöpft (eine Funktion, deren Rückgabetyp genau die
   Schranke ist). Passt der Schnitt mit der Schranke nachweislich nicht und hat er einen Wert, passt die
   Quelle nicht für jeden Aufrufer, das ist ein Fehler. Dieselbe Regel nutzt `fitsNoCaller` seit Schritt 4
   der gespeicherten Sichten. Die Annahme steht hier ausdrücklich, damit sich eine Stelle darauf berufen
   kann.

## Schritte

1. Sonden in einer Kopie: beide Regeln und die Regel für Aufrufe (Schritt 4) zusammen, mit den Tests
   unten. Erst wenn die Sonden grün sind und die Zähler tragbar, wird umgebaut.
2. Einteilung im Typmodell: eine Funktion in der Typalgebra, die sagt, ob ein Platzhalter einen Wert
   bezeichnet. `getKeyOfFromType`, die Längen-Terme und `resolveValueTerms` fragen sie. Prüfen, wo
   `ElementType` und `ValueType` heute als Wert gelesen werden.
3. Schnitt mit Platzhalter als Quelle nach Entscheidung 2, mit eigenem roten Test (der Pick-Fall:
   `x: Text = v` mit `v: And(Or(1 2) TypeOf(p)/ReturnType)` ist heute nur unbewiesen, JUL5010).
4. Aufruf über einen Platzhalter: Jeder Aufgerufene, dessen Typ ein Platzhalter ist (Parameter, Feld
   eines Parameters), liefert zusätzlich zum eingesetzten Rückgabetyp der Schranke den Rückgabetyp über
   den Platzhalter (`And(Rückgabe der Schranke TypeOf(f)/ReturnType)`). Damit fallen die zwei Aufrufe
   von `upperBoundOf` an `getCalledFunctionType` weg (siehe [gespeicherte-sichten.md](gespeicherte-sichten.md)).
5. Messen gepaart gegen den Stand vor Schritt 2, dynamic-form und aggregate ohne JUL5010 (in aggregate
   bleibt der echte Fund `=> curr`).

Tests aus dem Versuch, die dann grün sein sollen: das Muster aus dynamic-form, die Annotation, der
Falschfehler mit `:> Integer`, dazu unverändert `KeyOf zweier Aufrufergebnisse sind verschiedene
Schlüssel` und die beiden Pick-Tests unter „Aufruf über einen Alias auf einen Funktionstyp“.

## Stand

- 27.12.2026: Plan angelegt, Sonden laufen.
- 27.12.2026: Sonden grün (Kopie, nicht im Repo). Gebaut wurde:
  - Aufrufregel im Fall `functionCall` des Checkers: Ist der Aufgerufene ein Platzhalter (Parameter,
    Feld eines Parameters), ist das Ergebnis `And(Rückgabe der Schranke TypeOf(f)/ReturnType)`,
    **unnormalisiert**. Die Normalisierung kürzt den Schnitt auf den Platzhalter (dessen Schranke ist
    die Rückgabe der Schranke), dann fehlt einem lokalen `d = make()` das Dictionary, an dem sein
    Schlüssel-Term hängt.
  - Entscheidung 2 im Fall `and` von `checkAssignabilityByStructure`: Ist die Schranke des Schnitts
    nicht Never und passt sie nachweislich nicht, ist das Ergebnis Nein, nur gegen ein Ziel ohne
    Platzhalter.
  - Entscheidung 1: `isTypePlaceholder` (ein Pfad über `typePropertyNames`). `getKeyOfFromType` lässt
    Typ-Platzhalter im Schnitt weg (die übrigen Choices tragen die Schlüssel), ein bloßer
    Typ-Platzhalter liefert die Schlüssel seiner Schranke. `withExpressionValueTerm` gibt einem Wert,
    dessen Schnitt nur Typ-Platzhalter offen hat, seinen Term. Die Längen-Terme brauchten nichts:
    `getParameterAccessPath` nimmt Pfade über `TypeOf(…)` schon heute nicht.
  - Ergebnis: Die Fälle aus dynamic-form (`create$`, `push`), die Annotation, der Falschfehler mit
    `:> Integer` und der Aufruf über ein Feld sind ohne Meldung. Die Pick-Tests sind grün, KeyOf
    über lokale Werte wie auf HEAD. Suite grün bis auf die Zähler-Baseline (core-lib `upperBoundOf`
    +11, `assignabilityChecks` +7, Checker-Snapshot unverändert) und
    `call-of-function-parameter-returns-declared-return-type`: Der abgeleitete Rückgabetyp heißt
    jetzt `And(Integer TypeOf(g)/ReturnType)`. Beispiele unverändert bis auf dynamic-form (ohne
    Warnung). In aggregate bleibt nur der echte Fund `=> curr`. yugioh: Meldungen identisch, 911
    Tests grün.
  - Fund: `KeyOf zweier Aufrufergebnisse sind verschiedene Schlüssel` prüft nicht, was er behauptet.
    `KeyOf(make())` in der Signatur ruft `make` als Any auf (JUL5011), JUL5100 kommt von `Text`
    gegen KeyOf. Schritt 2 ersetzt ihn durch einen Test mit zwei lokalen Ergebnissen (`a = make()`,
    `b = make()`, ein Schlüssel von `b` als `KeyOf(a)` ist JUL5000, in der Sonde so gemeldet).
  - Offen für den Umbau: die Anzeige des abgeleiteten Rückgabetyps, `getKeyOfFromType` über die
    Schranke ohne `upperBoundOf`, die zwei Aufrufe von `upperBoundOf` in `getCalledFunctionType`.
    Unabhängig davon ist `LengthOf` zweier lokaler Werte schon auf HEAD unbewiesen.
  - Bench yugioh, gepaart Sonde/HEAD (`4d5d64ed`) im Wechsel, ohne `--save`: Zähler praktisch gleich
    (`upperBoundOf` 1 843 960 gegen 1 842 778, +0,06 %, `assignabilityChecks` 5 393 618 gegen
    5 393 640). parse+check 27,1/27,0 s gegen 26,6/25,5 s, geteilt 1443/1530 ms gegen 1415/1339 ms.
    Bei gleichen Zählern ist das vermutlich Rauschen, die Richtung war aber beide Male dieselbe. Nach
    dem Umbau mit mehr Läufen wiederholen (Schritt 5).
- 27.12.2026, Schritt 2 begonnen (Kopie):
  - Auch ohne Aufrufregel gibt es Werte mit Typ-Platzhalter, etwa `a = values.findFirst(…)` im Rumpf
    (`TypeOf(values)/ElementType`). Roter Fall auf HEAD: Zwei solche Ergebnisse `a` und `b` haben
    angeblich dieselbe Länge (`i: LengthOf(TypeOf(a)) = b.length()` geht durch), weil der Term am Typ
    hängt statt am Wert.
  - Die Einteilung allein (Typ-Platzhalter ohne Identität bei `KeyOf` und `LengthOf`) behebt das,
    nimmt aber auch derselben Bindung ihre Identität: `LengthOf(TypeOf(a))` gegen `a.length()` ist dann
    unbewiesen, `a.mapDictionary((value key) => key)` meldet JUL5050.
  - Ursache des JUL5050, schon auf HEAD: Ein Dictionary ohne Term bekommt bei jeder Auswertung von
    `KeyOf` einen frischen Term (`getKeyOfFromType`, Fall `dictionary`). Erwarteter und erschlossener
    Schlüssel im selben Aufruf passen dann nicht zusammen. Auf HEAD meldet
    `f = (make: () :> Dictionary(Integer)) => make().mapDictionary((value key) => key)` deshalb JUL5050,
    ein Falschfehler.
  - Folgerung: Die Identität muss am Wert entstehen, einmal je Ausdruck, nicht je Auswertung. Ein
    Aufrufergebnis bekommt einen Term je Aufrufausdruck (statt dass `withExpressionValueTerm` ihn
    entfernt), eine Bindung mit Typ-Platzhalter ihren Pfad-Term über einen Schnitt mit der Schranke
    (`And(Schranke mit Term, Platzhalter)`, wie das Ergebnis der Aufrufregel). Der frische Term in
    `getKeyOfFromType` entfällt dann.
- 27.12.2026, Schritt 2 umgesetzt (im Repo, nicht committet):
  - `isTypePlaceholder` (nur Pfade über `typePropertyNames`; ein Bereichszugriff wie `values.slice(1)`
    ist ein Wert, das hatte der erste Prototyp falsch). `getKeyOfFromType` und `getLengthOfSource`
    behandeln einen Typ-Platzhalter wie einen Typ ohne Term (Schranke mit frischem Term), im Schnitt
    tragen die übrigen Choices.
  - `withExpressionValueTerm` fragt `canTakeValueTerm`. Ein Aufrufergebnis bekommt einen Term je
    Aufrufausdruck (`getPathLengthTerm(expression …)`), ein Wert vom Typ eines Typ-Platzhalters
    seinen Term über `And(Schranke mit Term, Platzhalter)` (`withValueTerm`).
  - Der frische Term je Auswertung in `getKeyOfFromType` bleibt für Typen ohne Wert (eine Annotation
    `KeyOf(Dictionary(Integer))`): Dort ist „keine Identität“ richtig. Werte bekommen ihren Term jetzt
    am Ausdruck, der Falschfehler ist damit weg.
  - Tests: `mapDictionary auf dem Ergebnis eines Funktionsparameters` (vorher JUL5050), Block
    „Identität eines Werts mit Typ-Platzhalter“ (zwei Ergebnisse ohne gleiche Länge, vorher
    bewiesen; `hasField` verengt dieselbe Bindung, vorher JUL5000), der KeyOf-Test zweier
    Aufrufergebnisse mit zwei lokalen Ergebnissen neu geschrieben.
  - Suite, Typprüfung, build-all, Language Server (238 Tests, Snapshot unverändert) grün. Beispiele
    und yugioh mit denselben Meldungen, 911 Tests grün, Bundle von yugioh byte-gleich.
  - Zähler core-lib `upperBoundOf` 2547 → 2618, `assignabilityChecks` 6485 → 6506. yugioh
    `upperBoundOf` +1,5 %, `assignabilityChecks` +0,75 %. Zeit gepaart (je zweimal, Kopie gegen HEAD):
    parse+check 27,7/26,9 s gegen 26,1/26,1 s, geteilt 1851/1669 ms gegen 1647/1641 ms, mit `--save`
    27,5 s und 1780 ms.
  - Profil (`09e3574a` gegen den Stand davor, Kopien nebeneinander): voller Lauf 27,2/27,7 s gegen
    27,5/27,6 s, geteilter Lauf (je 12 Durchläufe, Median) 1680/1626 ms gegen 1669/1662 ms. Im Profil
    des geteilten Laufs +0,9 % Gesamtzeit, breit verteilt, ohne Schwerpunkt. Die Abweichung im Bench
    war Rauschen der Maschine, zu senken gibt es nichts.
- 27.12.2026, Schritt 3 umgesetzt (im Repo, nicht committet): Im Fall `and` von
  `checkAssignabilityByStructure` ist ein Nein der Schranken das Ergebnis, wenn der Schnitt mit den
  Schranken einen Wert hat und das Ziel keinen Platzhalter enthält. Tests im Block „Schnitt mit
  Platzhalter als Quelle“ (zwei vorher rot, unbewiesen statt Fehler; Schutz für „passt“ und für
  einen Schnitt ohne Wert). Regel in `typsystem.md` unter Rigid. Suite mit unveränderter
  Zähler-Baseline, Language Server, Beispiele und yugioh unverändert. Bench mit `--save`: yugioh
  `upperBoundOf` 1 869 917 → 1 868 816, `assignabilityChecks` 5 433 850 → 5 432 623, parse+check
  26,6 s, geteilt 1698 ms. Neu im TODO: Ein Zugriff auf eine Typ-Eigenschaft als Wert hat den Typ Any
  statt Type (JUL5010 bei `And(Or(1 2) TypeOf(p)/ReturnType)` in einer Signatur).
- 27.12.2026, Schritt 4 umgesetzt (im Repo, nicht committet):
  - Aufrufregel im Fall `functionCall`: Ein offener Aufgerufener (`isOpenCallee`: Parameter, Feld
    davon) liefert `And(Rückgabe der Schranke TypeOf(f)/ReturnType)`, unnormalisiert
    (`withArgumentReturnType`).
  - `getCalledFunctionType` fragt für einen offenen Aufgerufenen `getCalledFunctionTypeOfOpen` in der
    Typalgebra. Ein Parameter und ein Feld- oder Indexzugriff darauf liefern ihren deklarierten
    Funktionstyp roh, sonst antwortet die Schranke. Behebt nebenbei einen Falschfehler auf HEAD:
    `g = (x: Integer o: [f: (a: TypeOf(x)) :> Any]) => o/f(x)` meldete JUL5050, weil die angenäherte
    Schranke an der Parameterposition `Never` hatte. Die Prüfung überzähliger Argumente nimmt dieselbe
    Parameterliste, der zweite Aufruf von `upperBoundOf` entfällt.
  - Tests im Block „Aufruf über einen Platzhalter“: Annotation, `create$` und `push` wie in
    dynamic-form, genauere Schranke (vorher JUL5050), Aufruf über ein Feld (vorher JUL5010), die zwei
    Feldfälle mit offenem Parametertyp (einer vorher JUL5050), Schutz für die Schranke des
    Rückgabetyps. `call-of-function-parameter-returns-declared-return-type` prüft jetzt die Anzeige
    (`toDisplayType`, `(g: () :> Integer) :> Integer`), roh heißt der Rückgabetyp
    `And(Integer TypeOf(g)/ReturnType)`.
  - Suite, Typprüfung, build-all, Language Server (238, Snapshot unverändert) grün. dynamic-form ohne
    Warnung, aggregate nur noch mit dem echten Fund `=> curr` (im TODO), sonst Beispiele und yugioh
    mit denselben Meldungen, 911 Tests grün, Bundle von yugioh byte-gleich. Zähler core-lib
    `upperBoundOf` 2618 → 2632, `assignabilityChecks` 6506 → 6513, Stress-Gate `upperBoundOf` 468 → 466.
  - Bench mit `--save`: yugioh `upperBoundOf` 1 868 816 → 1 871 621 (+0,15 %), `assignabilityChecks`
    5 432 623 → 5 433 828, parse+check 27,9 s (vorher 26,6 s, ein Lauf), geteilt 1701 ms (vorher 1698).
    Bei fast gleichen Zählern und gleichem geteilten Lauf vermutlich Rauschen, Schritt 5 misst gepaart.
