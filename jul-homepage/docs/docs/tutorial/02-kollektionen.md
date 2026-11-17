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
zahlen = [1 2 3]
gemischt = [
	§a§
	true
	[4 5]
]
log(zahlen)
log(gemischt)
```

## Zugriff auf Elemente

`/` mit einem Index liefert ein Element, gezählt ab 1. Ein Index hinter dem Ende ist ein Fehler.
`getElement` liefert stattdessen Empty.

```jul live
zahlen = [10 20 30]
log(zahlen/1)
log(getElement(zahlen 3))
log(getElement(zahlen 4))
```

## Punktschreibweise

`a.f(b)` ist dasselbe wie `f(a b)`: Der Wert vor dem Punkt ist das erste Argument. So lassen sich
Aufrufe hintereinander schreiben.

```jul live
zahlen = [10 20 30]
log(zahlen.length())
log(zahlen.lastElement())
log(range(1 5).slice(2 4))
log([[1 2] [3]].flatten())
```

:::tip
Tippe hinter `zahlen` einen Punkt: Der Editor schlägt die Funktionen vor, deren erstes Argument zu
`zahlen` passt.
:::

## Neue Listen bilden

Eine Liste ändert sich nicht. `setElement` liefert eine neue Liste, die alte bleibt gleich. `...`
fügt die Elemente einer Liste in eine andere ein.

```jul live
zahlen = [10 20 30]
neu = zahlen.setElement(2 25)
log(zahlen)
log(neu)
log([...zahlen 40])
```

## Dictionaries

Ein Dictionary besteht aus Feldern der Form `name = Wert`. `/` mit dem Namen liefert ein Feld.
`getField` nimmt den Namen als Text und liefert Empty, wenn es das Feld nicht gibt. `setField` und
`removeField` liefern ein neues Dictionary.

```jul live
person = [
	name = §Ada§
	jahr = 1815
]
log(person/name)
log(person.getField(§jahr§))
log(person.getField(§ort§))
log(person.setField(§jahr§ 1816))
log(person.removeField(§jahr§))
log(person.toList())
```

## Vergleichen

`equal` ist für zwei Kollektionen nur `true`, wenn es dieselbe ist. `deepEqual` vergleicht den
Inhalt.

```jul live
log(equal([1 2] [1 2]))
log(deepEqual([1 2] [1 2]))
```

## Destructuring

Runde Klammern links vom `=` zerlegen eine Kollektion in Namen: bei einem Dictionary nach den
Feldnamen, bei einer Liste nach der Position.

```jul live
(name jahr) = [name = §Ada§ jahr = 1815]
(x y) = [3 4]
log(name jahr)
log(x y)
```

## Empty

`[]` ist Empty, der Wert für „nichts“. Es gibt keine leere Liste und kein leeres Dictionary: Wo eine
Kollektion leer würde, entsteht Empty. Die Funktionen für Kollektionen nehmen auch Empty.

```jul live
log([])
log(getElement([1 2] 3))
log([a = 1].removeField(§a§))
log(length([]))
```

## Übung

Setze `name` auf den Namen aus `person` und `ersteSprache` auf die erste Sprache.

```jul live title="person.jul"
person = [
	name = §Ada§
	sprachen = [§Englisch§ §Französisch§]
]
name = §§
ersteSprache = §§
```

```jul live title="person.test.jul" readonly
(name ersteSprache) = import(§./person.jul§)

test(§name ist Ada§ () => equal(name §Ada§))
test(§ersteSprache ist Englisch§ () => equal(ersteSprache §Englisch§))
```
