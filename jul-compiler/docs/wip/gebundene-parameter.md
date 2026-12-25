# Gebundene und freie Parameter-Referenzen trennen

Entschieden 2026-12-25 nach einem Spike in einer Kopie des Compilers. Ersetzt das Backlog-Dokument
`immutable-function-types.md` und Punkt 9 in [CHECKER-AUDIT.md](CHECKER-AUDIT.md).

## Problem

In einem Funktionstyp gibt es zwei Arten von Parameter-Referenzen:

```jul
getter2 = (value: Integer) :> (other: TypeOf(value)) :> TypeOf(other)
```

Im inneren Funktionstyp `(other: TypeOf(value)) :> TypeOf(other)` ist `other` **gebunden**: Der
Funktionstyp führt den Parameter selbst ein, er wird erst eingesetzt, wenn dieser Funktionstyp
aufgerufen wird. `value` ist **frei**: Er gehört zur umgebenden Funktion und wird eingesetzt, wenn
`getter2` aufgerufen wird.

Heute sind beide dieselbe `parameterReference` mit `functionRef` auf eine `FunctionIdentity`. Die
Traversierung kann sie nur über diese Identität unterscheiden, und die geht verloren:

- `traversePlaceholders` gibt einen Funktionstyp im Argumentkontext unverändert zurück. Freie
  Referenzen darin werden nicht eingesetzt: `getter(5)()` zu `getter = (value: Integer) :> () :>
  TypeOf(value)` ergibt `TypeOf(value)` statt `5`, `getter2(5)(5)` meldet fälschlich
  `Can not assign 5 to TypeOf(value)`.
- `resolvePlaceholders` ersetzt auch gebundene Referenzen durch ihre Schranke. Ein generischer
  Funktionstyp verliert seine Generizität.
- Ein Neubau bekommt eine neue Identität (`getFunctionTypeFacts` übernimmt sie nicht), die eigenen
  Referenzen zeigen danach ins Leere.
- Mit `Any` als Schranke geht falscher Code durch: `MapElements(TypeOf(values) (value: Any) :>
  TypeOf(values)/ElementType)` als Rückgabetyp ließ `z: List(Integer) = f([§a§])` ohne Meldung zu.

Drei Stellen umgehen das einzeln: der Fall `function` in `traversePlaceholdersUncached`,
`traverseOperand` von `mapElements` und `instantiateCallbackSignature` (nur eine Ebene tief, weil
ein tieferer Abstieg `TypeOf(callback)/ReturnType` zerstörte).

## Modell: locally nameless

Wie Lean und Coq: Freie Referenzen tragen einen Namen (hier die Identität der Funktion), gebundene
einen Abstand zu ihrem Binder.

- **Gebundene Referenz:** `parameterReference` mit `depth` (de-Bruijn-Index über die Funktionstyp-
  Binder, 0 = der innerste umschließende) und `upperBound` (Parametertyp, geschlossen relativ zum
  Binder), ohne `functionRef`. Freie Referenzen bleiben wie heute.
- **Schließen:** Am Ende eines Funktionsliterals, eines Funktionstyp-Literals und bei den
  Typfunktionen der core-lib (`List`, `Dictionary`, `native`, `Stream`) werden die freien Referenzen
  auf die eigene Identität zu gebundenen.
- **Traversierung mit Binderzahl:** Jeder Abstieg in einen Funktionstyp erhöht `binders`.
  - Beim Aufruf wird ersetzt, was zum wegfallenden Binder gehört (`depth === binders`).
  - Gebundenes mit `depth < binders` bleibt stehen, beim Aufruf wie beim Auflösen.
  - Freie Referenzen werden wie heute eingesetzt oder aufgelöst, auch tief in Funktionstypen.
- **Öffnen:** `/ReturnType` und `/ParamsType` nehmen einen Teil der Signatur heraus und öffnen dabei
  mit den Schranken. Ein Teil, der ungeöffnet herausgenommen wird, enthält **lose** gebundene
  Referenzen (`depth >= binders`). Das ist ein Fehler im Aufrufer.
- **Anzeige:** Meldungen zeigen einen Funktionstyp generisch, so wie der Checker mit ihm rechnet
  (`(x: Integer) -> TypeOf(x)`). Der Hover zeigt die Schranken: `eraseToBounds` ersetzt gebundene
  Referenzen durch ihre Schranke (`(x: Integer) -> Integer`). Bisher war das eine Nebenwirkung von
  `resolvePlaceholders`. Siehe „Entschieden“.

Damit hängt die Bedeutung einer gebundenen Referenz nicht mehr an der Identität eines Objekts. Ein
Neubau ist unschädlich, und Funktionstypen lassen sich strukturell vergleichen und internieren.

## Ergebnis des Spikes

Spike: etwa 270 Zeilen hinzugefügt, 90 entfernt, in `syntax-tree.ts`, `type-algebra.ts` und
`checker.ts`. Die drei Umgehungen sind entfernt, `instantiateCallbackSignature` wird ein Aufruf der
allgemeinen Traversierung.

