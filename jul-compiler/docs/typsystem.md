# Typsystem intern

Konzepte und Invarianten der Typalgebra (`checker/type-algebra.ts`) und des Checkers, auf die sich
viele Stellen verlassen und die keine einzelne Stelle im Code ganz zeigt. Einzelne Funktionen stehen
hier nur als Einstieg, ihr Verhalten steht im Code. Wo die Typalgebra im Compiler sitzt, beschreibt
[architektur.md](architektur.md), die Sprachregeln (etwa `Empty`, geschlossene Records) stehen in
`CLAUDE.md` beim Sprachkern.

## Typen sind Mengen von Werten

Ein Typ ist die Menge der Werte, die ihn erfüllen. Daraus folgt fast alles Weitere:

- **Zuweisbar heißt Teilmenge.** `checkAssignability(A, B)` fragt, ob jeder Wert von `A` in `B` liegt.
  `Or` ist die Vereinigung, `And` der Schnitt, `Not` das Komplement, `Any` die Menge aller Werte,
  `Never` die leere Menge.
- **Ein Wert ist sein eigener Typ.** `5`, `§a§` und `[a = 1]` sind Literaltypen mit genau einem Wert.
  Was der Checker zur Compilezeit ausrechnen kann (Constant Folding, `checker/constant-folding.ts`),
  wird zum Literaltyp: `add(2 3)` hat den Typ `5`. Ein Literaltyp ist damit kein Sonderfall, sondern
  der engste Typ.
- **Werte und Typen teilen den Namensraum.** `Integer` ist ein Wert vom Typ `Type`, `List(Integer)`
  der Aufruf einer Funktion, die einen Typ liefert. Im Checker steht ein Wert als `CompileTimeType`
  für sich selbst, ein Typwert als `TypeOf(...)` darum: `TypeOf(Integer)` ist der Typ des Ausdrucks
  `Integer`, `readAsType` packt ihn wieder aus. Eine Funktion in Typ-Position ist ein Prädikat, die Menge
  der Werte, für die sie `true` liefert (`predicate`, nicht `function`).

## Compilezeit und Laufzeit

Derselbe Typ existiert zweimal, in verschiedener Form und mit verschiedener Aufgabe.

- **Compilezeit:** `CompileTimeType` (`syntax-tree.ts`), nur im Checker und solange er läuft. Er
  beschreibt, was der Checker über einen Ausdruck weiß, und kann deshalb mehr ausdrücken als jeder
  Laufzeitwert: Platzhalter, offene Rechnungen, Längen-Terme, Reinheit, die Signatur einer Funktion.
- **Laufzeit:** `RuntimeType` (`runtime.ts`), ein gewöhnlicher JS-Wert, denn Typen sind Werte. Ein
  Literal ist der Wert selbst (`5`, `'a'`, `undefined` für Empty), ein Array ein Tupel, ein Objekt ein
  Record, ein eingebauter Typ ein Objekt mit `_julTypeSymbol` (`Integer`, das Ergebnis von
  `List(Integer)`), eine Funktion ein Prädikat. Der Emitter übersetzt Typausdrücke wie jeden anderen
  Ausdruck: `List(Integer)` ist im erzeugten JS ein Aufruf, der dieses Objekt baut.
- **Geprüft wird zur Laufzeit** nur an wenigen Stellen: beim Branch-Dispatch gegen die
  Parametertypen der Branches (`_branch`) und bei einem Prädikat in Typ-Position (der Wert wird an seine
  Parameter gebunden). Ein
  gewöhnlicher Aufruf prüft seine Argumente nicht, das hat der Checker getan. `_isOfType` ist die eine
  Regel für alle Prüfungen. Der Checker nutzt sie selbst, wenn er ein Prädikat für einen
  konstanten Wert faltet, damit beide Seiten nicht auseinanderlaufen.
- **Der statische Typ spart Prüfungen.** Wo der Checker beweist, dass ein Wert passt, entfällt der Test.
  Beim Branching über einem typisierten Argument leitet der Emitter einen billigen Test ab, der nur
  die Branches unterscheidet, die für diesen Typ noch in Frage kommen (`checker/branch-dispatch.ts`).
  Richtig ist das nur, wenn für jeden Wert des statischen Typs derselbe Branch gewählt wird wie mit
  dem vollen Test. `branch-dispatch-difference.test.ts` vergleicht beides.
- **Die Laufzeit sieht weniger.** Was nur zur Compilezeit existiert, muss der Checker garantieren,
  die Laufzeit prüft es nicht oder nur grob:
  - eine Funktion nur als `typeof value === 'function'`, ohne Signatur und Reinheit;
  - einen Stream nur als Stream, ohne Werttyp und ohne `finite`. Ein Branch-Kopf, der eines davon verlangt, ohne dass
    das Argument es garantiert, ist deshalb ein Fehler (`checker/runtime-match.ts`), ebenso bei der Signatur einer Funktion;
  - Platzhalter und offene Rechnungen gar nicht. Ein Typ mit Platzhalter hat keinen verlässlichen
    Laufzeitwert (`containsPlaceholder` sagt das dem Emitter), und eine reine Typfunktion wie
    `Concat` hat keine Laufzeit-Implementierung.
- **Die Folge für den Checker:** Ein Fehler im Checker zeigt sich zur Laufzeit oft nicht als
  fehlgeschlagene Prüfung, sondern als falscher Wert an einer Stelle, die niemand prüft. Ein falsches
  Ja bei der Zuweisbarkeit wiegt deshalb schwerer als ein falsches Nein.

## Die Typarten

