---
sidebar_position: 1
slug: primitive-werte
---

# Primitive Werte

Jeder Codeblock in diesem Tutorial ist ein Editor. Der Code wird bei jeder Änderung geprüft und
ausgeführt, die Ausgabe steht darunter.

## Ausgabe

`systemLog/write` gibt seine Argumente aus, mehrere durch Leerzeichen getrennt. Die erste Zeile gibt ihm den kurzen Namen `log`. Text steht
zwischen `§`.

```jul live
log = systemLog/write
log(§Hallo Welt§)
log(§Antwort:§ 42)
```

## Definitionen

`name = Wert` gibt einem Wert einen Namen. Jeder Name wird nur einmal definiert, sein Wert ist
unveränderlich. Alles nach `#` ist ein Kommentar.

```jul live
log = systemLog/write
# Name und Version
name = §JUL§
version = 1
log(name version)
```

:::tip
Fahre mit der Maus über einen Namen, um seinen Typ zu sehen. `version` hat den Typ `1`, nicht
`Integer`: Ohne Angabe hat ein Name genau den Typ seines Werts.
:::

## Text

Text steht zwischen `§`. Ein Ausdruck in `§(...)` wird in den Text eingesetzt.

```jul live
log = systemLog/write
name = §Ada§
log(§Hallo, §(name)!§)
log(§1 + 2 = §(add(1 2))§)
```

Steht nach dem öffnenden `§` ein Zeilenumbruch, geht der Text über mehrere Zeilen. Die Einrückung
und der Umbruch vor dem schließenden `§` gehören nicht zum Text.

```jul live
log = systemLog/write
text = §
	Erste Zeile
	Zweite Zeile
§
log(text)
```

## Zahlen

Ganze Zahlen sind `Integer`. Brüche (`Fraction`) sind exakt und stehen als `1/3` oder als Kommazahl:
`0.5` ist dasselbe wie `1/2`, `2.0` der Integer `2`. Mit `f` am Ende wird eine Zahl zum Gleitkommawert `Float`, für den es
eigene Rechenfunktionen gibt. `divide` rechnet exakt und liefert einen Bruch, wenn das Ergebnis nicht
ganz ist.

```jul live
log = systemLog/write
log(add(1 2))
log(add(0.5 0.25))
log(add(1/3 1/6))
log(multiply(3 4))
log(multiplyFloat(2.5f 2f))
log(divide(6 3))
log(divide(1 3))
log(divideFloat(1f 3f))
```

## Wahrheitswerte

`true` und `false` sind die beiden Werte vom Typ `Boolean`. Vergleiche liefern sie. `and` und `or`
nehmen beliebig viele Argumente und werten von links nach rechts nur so weit aus, wie nötig.

```jul live
log = systemLog/write
log(equal(1 1))
log(greaterInteger(2 3))
log(not(true))
log(and(true false))
log(or(false true false))
```

## Tests

Jede Übung hat eine Testdatei. Eine Datei mit der Endung `.test.jul` enthält Tests:

- `test(§Name§ () => assert(§Meldung§ Bedingung))` ist ein Test. Er ist bestanden, wenn die Bedingung
  `true` ist, sonst zeigt er die Meldung.
- `equal` vergleicht zwei Werte.
- `(greeting) = import(§./greeting.jul§)` holt den Namen `greeting` aus einer anderen Datei.

„Prüfen“ führt die Tests einer Übung aus. Mehr dazu im Kapitel [Tests](06-tests.md).

## Übung

Ändere `greeting` so, dass es mit dem Namen aus `name` „Hallo, Ada!“ ergibt.

```jul live title="greeting.jul"
name = §Ada§
greeting = §Hallo§
```

```jul live title="greeting.test.jul" readonly
(greeting) = import(§./greeting.jul§)

test(§greeting begrüßt Ada§ () => assert(§Gruß mit Name§ equal(greeting §Hallo, Ada!§)))
```
