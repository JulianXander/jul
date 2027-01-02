---
sidebar_position: 8
slug: fortgeschrittene-typen
---

# Fortgeschrittene Typen

Typen sind Werte. Funktionen können sie entgegennehmen und liefern, und eine Funktion kann selbst
ein Typ sein.

## Typfunktionen

`List(X)` ist eine Funktion, die einen Typ liefert. Eine eigene nimmt einen Parameter vom Typ `Type`
entgegen.

```jul live
log = systemLog/write
Pair = (T: Type) => [T T]
point: Pair(Integer) = [3 4]
names: Pair(Text) = [§Ada§ §Grace§]
log(point names)
```

## Prädikate

Eine Funktion an der Stelle eines Typs ist ein Prädikat: Ein Wert passt, wenn die Funktion für ihn
`true` liefert. Ist der Wert fest, prüft der Editor das schon beim Tippen. Prädikate stehen auch in
Mustern einer Verzweigung.

```jul live
log = systemLog/write
isEven = (n: Integer) => equal(modulo(n 2) 0)
number: isEven = 4
describe = (n: Integer) =>
	n ?
		[isEven] => §gerade§
		() => §ungerade§
log(describe(4) describe(7))
```

Eine Funktion, die ein Prädikat liefert, beschreibt eine ganze Familie von Typen.

```jul live
log = systemLog/write
divisibleBy = (divisor: NonZeroInteger) =>
	(number: Integer) => equal(modulo(number divisor) 0)
price: divisibleBy(5) = 45
log(price)
```

:::tip
Ändere `45` in `44`: Der Editor meldet einen Fehler.
:::

## Bedingte Rückgabetypen

Ein Rückgabetyp gilt für jeden Aufruf. `… :?` wählt ihn stattdessen nach den Typen der Argumente:
Die Zweige vergleichen die Typen in der Klammer mit ihrem Muster, `()` passt immer. `TypeOf(x)` ist
der Typ von `x`. `:?` steht eingerückt unter dem Rückgabepfeil.

```jul live
log = systemLog/write
double = (values: Or([] List(Integer)))
	:>
		TypeOf(values) :?
			[Empty] => Empty
			() => List(Integer)
	=> values.map((number) => multiply(number 2))
numbers: List(Integer) = [1 2 3]
maybe: Or([] List(Integer)) = []
doubled = double(numbers)
maybeDoubled = double(maybe)
log(doubled maybeDoubled)
```

:::tip
Fahre mit der Maus über `doubled` und `maybeDoubled`: Nur `maybeDoubled` kann Empty sein. Mit
`:> Or([] List(Integer))` als Rückgabetyp könnten es beide.
:::

## Übung

`fizz` soll für jede durch 3 teilbare Zahl „Fizz“ liefern, bisher nur für 3. Ändere das Prädikat
`isDivisibleByThree`.

```jul live title="fizz.jul"
isDivisibleByThree = (n: Integer) => equal(n 3)
fizz = (n: Integer) =>
	n ?
		[isDivisibleByThree] => §Fizz§
		() => §§(n)§
```

```jul live title="fizz.test.jul" readonly
(fizz) = import(§./fizz.jul§)

test(§3 ergibt Fizz§ () => assert(§durch 3 teilbar§ equal(fizz(3) §Fizz§)))
test(§9 ergibt Fizz§ () => assert(§Vielfaches von 3§ equal(fizz(9) §Fizz§)))
test(§4 ergibt 4§ () => assert(§nicht durch 3 teilbar§ equal(fizz(4) §4§)))
```
