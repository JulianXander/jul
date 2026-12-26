# Schranken-Sicht vom Typ trennen, Rumpf rigid prüfen

Entschieden 2026-12-26. Ersetzt Punkt 11 in [CHECKER-AUDIT.md](CHECKER-AUDIT.md).

## Problem

Ein offener Typ als Ziel ist rigid (starr, `isRigidType`, siehe [typsystem.md](../typsystem.md)):
`TypeOf(x)` steht für das Argument eines beliebigen Aufrufers, nicht für seine Schranke. Der Rumpf
wird gegen offene Ziele trotzdem nicht rigid geprüft:

```jul
f = (x: Integer) :> TypeOf(x) => 5                 # f(7) hat den Typ 7, liefert 5
g = (x: Integer y: Integer) :> TypeOf(x) => y      # g(1 2) hat den Typ 1, liefert 2
h = (x: Integer) =>
	z: TypeOf(x) = 5                                # z ist für h(7) als 7 typisiert
```

Alle drei gehen ohne Meldung durch. Der Aufruf `push(s$ §a§)` meldet dagegen richtig.

### Ursache

Die Prüfung von Rückgabe und Annotation löst vor dem Vergleich **beide** Seiten mit
`resolvePlaceholders` gegen die Schranken auf. Das Ziel ist danach geschlossen, `isTypeAssignable`
sieht kein offenes Ziel, die Regel für offene Ziele greift nicht. Der Aufruf übergibt die Typen roh, deshalb
wirkt sie dort.

Historisch: Die Rumpfprüfung (2026-09) stammt aus der Zeit, als ein offener Typ im Rumpf als seine
Schranke galt. Die bedingten Typen (2026-09-23) bauen darauf: der Rumpf gegen die Vereinigung aller
Zweige („R3 bekannte Großzügigkeit“ in den Tests). Die Regel für offene Ziele (2026-10-25) änderte die
Bedeutung, kam aber nur in `isTypeAssignable` an, die älteren Stellen wurden nicht nachgezogen.

### Strukturelle Ursache

Ob die Regel gilt, entscheidet jede Aufrufstelle selbst: indem sie das Ziel vorher auflöst oder
nicht. Nichts verhindert das Umgehen. Dieselbe Verwechslung hat schon einmal eine Schranke fest in
eine Signatur geschrieben (Kommentar an der Rückgabeprüfung in `checker.ts`: „Roh: Ein Platzhalter …
wird je Aufruf aufgelöst, nicht hier … fest verdrahtet“), und `typsystem.md` führt „rawType und
dereferencedType nicht vermischen“ als bekannte Falle.

Es gibt drei Sorten von Typen:

| | entsteht durch | Ziel einer Relation | gespeichert (TypeInfo, Signatur) |
|---|---|---|---|
| roh, offen | Inferenz, Deklaration | ja, rigid | ja |
| mit Argumenten eingesetzt | `dereferenceArgumentTypesNested` | ja, der genaue Typ des Aufrufs | ja |
| gegen Schranken aufgelöst | `resolvePlaceholders` | **nur zum Ausschließen** | **nein** |

Die Schranken-Sicht ist verlustbehaftet und beantwortet nur Fragen des Rumpfs: Was hat ein Wert
mindestens (Felder, Parameter eines Funktionstyps, Elemente)? Als Quelle einer Relation ist sie
richtig.

### Zwei Fragen an ein offenes Ziel

Gegen ein offenes Ziel gibt es zwei verschiedene Fragen, und jede hat ihre eigene richtige Antwort:

- **Passt es für jeden Aufrufer?** Das fragt die Rumpfprüfung (Rückgabe, Annotation). Die Antwort
  gibt die rigide Prüfung gegen das rohe Ziel. `5` gegen `TypeOf(x)` passt nicht.
