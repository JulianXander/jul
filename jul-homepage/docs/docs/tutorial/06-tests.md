---
sidebar_position: 6
slug: tests
---

# Tests

## Tests schreiben

Im Rumpf eines Tests prüft `assert(Meldung Bedingung)` eine Bedingung, ein Test kann mehrere
enthalten. Eine Testdatei kann mehrere Tests enthalten, auch eigene Definitionen. „Prüfen“ führt
alle aus, ▶ neben einem Test nur diesen. Ein fehlgeschlagener Test zeigt die Meldung des `assert`
und den äußersten Aufruf der Bedingung mit seinen Argumenten.

```jul live
square = (number: Integer) => multiply(number number)

test(§3 zum Quadrat§ () => assert(§ergibt 9§ equal(square(3) 9)))
test(
	§mehrere Zahlen§
	() =>
		squares = [1 2 3].map((value: Integer) => square(value))
		assert(§drei Quadrate§ equal(squares [1 4 9]))
)
test(§negative Zahl§ () => assert(§positives Quadrat§ equal(square(-2) 4)))
```

Steht schon beim Prüfen fest, dass eine Bedingung `false` ist, meldet der Editor den fehlschlagenden
Test sofort als Fehler.

## assert in Funktionen

`assert` steht auch als eigene Zeile im Rumpf einer gewöhnlichen Funktion. Bei einem Testlauf
schlägt der Test fehl, wenn die Bedingung `false` ist, mit der Meldung und der Stelle des `assert`.
Bei einem normalen Lauf wird `assert` nicht ausgeführt. In `withdraw` steckt absichtlich ein Fehler,
„Prüfen“ zeigt ihn.

```jul live
withdraw = (balance: Integer amount: PositiveInteger) :> Integer =>
	remaining = subtract(balance 1)
	assert(§Betrag abgezogen§ equal(add(remaining amount) balance))
	remaining

test(§withdraw§ () => assert(§10 minus 3§ equal(withdraw(balance = 10 amount = 3) 7)))
```

## crash

`crash(Meldung)` bricht das Programm ab. Es steht in dem Zweig, der nur durch einen Fehler im Programm
erreicht wird, der Typ des Ergebnisses kommt aus den übrigen Zweigen. Ein Test, der `crash` erreicht,
schlägt fehl. „Prüfen“ zeigt es für den Text `§21§`.

```jul live
double = (value: Any) :> Integer =>
	value ?
		[Integer] => multiply(value 2)
		() => crash(§kein Integer§)

test(§Zahl§ () => assert(§verdoppelt§ equal(double(21) 42)))
test(§Text§ () => assert(§verdoppelt§ equal(double(§21§) 42)))
```

## Viele Werte prüfen

`testProperty` prüft eine Regel für viele Werte. Der Callback hat Parameter, die Werte entstehen aus ihren Typen. Gibt es nur
wenige, laufen alle. Scheitert einer, steht ein möglichst einfaches Gegenbeispiel in der Meldung. `absolute` ist für
eine Zahl falsch, „Prüfen“ zeigt sie.

```jul live
absolute = (number: Integer) :> Integer =>
	greaterInteger(number -2) ?
		[true] => number
	multiply(number -1)

testProperty(
	§nie negativ§
	(number: Integer) => assert(§nicht negativ§ greaterInteger(absolute(number) -1))
)
testProperty(
	§zweimal not§
	(value: Boolean) => assert(§unverändert§ equal(not(not(value)) value))
)
```

## Tests im eigenen Projekt

`jul test` führt alle Dateien mit der Endung `.test.jul` eines Projekts aus. In VSCode stehen die
Tests im Test Explorer. `jul test --seed random` prüft in jedem `testProperty` neue Werte.

## Coverage

`jul test --coverage` zählt, wie oft jede Funktion und jeder Arm eines Branchings während der Tests
lief, und hängt an die Schlusszeile an, welcher Anteil mindestens einmal lief:

```text
tests passed - 17 tests, coverage 64 % (37/57 functions)
```

Gezählt werden alle `.jul`-Dateien des Projekts außer `.test.jul` und `node_modules`, auch Dateien,
die kein Test importiert. Ein Arm, der nie greifen kann (JUL5152), zählt nicht mit. Im Test Explorer
von VSCode startet das Profil „Coverage“ denselben Lauf und färbt im Editor die Zeilen, Arme und
Funktionen ein, die nie liefen.

## Übung

Drücke „Prüfen“: Für eine Kiwi gibt es keinen Preis, `price` bricht ab. Ändere `price` so,
dass es für fehlende Obstsorten 0 liefert.

```jul live title="price.jul"
prices: Dictionary(Integer) = [apple = 2 pear = 3]
price = (name: Text) :> Integer =>
	found = prices.getField(name)
	found ?
		[[]] => crash(§kein Preis§)
		() => found
```

```jul live title="price.test.jul" readonly
(price) = import(§./price.jul§)

test(§Apfel kostet 2§ () => assert(§Preis aus der Liste§ equal(price(§apple§) 2)))
test(§Kiwi kostet 0§ () => assert(§fehlender Preis ist 0§ equal(price(§kiwi§) 0)))
```