`CompileTimeType` ist eine Union von etwa 40 Arten, unterschieden an `julType`. Nach ihrer Rolle:

| Rolle | Arten | Bemerkung |
|---|---|---|
| Grundtypen | `boolean`, `integer`, `float`, `text`, `date`, `blob`, `error`, `regex`, `type` | |
| Literale | `booleanLiteral`, `integerLiteral`, `floatLiteral`, `textLiteral`, `typeOf` | Ganzzahlen als `bigint`. `typeOf(X)` ist ein Typ als Wert: die Menge nur aus `X`, ausgepackt mit `readAsType` |
| Bereiche | `bound` (`GreaterInteger(0)`) | |
| Strukturen | `list`, `tuple`, `dictionary`, `dictionaryLiteral` (Record), `stream`, `function`, `parameters` | |
| Mengenoperatoren | `or`, `and`, `not`, `predicate` | |
| Sonderwerte | `any`, `never`, `invalid`, `empty` | siehe Fallen zu `Any` und `Invalid` |
| Beschriftung | `alias` | |
| Wertgebundene Typen | `lengthOf`, `keyOf`, `indexRange` | Länge, Schlüssel und Positionen eines bestimmten Werts, siehe Längen und Schlüssel als Werte |
| Platzhalter | `parameterReference` | wartet auf den Aufrufort |
| offene Rechnungen | `access`, `add`, `subtract`, `concat`, `mapElements`, `withElementAt`, `conditional`, `valueAsType` | eine Typoperation, die sich noch nicht ausrechnen ließ (`CompileTimeOperationType`) |

Drei Paare werden leicht verwechselt:

- **`function` gegen `predicate`:** Der Funktionstyp ist die Menge der Funktionen mit einer Signatur,
  das Prädikat die Menge der Werte, für die eine bestimmte Funktion `true` liefert. Vom Prädikat
  kennt der Checker nur zwei Schranken (`UpperBound` ⊇ Prädikat ⊇ `LowerBound`), deshalb ist `isEven`
  nicht `Integer`.
- **`dictionary` gegen `dictionaryLiteral`:** `Dictionary(Integer)` hat beliebige Schlüssel mit
  gleichem Elementtyp, `[a: Integer]` ist ein Record mit genau diesen Feldern.
- **`typeOf` gegen `TypeOf(x)` im Quelltext:** `typeOf(Integer)` ist der Typ des Werts `Integer`
  (der Name `Integer` als Wert gelesen) und enthält nur ihn. `TypeOf(x)` im Quelltext ist dagegen der
  Typ des Werts `x`: für einen Parameter eine `parameterReference`, für einen bekannten Wert dessen
  Typ, ein `typeOf` nur, wenn `x` selbst ein Typ ist.

`ResolvedType` ist ein `CompileTimeType` ohne `alias`. Wer über die Art eines Typs verzweigt, nimmt
`ResolvedType`, damit TypeScript jede Stelle meldet, die einen Alias vergessen könnte
(`resolveAlias`, `as…Type`, Entscheidung „Type Guards nur für aufgelöste Typen“).

## Bauen, Internieren, Normalisieren

- **Typen entstehen nur über ihre Konstruktoren** (`create…` in `syntax-tree.ts`) und sind danach
  unveränderlich. Der Konstruktor berechnet die abgeleiteten Felder (`awaitsCallSite`, `id`) einmal.
- **Strukturell gleiche Typen sind dasselbe Objekt** (`internType`, je Prüflauf). Damit genügt
  meist `===`, und die `id` taugt als Schlüssel für Caches. Korrektheit hängt nicht daran: Die
  Tabelle wird bei Überlauf und zu Beginn jeder Prüfung geleert, `typeEquals` entscheidet dann
  strukturell. Zum Schlüssel gehört auch, was nur die Anzeige betrifft (`aliasName`, `declaration`,
  `origin`). Auch Funktionstypen und `parameterReference` sind interniert: Eine Signatur ist
  geschlossen, ihre Verweise auf die eigenen Parameter hängen an der Lage, nicht an einem Objekt
  (siehe Funktionstypen). Beim Funktionstyp gehören Literal und Datei zum Schlüssel, an ihnen hängt
  das Constant Folding.
- **Unions werden normalisiert** (`createNormalizedUnionType`): Aliase auf Unions werden aufgeklappt
  (der geschriebene Name steht nur noch in `origin`), Duplikate und Teilmengen fallen weg
  (`Or(Boolean true)` ist `Boolean`), oberhalb einer gemessenen Grenze nur die Duplikate. Ein Choice,
  der auf den Aufrufort wartet, wird nie verworfen und verwirft nichts, sonst ginge Information
  verloren, bevor sie bekannt ist. Schnitte normalisiert `createNormalizedIntersectionType` ebenso.
