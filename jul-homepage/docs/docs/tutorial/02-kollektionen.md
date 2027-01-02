---
sidebar_position: 2
slug: kollektionen
---

# Kollektionen

Listen und Dictionaries stehen in eckigen Klammern. Ihre Inhalte werden durch Leerzeichen oder
Zeilenumbrüche getrennt.

## Listen

Eine Liste enthält Elemente beliebiger Art, auch weitere Listen.

```jul live
log = systemLog/write
numbers = [1 2 3]
mixed = [
	§a§
	true
	[4 5]
]
log(numbers)
log(mixed)
```

## Zugriff auf Elemente

`/` mit einem Index liefert ein Element, gezählt ab 1. Ein Index hinter dem Ende ist ein Fehler.
`getElement` liefert stattdessen Empty.

```jul live
log = systemLog/write
numbers = [10 20 30]
log(numbers/1)
log(getElement(numbers index = 3))
log(getElement(numbers index = 4))
```

## Punktschreibweise

`a.f(b)` ist dasselbe wie `f(a b)`: Der Wert vor dem Punkt ist das erste Argument. So lassen sich
Aufrufe hintereinander schreiben.

```jul live
log = systemLog/write
numbers = [10 20 30]
log(numbers.length())
log(numbers.getLastElement())
log(range(1 5).slice(start = 2 end = 4))
log([[1 2] [3]].flatten())
```

:::tip
Tippe hinter `numbers` einen Punkt: Der Editor schlägt die Funktionen vor, deren erstes Argument zu
`numbers` passt.
:::

## Neue Listen bilden

Eine Liste ändert sich nicht. `setElement` ersetzt ein Element und liefert eine neue Liste, die
alte bleibt gleich. Die Position muss es in der Liste geben. `...` fügt die Elemente einer Liste in
eine andere ein, so wird auch angehängt.

```jul live
log = systemLog/write
numbers = [10 20 30]
updated = numbers.setElement(index = 2 value = 25)
log(numbers)
log(updated)
log([...numbers 40])
```

## Dictionaries

Ein Dictionary besteht aus Feldern der Form `name = Wert`. `/` mit dem Namen liefert ein Feld.
`getField` nimmt den Namen als Text und liefert Empty, wenn es das Feld nicht gibt. `setField` und
`removeField` liefern ein neues Dictionary. `toList` liefert die Werte, nach den Namen der Felder
sortiert.

```jul live
log = systemLog/write
person = [
	name = §Ada§
	year = 1815
]
log(person/name)
log(person.getField(§year§))
log(person.getField(§city§))
log(person.setField(§year§ value = 1816))
log(person.removeField(§year§))
log(person.toList())
```

## Vergleichen

`equal` vergleicht den Inhalt. Bei einer Liste zählt die Reihenfolge, bei einem Dictionary nicht.

```jul live
log = systemLog/write
log(equal([1 2] [1 2]))
log(equal([1 2] [2 1]))
log(equal([a = 1 b = 2] [b = 2 a = 1]))
```

## Destructuring

Runde Klammern links vom `=` zerlegen eine Kollektion in Namen: bei einem Dictionary nach den
Feldnamen, bei einer Liste nach der Position.

```jul live
log = systemLog/write
(name year) = [name = §Ada§ year = 1815]
(x y) = [3 4]
log(name year)
log(x y)
```

## Empty

`[]` ist Empty, der Wert für „nichts“. Es gibt keine leere Liste und kein leeres Dictionary: Wo eine
Kollektion leer würde, entsteht Empty. Die Funktionen für Kollektionen nehmen auch Empty.

```jul live
log = systemLog/write
log([])
log(getElement([1 2] index = 3))
log([a = 1].removeField(§a§))
log(length([]))
```

## Übung

Setze `name` auf den Namen aus `person` und `firstLanguage` auf die erste Sprache.

```jul live title="person.jul"
person = [
	name = §Ada§
	languages = [§Englisch§ §Französisch§]
]
name = §§
firstLanguage = §§
```

```jul live title="person.test.jul" readonly
(name firstLanguage) = import(§./person.jul§)

test(§name ist Ada§ () => assert(§Name§ equal(name §Ada§)))
test(§firstLanguage ist Englisch§ () => assert(§erste Sprache§ equal(firstLanguage §Englisch§)))
```
