---
sidebar_position: 3
slug: typen
---

# Typen

Ein Typ beschreibt, welche Werte erlaubt sind. Der Editor prüft ihn schon beim Tippen.

## Typguards

`name: Typ = Wert` prüft den Wert gegen den Typ. Passt er nicht, ist das ein Fehler. Danach hat der
Name diesen Typ, auch wenn der Wert genauer ist.

```jul live
alter: Integer = 36
log(alter)
```

:::tip
Fahre mit der Maus über `alter`: Der Typ ist `Integer`, nicht `36`.
:::

## Or

`Or(A B)` erlaubt Werte vom Typ `A` oder `B`. `Or([] Text)` ist Text oder Empty.

```jul live
wert: Or(Integer Text) = 7
ort: Or([] Text) = []
log(wert)
```

## And und Not

`And(A B)` erlaubt nur Werte, die zu `A` und zu `B` passen. `Not(A)` erlaubt alle Werte außer denen
von `A`.

```jul live
NichtNull = And(Integer Not(0))
teiler: NichtNull = 3
log(teiler)
```

## Zahlenbereiche

`GreaterInteger(n)` sind die ganzen Zahlen größer als `n`, `LessInteger(n)` die kleiner als `n`. `n`
selbst gehört nicht dazu. Ein Bereich entsteht mit `And`, eine Grenze mit `n` mit `Or`.

```jul live
Augen = And(GreaterInteger(0) LessInteger(7))
Prozent = And(Or(0 GreaterInteger(0)) Or(100 LessInteger(100)))
wurf: Augen = 5
anteil: Prozent = 100
log(wurf anteil)
```

:::tip
Ändere `5` in `7`: Der Editor meldet einen Fehler.
:::

## Typen für Kollektionen

`List(X)` ist eine Liste beliebiger Länge mit Elementen vom Typ `X`, `Dictionary(X)` ein Dictionary
mit beliebigen Feldern vom Typ `X`.

```jul live
zahlen: List(Integer) = [1 2 3]
punkte: Dictionary(Integer) = [ada = 3 grace = 5]
log(zahlen punkte)
```

Ein Record wie `[name: Text jahr: Integer]` nennt jedes Feld mit seinem Typ, ein Tupel wie
`[Integer Integer]` jede Position. Ein Wert hat genau diese Felder bzw. Elemente. Mit einem Namen
lässt sich ein Typ wiederverwenden. Typnamen beginnen per Konvention mit einem Großbuchstaben.

```jul live
Person = [name: Text jahr: Integer]
Punkt = [Integer Integer]
ada: Person = [name = §Ada§ jahr = 1815]
p: Punkt = [3 4]
log(ada p)
```

## Übung

Der Editor meldet einen Fehler: `buch` hat ein Feld, das `Buch` nicht nennt. Ergänze den Typ.

```jul live title="buch.jul"
Buch = [titel: Text]
buch: Buch = [titel = §Emma§ jahr = 1815]
```

```jul live title="buch.test.jul" readonly
(buch) = import(§./buch.jul§)

test(§titel ist Emma§ () => equal(buch/titel §Emma§))
test(§jahr ist 1815§ () => equal(buch/jahr 1815))
```
