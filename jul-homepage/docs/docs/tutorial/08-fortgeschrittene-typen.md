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
Paar = (T: Type) => [T T]
punkt: Paar(Integer) = [3 4]
namen: Paar(Text) = [§Ada§ §Grace§]
log(punkt namen)
```

## Prädikate

Eine Funktion an der Stelle eines Typs ist ein Prädikat: Ein Wert passt, wenn die Funktion für ihn
`true` liefert. Ist der Wert fest, prüft der Editor das schon beim Tippen. Prädikate stehen auch in
Mustern einer Verzweigung.

```jul live
istGerade = (n: Integer) => equal(modulo(n 2) 0)
zahl: istGerade = 4
beschreibe = (n: Integer) =>
	?(n)
		[istGerade] => §gerade§
		() => §ungerade§
log(beschreibe(4) beschreibe(7))
```

Eine Funktion, die ein Prädikat liefert, beschreibt eine ganze Familie von Typen.

```jul live
teilbarDurch = (teiler: NonZeroInteger) =>
	(zahl: Integer) => equal(modulo(zahl teiler) 0)
preis: teilbarDurch(5) = 45
log(preis)
```

:::tip
Ändere `45` in `44`: Der Editor meldet einen Fehler.
:::

## Bedingte Rückgabetypen

Ein Rückgabetyp gilt für jeden Aufruf. `:?(…)` wählt ihn stattdessen nach den Typen der Argumente:
Die Zweige vergleichen die Typen in der Klammer mit ihrem Muster, `()` passt immer. `TypeOf(x)` ist
der Typ von `x`. `:?` steht eingerückt unter dem Rückgabepfeil.

```jul live
verdoppeln = (werte: Or([] List(Integer)))
	:>
		:?(TypeOf(werte))
			[Empty] => Empty
			() => List(Integer)
	=> werte.map((wert = value) => multiply(wert 2))
zahlen: List(Integer) = [1 2 3]
vielleicht: Or([] List(Integer)) = []
doppelt = verdoppeln(zahlen)
auchDoppelt = verdoppeln(vielleicht)
log(doppelt auchDoppelt)
```

:::tip
Fahre mit der Maus über `doppelt` und `auchDoppelt`: Nur `auchDoppelt` kann Empty sein. Mit
`:> Or([] List(Integer))` als Rückgabetyp könnten es beide.
:::

## Übung

`fizz` soll für jede durch 3 teilbare Zahl „Fizz“ liefern, bisher nur für 3. Ändere das Prädikat
`istDurchDreiTeilbar`.

```jul live title="fizz.jul"
istDurchDreiTeilbar = (n: Integer) => equal(n 3)
fizz = (n: Integer) =>
	?(n)
		[istDurchDreiTeilbar] => §Fizz§
		() => §§(n)§
```

```jul live title="fizz.test.jul" readonly
(fizz) = import(§./fizz.jul§)

test(§3 ergibt Fizz§ () => equal(fizz(3) §Fizz§))
test(§9 ergibt Fizz§ () => equal(fizz(9) §Fizz§))
test(§4 ergibt 4§ () => equal(fizz(4) §4§))
```
