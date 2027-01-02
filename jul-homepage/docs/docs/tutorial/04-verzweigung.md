---
sidebar_position: 4
slug: verzweigung
---

# Verzweigung

`value ?` wählt anhand eines Werts einen Zweig. Das `?` steht am Ende der Zeile hinter dem Wert, jeder
Zweig steht eingerückt darunter: links vom `=>` das Muster, rechts das Ergebnis. Der erste passende
Zweig gilt.

## Werte als Muster

Ein Muster steht in eckigen Klammern. `()` ohne Muster passt immer und steht deshalb zuletzt.

```jul live
log = systemLog/write
number: Integer = 7
name = number ?
	[0] => §null§
	[1] => §eins§
	() => §viele§
log(name)
```

Ohne den Typguard hätte `number` den Typ `7`, der Editor meldet die Zweige `[0]` und `[1]` dann als
unerreichbar.

## Bedingungen

Für eine Bedingung wird über einen Wahrheitswert verzweigt.

```jul live
log = systemLog/write
temperature: Integer = 25
weather = temperature.greaterInteger(20) ?
	[true] => §warm§
	[false] => §kalt§
log(weather)

number: Integer = 7
digits = and(number.greaterInteger(0) number.greaterInteger(9).not()) ?
	[true] => §einstellig§
	[false] => §anders§
log(digits)
```

## Typen als Muster

Ein Typ als Muster passt auf jeden Wert dieses Typs. Im Zweig hat der Wert den Typ des Musters.

```jul live
log = systemLog/write
value: Or(Integer Text) = §sieben§
kind = value ?
	[Integer] => §eine Zahl§
	[Text] => §ein Text§
log(kind)
```

`(name: Typ) =>` gibt dem Wert im Zweig einen Namen, etwa wenn er selbst keinen hat.

```jul live
log = systemLog/write
person: Dictionary(Text) = [name = §Ada§]
residence = person.getField(§city§) ?
	(city: Text) => §wohnt in §(city)§
	() => §Ort unbekannt§
log(residence)
```

## Mehrere Zeilen

Steht nach dem `=>` ein Zeilenumbruch, folgt der Zweig eingerückt darunter. Sein Ergebnis ist die
letzte Zeile.

```jul live
log = systemLog/write
number: Integer = 7
text = number ?
	[7] =>
		log(§Sonderfall§)
		§sieben§
	() => §etwas anderes§
log(text)
```

## Übung

`grade` soll „bestanden“ sein, wenn `points` mindestens 50 ist, sonst „durchgefallen“.

```jul live title="grade.jul"
points: Integer = 49
grade = §§
```

```jul live title="grade.test.jul" readonly
(grade) = import(§./grade.jul§)

test(§49 Punkte fallen durch§ () => assert(§Note für 49 Punkte§ equal(grade §durchgefallen§)))
```
