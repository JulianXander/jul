# Audit des Typsystems

Erhoben am 25.10.2026, jeder Punkt am 28.12.2026 neu geprüft. Grundlage: `syntax-tree.ts` (Typdarstellung),
`checker/type-algebra.ts` (Platzhalter, Normalisierung, `typeEquals`, Zuweisbarkeit, Caches), `checker.ts` stichprobenartig.
Abgearbeitet wird in der Reihenfolge der Abschnitte, je Punkt zuerst ein roter Test.

## Inkonsistenzen

1. **Derselbe Zahlenbereich hat mehrere Schreibweisen,** welche ein `Or` oder `And` behält, hängt von der Reihenfolge ab:
   `And(GreaterInteger(1) Not(2))` und `GreaterInteger(2)` (`npm run properties -- --seed 600026`), ebenso
   `And(LessInteger(-1) LessFloat(-1f))` und `And(LessFloat(1f) LessInteger(-1))` (`--seed 840127`).

## Performance

2. **Die Ids wachsen im Language Server ohne Ende,** ab `maxCacheableId = 2^26` schalten sich Union- und Intersection-Cache
   still ab. Gemessen an yugioh: 128.600 Ids je vollem Lauf, 30.000 je Neuprüfung von `game-logic.jul`, 5.800 je
   Neuprüfung von `main.jul`. Das sind rund 2.200 Änderungen an `game-logic.jul` in einer Sitzung.
3. **Die Deduplizierung einer Union ist quadratisch.** `subtypeReductionLimit` begrenzt nur `removeSubtypes`, nicht die paarweisen
   `typeEquals` davor: 47 ms bei 500 Tupeln, 2,9 s bei 4000.
4. **Jeder `loadFile` und `recheckFile` leert alle Caches.** Eine Neuprüfung von `main.jul` dauert rund 95 ms, von
   `game-logic.jul` rund 310 ms.
5. **Vergleiche rekursiver Typen werden nicht gecacht,** jede koinduktive Annahme erhöht `dependence`. Bei einem kleinen
   Baumtyp kostet jeder Vergleich 13 Schritte statt einem Nachschlagen, das ist bisher nicht spürbar.

## Architektur

6. **Die Zuweisbarkeit führt Nutzercode aus.** `tryFoldPredicate` baut in der Typalgebra über `constant-folding.ts` einen
   JS-Callable. Den Emitter importiert sie nicht mehr, er wird hereingereicht, die Antwort auf „passt A zu B?“ hängt aber
   weiter am erzeugten JS.
7. **Cachebarkeit über einen globalen Zähler.** `resultContext.dependence` wird an über 20 Stellen erhöht. Fehlt ein `++`,
   landet still ein falscher Eintrag im Cache, und kein Test bemerkt es zuverlässig.
8. **Anzeigedaten stecken im Schlüssel fürs Interning** (`aliasName`, `declaration`). Strukturell gleiche Typen sind deshalb
   verschiedene Objekte, und `typeEquals` bleibt überall nötig. Hängt mit der Deduplizierung einer Union zusammen.
