# Pure Functions

## Stand

Drei geschriebene Purity-Pfeile (`->` unbedingt rein, `~>` unrein, `:>` unbestimmt, kontextabhängig
aufgelöst) im Parser, dazu am Typ ein vierter, nicht schreibbarer Zustand `pureIfArgsPure` (rein,
sofern die übergebenen Funktionsargumente rein sind). Die Purity eines Funktionsliterals wird aus
seinem Rumpf inferiert, nicht nur aus dem geschriebenen Pfeil übernommen; `->` ist dabei eine
Zusicherung, gegen den inferierten Rumpf geprüft, `:>`/kein Pfeil übernimmt das Inferenzergebnis.
Die Argument-Regel für Funktionen höherer Ordnung (`getCallPurityInfo`: ein Aufruf einer
`pureIfArgsPure`-Funktion ist rein, wenn jedes Funktionsargument seinerseits beweisbar rein ist)
hängt am vierten Zustand, nicht an `->` selbst — `->` heißt durchgehend „unbedingt rein, egal was
übergeben wird" und ignoriert die Argumente. `typeToString` zeigt den geschriebenen bzw.
abgeleiteten Pfeil.

Was aus einem eigenen Parameter stammt (er selbst, ein Feld, auch verengt) und laut Typ eine unreine Funktion sein
kann, macht einen Rumpf `pureIfArgsPure`, ob er es aufruft oder weitergibt. Ein Literal im Rumpf, das einen Parameter
der umgebenden Funktion aufruft, ist an seinem eigenen Typ `unknown`, aus Sicht der umgebenden Funktion aber ebenfalls
bedingt rein (`PurityView`). `Any` gilt beim Weitergeben als rein: Aufrufen kann es niemand, und wer es erst zu einer
Funktion verengt, ist selbst `unknown`. Nur eine TS-Funktion mit `any` darf es aufrufen. Fixpunkt-Iteration braucht
die Inferenz nicht: gegenseitige Rekursion gibt es außerhalb der core-lib nicht (Vorwärtsreferenzen
sind `JUL3202`), und für direkte Selbstrekursion genügt eine optimistische Annahme in einem
Durchlauf.

Funktionen aus `.ts`/`.js` gelten als `impure`. Ihr Rumpf ist ein Dummy, eine Inferenz ist also
nicht möglich. Der Default entspricht deshalb einem geschriebenen `~>`: TS-Code in diesem Projekt
ist überwiegend DOM- oder IO-Anbindung. Mit `@pure` im JSDoc wird eine TS-Funktion `pure`, ohne
Prüfung. Kann ein Parameter eine Funktion aufnehmen, wird sie stattdessen `pureIfArgsPure`. Das
entscheidet dieselbe Regel wie beim übergebenen Argument (`getArgumentPurity`), Any und Listen
zählen dabei als möglicher Callback. Callback-Typen in der Signatur bleiben `unknown`. Die Folge:
Ein `->` über einem TS-Aufruf ohne `@pure` meldet `JUL5101`, statt die Zusicherung still zu glauben.
Und eine TS-Funktion ohne `@pure` wird als Prädikat in Typ-Position abgelehnt. Gefaltet wird
TS-Code auch mit `@pure` nicht.

Darauf aufbauend ist Constant Folding umgesetzt und verdrahtet: `tryFoldCall` im
[Checker](../src/checker/checker.ts) und die Übersetzung zwischen Typ und Wert in
[constant-folding.ts](../src/checker/constant-folding.ts), getestet in `constant-folding.test.ts`
und im `constant folding`-Block von `checker.test.ts`. Gefaltet wird, wenn das Ergebnis Skalare
**und** Kollektionen aus Literaltypen sind. Gefaltet werden nicht nur core-lib-`native`s,
sondern auch Nutzerfunktionen: `tryBuildCallable` emittiert das Funktionsliteral über
`functionLiteralToEvaluableJs` ([emitter.ts](../../src/emitter/js/emitter.ts)) und führt es aus. Dagegen steht ein
globales Budget pro Check-Lauf (`resetFoldBudget`), das ein erschöpftes Budget still in „nicht
gefaltet" übersetzt, ohne Diagnose.

