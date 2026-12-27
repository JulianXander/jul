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