| Probe | heute | Spike |
|---|---|---|
| `getter(5)()` | `TypeOf(value)` | `5` |
| `getter2(5)(5)` | falscher Fehler | `5` |
| `getter2(5)(6)` | Fehler gegen `TypeOf(value)` | `Can not assign 6 to 5` |
| `MapElements` mit Callback-Typ | `f([§a§])` passt auf `List(Integer)` | `Can not assign §a§ to Integer` |
| Tupel durch `MapElements` | Elemente als Platzhalter | `[Or(1 §a§) Or(1 §a§)]`, Länge bleibt |

- **Suite:** 3111 grün, 10 rot, kein falsches Urteil:
  - 7 Meldungen zeigen den Funktionstyp generisch (`(x: Integer) -> TypeOf(x)` statt `-> Integer`).
  - Der Checker-Snapshot ändert sich nur in der Anzeige, die genauer wird: `addNums: (T: Number) ->
    (num1: T num2: T) :> T`, `inputValue$: … ~> Stream(TypeOf(read)/ReturnType)` statt `Stream(Any)`.
  - Zähler: `resolvePlaceholders` −36 % auf den Beispielen, −6,5 % auf yugioh.
- **yugioh:** `check` sauber, `check --hints` identisch, 911 Tests grün, Bundle byte-identisch.
- **Bench:** 1 bis 4 % langsamer, weil die Traversierung innerhalb eines Funktionstyps ohne Cache
  läuft.
- **Lose Referenzen auf yugioh:** 146 beim Auflösen, 2 im Aufruf. Die meisten kommen aus der
  Zuweisbarkeit zweier Funktionstypen (`isTypeAssignableByStructure`), einige aus
  `conditional.traverseOperand` und `mapElementType`. Beim Auflösen ergibt eine lose Referenz ihre
  Schranke, also dasselbe wie heute. Im Aufruf mit zufällig passender Tiefe würde sie falsch
  eingesetzt, und das fällt keinem Test auf.

## Schritte

Jeder Schritt einzeln: Suite samt Gates, yugioh (`check`, `check --hints`, `test`, Bundle-Vergleich),
Bench vorher und nachher mit `--save`.

1. **Rote Tests.** `getter(5)()`, `getter2(5)(5)`, `getter2(5)(6)`, `MapElements` mit Callback-Typ
   und Tupel als Checker-Tests. Rot aus dem erwarteten Grund.
2. **Datenmodell und Schließen.** `depth` und `upperBound` an `ParameterReference`, das Schließen an
   den vier Erzeugungsstellen, `typeEquals` vergleicht `depth`. Danach `eraseToBounds` für den Hover.
   Kommentare, verständlich ohne den Begriff „locally nameless“ (der steht nur als Stichwort
   zum Nachschlagen dabei):
   - an `ParameterReference`: mit `depth` gebunden, ohne frei, was `depth` zählt, am Beispiel
     `getter2`, welche Referenz welche ist;
   - an `closeSignature` und `openWithBounds`: wann geschlossen und wann geöffnet wird;
   - am Fall `parameterReference` der Traversierung (in Schritt 3): warum `depth < binders` stehen
     bleibt und warum eine lose Referenz ein Fehler des Aufrufers ist.
3. **Traversierung.** Binderzahl im Kontext, die Fälle der `parameterReference`, Abstieg in
   `function` und `parameters`, `hasArgumentSubstitution` steigt mit ab. Die drei Umgehungen
   entfallen. Die Tests aus Schritt 1 werden grün.
4. **Signaturteile nur geöffnet herausnehmen.** Die etwa 45 direkten Zugriffe auf `.ReturnType` und
   `.ParamsType` durchgehen. Die Zuweisbarkeit von Funktionstypen vergleicht Parameter und
   Rückgabetyp unter demselben Binder, gebundene Referenzen dort strukturell. Ziel: Kein Zugriff
   liefert eine lose Referenz. Eine lose Referenz in der Traversierung wirft dann in den Tests
   (wie `JUL_VERIFY_NODE_OWNERSHIP`).
5. **Cache je Knoten.** Jeder Typ merkt sich die größte lose Tiefe darin (wie `looseBVarRange` in
   Lean). Die Traversierung nutzt den Cache auch innerhalb von Bindern, wenn der Teilbaum nichts vom
   aktuellen Binder enthält. Erst damit wird aus weniger Aufrufen weniger Zeit. Ziel: mindestens
   gleich schnell wie vorher.
6. **Die übrigen freien Referenzen auf die eigene Identität.** Prädikat-Fakten, Contracts, die
   deklarierte Signatur im eigenen Rumpf (Rekursion) und der Neubau mit `boundArguments` arbeiten noch
   mit freien Referenzen über die Identität. Einheitlich schließen.
