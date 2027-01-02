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
log = systemLog/write
age: Integer = 36
log(age)
```

:::tip
Fahre mit der Maus über `age`: Der Typ ist `Integer`, nicht `36`.
:::

## Or

`Or(A B)` erlaubt Werte vom Typ `A` oder `B`. `Or([] Text)` ist Text oder Empty.

```jul live
log = systemLog/write
value: Or(Integer Text) = 7
city: Or([] Text) = []
log(value)
```

## And und Not

`And(A B)` erlaubt nur Werte, die zu `A` und zu `B` passen. `Not(A)` erlaubt alle Werte außer denen
von `A`.

```jul live
log = systemLog/write
NonZero = And(Integer Not(0))
divisor: NonZero = 3
log(divisor)
```

## Zahlenbereiche

`GreaterInteger(n)` sind die ganzen Zahlen größer als `n`, `LessInteger(n)` die kleiner als `n`. `n`
selbst gehört nicht dazu. Ein Bereich entsteht mit `And`, eine Grenze mit `n` mit `Or`.

```jul live
log = systemLog/write
Die = And(GreaterInteger(0) LessInteger(7))
Percent = And(Or(0 GreaterInteger(0)) Or(100 LessInteger(100)))
roll: Die = 5
share: Percent = 100
log(roll share)
```

:::tip
Ändere `5` in `7`: Der Editor meldet einen Fehler.
:::

## Typen für Kollektionen

`List(X)` ist eine Liste beliebiger Länge mit Elementen vom Typ `X`, `Dictionary(X)` ein Dictionary
mit beliebigen Feldern vom Typ `X`.

```jul live
log = systemLog/write
numbers: List(Integer) = [1 2 3]
scores: Dictionary(Integer) = [ada = 3 grace = 5]
log(numbers scores)
```

Ein Record wie `[name: Text year: Integer]` nennt jedes Feld mit seinem Typ, ein Tupel wie
`[Integer Integer]` jede Position. Ein Wert hat genau diese Felder bzw. Elemente. Mit einem Namen
lässt sich ein Typ wiederverwenden. Typnamen beginnen per Konvention mit einem Großbuchstaben.

```jul live
log = systemLog/write
Person = [name: Text year: Integer]
Point = [Integer Integer]
ada: Person = [name = §Ada§ year = 1815]
p: Point = [3 4]
log(ada p)
```

## Übung

Der Editor meldet einen Fehler: `book` hat ein Feld, das `Book` nicht nennt. Ergänze den Typ.

```jul live title="book.jul"
Book = [title: Text]
book: Book = [title = §Emma§ year = 1815]
```

```jul live title="book.test.jul" readonly
(book) = import(§./book.jul§)

test(§title ist Emma§ () => assert(§Titel§ equal(book/title §Emma§)))
test(§year ist 1815§ () => assert(§Jahr§ equal(book/year 1815)))
```
