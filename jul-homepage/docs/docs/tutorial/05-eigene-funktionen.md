---
sidebar_position: 5
slug: eigene-funktionen
---

# Eigene Funktionen

## Funktionen definieren

`(parameter: Typ) => Ergebnis` ist eine Funktion. Mit einem Namen wird sie aufgerufen wie eine
eingebaute, auch in Punktschreibweise.

```jul live
double = (zahl: Integer) => multiply(zahl 2)
log(double(21))
log(21.double())
```

## Mehrere Parameter

Parameter werden durch Leerzeichen getrennt. Argumente können mit Namen übergeben werden, in der
Reihenfolge der Parameter.

```jul live
flaeche = (breite: Integer hoehe: Integer) => multiply(breite hoehe)
log(flaeche(3 4))
log(flaeche(breite = 3 hoehe = 4))
```

## Rumpf über mehrere Zeilen

Steht nach dem `=>` ein Zeilenumbruch, folgt der Rumpf eingerückt darunter. Er kann eigene
Definitionen enthalten, das Ergebnis ist die letzte Zeile.

```jul live
umfang = (breite: Integer hoehe: Integer) =>
	summe = add(breite hoehe)
	multiply(summe 2)
log(umfang(3 4))
```

## Rückgabetypen

`:> Typ` zwischen Parametern und `=>` legt fest, was eine Funktion liefert.

```jul live
verdoppeln = (zahl: Integer) :> Integer => multiply(zahl 2)
log(verdoppeln(21))
```

## Reinheit

Eine Funktion ist rein (pure), wenn sie für dieselben Argumente immer dasselbe liefert und keine
Seiteneffekte hat. `log` ist ein Seiteneffekt. Der Pfeil vor dem Rückgabetyp sagt, was gilt: `->`
rein, `~>` unrein, `:>` lässt es offen. Bei `:>` ergibt sich die Reinheit aus dem Rumpf. Ein
Rumpf, der etwas Unreines aufruft, ist mit `->` ein Fehler.

Ruft man eine reine Funktion mit festen Werten auf, wird das Ergebnis schon beim Prüfen
ausgerechnet und ist der Typ des Aufrufs.

```jul live
summe = (a: Integer b: Integer) -> Integer => add(a b)
ausgeben = (wert: Integer) ~> Integer =>
	log(wert)
	wert
drei = summe(1 2)
auchDrei = ausgeben(3)
log(drei auchDrei)
```

:::tip
Fahre mit der Maus über `drei`: Der Typ ist `3`. `auchDrei` hat nur den Typ `Integer`. Über
`verdoppeln` im Abschnitt davor zeigt der Editor `->`, weil der Rumpf rein ist.
:::

## Verzweigung im Rumpf

Ein Parameter hat den Typ, den er nennt. Wertzweige brauchen deshalb keinen Typguard.

```jul live
beschreibe = (zahl: Integer) =>
	?(zahl)
		[0] => §null§
		[1] => §eins§
		() => §viele§
log(beschreibe(0) beschreibe(1) beschreibe(7))
```

Steht `?` als eigene Zeile im Rumpf, beendet ein passender Zweig die Funktion. Passt keiner, geht es
mit der nächsten Zeile weiter, der Wert hat dort den Typ ohne die Zweige davor. So wird ein
Sonderfall abgefangen, darunter steht der Normalfall.

```jul live
betrag = (zahl: Integer) =>
	?(zahl.greaterInteger(-1))
		[true] => zahl
	subtract(0 zahl)
log(betrag(-3) betrag(4))

gruss = (name: Or([] Text)) :> Text =>
	?(name)
		[Empty] => §Hallo!§
	§Hallo, §(name)!§
log(gruss([]) gruss(§Ada§))
```

## Funktionen als Zweige

Die Zweige einer Verzweigung sind Funktionen. Auch eine eigene Funktion kann als Zweig stehen, sie
passt, wenn der Wert zu ihrem Parameter passt.

```jul live
alsZahl = (n: Integer) => §Zahl §(n)§
anzeige = (wert: Or(Integer Text)) :> Text =>
	?(wert)
		alsZahl
		(text: Text) => text
log(anzeige(3) anzeige(§drei§))
```

## Funktionen als Argumente

`map` bildet jedes Element einer Liste mit einer Funktion ab, `filter` behält die Elemente, für die
die Funktion `true` liefert. Beide rufen die Funktion mit dem Parameter `value` auf, der Parameter
muss deshalb so heißen. `(zahl = value)` gibt ihm einen anderen Namen.

```jul live
zahlen = [1 2 3 4]
log(zahlen.map((value: Integer) => multiply(value 2)))
log(zahlen.filter((value: Integer) => value.greaterInteger(2)))
log(zahlen.map((zahl = value) => add(zahl 10)))
```

:::tip
Fahre mit der Maus über `map`, um die erwarteten Parameter zu sehen.
:::

## Übung

Ergänze `note`, sodass sie ab 50 Punkten „bestanden“ liefert, sonst „durchgefallen“, und setze
`quadrate` auf die Quadrate von `zahlen`.

```jul live title="funktionen.jul"
note = (punkte: Integer) :> Text => §§
zahlen = [1 2 3]
quadrate = zahlen
```

```jul live title="funktionen.test.jul" readonly
(note quadrate) = import(§./funktionen.jul§)

test(§75 Punkte bestehen§ () => equal(note(75) §bestanden§))
test(§50 Punkte bestehen§ () => equal(note(50) §bestanden§))
test(§49 Punkte fallen durch§ () => equal(note(49) §durchgefallen§))
test(§quadriert die Zahlen§ () => deepEqual(quadrate [1 4 9]))
```
