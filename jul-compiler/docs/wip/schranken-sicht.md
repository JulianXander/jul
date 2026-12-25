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

Es gibt drei Sorten von Typen, nur eine davon ist gefährlich:

| | entsteht durch | Ziel einer Relation | gespeichert (TypeInfo, Signatur) |
|---|---|---|---|
| roh, offen | Inferenz, Deklaration | ja, rigid | ja |
| mit Argumenten eingesetzt | `dereferenceArgumentTypesNested` | ja, der genaue Typ des Aufrufs | ja |
| gegen Schranken aufgelöst | `resolvePlaceholders` | **nein** | **nein** |

Die Schranken-Sicht ist verlustbehaftet und beantwortet nur Fragen des Rumpfs: Was hat ein Wert
mindestens (Felder, Parameter eines Funktionstyps, Elemente)? Als Quelle einer Relation ist sie
richtig, als Ziel oder als gespeicherter Typ falsch.

## Lösung

1. **Marke im TS-Typ:** `resolvePlaceholders` liefert eine `BoundView` (`CompileTimeType` mit einer
   Marke, ohne Laufzeitkosten). Ein struktureller Ausschluss wie bei `ResolvedType` geht nicht, die
   Sicht enthält dieselben Typarten. Das Ziel von `isTypeAssignable`, `isSubtypeOf`,
   `getArgumentsAssignability` und die Speicherstellen (`setTypeInfo`, `setSymbolTypeInfo`,
   `setDeclaredSignature`, `setExpectedType`, die Konstruktoren der Funktionstypen) schließen die
   Marke aus. Der Compiler meldet damit jede heutige Verwechslung.
2. **Rumpf rigid prüfen:** Rückgabe, Annotation und alle weiteren von der Marke gemeldeten Stellen
   prüfen roh gegen roh.
3. **Rechenregeln für offene Quellen gegen offene Ziele**, wo die Prüfung heute nur „unknown“ liefert:
   - Parameter gegen anderen Parameter: Er passt, wenn sein eigener deklarierter Typ rigid auf das
     Ziel passt (`(x: Integer y: TypeOf(x)) :> TypeOf(x) => y` ja, mit `y: Integer` nein).
   - Parameter gegen bedingten Typ über ihn selbst: Je Zweig mit dem verengten Parameter prüfen
     (`=> a` gegen `TypeOf(a) :? [Integer] => Integer () => Fraction` passt, `=> 1` nicht).
   - Parameter gegen eine Struktur aus Zugriffen auf ihn selbst: `values` mit
     `values: Or([] List(Any))` passt auf `Or([] List(TypeOf(values)/ElementType))`, denn die Elemente
     von `values` sind per Definition `TypeOf(values)/ElementType`. Die Schranke wird dafür mit ihren
     Teilen als Zugriffe auf den Parameter gelesen. Fund aus yugioh (`removeElements` in
     `game-logic.jul`, der Zweig `[false] => values`).
4. **Meldungen:** Die rohen Typen zeigen, aber ohne Längen-Terme (`And(n 1)` gehört nicht in eine
   Meldung). Kein unknown für einen Typ gegen sich selbst (`Or(Empty List(Any))`).

Später, falls die Marke viele Umwandlungen erzwingt: Zugriffe, die nur auf der Sicht arbeiten, in die
Typalgebra verlegen (sie nehmen roh und bilden die Sicht intern), bis `resolvePlaceholders` nicht
mehr exportiert werden muss. Die Umwandlungen aus Schritt 1 zeigen, welche das sind.

## Schritte

1. **Vorher messen:** Bench auf yugioh mit `--save`. Probelauf des bloßen Roh-Vergleichs an Rückgabe
   und Annotation auf yugioh und den Beispielen (`check --hints`, `test`): Wie viele echte Funde,
   welche Falschfehler? Ergebnis hier eintragen.