- **Passt es für keinen Aufrufer?** Das fragen Verengung und Analyse, etwa „kann dieses Feld Empty
  sein?“. Die Antwort gibt die Schranke: Liegt ein Wert nicht in der Schranke, liegt er in keinem
  Argument. `Empty` gegen `TypeOf(x)` mit `x: Integer` passt für keinen Aufrufer. Rigid wäre hier
  falsch: `Empty` gegen `TypeOf(x)` mit `x: Any` ist rigid „passt nicht“, obwohl ein Aufrufer
  Empty übergeben darf.

Gegen die Schranke ist also nur ein `false` verlässlich, ein `true` heißt „passt für irgendeinen
Aufrufer“ und ist für keine der beiden Fragen die Antwort. Heute stellen alle Stellen beide Fragen
über dieselbe Funktion (`isTypeAssignable` mit aufgelöstem Ziel) und unterscheiden sie nur dadurch,
ob sie `=== false` oder `=== true` lesen.

Probelauf mit einer TS-Marke an `resolvePlaceholders` (2026-12-26, in einer Kopie): Die Sicht wird
an 9 Stellen als Ziel verwendet.

| Stelle | liest | Bewertung |
|---|---|---|
| `getSourceTypeOfFieldType` (Empty im Feld?), Verengung über Felder, Suche der Fehlerposition, `isTypeAssignableForPredicateFunction` | `=== false` | richtig, Frage „für keinen“ |
| Rückgabe, Annotation einer Definition, Feld-Annotation im Dictionary-Literal | Fehler bei `false` | nicht falsch, aber zu schwach: gefragt ist „für jeden“ (Punkt 11) |
| Rückfall in `getArgumentsAssignability` | **übernimmt `true`** | Lücke: akzeptiert Argumente, die nur gegen die Schranke passen |
| `checkAssume` (Hinweis JUL2509) | übernimmt `true` | Lücke: unterdrückt den Hinweis, wenn der Wert nur gegen die Schranke passt |

Die Marke allein reicht nicht: TypeScript typisiert strukturell, eine Marke geht verloren, sobald
ein Wert über einen Konstruktor oder eine Vereinigung (`cond ? resolvePlaceholders(t) : t`) wieder
`CompileTimeType` wird. Sie findet nur direkte Flüsse. Nicht gefunden hat sie etwa den Contract eines
Prädikats (aufgelöst als Fakt der Verengung gespeichert) und die in `typsystem.md` genannten
absichtlich gespeicherten aufgelösten Typen. Auch zur Laufzeit lässt sich die Sicht nicht erkennen:
Bei einem geschlossenen Typ sind Sicht und Typ dasselbe internierte Objekt.

## Lösung

1. **Zwei Fragen, zwei Funktionen in der Typalgebra:**
   - `isTypeAssignable(source, target)` beantwortet „für jeden Aufrufer“, das Ziel ist roh und
     rigid. Unverändert.
   - `isNeverAssignable(source, target): boolean` beantwortet „für keinen Aufrufer“. Sie nimmt das
     Ziel roh, bildet die Schranken-Sicht intern und liefert `true` nur, wenn der Ausschluss
     bewiesen ist, sonst `false` (unbekannt oder passt). Ein „passt“ kann sie nicht liefern, die
     Verwechslung ist an der Signatur ausgeschlossen. Die vier Stellen, die heute `=== false` gegen
     die Sicht lesen, wechseln dorthin.
2. **Marke als Absicherung der direkten Fälle:** `resolvePlaceholders` liefert eine
   `UpperBoundView` (`CompileTimeType` mit Marke, ohne Laufzeitkosten). Das Ziel von
   `isTypeAssignable`, `isSubtypeOf`, `getArgumentsAssignability` und die Speicherstellen
   (`TypeInfo.type`, `setExpectedType`, die Konstruktoren der Funktionstypen) schließen sie aus.
   Überladungen an `resolveAlias`, `valueOf`, `readValueAsType` und `getLookupType` geben sie weiter.
   Abgeleitete Werte verlieren sie, deshalb ergänzt sie die Durchsicht in Schritt 5, ersetzt sie aber
   nicht.