7. **Identität aufgeben.** Wird `functionRef` danach nur noch während der Prüfung des eigenen Rumpfs
   gebraucht, gehört die Identität in den Checker, nicht in den Typ. Funktionstypen werden
   interniert wie die übrigen Typen. Damit entfällt auch die offene Frage zur Spread-Kopie (die
   Signatur für den Hover behält die Identität des Originals).
8. **Language Server.** Bauen, Unit-Tests, `test-snapshot`, Bench.
9. **Aufräumen.** Entscheidungen nach `entscheidungen.md`, offene Punkte nach `TODO`, dieses Dokument
   löschen. Die Invariante bekommt einen Abschnitt in [typsystem.md](../typsystem.md), weil sich
   viele Stellen darauf verlassen und keine sie ganz zeigt: gebunden gegen frei, Schließen und
   Öffnen, die Regel „kein ungeöffneter Teil einer Signatur“ und was daraus folgt (Cache,
   Internieren, strukturelle Gleichheit). Die Falle „Ein aufgelöster Typ hat seine Generizität
   verloren“ dort neu schreiben: Gebundene Referenzen überstehen das Auflösen.

### Stand

Schritte 1 bis 3 sind umgesetzt (nicht committet). Über den Spike hinaus:

- Auch `dereferenceCallbackParams` und `instantiateCallbackSignature` sind entfallen: Die
  Parameterliste wird am Aufruf als Ganzes eingesetzt, die Callback-Typen darin über den Abstieg.
  Gleiche Zähler, alle Tests grün.
- `isIdentityOperand` (Callback von `MapElements` nur als Objekt gleich) ist entfallen, die
  Operanden werden strukturell verglichen.
- `getParameterProjections` (Signatur am Aufruf für Hover und Signaturhilfe) erkannte einen Verweis
  nur an der Identität. Er zählt jetzt die Binder, und `dereferenceArgumentTypesNested` nimmt die
  Binderzahl eines Teils, der innerhalb der Signatur liegt. Test „Signatur am Aufruf“.
- Vorgezogen aus Schritt 8: Hover und Signaturhilfe des Language Servers nutzen `eraseToBounds`.
  Der LS-Snapshot ändert sich in einer Zeile: Am Aufruf von `aggregateRecursive` zeigt `fn` den
  Rückgabetyp des übergebenen Callbacks (`Rational`) statt `Any`.
- Messung: siehe Bench-Log, Eintrag „gebundene Parameter Schritt 2+3“.

## Danach

- **Rumpf gegen offenen Rückgabetyp** ([CHECKER-AUDIT.md](CHECKER-AUDIT.md) Punkt 11):
  `(x: Integer) :> TypeOf(x) => 5` meldet nichts. Unabhängig von diesem Plan: Der Rumpf wird geprüft,
  bevor die Signatur geschlossen wird, mit freien Referenzen. Eigener Bugfix nach Schritt 3, mit rotem
  Test zuerst.

## Entschieden

- **Meldungen generisch, Hover mit Schranken.** Eine Meldung zeigt den Typ, mit dem der Checker
  rechnet. Mit Schranken sähe `(x: Integer) -> Integer` aus wie „irgendein Integer“, obwohl der
  Checker „genau das Argument“ weiß, und eine Meldung, deren Unterschied in dieser Beziehung liegt,
  zeigte zwei gleich aussehende Seiten. Bei `Any` als Schranke wird sie nichtssagend
  (`Stream(Any)` statt `Stream(TypeOf(read)/ReturnType)`). Verloren geht nichts: Die Schranke steht
  in der Parameterliste. Der Hover beantwortet dagegen „was kommt hier ungefähr heraus“ und zeigt die
  Schranken, wie das Handbuch es beschreibt (Hover auf `add` zeigt `Rational`). Die beiden Formen
  unterscheiden sich damit bewusst. Folge für Schritt 2 und 3: die 7 Testerwartungen mit
  Callback-Typ in Meldungen und den Checker-Snapshot auf die generische Form umstellen,
  `eraseToBounds` nur für den Hover.

## Offene Entscheidungen

- **Typfunktionen mit Funktionstyp als Wert** (`MapElements`, bedingte Rückgabetypen): Der Callback
  wird beim Auswerten aufgerufen, nicht traversiert. Prüfen, ob dafür ein Öffnen genügt.
- **Relationscache:** Motivation des alten Backlog-Dokuments. Mit internierten Funktionstypen ist er
  für alle Typen sicher. Ob er sich lohnt, entscheidet eine Messung nach Schritt 7.

## Vorgeschichte

Aus `immutable-function-types.md` ist umgesetzt: Funktionstypen sind ab dem Erzeugen vollständig und
`readonly`, `FunctionIdentity` trennt Identität und Inhalt, `createCompileTimeFunctionType` nimmt die
Fakten im Konstruktor. Offen waren dort die Spread-Kopie und der Relationscache, beide stehen oben.

Verwandt in [typsystem-audit.md](typsystem-audit.md): „`typeEquals` übersieht, zu welcher Funktion ein
Parameterverweis gehört“. Für gebundene Referenzen löst `depth` das, für freie bleibt es offen bis
Schritt 7.
