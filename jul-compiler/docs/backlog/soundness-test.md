# Soundness-Test: Passt der Laufzeitwert zum geprüften Typ?

Idee, noch nicht entschieden.

## Ziel

Belegen, dass ein Programm ohne Fehlermeldung zur Laufzeit nur Werte erzeugt, die zu ihrem geprüften Typ
passen. Darauf verlässt sich der Emitter: Er lässt Prüfungen weg, die der Typ ausschließt. Ist der Typ falsch,
rechnet das Programm still falsch weiter. Fuzzer, Snapshot und Beispieltests finden das nicht allgemein.

Beispiel für einen solchen Fehler (behoben): `[1 2].setElement(i §x§)` mit `i: PositiveInteger` hatte laut Checker
genau zwei Elemente, mit `i = 5` hatte der Wert fünf.

## Prüfung

Unabhängig davon, woher das Programm kommt:

1. prüfen, nur Programme ohne Fehler zählen
2. ausführen
3. jeden Wert auf oberster Ebene mit `_isOfType` gegen seinen geprüften Typ testen

Grenzen: Funktionen und Streams prüft die Laufzeit nur grob, nicht ihren Parameter- oder Werttyp. Und das
Constant Folding rechnet viele Aufrufe schon beim Prüfen aus, der Typ ist dann der Wert selbst. Eingaben müssen
deshalb so ankommen, dass der Checker sie nicht kennt (als Argument von außen).

## Woher die Programme kommen

Vom kleinsten zum größten Schritt, jeder nutzt dieselbe Prüfung:

1. **Vorhandene Beispiele:** `jul-examples`, die Fixtures von `bench-runtime`, Programme aus den Checker-Tests.
   Findet Fehler nur in Kombinationen, an die schon jemand gedacht hat.
2. **Vorhandene Funktionen, erzeugte Argumente:** zu einem Parametertyp zufällige passende Werte erzeugen, die
   Funktion aufrufen, den Rückgabetyp prüfen. Auch für die Builtins der core-lib. Mit einem erzeugten Index
   wäre der Fehler oben aufgefallen.
3. **Erzeugte Programme:** nach Typen gesteuert. Größter Nutzen, größter Aufwand.

## Offen

- Schritt 2 für generische Rückgabetypen: Der erwartete Typ ist der des einzelnen Aufrufs, die Platzhalter
  müssen mit den Typen der erzeugten Argumente eingesetzt werden.
- In der Suite (fester Seed, wenige Werte) oder als eigenes Skript wie der Fuzzer?
