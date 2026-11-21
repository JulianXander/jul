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
square = (number: Integer) => multiply(number number)

test(§3 zum Quadrat§ () => equal(square(3) 9))
test(§mehrere Zahlen§ () => deepEqual([1 2 3].map((value: Integer) => square(value)) [1 4 9]))
test(§negative Zahl§ () => equal(square(-2) 4))
```

Steht das Ergebnis eines Tests schon beim Prüfen fest, meldet der Editor einen fehlschlagenden Test
sofort als Fehler.

## assert

`assert(Meldung Bedingung)` steht als eigene Zeile im Rumpf einer Funktion. Bei einem Testlauf
schlägt der Test fehl, wenn die Bedingung `false` ist, mit der Meldung und der Stelle des `assert`.
Bei einem normalen Lauf wird `assert` nicht ausgeführt. In `withdraw` steckt absichtlich ein Fehler,
„Prüfen“ zeigt ihn.

```jul live
withdraw = (balance: Integer amount: PositiveInteger) :> Integer =>
	remaining = subtract(balance 1)
	assert(§Betrag abgezogen§ equal(add(remaining amount) balance))
	remaining

test(§withdraw§ () => equal(withdraw(10 3) 7))
```

## assume

`assume(Wert Typ)` behauptet, dass ein Wert einen Typ hat, und liefert ihn mit diesem Typ. Bei einem
Testlauf schlägt der Test fehl, wenn die Behauptung nicht stimmt. Bei einem normalen Lauf wird
nichts geprüft. „Prüfen“ zeigt, dass der Text `§21§` kein `Integer` ist.

```jul live
double = (value: Any) :> Integer => multiply(assume(value Integer) 2)

test(§Zahl§ () => equal(double(21) 42))
test(§Text§ () => equal(double(§21§) 42))
```

## Tests im eigenen Projekt

`jul test` führt alle Dateien mit der Endung `.test.jul` eines Projekts aus. In VSCode stehen die
Tests im Test Explorer.

## Übung

Drücke „Prüfen“: Für eine Kiwi gibt es keinen Preis, das `assume` ist verletzt. Ändere `price` so,
dass es für fehlende Obstsorten 0 liefert.

```jul live title="price.jul"
prices: Dictionary(Integer) = [apple = 2 pear = 3]
price = (name: Text) :> Integer => assume(prices.getField(name) Integer)
```

```jul live title="price.test.jul" readonly
(price) = import(§./price.jul§)

test(§Apfel kostet 2§ () => equal(price(§apple§) 2))
test(§Kiwi kostet 0§ () => equal(price(§kiwi§) 0))
```