3. **Rumpf rigid prüfen:** Rückgabe, Annotation und Feld-Annotation prüfen roh gegen roh.
4. **Rechenregeln für offene Quellen gegen offene Ziele**, wo die Prüfung heute nur „unknown“ liefert:
   - Parameter gegen anderen Parameter: Er passt, wenn sein eigener deklarierter Typ rigid auf das
     Ziel passt (`(x: Integer y: TypeOf(x)) :> TypeOf(x) => y` ja, mit `y: Integer` nein).
   - Parameter gegen bedingten Typ über ihn selbst: Je Zweig mit dem verengten Parameter prüfen
     (`=> a` gegen `TypeOf(a) :? [Integer] => Integer () => Fraction` passt, `=> 1` nicht).
   - Parameter gegen eine Struktur aus Zugriffen auf ihn selbst: `values` mit
     `values: Or([] List(Any))` passt auf `Or([] List(TypeOf(values)/ElementType))`, denn die Elemente
     von `values` sind per Definition `TypeOf(values)/ElementType`. Die Schranke wird dafür mit ihren
     Teilen als Zugriffe auf den Parameter gelesen. Fund aus yugioh (`removeElements` in
     `game-logic.jul`, der Zweig `[false] => values`).
5. **Meldungen:** Die rohen Typen zeigen, aber ohne Längen-Terme (`And(n 1)` gehört nicht in eine
   Meldung). Kein unknown für einen Typ gegen sich selbst (`Or(Empty List(Any))`).

Später, falls nach Schritt 1 und 5 kaum noch Aufrufer außerhalb der Typalgebra die Sicht brauchen:
`resolvePlaceholders` nicht mehr exportieren, die verbleibenden Zugriffe (Felder, Elemente der
Schranke) als Funktionen der Typalgebra anbieten, die roh nehmen. Dann ist auch die Marke überflüssig.

## Schritte

1. **Vorher messen:** Bench auf yugioh mit `--save`. Probelauf des bloßen Roh-Vergleichs an Rückgabe
   und Annotation auf yugioh und den Beispielen (`check --hints`, `test`): Wie viele echte Funde,
   welche Falschfehler? Ergebnis hier eintragen.
2. **`isNeverAssignable` einführen** und die vier Stellen, die „für keinen Aufrufer“ fragen,
   umstellen. Keine Verhaltensänderung, die Suite bleibt grün.
3. **Marke `UpperBoundView` einführen** (`syntax-tree.ts`, `type-algebra.ts`, `check-result.ts`),
   mit den Überladungen der vier Leser. Nutzer außerhalb des Checkers mitziehen: `emitter.ts`, im
   Language Server `completion.ts`, `semantic-tokens.ts`, `util.ts`. Danach meldet der Compiler noch
   die Rumpfprüfung (drei Stellen) und die beiden Lücken. Bis Schritt 4 und 6 bleiben sie mit
   ausdrücklicher Umwandlung bestehen, keine Verhaltensänderung.
4. **Lücken beheben,** je als Bugfix mit rotem Test:
   - Rückfall in `getArgumentsAssignability`: Er übernimmt ein `true` aus dem Vergleich der
     aufgelösten Seiten, wenn der rohe Vergleich unknown ergab. Erst einen Aufruf finden, der
     dadurch falsch akzeptiert wird, dann klären, wozu der Rückfall da ist, und ihn durch eine
     Rechenregel (Schritt 7) ersetzen oder streichen.
   - `checkAssume`: Der Hinweis entfällt, wenn der Wert nur gegen die Schranke passt. Roh prüfen.
