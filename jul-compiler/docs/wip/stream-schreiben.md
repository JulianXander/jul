# Schreiben in einen Stream

Entschieden am 28.12.2026: Option C2 mit `createStream`, noch nicht umgesetzt. Es geht um die offene Soundness-Lücke „Ein Stream lässt sich über einen weiteren Typ
falsch beschreiben“ aus dem [Typsystem-Audit](typsystem-audit.md).

## Entscheidung

```jul
state = createStream(Integer 1)           # [value$: Stream(Integer) push: (value: Integer) ~> []]
state/push(2)
state/value$.getCurrentValue()
(value$ push) = createStream(Integer 1)   # bei nur einer Quelle
```

- `createStream(ValueType initialValue)` ersetzt `create$`. Es liefert einen Record, keinen Stream, deshalb ohne `$`.
  `createSource` scheidet aus: `source$` heißt in der core-lib schon der Eingangsstream von `map$`, `take$` und anderen.
- Das Builtin `push` entfällt, `Stream(X)` ist nur noch lesbar und bleibt kovariant.
- Der Record-Typ bekommt vorerst keinen Namen, im Bestand nimmt ihn keine Funktion als Parameter.

## Schritte

1. Emitter: Ein Parametertyp darf einen früheren Parameter nennen, ohne dass die Datei beim Laden wirft. **Erledigt.**
2. `createStream` in core-lib und Runtime, `create$` und `push` entfernen, Tests und Soundness-Lücke als roter Test.
3. JUL2800 (Stream wird nie beendet) erkennt die Quelle im Record und hinter dem Destructuring.
4. Migrationswerkzeug, Beispiele und yugioh umstellen, Bench vorher und nachher.
5. Homepage (Tutorial, Handbuch), `naming.md`, Language-Server-Snapshot.
6. Entscheidung und verworfene Optionen nach `entscheidungen.md`, dieses Dokument löschen, Punkt im Audit streichen.

## Problem

Ein `Stream(Integer)` passt auf `Stream(Or(Integer Text))`. Fürs Lesen ist das richtig: Wer Integer oder Text erwartet, kommt
mit Integer zurecht. Fürs Schreiben ist es falsch, denn beide Namen meinen denselben Stream:

```jul
s1$ = create$(Integer 1)
s2$: Stream(Or(Integer Text)) = s1$
push(s2$ §a§)
s1$.getCurrentValue()                     # Typ Integer, Wert §a§
```

Der Checker meldet hier keinen Typfehler. Dasselbe geht über einen Rückgabetyp und über ein Record-Feld
(`box: [s$: Stream(Or(Integer Text))] = [s$ = create$(Integer 1)]`). Bei einem Parameter ist es sicher: Dort verlangt `push`
einen Wert vom Typ `TypeOf(s$)/ValueType`, und der ist im Rumpf offen.

Dahinter steckt eine zweite Lücke: `push` nimmt **jeden** Stream, auch einen abgeleiteten.

```jul
source$ = create$(Integer 1)
mapped$ = source$.map$((value) => value.add(10))
mapped$.push(99)
mapped$.getCurrentValue()                 # 99, obwohl source$ auf 1 steht, bis source$ sich ändert
```

Ebenso `take$`, `combine$` und `interval$`. Der Wert passt zum Typ, aber der abgeleitete Stream ist nicht mehr abgeleitet.

## Bestand

- yugioh erzeugt 9 Streams mit `create$` und hat 67 Aufrufe von `push`, alle direkt auf dem Namen aus `create$`. Der Typ `Stream(…)`
  steht dort nirgends.
- In den Beispielen steht `Stream(…)` nur an Parametern, die lesen (`dialog.jul`).
- Gebraucht wird Schreiben also bisher nur dort, wo der Stream entsteht.

## Andere Sprachen

Aussagekräftig sind Sprachen mit Untertypen, denn nur dort stellt sich die Frage.

| Sprache | Lösung |
|---|---|
| Kotlin | zwei Typen: `StateFlow<out T>` zum Lesen ist kovariant, `MutableStateFlow<T>` zum Schreiben invariant |
| C# | zwei Schnittstellen: `IObservable<out T>` und `IObserver<in T>`, ein `ISubject` ist beides |
| Flow | je Feld getrennt: `+x` nur lesbar und kovariant, `-x` nur schreibbar und kontravariant, sonst invariant |
| Scala | `Array` und andere veränderliche Behälter sind invariant |
| TypeScript | veränderliche Felder und Arrays sind kovariant, die Lücke ist bekannt und bleibt |
| Java, Dart | Arrays (Java) bzw. alle Generics (Dart) sind kovariant, ein falscher Schreibzugriff wirft zur Laufzeit |
| SolidJS (Bibliothek) | `createSignal` liefert ein Paar aus Lese- und Schreibfunktion |
| Go | ein Kanal lässt sich auf eine Richtung einschränken (`<-chan T`, `chan<- T`), Untertypen des Elements gibt es nicht |
| Elm, Roc | keine veränderlichen Werte, die Frage entfällt |

## Optionen

### A: `Stream` invariant

`Stream(Integer)` passt nur noch auf `Stream(Integer)`.

- **Dafür:** kein neuer Typ, kein neuer Name.
- **Dagegen:** verbietet richtige Programme. `ticks$: FiniteStream(Integer) = interval$(100f 3)` aus dem Tutorial wäre ein Fehler,
  denn `interval$` liefert `Or(0 PositiveInteger)`.
- **Dagegen:** braucht eine Ausnahme. Jede Stream-Funktion der core-lib nimmt `Stream(Any)`, an Parametern müsste die
  Kovarianz also bleiben.