- **Dieselbe Menge hat eine Schreibweise**, sonst hinge an der Reihenfolge der Operanden, welche übrig
  bleibt: `And(Not(A) Not(B))` wird zu `Not(Or(A B))`, ein Bereich mit genau einer Zahl zu dieser Zahl. Ein `And`,
  das nur ganze Zahlen beschreibt, nennt untere Grenze, obere Grenze und die Lücken im Inneren
  (`createIntersectionOfIntegerBounds`): `And(GreaterInteger(1) Not(2))` wird zu `GreaterInteger(2)`,
  `And(Integer Not(GreaterInteger(3)))` zu `LessInteger(4)`. `Not(GreaterFloat(2f))` nimmt nur ganze Zahlen im
  sicheren Bereich weg, denn die darüber sind keine Floats: `And(GreaterInteger(0) Not(GreaterFloat(2f)))` bleibt
  deshalb stehen, `And(GreaterInteger(2) Not(GreaterFloat(2f)))` ist `GreaterInteger(9007199254740991)`. Decken die
  Choices eines `Or` zusammen alle ganzen Zahlen ab, steht dafür `Integer`, auch wenn ein Bereich dazwischen als Float dasteht
  (`collapseCoveringNumberRanges`): `Or(LessInteger(0) GreaterFloat(-1f) GreaterInteger(0))` wird zu
  `Or(Integer GreaterFloat(-1f))`. Eine Grenze, die erst der Aufrufer kennt, bleibt
  stehen. Schreibweisen, die sich nicht zusammenfassen lassen (`Or(1 LessInteger(1))` und `LessInteger(2)`),
  bleiben wie geschrieben. Treffen sie aufeinander, bleibt nach fester Rangfolge die einfachere
  (`compareSpelling`).
  Wer aus einem `And` Bereiche oder Grenzen liest, liest die Bedingungen einzeln über `getConditions`, sonst
  übersieht er `Not(B)`.
- **`And(Any Not(X))` ist die Ausnahme:** Es hat dieselben Werte wie `Not(X)`, bleibt aber unbekannt und damit
  nachgiebig, `Not(X)` ist es nicht. So sieht ein `Any` nach dem Verengen aus. Treffen beide in einem `Or` oder
  `And` aufeinander, bleibt das Unbekannte, das Distributivgesetz verlangt es. Gebaut und erkannt wird diese
  Form nur über `createUnknownWithout` und `getExcludedFromUnknown`.
- **Ein Alias ist ein Knoten, kein Name am Typ.** Nur so bleiben rekursive Typen endlich
  (`Node = [left: Or([] Node)]`, `Tree(T)`), und ein Alias, dessen Definition gerade geprüft wird,
  kann schon verwendet werden: Er hält das Symbol und liest dessen Typ erst beim Zugriff.

## Offene Typen

Im Rumpf einer Funktion kennt der Checker die Argumente nicht. Was von ihnen abhängt, bleibt offen,
bis ein Aufruf sie liefert.

- **Platzhalter:** `parameterReference` ist `TypeOf(x)` für einen Parameter `x`. Seine Schranke ist der
  deklarierte Typ des Parameters (`getParameterUpperBound`).
- **Wert oder Typ:** Ein Platzhalter bezeichnet genau einen Wert, wenn er ein Parameter ist oder ein
  Feld-, Index- oder Bereichszugriff darauf (`TypeOf(d)`, `d/name`, `values/1`). Läuft sein Pfad über
  eine Eigenschaft des Typs (`TypeOf(read)/ReturnType`, `TypeOf(values)/ElementType`, die Namen in
  `typePropertyNames`), bezeichnet er einen Typ mit vielen Werten (`isTypePlaceholder`). Nur ein Wert
  hat eine Identität: dieselbe Länge, dieselben Schlüssel. Ein Typ-Platzhalter trägt zu `KeyOf` und
  `LengthOf` nur seine Schranke bei, ohne Term. Die Identität bekommt der Wert an seinem Ausdruck
  (`withExpressionValueTerm`): eine Bindung über ihren Pfad, ein Aufrufergebnis je Aufrufausdruck, ein
  Wert vom Typ eines Typ-Platzhalters über einen Schnitt mit seiner Schranke, die den Term trägt.
- **Offene Rechnungen:** Eine Typoperation, deren Operand offen ist, bleibt als Knoten stehen
  (`Concat(TypeOf(a) TypeOf(b))`, `MapElements(...)`, ein bedingter Typ `:?`). Auch ein Zugriff auf
  einen Platzhalter, der sich nicht falten ließ, ist eine solche Rechnung (`access`:
  `TypeOf(values)/ElementType`, `x/name`). Am Aufruf werden die
  Operanden eingesetzt und die Operation neu ausgerechnet. Die Relationen behandeln alle offenen
  Rechnungen in einem Fall über ihre Operanden (`getOperands`, Tabelle `operations`).
- **Eine Traversierung, vier Betriebsarten** (`traversePlaceholders`, `TraversalMode`): Einsetzen am
  Aufruf (`dereferenceArgumentTypesNested`), Ausrechnen (`resolveValueTerms`: `LengthOf`, `KeyOf` und
  Feldpfade über einen Parameter werden zu ihrem Wert-Term, jeder andere Platzhalter bleibt roh),
  Nähern (`upperBoundOf`, die Schranken-Sicht) und Anzeigen (`toDisplayType`, Hover). Einsetzen
  und Ausrechnen sind exakt. Gefaltet wird nur in den Operationen selbst. Je Betriebsart verschieden
  sind nur das Blatt `parameterReference`, `LengthOf`/`KeyOf` und die bedingten Typen.
- **Zwei Fragen nach „offen“:** `awaitsCallSite` fragt, ob der Typ *als Ganzes* noch auf den Aufrufort
  wartet und deshalb nicht verglichen, normalisiert oder übersetzt werden darf. `containsPlaceholder`
  fragt, ob das Einsetzen irgendwo darin etwas ändern würde. Ein Record mit einem offenen Feld ist als
  Ganzes verwendbar (`awaitsCallSite` false) und hat trotzdem etwas einzusetzen.
- **Der deklarierte Rückgabetyp gilt immer:** Er ist der Typ jedes Aufrufs, der Rumpf wird nur dagegen
  geprüft. Wer einen genaueren Typ will, schreibt ihn mit Platzhaltern oder bedingt (`:?`) in die
  Signatur. Rückgabe, Annotation und Feld-Annotation im Rumpf werden roh und rigid geprüft (siehe
  Rigid).