5. **Speicherstellen durchsehen,** die die Marke nicht findet (Suche nach `resolvePlaceholders`):
   der Contract eines Prädikats (aufgelöst als `ifTrue` und `excludedIfFalse` gespeichert: ein
   ausgeschlossener Typ, der eine Schranke ist, schließt im false-Zweig zu viel aus), Spread in
   Listen, Tupeln und Dictionaries, Nachschlagen nach einer Verengung, erwarteter Callback-Typ am
   Aufruf. Je Stelle entscheiden und begründen: roh speichern, oder die Sicht ist dort richtig, weil
   nur „für keinen“ gefragt wird. Eine falsche Stelle als Bugfix mit rotem Test.
   Dazu die Quellen von `isNeverAssignable`: `narrowExpectedTypeByFields` und `hasExpectedTypeError`
   lösen die Quelle selbst auf. Eine aufgelöste Quelle ist größer als die Quelle, liegt sie nicht im
   Ziel, ist damit nichts über die Quelle bewiesen. Bei der Fehlersuche harmlos (nur eine
   Position), beim erwarteten Typ eines Dictionary-Literals kann ein möglicher Zweig der Union
   wegfallen.
6. **Rumpf rigid prüfen** an Rückgabe, Annotation und Feld-Annotation. Die roten Tests stehen
   schon in `checker.test.ts`:
   - `return-type-mismatch-constant-against-open-return-type`
   - `return-type-mismatch-other-parameter-against-open-return-type` (braucht Schritt 7)
   - `definition-type-mismatch-constant-against-parameter-type-in-body`
   - Gegenproben `open-return-type-accepts-same-parameter`,
     `parameter-type-in-body-accepts-same-parameter`
7. **Rechenregeln** für offene Quelle gegen offenes Ziel (siehe Lösung, Punkt 4), je mit rotem Test.
8. **Fixtures korrigieren,** die der Roh-Vergleich als echte Funde zeigt (Probelauf 2026-12-26):
   - bedingte Typen S9, S10, M6–M8, V1–V6: Rümpfe wie `=> 1` oder `=> §x§` erfüllen ihren
     bedingten Rückgabetyp nicht. R3 wird vom „bekannte Großzügigkeit“-Fall zu einem Fehlerfall,
     R4 meldet nach Schritt 7 wieder.
   - `callback-return-type-from-type-parameter-*`: `:> T => 0` ist falsch, der Rumpf muss einen
     `T` liefern.
   - `nested-condition-keeps-fraction-precise`, `type-function-keeps-condition-until-arguments-are-known`,
     `flat-condition-keeps-fraction-precise`: `And(Integer TypeOf(a) TypeOf(b))` ist schon bei
     `a = 3`, `b = 1` `Never`, die Signatur ist falsch geschrieben.
9. **Meldungen** (siehe Lösung, Punkt 5). Betroffen im Probelauf: `range-*`,
   `and-with-placeholder-in-signature-is-not-resolved`, `type-of-*-as-annotation`,
   `completed-stream-keeps-generic-value-type`, `map-over-tuple-of-streams-reads-value-type-per-position`,
   `expected-type-placeholder-of-enclosing-function`,
   `unknown-not-reported-for-element-type-of-narrowed-field-copy-in-own-function`. Je Fall
   entscheiden, ob der rohe Text genauer ist (Annotation gegen `TypeOf(s$)/ValueType`) oder ein Term
   wegmuss.
10. **yugioh und Beispiele** migrieren: echte Funde beheben, nicht unterdrücken. core-lib prüfen.
11. **Nachher messen**, Baselines ansehen, Language Server (`build-all`, Tests, Snapshot, Bench).
12. **Doku:** `typsystem.md` (die Schranken-Sicht als eigene Sorte, die zwei Fragen an ein offenes
    Ziel, „als Ziel taugt das Ergebnis nie“ wird zu „nur zum Ausschließen“, die Falle „rawType und
    dereferencedType“ wird zur Regel, Rumpfprüfung bedingter Typen), `entscheidungen.md` (verworfen:
    Trennung „roh gegen eingesetzt“, die Großzügigkeit bei bedingten Typen, ein striktes Verbot der
    Sicht als Ziel, die Marke als vollständiger Schutz), CHECKER-AUDIT Punkt 11 austragen, Plan
    löschen.

