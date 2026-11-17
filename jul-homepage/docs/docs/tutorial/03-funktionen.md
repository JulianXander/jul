---
sidebar_position: 3
slug: funktionen
---

# Funktionen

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

Ergänze `begruessung`, sodass sie „Hallo, “ und den Namen liefert, und setze `quadrate` auf die
Quadrate von `zahlen`.

```jul live title="funktionen.jul"
begruessung = (name: Text) => §§
zahlen = [1 2 3]
quadrate = zahlen
```

```jul live title="funktionen.test.jul" readonly
(begruessung quadrate) = import(§./funktionen.jul§)

test(§begrüßt Ada§ () => equal(begruessung(§Ada§) §Hallo, Ada!§))
test(§begrüßt Grace§ () => equal(begruessung(§Grace§) §Hallo, Grace!§))
test(§quadriert die Zahlen§ () => deepEqual(quadrate [1 4 9]))
```
