# Eigenschaften beweisen: `jul prove`

Idee, keine Entscheidung. Setzt `testProperty` voraus ([Entscheidung](../entscheidungen.md#property-tests-mit-testproperty-30122026)).

Ein eigener Befehl, der dieselben `testProperty`-Aufrufe einem SMT-Solver (etwa Z3) gibt. Drei
mögliche Antworten:

- **bewiesen**
- **Gegenbeispiel**, vor der Meldung durch Ausführen bestätigt
- **unbekannt**, dann bleibt es beim Zufallstest

JUL bringt gute Voraussetzungen mit: unveränderliche Bindungen, inferierte Reinheit, Integer ohne
Überlauf. Stark wäre er bei nicht rekursiven Funktionen mit Integer-Logik und Fallunterscheidungen,
wo der Zufall einen einzelnen Randwert leicht verfehlt.

**Er ersetzt die Property-Tests nicht:**

- Rekursion und Listen brauchen Induktion mit Invarianten, die der Solver meist nicht selbst findet.
- `native` und TS-Importe haben kein JUL im Rumpf. Jedes Builtin bräuchte ein logisches Modell, und ob
  es zur Runtime passt, muss wieder ein Test prüfen.
- Nichtlineare Arithmetik, Regex, Text und Floats enden oft in „unbekannt“ oder im Timeout.
- Bewiesen wird das Modell, nicht das erzeugte JS. Fehler in Emitter und Runtime sieht nur ein Test,
  der den Code ausführt.
- Große Zustände wie ein Spielstand in yugioh sind für automatische Beweise praktisch zu groß.

Der Solver gehört nicht in den Checker, siehe
[predicate-types-and-filter-narrowing.md](predicate-types-and-filter-narrowing.md): Ob ein Programm
fehlerfrei ist, hinge sonst an Timeouts und Heuristiken.

## Wann es sich lohnt

Erst wenn es in echten Projekten genug Eigenschaften gibt, um zu messen, wie oft der Solver „unbekannt“
antwortet.
