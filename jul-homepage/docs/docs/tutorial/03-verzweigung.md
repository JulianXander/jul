---
sidebar_position: 3
slug: verzweigung
---

# Verzweigung mit ?

`?(wert)` wählt anhand eines Werts einen Zweig. Jeder Zweig steht eingerückt in einer eigenen Zeile:
links vom `=>` das Muster, rechts das Ergebnis. Der erste passende Zweig gilt.

## Typguards

Ohne Angabe hat ein Name genau den Typ seines Werts, `zahl = 4` hat den Typ `4`. Ein Zweig für `0`
könnte dann nie passen, der Editor warnt. `name: Typ = Wert` gibt dem Namen einen allgemeineren Typ.
Damit stehen die Beispiele hier für beliebige Werte dieses Typs.

```jul live
zahl: Integer = 4
log(zahl)
```

## Werte und Typen als Muster

Ein Muster steht in eckigen Klammern. Es ist ein Wert wie `[0]` oder ein Typ wie `[Text]`. `()`
ohne Muster passt immer und steht deshalb zuletzt.

```jul live
zahl: Integer = 4
beschreibung = ?(zahl)
	[0] => §null§
	[1] => §eins§
	() => §viele§
log(beschreibung)

wert: Or(Integer Text) = §a§
art = ?(wert)
	[Integer] => §Zahl§
	[Text] => §Text§
log(art)
```

`Or(Integer Text)` ist der Typ für Werte, die Integer oder Text sind.

## Bedingungen

Für eine Bedingung wird über einen Wahrheitswert verzweigt.

```jul live
temperatur: Integer = 25
wetter = ?(temperatur.greaterInteger(20))
	[true] => §warm§
	[false] => §kalt§
log(wetter)

zahl: Integer = 7
stellen = ?(and(zahl.greaterInteger(0) zahl.greaterInteger(9).not()))
	[true] => §einstellig§
	[false] => §anders§
log(stellen)
```

## Empty abfangen

`getElement` liefert Empty, wenn es kein Element gibt. Ein Zweig `[Empty]` fängt das ab. Mit
`(name: Typ)` bekommt der Wert im Zweig einen Namen.

```jul live
namen: List(Text) = [§Ada§]
gruss = ?(namen.getElement(2))
	[Empty] => §niemand da§
	(name: Text) => §Hallo, §(name)!§
log(gruss)
```

## Mehrere Zeilen

Steht nach dem `=>` ein Zeilenumbruch, folgt der Zweig eingerückt darunter. Sein Ergebnis ist die
letzte Zeile.

```jul live
zahl: Integer = 4
ergebnis = ?(zahl)
	[4] =>
		log(§vier§)
		add(zahl 1)
	() => 0
log(ergebnis)
```

## Übung

Setze `note` auf „bestanden“, wenn `punkte` mindestens 50 ist, sonst auf „durchgefallen“.

```jul live title="note.jul"
punkte: Integer = 75
note = §§
```

```jul live title="note.test.jul" readonly
(note) = import(§./note.jul§)

test(§75 Punkte bestehen§ () => equal(note §bestanden§))
```
