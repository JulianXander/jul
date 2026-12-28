# Audit des Typsystems

Erhoben am 25.10.2026, jeder Punkt am 28.12.2026 neu geprüft. Grundlage: `syntax-tree.ts` (Typdarstellung),
`checker/type-algebra.ts` (Platzhalter, Normalisierung, `typeEquals`, Zuweisbarkeit, Caches), `checker.ts` stichprobenartig.
Abgearbeitet wird in der Reihenfolge der Abschnitte, je Punkt zuerst ein roter Test.

## Soundness-Lücken

Falscher Code geht ohne Meldung durch, oder der Checker behauptet einen Typ, den die Laufzeit nicht liefert.

1. **Ein Stream lässt sich über einen weiteren Typ falsch beschreiben.** `s$: Stream(Or(Integer Text)) = t$` mit
   `t$: Stream(Integer)`, danach `push(s$ §a§)`: keine Meldung, in `t$` steht ein Text. Ebenso über einen
   Rückgabetyp und ein Record-Feld. `Stream` ist kovariant, obwohl `push` hineinschreibt. Bei Parametern, auch bei ihren
   Feldern und Listenelementen, fängt es der offene Werttyp ab (`TypeOf(s$)/ValueType`). Das Zusammenfassen von `Or(Stream(1) Stream(2))` zu
   `Stream(Or(1 2))` hängt an derselben Frage.
   Entschieden ist `createStream`, das Stream und Schreibfunktion liefert, Plan in [stream-schreiben.md](stream-schreiben.md).
2. **Eine Verzweigung über den Werttyp eines Streams trifft den falschen Zweig.** `x ? [Stream(Text)] => …` mit
   `x: Or(Stream(Text) Stream(Integer))` nimmt auch einen `Stream(Integer)`, denn die Laufzeit prüft nur, ob es ein Stream ist.
   Der Checker verengt trotzdem auf `Stream(Text)` und meldet nichts.

## Inkonsistenzen

3. **`Or(And(Any Not(false)) Not(false))` hängt von der Reihenfolge ab:** einmal `And(Any Not(false))`, einmal `Not(false)`.
   Gefunden von `npm run properties -- --seed 98022`.
4. **`xs/1` passt nicht nachweislich auf `TypeOf(xs)/ElementType`,** obwohl es für eine List dasselbe Element ist. Gemeldet
   wird JUL5010 mit dem unverständlichen Text „Can not prove that Integer is assignable to Integer“.

## Performance

5. **Die Ids wachsen im Language Server ohne Ende,** ab `maxCacheableId = 2^26` schalten sich Union- und Intersection-Cache
   still ab. Gemessen an yugioh: 128.600 Ids je vollem Lauf, 30.000 je Neuprüfung von `game-logic.jul`, 5.800 je
   Neuprüfung von `main.jul`. Das sind rund 2.200 Änderungen an `game-logic.jul` in einer Sitzung.
6. **Die Deduplizierung einer Union ist quadratisch.** `subtypeReductionLimit` begrenzt nur `removeSubtypes`, nicht die paarweisen
   `typeEquals` davor: 47 ms bei 500 Tupeln, 2,9 s bei 4000.
7. **Jeder `loadFile` und `recheckFile` leert alle Caches.** Eine Neuprüfung von `main.jul` dauert rund 95 ms, von
   `game-logic.jul` rund 310 ms.
8. **Vergleiche rekursiver Typen werden nicht gecacht,** jede koinduktive Annahme erhöht `dependence`. Bei einem kleinen
   Baumtyp kostet jeder Vergleich 13 Schritte statt einem Nachschlagen, das ist bisher nicht spürbar.

## Architektur

9. **Die Zuweisbarkeit führt Nutzercode aus.** `tryFoldPredicate` baut in der Typalgebra über `constant-folding.ts` einen
   JS-Callable. Den Emitter importiert sie nicht mehr, er wird hereingereicht, die Antwort auf „passt A zu B?“ hängt aber
   weiter am erzeugten JS.
10. **Cachebarkeit über einen globalen Zähler.** `resultContext.dependence` wird an über 20 Stellen erhöht. Fehlt ein `++`,
    landet still ein falscher Eintrag im Cache, und kein Test bemerkt es zuverlässig.
11. **Anzeigedaten stecken im Schlüssel fürs Interning** (`aliasName`, `declaration`). Strukturell gleiche Typen sind deshalb
    verschiedene Objekte, und `typeEquals` bleibt überall nötig. Hängt mit der Deduplizierung einer Union zusammen.
