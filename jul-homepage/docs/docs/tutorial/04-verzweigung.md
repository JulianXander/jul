---
sidebar_position: 4
slug: verzweigung
---

# Verzweigung

`?(wert)` wählt anhand eines Werts einen Zweig. Die Verzweigung beginnt eine eigene Zeile, jeder
Zweig steht eingerückt darunter: links vom `=>` das Muster, rechts das Ergebnis. Der erste passende
Zweig gilt.

## Werte als Muster

Ein Muster steht in eckigen Klammern. `()` ohne Muster passt immer und steht deshalb zuletzt.

```jul live
zahl: Integer = 7
name = ?(zahl)
	[0] => §null§
	[1] => §eins§
	() => §viele§
log(name)
```

Ohne den Typguard hätte `zahl` den Typ `7`, der Editor meldet die Zweige `[0]` und `[1]` dann als
unerreichbar.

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

## Typen als Muster

Ein Typ als Muster passt auf jeden Wert dieses Typs. Im Zweig hat der Wert den Typ des Musters.

```jul live
wert: Or(Integer Text) = §sieben§
art = ?(wert)
	[Integer] => §eine Zahl§
	[Text] => §ein Text§
log(art)
```

`(name: Typ) =>` gibt dem Wert im Zweig einen Namen, etwa wenn er selbst keinen hat.

```jul live
person: Dictionary(Text) = [name = §Ada§]
wohnort = ?(person.getField(§ort§))
	(stadt: Text) => §wohnt in §(stadt)§
	() => §Ort unbekannt§
log(wohnort)
```

## Mehrere Zeilen

Steht nach dem `=>` ein Zeilenumbruch, folgt der Zweig eingerückt darunter. Sein Ergebnis ist die
letzte Zeile.

```jul live
zahl: Integer = 7
text = ?(zahl)
	[7] =>
		log(§Sonderfall§)
		§sieben§
	() => §etwas anderes§
log(text)
```

## Übung

`note` soll „bestanden“ sein, wenn `punkte` mindestens 50 ist, sonst „durchgefallen“.

```jul live title="note.jul"
punkte: Integer = 49
note = §§
```

```jul live title="note.test.jul" readonly
(note) = import(§./note.jul§)

test(§49 Punkte fallen durch§ () => equal(note §durchgefallen§))
```
