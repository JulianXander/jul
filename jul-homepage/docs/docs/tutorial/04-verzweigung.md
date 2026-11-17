---
sidebar_position: 4
slug: verzweigung
---

# Verzweigung

`?(wert)` wählt anhand eines Werts einen Zweig. Jeder Zweig steht eingerückt in einer eigenen Zeile:
links vom `=>` das Muster, rechts das Ergebnis. Der erste passende Zweig gilt.

## Werte als Muster

Ein Muster steht in eckigen Klammern. `()` ohne Muster passt immer und steht deshalb zuletzt.

```jul live
beschreibe = (zahl: Integer) =>
	?(zahl)
		[0] => §null§
		[1] => §eins§
		() => §viele§
log(beschreibe(0) beschreibe(1) beschreibe(7))
```

## Bedingungen

Für eine Bedingung wird über einen Wahrheitswert verzweigt.

```jul live
wetter = (temperatur: Integer) =>
	?(temperatur.greaterInteger(20))
		[true] => §warm§
		[false] => §kalt§
log(wetter(25) wetter(10))

stellen = (zahl: Integer) =>
	?(and(zahl.greaterInteger(0) zahl.greaterInteger(9).not()))
		[true] => §einstellig§
		[false] => §anders§
log(stellen(7) stellen(12))
```

## Mehrere Zeilen

Steht nach dem `=>` ein Zeilenumbruch, folgt der Zweig eingerückt darunter. Sein Ergebnis ist die
letzte Zeile.

```jul live
beschreibe = (zahl: Integer) =>
	?(zahl)
		[0] =>
			log(§Sonderfall§)
			§null§
		() => §etwas anderes§
log(beschreibe(0))
```

## Verzweigung als Anweisung

Steht `?` als eigene Zeile im Rumpf einer Funktion, beendet ein passender Zweig die Funktion. Passt
keiner, geht es mit der nächsten Zeile weiter. So wird ein Sonderfall abgefangen, darunter steht
der Normalfall.

```jul live
betrag = (zahl: Integer) =>
	?(zahl.greaterInteger(-1))
		[true] => zahl
	subtract(0 zahl)
log(betrag(-3) betrag(4))
```

## Übung

`note` soll „bestanden“ liefern, wenn `punkte` mindestens 50 ist, sonst „durchgefallen“.

```jul live title="note.jul"
note = (punkte: Integer) => §§
```

```jul live title="note.test.jul" readonly
(note) = import(§./note.jul§)

test(§75 Punkte bestehen§ () => equal(note(75) §bestanden§))
test(§50 Punkte bestehen§ () => equal(note(50) §bestanden§))
test(§49 Punkte fallen durch§ () => equal(note(49) §durchgefallen§))
```