## Stand

- Rote Tests für Schritt 3 geschrieben (im Arbeitsbaum, nicht committet).
- Probelauf des bloßen Roh-Vergleichs ohne Marke: 31 Tests rot, aufgeteilt wie in Schritt 5 und 6.
  Patch dazu nicht im Repo.
- Schritt 1 erledigt (2026-12-26):
  - Bench vorher: parse+check 24.718 ms, `getTypeError` 6,40 Mio (Eintrag „vor Schranken-Sicht“).
  - Probelauf auf yugioh: kein neuer Fehler, eine neue Warnung (JUL5010, unknown) in
    `removeElements`, siehe Rechenregel „Parameter gegen eine Struktur aus Zugriffen auf ihn
    selbst“. 911 Tests grün. Die Meldung zeigt beide Seiten aufgelöst
    (`Or(Empty List(Any))` gegen sich selbst) und ist so unverständlich, siehe Lösung, Punkt 4.
  - Beispiele (`cli`, `console-progress`, `fibonacci`, `fizz-buzz`): unverändert.
  - Die Migration in Schritt 10 betrifft damit vor allem die Test-Fixtures, kaum echten Code.
- Probelauf der Marke in einer Kopie (2026-12-26): 9 Stellen gemeldet, bewertet unter „Zwei Fragen
  an ein offenes Ziel“. Daraus die Trennung der beiden Fragen (Schritt 2) und die beiden Lücken
  (Schritt 4). Der Plan sah vorher die Marke als vollständigen Schutz und jedes Ziel als Fehler vor.
- Schritt 2 erledigt (2026-12-26): `isNeverAssignable` in `type-algebra.ts`, die vier Stellen
  umgestellt. Suite unverändert (nur die drei roten Tests aus Schritt 6), Zähler im Bench gleich.
- Schritt 3 erledigt (2026-12-26): Marke `UpperBoundView` mit `NoUpperBoundView` an den Zielen
  und Speicherstellen, Überladungen der vier Leser. Die ausdrückliche Umwandlung heißt
  `upperBoundAsTarget`, gewollt nur in `isNeverAssignable`. Die übrigen Aufrufe sind genau die
  erwarteten: Rückgabe, Annotation, Feld-Annotation (Schritt 6), `getArgumentsAssignability` und
  `checkAssume` (Schritt 4). Emitter und Language Server brauchten keine Änderung. Suite, Language
  Server und LSP-Snapshot unverändert, Zähler im Bench gleich.
- Schritt 4 erledigt (2026-12-26):
  - Der Rückfall in `getArgumentsAssignability` ist gestrichen, die Funktion mit ihm. Er stammte
    aus `cae84fc1` (2026-10-03, ohne Test) für Lambdas mit `TypeOf(row)/ElementType` gegen einen
    aufgelösten Callback-Parameter. Diesen Fall deckt heute der Test mit `row.all((cell = value) => …)`
    ab, er bleibt ohne Rückfall grün. Roter Test: `f(y)` gegen `(a: TypeOf(x)) :> Any` ging still
    durch, jetzt unbewiesen (JUL5010). Zum Fehler wird es mit der Rechenregel „Parameter gegen
    anderen Parameter“ (Schritt 7).
  - `checkAssume` prüft roh. Rote Tests: `assume(b TypeOf(a))` galt als redundant,
    `assume(5 TypeOf(a))` blieb ohne Hinweis. Die Meldungen nennen den Typ jetzt wie geschrieben.
  - Suite sonst unverändert, Checker-Snapshot gleich, Zähler-Baseline sinkt (`getTypeError`
    5831 → 5825). yugioh (Check, 911 Tests) und Beispiele unverändert, Language Server und
    LSP-Snapshot unverändert. Bench: Zähler fast gleich.
  - `typsystem.md`: Argumente gegen Parameter ohne Wiederholung gegen die Schranken.
