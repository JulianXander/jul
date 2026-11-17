---
sidebar_position: 6
slug: tests
---

# Tests

## Tests schreiben

Eine Testdatei kann mehrere Tests enthalten, auch eigene Definitionen. „Prüfen“ führt alle aus,
▶ neben einem Test nur diesen. Ein fehlgeschlagener Test zeigt den äußersten Aufruf mit seinen
Argumenten.

```jul live
quadrat = (zahl: Integer) => multiply(zahl zahl)

test(§3 zum Quadrat§ () => equal(quadrat(3) 9))
test(§mehrere Zahlen§ () => deepEqual([1 2 3].map((value: Integer) => quadrat(value)) [1 4 9]))
test(§negative Zahl§ () => equal(quadrat(-2) 4))
```

Steht das Ergebnis eines Tests schon beim Prüfen fest, meldet der Editor einen fehlschlagenden Test
sofort als Fehler.

## assert

`assert(Meldung Bedingung)` steht als eigene Zeile im Rumpf einer Funktion. Bei einem Testlauf
schlägt der Test fehl, wenn die Bedingung `false` ist, mit der Meldung und der Stelle des `assert`.
Bei einem normalen Lauf wird `assert` nicht ausgeführt. In `abheben` steckt absichtlich ein Fehler,
„Prüfen“ zeigt ihn.

```jul live
abheben = (konto: Integer betrag: PositiveInteger) :> Integer =>
	neu = subtract(konto 1)
	assert(§Betrag abgezogen§ equal(add(neu betrag) konto))
	neu

test(§abheben§ () => equal(abheben(10 3) 7))
```

## assume

`assume(Wert Typ)` behauptet, dass ein Wert einen Typ hat, und liefert ihn mit diesem Typ. Bei einem
Testlauf schlägt der Test fehl, wenn die Behauptung nicht stimmt. Bei einem normalen Lauf wird
nichts geprüft. „Prüfen“ zeigt, dass der Text `§21§` kein `Integer` ist.

```jul live
verdoppeln = (wert: Any) :> Integer => multiply(assume(wert Integer) 2)

test(§Zahl§ () => equal(verdoppeln(21) 42))
test(§Text§ () => equal(verdoppeln(§21§) 42))
```

## Tests im eigenen Projekt

`jul test` führt alle Dateien mit der Endung `.test.jul` eines Projekts aus. In VSCode stehen die
Tests im Test Explorer.

## Übung

Drücke „Prüfen“: Für eine Kiwi gibt es keinen Preis, das `assume` ist verletzt. Ändere `preis` so,
dass es für fehlende Obstsorten 0 liefert.

```jul live title="preis.jul"
preise: Dictionary(Integer) = [apfel = 2 birne = 3]
preis = (name: Text) :> Integer => assume(preise.getField(name) Integer)
```

```jul live title="preis.test.jul" readonly
(preis) = import(§./preis.jul§)

test(§Apfel kostet 2§ () => equal(preis(§apfel§) 2))
test(§Kiwi kostet 0§ () => equal(preis(§kiwi§) 0))
```
