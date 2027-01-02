# Übersicht

JUL ist eine universelle Programmiersprache, die zu JavaScript kompiliert. Typen sind normaler Code:
Man übergibt sie an Funktionen, bekommt sie als Ergebnis zurück und schreibt eigene als Funktion.

`divisibleBy(5)` ist hier ein Typ, und `45` erfüllt ihn:

```jul live
log = systemLog/write
divisibleBy = (divisor: NonZeroInteger) =>
	(number: Integer) => equal(modulo(number divisor) 0)
price: divisibleBy(5) = 45
log(price)
```

:::tip
Ändere `45` in `44`: Der Editor meldet einen Fehler. Alle Beispiele laufen direkt im Browser.
:::

## Typen sind Werte

`Or`, `And`, `Not` und `List` sind Funktionen, die Typen liefern. Eine eigene schreibt man genauso.

```jul live
log = systemLog/write
Pair = (T: Type) => [T T]
point: Pair(Integer) = [3 4]
id: Or(Integer Text) = §A7§
log(point id)
```

Mehr dazu: [Fortgeschrittene Typen](../tutorial/08-fortgeschrittene-typen.md)

## Der Checker rechnet mit

Ein Aufruf mit konstanten Argumenten wird schon beim Prüfen ausgerechnet. `sum` hat deshalb den Typ
`5`.

```jul live
log = systemLog/write
sum = add(2 3)
five: 5 = sum
log(five)
```

## Eine Verzweigung für alles

`?` verzweigt über Werte, Typen und eigene Prädikate. Der erste passende Zweig gilt.

```jul live
log = systemLog/write
isEven = (n: Integer) => equal(modulo(n 2) 0)
describe = (value: Or(Integer Text)) =>
	value ?
		[0] => §null§
		[isEven] => §gerade§
		[Integer] => §ungerade§
		[Text] => §ein Text§
log(describe(0) describe(4) describe(7) describe(§x§))
```

Mehr dazu: [Verzweigung](../tutorial/04-verzweigung.md)

## Genaue Zahlen

Ganze Zahlen sind beliebig groß, Brüche exakt. Gerundet wird nur mit `Float`, geschrieben mit `f`.

```jul live
log = systemLog/write
log(add(0.1 0.2))
log(add(1/3 1/3))
log(addFloat(0.1f 0.2f))
log(multiply(9007199254740991 9007199254740991))
```

## Importe mit Typ

Dateien aus JUL, TypeScript, JavaScript, JSON und YAML lassen sich importieren, ihre Werte haben
einen Typ.

```jul live title="main.jul"
(greeting) = import(§./data.yaml§)
(double) = import(§./math.jul§)
log = systemLog/write
log(greeting)
log(double(4))
```

```jul live title="math.jul"
double = (x: Integer) => x.multiply(2)
```

```yaml live title="data.yaml" readonly
greeting: Hallo aus YAML
```

## Außerdem

* Werte sind unveränderlich.
* Der Funktionstyp sagt, ob eine Funktion rein ist: `->` rein, `~>` unrein, `:>` je nach Kontext.
* [Streams](../tutorial/07-streams.md) gehören zur Sprache. Der Editor warnt, wenn einer nicht beendet
  wird.
* `List(X)` ist nie leer. Kann eine Liste leer sein, steht `Or([] List(X))` im Typ.
* [Tests](../tutorial/06-tests.md) mit Coverage sind eingebaut.