### Rigid

Ein offener Typ als **Ziel** ist rigid (starr, `isRigidType`): Er steht für einen festen, aber unbekannten
Typ, nämlich den, den ein beliebiger Aufrufer einsetzt. Der Checker ersetzt ihn weder durch seine
Schranke noch passt er ihn an den Wert an. Die Frage lautet „passt das für **jeden** Aufrufer?“, nicht
„passt das für irgendeinen?“. Der Begriff kommt aus Haskell („rigid type variable“), TypeScript,
Rust und Scala prüfen Typparameter und Singleton-Typen im Rumpf genauso.

```jul
f = (x: Integer) :> TypeOf(x) => x        # passt: derselbe offene Typ
g = (x: Integer) :> TypeOf(x) => 5        # passt nicht: g(7) hat den Typ 7, liefert aber 5
```

Mit der Schranke als Ziel ginge `g` durch, denn 5 ist ein Integer. Der Aufrufer liest aber die
Signatur: `g(7)` wäre als `7` typisiert und hätte den Wert 5.

Dasselbe gilt für jeden offenen Typ, der am Aufruf eingesetzt wird, auch für Zugriffe und
Rechnungen darauf:

```jul
h = (s$: Stream(Or(Integer Text)) write: (value: TypeOf(s$)/ValueType) ~> []) ~> write(§a§)
```

`§a§` passt nicht auf `TypeOf(s$)/ValueType`, obwohl es in der Schranke `Or(Integer Text)` liegt:
Der Aufrufer darf einen `Stream(Integer)` übergeben.

Die Regel in `checkAssignability`:

- Derselbe offene Typ passt (`typeEquals`).
- Ein Typ ohne Platzhalter passt nicht: Er trifft nicht das Argument jedes Aufrufers.
- Ein Parameter als Quelle passt, wenn seine Schranke passt, denn ein Aufrufer kann jeden Wert der
  Schranke übergeben: `y` mit `y: TypeOf(x)` passt auf `TypeOf(x)`, mit `y: Integer` nicht. Zuerst
  wird die Schranke mit ihren Teilen als Zugriffe auf den Parameter gelesen: `values` mit
  `values: Or([] List(Any))` passt auf `Or([] List(TypeOf(values)/ElementType))`.
- Gegen einen bedingten Typ wird je Zweig geprüft, unter der Bedingung, dass er trifft: Die
  Operanden, die Parameter sind, werden in Quelle und Ergebnis mit dem Kopf verengt und mit den
  Köpfen davor ausgeschlossen, der Rest ohne Treffer gegen `Never`. `=> a` gegen
  `TypeOf(a) :? [Integer] => Integer () => Fraction` prüft `And(a Integer)` gegen Integer und
  `And(a Not(Integer))` gegen Fraction. Steht der bedingte Typ unter einer Bedingung (ein Arm im
  Rumpf, siehe unten), kommt der Zweig zu ihr hinzu, ein Ausschluss über mehrere Positionen kann
  einen Zweig dann unmöglich machen. Lässt sich eine Bedingung nicht als Verengung schreiben (ein
  Operand wie `LengthOf(a)`, ein Ausschluss über mehrere Positionen), wird ein Nein zu unknown.
- Eine Integer-Grenze mit Platzhalter (`GreaterInteger(LengthOf(TypeOf(pair)))`) wird für den
  Bereichsvergleich exakt ausgerechnet (`resolveValueTerms`). Steht der Wert fest (die Länge eines
  Tupels), ist sie eine gewöhnliche Grenze: Der Callback-Index über `pair: [Integer Integer]` passt
  auf `Or(1 2)`.
- Ein Zugriff als Quelle (`xs/1`, `d/a`, `getElement(xs i)`) passt, wenn er als Element seiner Kollektion
  passt: `xs/1` ist für eine Liste `TypeOf(xs)/ElementType`, `xs/2` ist `Or([] TypeOf(xs)/ElementType)`. Er
  passt nicht, wenn seine Schranke nicht passt und das Ziel nichts nennt, was mit ihm zusammenhängt: Für
  `ys/1` gegen `TypeOf(xs)/ElementType` wählt der Aufrufer beide Listen unabhängig.
- Sonst, eine offene Quelle gegen ein anderes offenes Ziel (`TypeOf(xs)/ElementType` gegen `TypeOf(xs)/1`),
  fehlt eine Rechenregel: unknown. Die Quelle gegen ihre Schranke aufzulösen hilft nicht, die
  Schranke sagt über das offene Ziel nichts. `And` und `Or` werden weiter zerlegt, jeder Teil trifft
  dann selbst auf die Regel.

Gibt der Rumpf eine Verzweigung zurück, deren Typ das Subjekt nicht mehr nennt (`Or(§b§ false)` statt
eines Typs über `x`), wird zusätzlich jeder Arm unter seinem Kopf geprüft. Die Arme können nur
zusätzlich beweisen: Ihr Ja gilt, ihr Nein nur, wenn das Ganze nicht schon Nein ist. Ein bedingter
Typ ohne catchAll ist im Rest `Never`, der Rumpf darf dort nicht zurückkehren. Ein Wert, den kein Arm
fängt, zählt hier nicht: Er ist an der Verzweigung gemeldet (JUL5161) und bricht zur Laufzeit ab.

**Nur das Ziel ist rigid.** Als Quelle wird ein offener Typ weiter gegen seine Schranke gelesen: In
`(x: Integer) :> Integer => x` passt `x`, und im Rumpf darf man auf alles zugreifen, was die Schranke
zusagt (Felder, Elemente, Parameter eines Funktionstyps). Die Schranke sagt, was ein Wert
*mindestens* hat, nicht, welcher Typ er *ist*.

