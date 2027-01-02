---
sidebar_position: 7
slug: streams
---

# Streams

Ein Stream ist ein Wert, der sich über die Zeit ändert. Er hat immer einen aktuellen Wert. Namen von
Streams enden per Konvention auf `$`.

## Streams erzeugen

`createStream(Typ Startwert)` erzeugt einen Stream und die Funktion, die in ihn schreibt: `value$` ist
der Stream, `push` setzt einen neuen Wert. `subscribe` ruft eine Funktion mit dem aktuellen Wert auf
und danach mit jedem neuen, `getCurrentValue` liefert den aktuellen, `complete` beendet den Stream.

```jul live
log = systemLog/write
counter = createStream(Integer initialValue = 0)
counter/value$.subscribe((value) => log(§Wert:§ value))
counter/push(1)
counter/push(2)
log(counter/value$.getCurrentValue())
counter/value$.complete()
```

Wer nur `value$` bekommt, kann den Stream lesen, aber nicht hineinschreiben. Mit Destructuring
bekommen beide Teile einen eigenen Namen:

```jul live
log = systemLog/write
(count$ = value$ push) = createStream(Integer initialValue = 0)
count$.subscribe((value) => log(value))
push(1)
count$.complete()
```

## Streams beenden

Ein Stream aus `createStream` läuft, bis `complete` auf ihm aufgerufen wird. Steht im selben Rumpf kein
`complete` darauf und wird er nicht zurückgegeben, meldet der Editor eine Warnung
([JUL2800](../documentation/error-codes.md#jul2800)).

```jul live
log = systemLog/write
clicks = createStream(Integer initialValue = 0)
clicks/value$.subscribe((value) => log(value))
```

:::tip
Füge `clicks/value$.complete()` an: Die Warnung verschwindet.
:::

Eine Funktion, die den Stream zurückgibt, bekommt keine Warnung, das Beenden ist dann Sache des
Aufrufers. Soll ein Stream so lange leben wie die App, schaltet `#ignore` die Warnung ab.

```jul live
log = systemLog/write
createCounter = (start: Integer) => createStream(Integer start)
#ignore JUL2800 lebt so lange wie die App
page = createStream(Text §start§)
log(page/value$)
```

## Zeit

`interval$(Millisekunden Anzahl)` zählt in diesem Abstand hoch, beginnend bei 0, und endet nach der
Anzahl.

```jul live
log = systemLog/write
seconds$ = interval$(delayMilliseconds = 1000f count = 3)
seconds$.subscribe((value) => log(§Sekunde§ value))
log(§gestartet§)
```

## Endliche Streams

Ein Timer und eine HTTP-Anfrage laufen nur, solange jemand den Stream abonniert. Endet der letzte
abgeleitete Stream, wird der Timer gelöscht und die Anfrage abgebrochen. So bricht `flatSwitchMap$` mit
jedem neuen Wert ab, was der vorige begonnen hat. Ein Stream aus `createStream` läuft dagegen auch ohne
Abonnenten weiter.

`FiniteStream(X)` ist ein Stream, der von selbst endet, etwa `interval$` mit Anzahl. Er passt überall,
wo `Stream(X)` verlangt wird, aber nicht umgekehrt. Wer einen FiniteStream bekommt, muss ihn nicht
beenden. Ein Stream, auf dem im selben Rumpf `complete` steht, ist ebenfalls endlich.

```jul live
log = systemLog/write
ticks$: FiniteStream(Integer) = interval$(delayMilliseconds = 100f count = 3)
answer = createStream(Integer initialValue = 42)
answer/value$.complete()
answer$: FiniteStream(Integer) = answer/value$
log(ticks$ answer$)
```

:::tip
Lösche die `3`: `interval$` läuft dann endlos, und der Editor meldet einen Fehler.
:::

## Streams umformen

`map$` bildet jeden Wert eines Streams ab und liefert einen neuen Stream. `combine$` liefert die
aktuellen Werte mehrerer Streams als Liste, bei jeder Änderung neu.

```jul live
log = systemLog/write
price = createStream(Integer initialValue = 10)
doubled$ = price/value$.map$((value: Integer) => multiply(value 2))
doubled$.subscribe((value) => log(§doppelt:§ value))
price/push(20)
price/value$.complete()

a = createStream(Integer initialValue = 1)
b = createStream(Text §x§)
combine$(a/value$ b/value$).subscribe((value) => log(value))
a/push(2)
b/push(§y§)
a/value$.complete()
b/value$.complete()
```

## Streams falten

`aggregate$` baut aus den Werten eines Streams einen Stand auf: Jeder neue Wert wird mit dem bisherigen Stand verrechnet.

```jul live
log = systemLog/write
(amount$ = value$ pay = push) = createStream(Integer initialValue = 5)
total$ = amount$.aggregate$(Integer initialValue = 0 (total: Integer amount: Integer) => add(total amount))
total$.subscribe((total) => log(§Summe:§ total))
pay(3)
pay(2)
amount$.complete()
```

## Übung

Gib mit `map$` und `subscribe` jeden Wert von `numbers$` zum Quadrat aus: 0, 1, 4, 9.

```jul live
numbers$ = interval$(delayMilliseconds = 500f count = 3)
```
