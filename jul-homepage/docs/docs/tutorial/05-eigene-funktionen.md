---
sidebar_position: 5
slug: eigene-funktionen
---

# Eigene Funktionen

## Funktionen definieren

`(parameter: Typ) => Ergebnis` ist eine Funktion. Mit einem Namen wird sie aufgerufen wie eine
eingebaute, auch in Punktschreibweise.

```jul live
log = systemLog/write
double = (number: Integer) => multiply(number 2)
log(double(21))
log(21.double())
```

## Mehrere Parameter

Parameter werden durch Leerzeichen getrennt. Argumente können mit Namen übergeben werden, in der
Reihenfolge der Parameter. Eine Zahl, `true`, `false` oder `[]` ohne Namen ist bei mehreren Parametern
eine Warnung.

```jul live
log = systemLog/write
area = (width: Integer height: Integer) => multiply(width height)
side = 3
log(area(width = 3 height = 4))
log(area(side side))
```

## Rumpf über mehrere Zeilen

Steht nach dem `=>` ein Zeilenumbruch, folgt der Rumpf eingerückt darunter. Er kann eigene
Definitionen enthalten, das Ergebnis ist die letzte Zeile.

```jul live
log = systemLog/write
perimeter = (width: Integer height: Integer) =>
	sum = add(width height)
	multiply(sum 2)
log(perimeter(width = 3 height = 4))
```

## Rückgabetypen

`:> Typ` zwischen Parametern und `=>` legt fest, was eine Funktion liefert.

```jul live
log = systemLog/write
double = (number: Integer) :> Integer => multiply(number 2)
log(double(21))
```

## Reinheit

Eine Funktion ist rein (pure), wenn sie für dieselben Argumente immer dasselbe liefert und keine
Seiteneffekte hat. `log` ist ein Seiteneffekt. Der Pfeil vor dem Rückgabetyp sagt, was gilt: `->`
rein, `~>` unrein, `:>` lässt es offen. Bei `:>` ergibt sich die Reinheit aus dem Rumpf. Ein
Rumpf, der etwas Unreines aufruft, ist mit `->` ein Fehler.

Ruft man eine reine Funktion mit festen Werten auf, wird das Ergebnis schon beim Prüfen
ausgerechnet und ist der Typ des Aufrufs.

```jul live
log = systemLog/write
sum = (a: Integer b: Integer) -> Integer => add(a b)
show = (value: Integer) ~> Integer =>
	log(value)
	value
three = sum(a = 1 b = 2)
alsoThree = show(3)
log(three alsoThree)
```

:::tip
Fahre mit der Maus über `three`: Der Typ ist `3`. `alsoThree` hat nur den Typ `Integer`. Über
`double` im Abschnitt davor zeigt der Editor `->`, weil der Rumpf rein ist.
:::

## Verzweigung im Rumpf

Ein Parameter hat den Typ, den er nennt. Wertzweige brauchen deshalb keinen Typguard.

```jul live
log = systemLog/write
describe = (number: Integer) =>
	number ?
		[0] => §null§
		[1] => §eins§
		() => §viele§
log(describe(0) describe(1) describe(7))
```

Steht `?` als eigene Zeile im Rumpf, beendet ein passender Zweig die Funktion. Passt keiner, geht es
mit der nächsten Zeile weiter, der Wert hat dort den Typ ohne die Zweige davor. So wird ein
Sonderfall abgefangen, darunter steht der Normalfall.

```jul live
log = systemLog/write
absolute = (number: Integer) =>
	number.greaterInteger(-1) ?
		[true] => number
	subtract(0 number)
log(absolute(-3) absolute(4))

greet = (name: Or([] Text)) :> Text =>
	name ?
		[Empty] => §Hallo!§
	§Hallo, §(name)!§
log(greet([]) greet(§Ada§))
```

## Funktionen als Zweige

Die Zweige einer Verzweigung sind Funktionen. Auch eine eigene Funktion kann als Zweig stehen, sie
passt, wenn der Wert zu ihrem Parameter passt.

```jul live
log = systemLog/write
formatNumber = (n: Integer) => §Zahl §(n)§
display = (value: Or(Integer Text)) :> Text =>
	value ?
		formatNumber
		(text: Text) => text
log(display(3) display(§drei§))
```

## Funktionen als Argumente

`map` bildet jedes Element einer Liste mit einer Funktion ab, `filter` behält die Elemente, für die
die Funktion `true` liefert. Beide übergeben erst den Wert, dann seine Position. Wie die Parameter
heißen, ist frei.

```jul live
log = systemLog/write
numbers = [1 2 3 4]
log(numbers.map((value: Integer) => multiply(value 2)))
log(numbers.filter((value: Integer) => value.greaterInteger(2)))
log(numbers.map((number) => add(number 10)))
```

:::tip
Fahre mit der Maus über `map`, um die erwarteten Parameter zu sehen.
:::

## Übung

Ergänze `grade`, sodass sie ab 50 Punkten „bestanden“ liefert, sonst „durchgefallen“, und setze
`squares` auf die Quadrate von `numbers`.

```jul live title="functions.jul"
grade = (points: Integer) :> Text => §§
numbers = [1 2 3]
squares = numbers
```

```jul live title="functions.test.jul" readonly
(grade squares) = import(§./functions.jul§)

test(§75 Punkte bestehen§ () => assert(§Note für 75 Punkte§ equal(grade(75) §bestanden§)))
test(§50 Punkte bestehen§ () => assert(§Grenze zählt als bestanden§ equal(grade(50) §bestanden§)))
test(§49 Punkte fallen durch§ () => assert(§knapp unter der Grenze§ equal(grade(49) §durchgefallen§)))
test(§quadriert die Zahlen§ () => assert(§drei Quadrate§ equal(squares [1 4 9])))
```
