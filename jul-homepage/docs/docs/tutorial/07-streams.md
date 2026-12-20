---
sidebar_position: 7
slug: streams
---

# Streams

Ein Stream ist ein Wert, der sich über die Zeit ändert. Er hat immer einen aktuellen Wert. Namen von
Streams enden per Konvention auf `$`.

## Streams erzeugen

`create$(Typ Startwert)` erzeugt einen Stream. `subscribe` ruft eine Funktion mit dem aktuellen
Wert auf und danach mit jedem neuen. `push` setzt einen neuen Wert, `getCurrentValue` liefert den
aktuellen, `complete` beendet den Stream.

```jul live
counter$ = create$(Integer 0)
counter$.subscribe((value) => log(§Wert:§ value))
counter$.push(1)
counter$.push(2)
log(counter$.getCurrentValue())
counter$.complete()
```

## Streams beenden

Ein Stream aus `create$` läuft, bis `complete` auf ihm aufgerufen wird. Steht im selben Rumpf kein
`complete` darauf und wird er nicht zurückgegeben, meldet der Editor eine Warnung
([JUL2800](../documentation/error-codes.md#jul2800)).

```jul live
clicks$ = create$(Integer 0)
clicks$.subscribe((value) => log(value))
```

:::tip
Füge `clicks$.complete()` an: Die Warnung verschwindet.
:::

Eine Funktion, die den Stream zurückgibt, bekommt keine Warnung, das Beenden ist dann Sache des
Aufrufers. Soll ein Stream so lange leben wie die App, schaltet `#ignore` die Warnung ab.

```jul live
counter = (start: Integer) => create$(Integer start)
#ignore JUL2800 lebt so lange wie die App
page$ = create$(Text §start§)
log(page$)
```

## Zeit

`interval$(Millisekunden Anzahl)` zählt in diesem Abstand hoch, beginnend bei 0, und endet nach der
Anzahl.

```jul live
seconds$ = interval$(1000f 3)
seconds$.subscribe((value) => log(§Sekunde§ value))
log(§gestartet§)
```

## Endliche Streams

`FiniteStream(X)` ist ein Stream, der von selbst endet, etwa `interval$` mit Anzahl. Er passt überall,
wo `Stream(X)` verlangt wird, aber nicht umgekehrt. Wer einen FiniteStream bekommt, muss ihn nicht
beenden. Ein Stream, auf dem im selben Rumpf `complete` steht, ist ebenfalls endlich.

```jul live
ticks$: FiniteStream(Integer) = interval$(100f 3)
answer$: FiniteStream(Integer) = create$(Integer 42)
answer$.complete()
log(ticks$ answer$)
```

:::tip
Lösche die `3`: `interval$` läuft dann endlos, und der Editor meldet einen Fehler.
:::

## Streams umformen

`map$` bildet jeden Wert eines Streams ab und liefert einen neuen Stream. `combine$` liefert die
aktuellen Werte mehrerer Streams als Liste, bei jeder Änderung neu.

```jul live
price$ = create$(Integer 10)
doubled$ = price$.map$((value: Integer) => multiply(value 2))
doubled$.subscribe((value) => log(§doppelt:§ value))
price$.push(20)
price$.complete()

a$ = create$(Integer 1)
b$ = create$(Text §x§)
combine$(a$ b$).subscribe((value) => log(value))
a$.push(2)
b$.push(§y§)
a$.complete()
b$.complete()
```

## Übung

Gib mit `map$` und `subscribe` jeden Wert von `numbers$` zum Quadrat aus: 0, 1, 4, 9.

```jul live
numbers$ = interval$(500f 3)
```