**Ein Platzhalter kann seine ganze Schranke sein.** Ein Aufrufer kann ein Argument übergeben, das
die Schranke ausschöpft. Passt eine offene Quelle mit den Schranken eingesetzt nachweislich nicht in
ein festes Ziel und hat sie dann einen Wert, passt sie für diesen Aufrufer nicht, das ist ein Fehler:
`v: And(Or(1 2) TypeOf(p)/ReturnType)` gegen `Text`. Ein „passt nicht“ der Relation heißt also „passt
nicht für jeden Aufrufer“. „Passt für keinen Aufrufer“ fragt `fitsNoCaller`.

Die Regel greift nur, wenn die Relation das offene Ziel zu sehen bekommt. Wer das Ziel vorher mit
`upperBoundOf` auflöst, vergleicht gegen die Schranke, und falscher Code geht still durch.
Deshalb ist die Schranken-Sicht kein Ziel einer Relation, siehe unten.

### Die Schranken-Sicht

Es gibt drei Sorten von Typen, und sie werden nicht gemischt:

| | entsteht durch | Ziel einer Relation | gespeichert (TypeInfo, Signatur) |
|---|---|---|---|
| roh, offen | Inferenz, Deklaration | ja, rigid | ja |
| mit Argumenten eingesetzt | `dereferenceArgumentTypesNested` | ja, der genaue Typ des Aufrufs | ja |
| gegen Schranken genähert | `upperBoundOf` | nur zum Ausschließen | nein, außer den Stellen unter Fallen |

Die Sicht beantwortet Fragen des Rumpfs: Was hat ein Wert mindestens (Felder, Parameter eines
Funktionstyps, Elemente)? Als Quelle ist sie richtig. Gegen ein offenes Ziel gibt es zwei Fragen:

- **Passt es für jeden Aufrufer?** `checkAssignability` gegen das rohe Ziel, rigid. Das fragen
  Rumpfprüfung und Aufruf.
- **Passt es für keinen Aufrufer?** `fitsNoCaller` (nur `true`, wenn der Ausschluss bewiesen
  ist) gegen die Sicht: Liegt ein Wert nicht in der Schranke, liegt er in keinem Argument. Das fragen
  Verengung und Analyse, etwa ob ein Feld Empty sein kann. Rigid wäre hier falsch: `Empty` gegen
  `TypeOf(x)` mit `x: Any` passt rigid nicht, ein Aufrufer darf aber Empty übergeben.

Ein Ja gegen die Sicht heißt nur „passt für irgendeinen Aufrufer“ und ist für keine der beiden Fragen
die Antwort. `upperBoundOf` liefert deshalb eine `UpperBoundView` (eine Marke ohne
Laufzeitkosten). Ziele von Relationen und Speicherstellen nehmen sie nicht an (`NoUpperBoundView`),
gewollt umgewandelt wird nur in `fitsNoCaller`. Die Marke findet nur direkte Flüsse, ein
abgeleiteter Wert verliert sie. Deshalb entsteht eine Sicht nur in der Typalgebra, `upperBoundOf` ist
nicht exportiert. Nach außen gibt sie rohe Typen und Antworten über einen rohen Typ. Wer die Gestalt
eines offenen Typs braucht, bekommt sie als Zugriffe auf genau diesen Wert beschrieben
(`describeCollectionByAccesses`), so ein Typ darf gespeichert werden. Nur zum Lesen verlassen Sichten
die Typalgebra mit der Marke: die Zweige der Schranke (`getUpperBoundChoices`), die Schranke ohne Alias
(`getResolvedUpperBound`), der Nachschlagetyp (`getLookupType`) und der ausgelöschte Typ (`getErasedType`).

**Der ausgelöschte Typ** sagt, was ein Wert zur Laufzeit ist, für die Zwischendarstellung: Schranke statt Verweis auf einen
Parameter, ohne offene Längen und Schlüssel, Parameternamen und Reinheit. Er löst auch in Funktionssignaturen zur Schranke auf,
ohne Varianz, taugt also nicht für die Frage, ob etwas passt.

**Die Sicht ist nur mit Varianz eine obere Schranke.** Unter `Not` und an der Parameterposition
eines Funktionstyps kehrt sich die Richtung um. Die Traversierung trägt die Richtung der Stelle
(`flipVariance`, ohne Ausnahme): Oben wird ein freier Platzhalter zu seiner Schranke, unten zu
`Never`. Ohne das wurde `And(Integer Not(TypeOf(b)))` zu `Never` und `(a: TypeOf(y)) :> Any` zu
einer Funktion für jedes Integer. Eine Grenze mit mehreren möglichen Werten wird unten zu der Grenze, die
jenseits aller liegt: `GreaterInteger(Or(x 0))` mit `x: Or(1 2)` zu `GreaterInteger(2)`, ohne bekanntes Ende
zu `Never`. Zwei Rechnungen hängen nicht an der Richtung:

- Der Operand von `LengthOf` und `KeyOf` wird zur Term-Form ausgerechnet, oben wie unten: Die Länge
  genau dieses Werts ist keine Näherung. Ohne Term (eine Quelle ohne Pfad) wird genähert.
- Ein bedingter Typ entscheidet seinen Zweig auf den exakten Formen: „trifft sicher“ rigid gegen den
  Kopf, „trifft sicher nicht“ über die oberen Schranken. Genähert werden nur die Ergebnisse, oben die
  Vereinigung der Zweige, die treffen können, unten nur einer, der sicher trifft.

