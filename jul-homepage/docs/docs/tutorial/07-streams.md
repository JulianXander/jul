---
sidebar_position: 7
slug: streams
---

# Streams

Ein Stream ist ein Wert, der sich über die Zeit ändert. Er hat immer einen aktuellen Wert. Namen von
Streams enden per Konvention auf `$`.

## Streams erzeugen

`create$(Typ Startwert)` erzeugt einen Stream. `subscribe` ruft eine Funktion mit dem aktuellen
Wert auf und danach mit jedem neuen. `push` setzt einen neuen Wert, `complete` beendet den Stream.

```jul live
zaehler$ = create$(Integer 0)
zaehler$.subscribe((value) => log(§Wert:§ value))
zaehler$.push(1)
zaehler$.push(2)
zaehler$.complete()
```

Wird ein Stream weder beendet noch von einer Funktion zurückgegeben, meldet der Editor eine Warnung.

## Zeit

`interval$(Millisekunden Anzahl)` zählt in diesem Abstand hoch, beginnend bei 0, und endet nach der
Anzahl.

```jul live
sekunden$ = interval$(1000f 3)
sekunden$.subscribe((value) => log(§Sekunde§ value))
log(§gestartet§)
```

## Streams umformen

`map$` bildet jeden Wert eines Streams ab und liefert einen neuen Stream. `combine$` liefert die
aktuellen Werte mehrerer Streams als Liste, bei jeder Änderung neu.

```jul live
preis$ = create$(Integer 10)
doppelt$ = preis$.map$((value: Integer) => multiply(value 2))
doppelt$.subscribe((value) => log(§doppelt:§ value))
preis$.push(20)
preis$.complete()

a$ = create$(Integer 1)
b$ = create$(Text §x§)
combine$(a$ b$).subscribe((value) => log(value))
a$.push(2)
b$.push(§y§)
a$.complete()
b$.complete()
```

## Übung

Gib mit `map$` und `subscribe` jeden Wert von `zahlen$` zum Quadrat aus: 0, 1, 4, 9.

```jul live
zahlen$ = interval$(500f 3)
```
