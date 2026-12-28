# Audit des Typsystems

Erhoben am 25.10.2026, jeder Punkt am 28.12.2026 neu geprüft. Grundlage: `syntax-tree.ts` (Typdarstellung),
`checker/type-algebra.ts` (Platzhalter, Normalisierung, `typeEquals`, Zuweisbarkeit, Caches), `checker.ts` stichprobenartig.
Abgearbeitet wird in der Reihenfolge der Abschnitte, je Punkt zuerst ein roter Test.

## Soundness-Lücken

Falscher Code geht ohne Meldung durch, oder der Checker behauptet einen Typ, den die Laufzeit nicht liefert.

1. **Eine Verzweigung über den Werttyp eines Streams trifft den falschen Zweig.** `x ? [Stream(Text)] => …` mit
   `x: Or(Stream(Text) Stream(Integer))` nimmt auch einen `Stream(Integer)`, denn die Laufzeit prüft nur, ob es ein Stream ist.
   Der Checker verengt trotzdem auf `Stream(Text)` und meldet nichts.

## Inkonsistenzen

2. **`Or(And(Any Not(false)) Not(false))` hängt von der Reihenfolge ab:** einmal `And(Any Not(false))`, einmal `Not(false)`.
   Gefunden von `npm run properties -- --seed 98022`.
3. **`xs/1` passt nicht nachweislich auf `TypeOf(xs)/ElementType`,** obwohl es für eine List dasselbe Element ist. Gemeldet
   wird JUL5010 mit dem unverständlichen Text „Can not prove that Integer is assignable to Integer“.

## Performance

4. **Die Ids wachsen im Language Server ohne Ende,** ab `maxCacheableId = 2^26` schalten sich Union- und Intersection-Cache
   still ab. Gemessen an yugioh: 128.600 Ids je vollem Lauf, 30.000 je Neuprüfung von `game-logic.jul`, 5.800 je
   Neuprüfung von `main.jul`. Das sind rund 2.200 Änderungen an `game-logic.jul` in einer Sitzung.
5. **Die Deduplizierung einer Union ist quadratisch.** `subtypeReductionLimit` begrenzt nur `removeSubtypes`, nicht die paarweisen
   `typeEquals` davor: 47 ms bei 500 Tupeln, 2,9 s bei 4000.
6. **Jeder `loadFile` und `recheckFile` leert alle Caches.** Eine Neuprüfung von `main.jul` dauert rund 95 ms, von
   `game-logic.jul` rund 310 ms.
7. **Vergleiche rekursiver Typen werden nicht gecacht,** jede koinduktive Annahme erhöht `dependence`. Bei einem kleinen
   Baumtyp kostet jeder Vergleich 13 Schritte statt einem Nachschlagen, das ist bisher nicht spürbar.

## Architektur

8. **Die Zuweisbarkeit führt Nutzercode aus.** `tryFoldPredicate` baut in der Typalgebra über `constant-folding.ts` einen
   JS-Callable. Den Emitter importiert sie nicht mehr, er wird hereingereicht, die Antwort auf „passt A zu B?“ hängt aber
   weiter am erzeugten JS.
9. **Cachebarkeit über einen globalen Zähler.** `resultContext.dependence` wird an über 20 Stellen erhöht. Fehlt ein `++`,
    landet still ein falscher Eintrag im Cache, und kein Test bemerkt es zuverlässig.
10. **Anzeigedaten stecken im Schlüssel fürs Interning** (`aliasName`, `declaration`). Strukturell gleiche Typen sind deshalb
    verschiedene Objekte, und `typeEquals` bleibt überall nötig. Hängt mit der Deduplizierung einer Union zusammen.