Die Anzeige (`toDisplayType`) setzt die Schranke nur ein, wo sie eine obere Schranke ist, an einer
Stelle mit umgekehrter Richtung bleibt der Name: `(x: Integer y: TypeOf(x)) => y` zeigt
`(x: Integer y: TypeOf(x)) -> Integer`, der Parameter eines Callback-Parameters steht doppelt
umgekehrt und zeigt die Schranke. Eine eingesetzte Schranke trägt den Wert-Term des Parameters.
Meldungen zeigen dagegen den rohen Typ, mit dem der Checker rechnet.

## Längen und Schlüssel als Werte

Eine `list` kann einen `Length`-Term tragen, ein `dictionary` einen `Keys`-Term: Sie bezeichnen die
Länge bzw. Schlüsselmenge eines *bestimmten* Werts, über den Pfad seiner Bindung (`getPathLengthTerm`)
oder frisch für einen einzelnen Ausdruck. Zwei Terme sind nur als dasselbe Objekt gleich. Damit
erkennt der Checker, dass ein Index aus `IndexRange(values)` in genau dieser Liste liegt oder ein
Schlüssel aus `KeyOf(dict)` in genau diesem Dictionary. Ein Ziel ohne Term ignoriert ihn, damit der
Cache nicht je Pfad neu rechnet. Ein Term, der an einem Parameter hängt, wird am Aufruf auf das
Argument umgeschrieben, in einem Rückgabetyp bleibt nur ein Term einer Top-Level-Bindung stehen.

## Funktionstypen

- **Signatur:** `ParamsType` (meist `parameters`), `ReturnType`, `purity` (`->`, `~>`, `:>`). Dazu
  Fakten, die nicht zur Signatur gehören: `predicate` (was aus `true`/`false` folgt, je Richtung
  getrennt), `contract` (Zusage eines nativen Builtins), `literal` und `foldable` für das Constant
  Folding, `capturedArguments` (woran die Parameter umgebender Funktionen gebunden waren).
- **Reinheit:** `->` ist Teilmenge von `:>` und `~>`, nicht umgekehrt. Eine bedingt reine Funktion (`pureIfArgsPure`) passt auf
  `->`, wenn das Ziel ihr laut Parametertypen nur Reines übergibt.
- **Die Parameterliste ist offen, Tupel und Record sind geschlossen.** Ein Kopf prüft die
  Positionen, die er nennt, und lässt weitere Argumente zu. An der Parameterposition kehrt sich die
  Richtung um: `[Text] :> Boolean` ist Teilmenge von `[Text Text] :> Boolean`.
- **Frei und gebunden.** Ein Verweis auf einen Parameter (`parameterReference`) ist frei oder gebunden,
  wie in Lean und Coq (Stichwort: locally nameless). In
  `getter2 = (value: Integer) :> (other: TypeOf(value)) :> TypeOf(other)` ist im inneren Funktionstyp
  `TypeOf(other)` gebunden, er wird erst beim Aufruf dieses Funktionstyps eingesetzt. `TypeOf(value)`
  ist dort frei, er gehört zur umgebenden Funktion und wird beim Aufruf von `getter2` eingesetzt.
  - *Frei* (`functionRef`): Verweis über eine `FunctionIdentity`, solange der Rumpf der Funktion
    geprüft wird oder ihre Signatur entsteht. Die Identität entsteht vor den Parametern und bekommt
    deren Typen (`ParamsType`, `sealed`), die Schranke einer freien Referenz steht dort.
  - *Gebunden* (`depth`): in einer fertigen Signatur, gezählt als Abstand zum Funktionstyp, der den
    Parameter einführt (0 ist der innerste). Der Typ des Parameters steht in dessen Parameterliste.
- **Schließen:** Der Funktionstyp entsteht erst nach dem Rumpf, vollständig und geschlossen
  (`createClosedFunctionType`): Jede freie Referenz auf die eigene Identität in Signatur,
  Prädikat-Fakten und Contract wird gebunden. Das gilt für Funktionsliterale,
  Funktionstyp-Literale, die deklarierte Signatur im eigenen Rumpf (Rekursion) und die Typfunktionen
  der core-lib. Danach kennt der Funktionstyp die Identität nicht mehr.
- **Kein Teil einer Signatur ohne Öffnen.** Wer `ParamsType`, `ReturnType` oder die Fakten ohne den
  Funktionstyp weiterverwendet, öffnet sie: mit den Schranken (`openWithBounds`, etwa `/ReturnType`
  und der Hover über `toDisplayType`), mit Variablen (`openWithVariables`, wenn es um den Verweis
  selbst geht) oder durch Einsetzen der Argumente (`dereferenceArgumentTypesNested`, am Aufruf und
  bei den Branches eines `?`). Ungeöffnet trüge der Teil *lose* gebundene Referenzen, außerhalb
  ihres Binders. Mit `JUL_VERIFY_BOUND_REFERENCES=1` (in den Tests gesetzt) wirft eine lose Referenz.
- **Die Traversierung steigt geöffnet ab.** In einen Funktionstyp, der auf seine eigenen Parameter
  verweist, steigt sie mit Variablen ab (`getOpeningIdentity`, je Parameterliste einmal), die
  stehen bleiben, und schließt danach wieder. Öffnen und Schließen benennen nur um
  (`mapChildTypes`), sie normalisieren nicht. So bekommt keine Frage, die unterwegs gestellt wird
  (Normalisieren, Falten), eine gebundene Referenz zu sehen. Eine gebundene Referenz in der
  Traversierung hat deshalb immer die Tiefe 0 und steht für ein Argument des Aufgerufenen.
