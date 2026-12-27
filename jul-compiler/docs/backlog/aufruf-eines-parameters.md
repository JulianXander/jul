# Aufruf eines Parameters: Rückgabetyp des Arguments statt der Schranke

Entwurf, ohne Entscheidung. Angestoßen von der Schranken-Sicht: Seit der Rumpf und die Argumente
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

`KeyOf`, die Längen-Terme ([laengen-terme.md](laengen-terme.md)) und `resolveValueTerms` lesen jeden
Platzhalter als Identität eines Werts. Solange ein Aufrufergebnis nur die Schranke trug, fiel das
nicht auf.

## Möglicher Weg

1. Die Einteilung einmal im Typmodell festlegen: Welcher Platzhalter bezeichnet einen Wert? Nur dort
   gibt es eine Wert-Identität (gleiche Schlüssel, gleiche Länge). Ein Typ-Platzhalter verhält sich
   wie ein Typ ohne Term. Prüfen, wo `ElementType` und `ValueType` heute fälschlich als Wert gelesen
   werden.
2. Darauf die Regel für Aufrufe: Jeder Aufgerufene, dessen Typ ein Platzhalter ist, liefert
   zusätzlich zum eingesetzten Rückgabetyp der Schranke den Rückgabetyp über den Platzhalter.
3. Klären, wie ein Schnitt mit Platzhalter-Choice gegen ein Ziel entschieden wird, das ein anderer
   Choice sicher verfehlt (der Pick-Fall), ohne eine stillschweigende Annahme über leere Schnitte.

Tests aus dem Versuch, die dann grün sein sollen: das Muster aus dynamic-form, die Annotation, der
Falschfehler mit `:> Integer`, dazu unverändert `KeyOf zweier Aufrufergebnisse sind verschiedene
Schlüssel` und die beiden Pick-Tests unter „Aufruf über einen Alias auf einen Funktionstyp“.