**Die Zuweisbarkeit setzt `->` durch** ([entscheidungen.md](../entscheidungen.md), „`->` ist eine geprüfte Zusage“): Auf `->`
passt nur beweisbar Reines, `:>` und `~>` nehmen jede Funktion.

## Offen

### Hostunabhängigkeit als zweites Faltungskriterium

„Hostabhängig zählt als impure" ist als Regel entschieden, aber ohne aktive Prüfung im Code — bisher
nur an zwei Stellen einzeln nachgemessen (`regex`: nicht hostabhängig; Umrechnung zwischen `Date` und
`LocalDateTime`: hostabhängig, deshalb als `~>` deklariert).
Nicht durchgesehen: alles andere Datums- und Zahlformatierende (`toIsoDateText` u. Ä.), das an
Zeitzone, ICU-Daten oder Node-Version der Build-Maschine hängen könnte.

### Bedingt reine Funktion als Argument

Mit welchen Argumenten eine bedingt reine Funktion gerufen wird, ist an der Übergabestelle unbekannt, sie zählt dort als
`unknown`. `f = (callbacks: List(F)) -> Any => callbacks.map((callback) => callback(1))` meldet deshalb JUL5101, obwohl `f`
bedingt rein ist. Der Ausweg ist `:>`. Lösen ließe es sich über die Parametertypen des Callbacks in der Signatur von `map`.

## Ausblick: `->` an Callbacks der core-lib

Die core-lib verlangt bisher nirgends einen reinen Callback. Kandidaten, bei denen `->` mehr wäre als eine Auskunft:

- **Ein künftiges `memoize`**: Caching ist falsch, wenn die gecachte Funktion nicht bei gleichen
  Argumenten immer dasselbe liefert — hier wäre Durchsetzung, nicht nur Anzeige, der Punkt.
- **Prädikate in Typ-Position**: entschieden 2026-09-25, ein Prädikat als Typ muss rein sein.
  Identität und Folding gelten sonst nicht.
- **Vergleichsfunktionen bei Sortierung**: eine unreine Compare-Funktion kann eine in sich
  widersprüchliche Ordnung liefern und damit die Algorithmus-Invariante brechen, nicht nur das
  Ergebnis überraschen.
- **`getKey`/`getValue` bei Gruppierung/Dictionary-Aufbau**: das Ergebnis ist nur wohldefiniert, wenn
  gleiche Eingaben immer derselben Zuordnung entsprechen.
- **`predicate` bei Funktionen mit Kurzschluss-Semantik** (`some`, `every`, `find`): wie oft und in
  welcher Reihenfolge das Prädikat aufgerufen wird, ist Implementierungsdetail — ein unreines
  Prädikat macht beobachtbares Verhalten von genau diesem Detail abhängig.
- **Künftige Parallelisierung von `map`/`filter`**: Reihenfolge-/Zeitpunkt-Unabhängigkeit der
  Callbacks wäre Voraussetzung für Korrektheit bei nebenläufiger Ausführung.

**Ausdrücklicher Gegeneinwand, der vor einer Einführung berücksichtigt werden muss:** eine `->`-Pflicht
an diesen Positionen verbietet auch das gängige Debugging-Pattern, testweise `log` in `predicate`,
`getKey` oder eine Vergleichsfunktion einzusetzen. Eine pauschale Durchsetzung an all diesen Stellen
hätte also einen realen Ergonomie-Preis. Deshalb eher gezielt/opt-in an
einzelnen, sorgfältig ausgewählten Stellen (z. B. nur `memoize`) statt als allgemeine Regel für alle
Callback-Parameter.