- **Zuweisbarkeit zweier Funktionstypen:** Beide Signaturen werden mit denselben Variablen geöffnet,
  denen des Ziels. So bleibt erhalten, dass ein Rückgabetyp vom Argument abhängt: `(x: Integer) :>
  TypeOf(x)` passt auf `(x: Integer) :> Integer`, aber nicht umgekehrt.
- **Was daraus folgt:** Ein Neubau des Funktionstyps lässt seine Verweise gültig, das Einsetzen einer
  äußeren Funktion lässt seine eigenen Parameter unberührt, und Funktionstypen lassen sich
  strukturell vergleichen, internieren und in den Ergebnis-Caches nach `id` merken. Wie weit
  Verweise reichen, merkt sich je Typ `getReferenceSummary` (frei, Zahl der Binder darüber, wie
  `looseBVarRange` in Lean), Umbenennen und Abstieg überspringen damit unbetroffene Teilbäume.

## Zuweisbarkeit

- **Drei Werte:** ja, nein, unbekannt (`TypeAssignability`, `subtypeRelation` mit `true`/`false`/
  `undefined`). Unbekannt ist kein Ja und kein Nein, siehe Fallen.
- **Nicht entscheidbar wird nie zu „passt nicht“:** Wo der Checker nichts beweisen kann (`Any`,
  `Not(X)` als Quelle, Platzhalter gegen ihre Schranke), meldet er höchstens eine Warnung.
- **Rekursive Typen** werden koinduktiv verglichen: Ein Paar, das schon auf dem Stapel liegt, gilt als
  zuweisbar. Das endet, weil ein Typ sich nur über eine Struktur selbst enthalten darf, nie direkt
  über `Or` oder `And`.
- **Argumente gegen Parameter** werden roh geprüft, ein Platzhalter im Parametertyp ist rigid. Eine
  Wiederholung gegen die Schranken gibt es nicht: Ihr „passt“ gälte nur für irgendeinen Aufrufer.
- **Operationen auf einer Quelle verteilen sich** über `Or` (vereinigen) und `And` (schneiden), über
  `distributeOverChoices`. Die Operation selbst behandelt nur die einfachen Arten.

## Verengung

Ein Branch-Kopf, ein Typ-Guard oder ein Prädikat verengt den Typ eines Ausdrucks im Zweig. Die
Verengung steht nicht im Typ des Symbols, sondern in einer Umgebung je Zweig (`NarrowedTypes`): je
Symbol und Feldpfad ein Typ, der als Schnitt mit dem bisherigen entsteht. Ein Zugriff unterhalb eines
verengten Pfads schlägt vom längsten passenden Präfix aus nach. Ein verengter Parameter steht als
`And(TypeOf(x) Verengung)`: Der Platzhalter bleibt erhalten, nachgeschlagen wird auf dem aufgelösten
Schnitt (`getLookupType`). Ein Feld zu verengen beweist auch etwas über die Quelle darüber: Wer
`step/type` als Text kennt, weiß, dass `step` nicht Empty ist.

## Speicher und Caches

- **Der Typ eines Knotens steht im `CheckResult` der Datei**, nicht im Syntaxbaum (`TypeInfo.type`,
  mit intakten Platzhaltern). Ein Typ wandert über Dateigrenzen und nimmt dafür das Ergebnis seiner
  Herkunft mit (`TypeDeclaration.result`, `literalResult`, `symbolResult`).
- **Ergebnis-Caches** für Zuweisbarkeit, Gleichheit, Überlappung, Unions, Schnitte und das Auflösen
  sind nach den `id`s der Typen geschlüsselt und gelten je Prüflauf. Gemerkt wird nur ein
  geschlossenes Ergebnis: Hat die Berechnung eine koinduktive Annahme, eine erschöpfte Notbremse, einen Alias in Prüfung
  oder einen Parameter gelesen, dessen Parameterliste noch entsteht, ist es vorläufig und wird nicht gemerkt. Das
  vermerken die Bausteine in `checker/result-cache.ts` selbst, wer Typen vergleicht, muss nicht daran denken. In der
  Suite wird jedes gemerkte Ergebnis nach dem Test neu berechnet und verglichen.
- **Notbremsen** (Vergleichstiefe, Alias-Tiefe, Grenzen für große Unions und Tupel) halten den Checker
  bei pathologischen Typen am Laufen. Sie geben ein ungenaueres Ergebnis, nie ein falsches. `Any`
  ist dabei auch ein Performance-Ventil, siehe Fallen.

## Fallen im Checker

- **Wer aus der Zuweisbarkeit etwas folgert, fragt nur nach „yes".** `checkAssignability`,
  `subtypeRelation` und `typesOverlap` liefern `Ternary` (`'yes' | 'no' | 'unknown'`), einen Vergleich mit
  `true` oder `false` lehnt TypeScript ab. Durch kommen aber `if (x)`, `!x` und `x !== undefined`, auf
  einem String stets gleich und damit falsch: Gemeint ist `=== 'yes'` oder `=== 'no'`. Diese Formen
  meldet `npm run check-ternary` (Teil von `npm run typecheck`). Für `any`,
  `access`, `parameterReference` und `parameters` ist die Prüfung bewusst nachsichtig und
  liefert unknown, das ist nicht „ist zuweisbar". Wer unknown als „passt nicht“ liest, macht etwa aus
  `NonZeroInteger` ein `Never`.