2. **Marke `BoundView` einführen** (`syntax-tree.ts`, `type-algebra.ts`). Nutzer außerhalb des
   Checkers mitziehen: `emitter.ts`, im Language Server `completion.ts`, `semantic-tokens.ts`,
   `util.ts`. Jede vom Compiler gemeldete Stelle einzeln bewerten: Quelle (bleibt, Sicht ist richtig)
   oder Ziel/Speicher (wird roh). Bekannt sind schon: Rückgabe, Annotation einer Definition,
   Feld-Annotation im Dictionary-Literal, `isSubtypeOf(resolvePlaceholders(own),
   resolvePlaceholders(expected))`, vermutlich der Contract. Keine Verhaltensänderung in diesem
   Schritt: Wo eine Stelle umgestellt werden muss, bleibt sie mit einer ausdrücklichen Umwandlung
   bestehen, bis Schritt 3 sie roh macht.
3. **Rumpf rigid prüfen** an allen in Schritt 2 als Ziel bewerteten Stellen. Die roten Tests stehen
   schon in `checker.test.ts`:
   - `return-type-mismatch-constant-against-open-return-type`
   - `return-type-mismatch-other-parameter-against-open-return-type` (braucht Schritt 4)
   - `definition-type-mismatch-constant-against-parameter-type-in-body`
   - Gegenproben `open-return-type-accepts-same-parameter`,
     `parameter-type-in-body-accepts-same-parameter`
4. **Rechenregeln** für offene Quelle gegen offenes Ziel (siehe Lösung, Punkt 3), je mit rotem Test.
5. **Fixtures korrigieren,** die der Roh-Vergleich als echte Funde zeigt (Probelauf 2026-12-26):
   - bedingte Typen S9, S10, M6–M8, V1–V6: Rümpfe wie `=> 1` oder `=> §x§` erfüllen ihren
     bedingten Rückgabetyp nicht. R3 wird vom „bekannte Großzügigkeit“-Fall zu einem Fehlerfall,
     R4 meldet nach Schritt 4 wieder.
   - `callback-return-type-from-type-parameter-*`: `:> T => 0` ist falsch, der Rumpf muss einen
     `T` liefern.
   - `nested-condition-keeps-fraction-precise`, `type-function-keeps-condition-until-arguments-are-known`,
     `flat-condition-keeps-fraction-precise`: `And(Integer TypeOf(a) TypeOf(b))` ist schon bei
     `a = 3`, `b = 1` `Never`, die Signatur ist falsch geschrieben.
6. **Meldungen** (siehe Lösung, Punkt 4). Betroffen im Probelauf: `range-*`,
   `and-with-placeholder-in-signature-is-not-resolved`, `type-of-*-as-annotation`,
   `completed-stream-keeps-generic-value-type`, `map-over-tuple-of-streams-reads-value-type-per-position`,
   `expected-type-placeholder-of-enclosing-function`,
   `unknown-not-reported-for-element-type-of-narrowed-field-copy-in-own-function`. Je Fall
   entscheiden, ob der rohe Text genauer ist (Annotation gegen `TypeOf(s$)/ValueType`) oder ein Term
   wegmuss.
7. **yugioh und Beispiele** migrieren: echte Funde beheben, nicht unterdrücken. core-lib prüfen.
8. **Nachher messen**, Baselines ansehen, Language Server (`build-all`, Tests, Snapshot, Bench).
9. **Doku:** `typsystem.md` (die Schranken-Sicht als eigene Sorte, die Falle „rawType und
   dereferencedType“ wird zur Regel mit Marke, Rumpfprüfung bedingter Typen), `entscheidungen.md`
   (verworfen: Trennung „roh gegen eingesetzt“, die Großzügigkeit bei bedingten Typen),
   CHECKER-AUDIT Punkt 11 austragen, Plan löschen.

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
  - Die Migration in Schritt 7 betrifft damit vor allem die Test-Fixtures, kaum echten Code.