- **Dagegen:** `push` auf abgeleitete Streams bleibt möglich.

### B: eigener Typ zum Schreiben

Lesen und Schreiben sind zwei Typen, jeder mit genau einer Richtung: `Stream(X)` ist kovariant, `Sink(X)` kontravariant. `create$`
liefert einen Wert, der beides ist, `push` nimmt nur einen `Sink`.

```jul
state$ = create$(Integer 1)               # And(Stream(Integer) Sink(Integer))
state$.push(2)
read$: Stream(Or(Integer Text)) = state$  # passt
read$.push(§a§)                           # Fehler: kein Sink
```

- **Dafür:** Stream und Schreibrecht sind ein Wert, bestehender Code bleibt fast unverändert.
- **Dafür:** `push` auf abgeleitete Streams wird ein Fehler.
- **Dagegen:** ein neuer Typ durch Typalgebra, Anzeige, Runtime und Doku. Ob die Regeln für offene Typen einen kontravarianten
  Werttyp tragen, ist ungeprüft. „Irgendein Ziel“ schreibt sich `Sink(Never)`.
- **Dagegen:** `Sink(X)` allein als Parametertyp sagt dasselbe wie `(value: X) ~> []`.
- **Dagegen:** Wer den Wert weitergibt, gibt das Schreibrecht immer mit, der Parametertyp verdeckt es nur.

Ein einzelner Typ `WritableStream(X)` wie in Kotlin bräuchte dagegen eine Ausnahme: Er müsste invariant sein, `push` aber jeden
annehmen. Kotlin löst das mit Typparametern, die JUL nicht hat.

### C: `create$` liefert Stream und Schreibfunktion

`Stream(X)` ist nur noch lesbar. Schreiben kann nur, wer die Funktion hat, das Builtin `push` entfällt. Keine neue Typregel:
Dass eine Schreibfunktion sich nur verengen lässt, folgt aus der Kontravarianz der Parameter.

**C1, als Paar:**

```jul
(state$ pushState) = create$(Integer 1)
pushState(2)
```

**C2, als Record mit festen Feldern:**

```jul
state = create$(Integer 1)                # [value$: Stream(Integer) push: (value: Integer) ~> []]
state/push(2)
state/value$.getCurrentValue()
(value$ push) = create$(Integer 1)        # bei nur einer Quelle
```

| | C1 Paar | C2 Record |
|---|---|---|
| Namen je Quelle | zwei, der Schreibende wählt sie | einer |
| Beides weitergeben | zwei Argumente, verwechselbar | ein Argument |
| Lesen | `state$.getCurrentValue()` | `state/value$.getCurrentValue()` |
| Schreiben | `pushState(2)` | `state/push(2)` |
| Einzeln weitergeben | `state$`, `pushState` | `state/value$`, `state/push` |

### D: Lücke lassen

Wie TypeScript. Kostet nichts, aber der Checker behauptet weiter Typen, die nicht stimmen, und verlässt sich beim Weglassen
von Prüfungen darauf.

## Experiment

C lässt sich mit den heutigen Typregeln nachbauen (eine Hilfsfunktion über `create$`). Geprüft am 28.12.2026, nur mit dem Checker:

- **yugioh umgebaut:** 9 Quellen, 67 Schreibstellen. Beide Formen ohne neuen Typfehler. Geänderte Zeilen: 86 bei C1, 159 bei C2, weil dort
  auch jede Lesestelle `/value$` braucht. Keine Quelle wird zum Lesen und Schreiben weitergereicht.
- **Namen bei C2:** Der naheliegende Name ist oft vergeben. In yugioh heißt der gelesene Wert `gameUiState`, die Quelle brauchte
  deshalb einen Zusatz (`gameUiStateSource`), sonst JUL3203. Bei C1 unterscheidet das `$`.
- **Formular mit drei gleichartigen Textfeldern,** jedes liest und schreibt seinen Zustand: Bei C1 bleibt ein vertauschtes Argument
  (`textField(§city§ city$ pushName)`) ohne Meldung. Bei C2 bekommt das Feld ein Argument, vertauschen geht nicht.
- **Beide Formen:** falscher Wert und verbreiterte Schreibfunktion werden gemeldet, ein verbreiterter Stream geht durch. Eine Funktion
  kann nur den lesbaren Teil zurückgeben.
- **Anzupassen:** JUL2800 (Stream wird nie beendet) erkennt die Quelle hinter Paar oder Record nicht.

B ist nicht nachgebaut, dafür fehlt der Typ.

## Begründung

C2 hat den Vorteil von B, Lesen und Schreiben hängen fest zusammen, und braucht wie C1 keinen neuen Typ. Wer nur eine Quelle
hat, zerlegt den Record in `value$` und `push`. Der Preis sind längere Lesestellen. A scheidet aus, weil es gültige Programme
verbietet (Freiheit), D, weil der Typ dann nicht stimmt.

## Offene Fragen

- **`complete`:** Es bleibt bei jedem Stream erlaubt, denn auch wer einen abgeleiteten Stream bekommt, muss ihn beenden können. Ein
  Leser kann damit aber die Quelle eines anderen beenden, dessen nächstes Schreiben dann wirft.
- **Verzweigung über den Werttyp:** `x ? [Stream(Text)] => …` nimmt zur Laufzeit auch einen `Stream(Integer)`. Das ist eine eigene Lücke
  im [Typsystem-Audit](typsystem-audit.md) und bleibt bei jeder Option bestehen.