- **Roh und Sicht nicht vermischen** (die drei Sorten unter „Die Schranken-Sicht“). Wer auf dem einen
  nachschlägt und anhand des anderen entscheidet, bekommt Falschfehler: die Verengung erzeugt im
  rohen Typ ein `and` mit Platzhalter, auf dem `dereferenceNameFromObject` nur einen aufgeschobenen
  Zugriff liefert, während die Sicht ein `dictionaryLiteral` mit dem gesuchten Feld ist.
- **Ein aufgelöster Typ hat seine Generizität verloren.** `upperBoundOf` macht aus einem
  Platzhalter wie `TypeOf(a)/ElementType` den deklarierten Typ, aus Nicht-Auflösbarem `Any`. Nur die
  eigenen Parameter eines Funktionstyps darin bleiben gebunden: `(x: Integer) :> TypeOf(x)` übersteht
  das Auflösen, `TypeOf(a)` als freier Verweis auf einen Parameter des Rumpfs nicht. Als Ziel einer
  Relation taugt das Ergebnis deshalb nur zum Ausschließen (`fitsNoCaller`, siehe „Die
  Schranken-Sicht“). Das Ergebnis wird trotzdem gespeichert, wo ein Platzhalter sonst nicht erkannt würde (Spread
  eines Parameters in ein Dictionary-Literal, Nachschlagen nach einer Verengung). Gespeichert ist es
  nicht nur ungenau: Über `TypeOf(v)` wird der Typ eines Werts zum Ziel, und die Sicht nimmt dort zu
  viel an. Eine Quelle ohne Platzhalter-Marke (ein Dictionary-Literal mit offenem Feld) wird roh
  übernommen. Ein Aufruf nimmt alle
  Argumente roh, auch den Empfänger: Geprüft, eingesetzt und für den erwarteten Callback-Typ gelesen
  wird für jeden Aufrufer. Neue Stellen, die einen Typ speichern,
  müssen sich zwischen beiden entscheiden und nicht beides mischen. Zum Nachschlagen eines Feldes
  oder Index gibt es `getLookupType`: Es löst ein `and` oder `or` mit Platzhalter auf (die Form, in
  der eine Verengung den Parameter ablegt), ein bloßer Platzhalter bleibt roh. Wer nachschlägt,
  ruft nicht selbst `upperBoundOf` auf und fragt nicht nur auf `and`. Ein `and` in einer Hülle
  (`TypeOf(values)/ElementType` mit verengtem Argument) erreicht `getLookupType` nicht. Dafür haben
  die Dereferenzierungen der Typalgebra selbst einen `and`-Fall (`dereferenceFromIntersection`): Mit
  Platzhalter wartet der Schnitt als Ganzes, ohne verteilt sich der Zugriff auf die Operanden.
  Dasselbe gilt für Operationen auf einer Quelle (Abbilden, Spread, Länge, `setElementAt`, Bereichs-
  und unbekannte Zugriffe, Concat): Sie laufen über `distributeOverChoices`, das `or` vereinigt und
  `and` schneidet, und behandeln selbst nur einfache Typarten. „Unbekannt“ ist dort `undefined`,
  nicht ein geratener Typ. Eine neue Operation mit eigenem `switch` über `or` ist ein Fehler.
- **`Any` heißt „unbekannt“ oder „hier bewusst nachsichtig prüfen“, ein gemeldeter Fehler ist `Invalid`.**
  Wer an einer Fehlerstelle `builtinAny` zurückgibt, bringt die Folgefehler zurück, denn `Any` wirkt
  nicht neutral: aus `Not(Any)` wird `Never`, ein Parameter `Any` fängt jeden Branch ab. `Invalid` ist
  als Quelle und Ziel von `checkAssignability` immer yes (keine Warnung bei unknown), macht `Not`, `And`,
  `Or` und Typfunktionen mit einem Invalid-Operanden selbst ungültig und verengt als Branch-Kopf nichts.
  Ausgenommen ist das Element eines Containers: `[Invalid 2]` bleibt eine Liste. Es entsteht nur, wo für
  den Ausdruck schon ein Fehler gemeldet ist (vom Parser oder vom Checker), `findInvalidWithoutError` in
  `test-util.ts` prüft das über alle Beispiele. Unterschieden vom Laufzeit-`error` (`Error =
  native(Type [message: Text])`). Die Ausdrücke im Baum tragen keine
  Fehlermarkierung, die Fehler liegen als flache Liste pro Datei: Der Checker kann nicht fragen „hat
  dieser Teilausdruck schon Fehler“, deshalb bleibt die Herkunftsregel eine Prüfung über den ganzen
  Dokumentensatz. `hasKnownFields` und `hasKnownLength` fragen dagegen nicht nach Fehlern, sondern ob
  ein noch nicht ausgewerteter Typ seine Feld- bzw. Längenmenge kennt.
- **`Any` ist auch ein Performance-Ventil — ein präziserer Typ kann sehr teuer sein.** Wer statt
  `Any` die Vereinigung aller Felder eines großen `dictionaryLiteral` liefert, erzeugt Typen, die
  von dort an durch jede weitere Prüfung getragen werden. Gemessen an einem Zugriff mit
  unbestimmtem Schlüssel: parse+check von 3,6 s auf 14,4 s, bei praktisch unveränderten
  Aufrufzahlen — die Zeit steckte fast vollständig in `typeEquals` (1320 ms Selbstzeit gegenüber
  nicht messbar vorher), aufgerufen aus der Deduplizierung in `createNormalizedUnionType`.
  Vor jeder Präzisierung deshalb messen, und im Zweifel nur dort präzisieren, wo die Feldmenge
  klein ist.

