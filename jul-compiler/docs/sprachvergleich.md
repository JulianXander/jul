# Sprachvergleich

Wo JUL gemessen am Ziel ([design-principles.md](design-principles.md)) steht: Code, dem man vertrauen kann, auch wenn ihn ein
LLM geschrieben hat, trotzdem schnell und ohne Beweispflicht. Wie ein Vergleich in eine Entscheidung eingeht, steht in den
Prinzipien.

**Stand 29.12.2026.** Die Spalte JUL ist mit kleinen Programmen am gebauten Compiler ausprobiert, wo es um Meldungen geht. Die
Angaben zu anderen Sprachen sind Allgemeinwissen und nicht einzeln nachgeprüft, außer wo eine Quelle verlinkt ist. Vor einer
Entscheidung, die daran hängt, nachprüfen.

## Kurzfassung

- **Besser als der Durchschnitt:** Wertebereiche und Indizes im gewöhnlichen Typsystem, exakte Zahlen, geprüfte Reinheit,
  Property-Tests und aussagekräftige Testmeldungen ohne Library.
- **Laufzeit:** gleichauf mit JS im gleichen Stil, 1,5- bis 7-mal langsamer als auf Tempo geschriebenes JS.
- **Schlechter:** Ein Zugriff auf `Any` fällt nicht auf, gleich gebaute Typen lassen sich nicht unterscheiden, es gibt
  keine Beweise, nur ein Compile-Ziel, keine wiederverwendbaren Pakete und einen einzigen Nutzer.
- **Der nächste Verwandte ist MoonBit,** nicht TypeScript: gleiches Ziel, optionale Beweise, drei Ziele, Version 1.0.
- **Was JUL eigen ist,** ist die Mischung: Typen als Werte und bewiesene Bereiche ohne Solver, dazu Iteration ohne Zwang. Einzeln
  gibt es jedes davon auch anderswo.

## Was fällt wann auf?

Die wichtigste Frage für Code, den niemand Zeile für Zeile liest. „Meldung“ heißt beim Prüfen, ohne Zusatzwerkzeug.

| Fehler | JUL | TypeScript (strict) | Gleam | Rust | MoonBit | Dafny |
|---|---|---|---|---|---|---|
| Unbekannter Typ (`Any`) an einer Stelle mit Typ | Meldung (JUL5010) | still bei `any` | gibt es nicht | gibt es nicht | gibt es nicht | gibt es nicht |
| Feldzugriff auf `Any` | **still** | still bei `any` | gibt es nicht | gibt es nicht | gibt es nicht | gibt es nicht |
| Fall in der Verzweigung vergessen | `Error` im Ergebnistyp, Meldung an einer Stelle mit Typ oder wenn ihn niemand benutzt | Meldung nur mit Rückgabetyp oder `never` | Meldung | Meldung | nicht geprüft | Meldung |
| Fehlerwert verworfen | Meldung (JUL3004) | still, Exceptions stehen nicht im Typ | Warnung | Warnung | Fehler stehen in der Signatur | muss zugewiesen werden |
| Index außerhalb der Liste | Meldung, Ergebnis ist `Or([] X)` | nur mit `noUncheckedIndexedAccess` | kein Indexzugriff | Abbruch zur Laufzeit | Abbruch, beweisbar | Beweis verlangt |
| Division durch null | Meldung | `Infinity` | ergibt 0 | Abbruch | Abbruch | Beweis verlangt |
| Ganzzahl zu groß | kommt nicht vor | rundet still | BEAM exakt, JS rundet | Abbruch (Debug) oder Umlauf (Release) | Umlauf | kommt nicht vor |
| Wert außerhalb eines Bereichs (`0 bis 100`) | Meldung | nicht ausdrückbar | nur über einen gekapselten Typ | nur über einen gekapselten Typ | mit Vertrag | Meldung |
| `UserId` statt `OrderId` übergeben | **still**, Aliase sind gleich | still, außer mit Branding | Meldung mit eigenem Typ | Meldung mit Newtype | Meldung mit eigenem Typ | Meldung mit Newtype |
| Seiteneffekt in reiner Funktion | Meldung (JUL5101) | nicht ausdrückbar | nicht ausdrückbar | nicht ausdrückbar | nicht ausdrückbar | Meldung |
| Endlose Rekursion | **still** | still | still | Warnung in einfachen Fällen | still, im Beweis geprüft | Beweis verlangt |

Die Proben zu den Stellen, an denen JUL schweigt:

```
h = (a: Any) => a/x/y                                 # Zugriff auf Any

UserId = Integer
OrderId = Integer
load = (id: UserId) => id
order: OrderId = 5
_ = load(order)                                        # gilt als richtig

endless = (n: Integer) :> Integer => endless(add(n 1))
```

## Ausbaustufen: Tests und Beweise

| | JUL | TypeScript | Gleam | Rust | MoonBit | Dafny | Rattle |
|---|---|---|---|---|---|---|---|
| Tests | eingebaut, mit Zwischenwerten in der Meldung | Library | Library | eingebaut | eingebaut | eingebaut | nicht geprüft |
| Property-Tests | eingebaut | Library | Library | Library | nicht geprüft | durch Beweise weitgehend ersetzt | nicht geprüft |
| Beweise | nein, Idee in [jul-prove.md](backlog/jul-prove.md) | nein | nein | externe Werkzeuge (Verus, Kani) | `moon prove`, experimentell | Kern der Sprache | Kern der Sprache, bis zum Maschinencode |
| Beweise freiwillig? | – | – | – | ja | ja, je Paket | nein, aber abschaltbar | nein, aber abschaltbar (`--unproved`) |

- **[MoonBit](https://docs.moonbitlang.com/en/latest/language/verification.html)** trennt wie JULs Ziel zwischen Prüfen, Testen
  und Beweisen. Bewiesen werden Vor- und Nachbedingungen, Schleifeninvarianten, Terminierung und Indexgrenzen, über Why3 mit Z3,
  cvc5 oder Alt-Ergo. Ganze Zahlen gelten im Beweis als unbegrenzt, ein Überlauf zur Laufzeit ist nicht erfasst. **Diese Lücke hätte
  JUL nicht,** weil `Integer` wirklich nicht überläuft.
- **Rattle** (Anthropic, Vorschau vom Dezember 2026) ist die Gegenposition: Beweis als Regel statt als Ausbaustufe. Fehlt einer,
  blockiert das den Build, außer mit `--unproved`. Verträge von C-Funktionen gelten als Axiome. Laut Berichten wird es nicht gepflegt
  und ist ausdrücklich nicht für den Einsatz gedacht
  ([Bericht](https://www.helpnetsecurity.com/2026/12/21/anthropic-rattle-language-available/)). Alles zu Rattle stammt aus
  Suchergebnissen, nicht aus der Dokumentation. In der Tabelle oben fehlt es deshalb.
- **LLMs und Beweise:** In einem [Benchmark von 2025](https://arxiv.org/abs/2509.22908v1) gelang bewiesener Code in Dafny in 82 %
  der Fälle, in Verus in 44 %, in Lean in 27 %. Die Aufgaben unterscheiden sich. Das spricht für automatische Solver
  statt Beweisen von Hand.

## Werkzeuge, Ziele, Umfeld

| | JUL | TypeScript | Gleam | Rust | MoonBit | Dafny | Rattle |
|---|---|---|---|---|---|---|---|
| Ziele | JS, native in Vorbereitung | JS | Erlang, JS | nativ, Wasm | [JS, Wasm, nativ](https://pandaily.com/idea-moonbit-1-0-programming-language-ai-agents) | C#, Java, Go, Python, JS | nur x86-64 Linux |
| Reife | in Entwicklung, häufige Umbauten | stabil, [7.0 nativ in Go](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) | stabil seit 1.0 | stabil | 1.0 seit November 2026 | stabil | Forschungsvorschau |
| Pakete | npm nur über TS/JS, eigene ungelöst | npm | eigene und Erlang | crates.io | eigene | wenige | keine |
| Nutzer | einer | sehr viele | klein, aktiv | sehr viele | klein, wachsend | Forschung, einzelne Firmen | nicht geprüft |
| Trainingsdaten für LLMs | fast keine | sehr viele | wenige | sehr viele | wenige | wenige | fast keine |

- **Prüfzeit:** `jul check` braucht für yugioh (41 Dateien, 32 503 Zeilen) 1,9 s samt Start. Das reicht für schnelle Iteration. Ein
  Vergleich mit `tsc` auf gleichwertigem Code fehlt.
- **Tokeneffizienz:** Für keine der Sprachen ist eine unabhängige Messung bekannt. Zahlen dazu stammen von den Projekten selbst.

## Laufzeit

### Gegen handgeschriebenes JS

Solange JUL nach JS übersetzt, ist gut geschriebenes JS die Messlatte. Gemessen am 29.12.2026 mit Node 24.19 und
`npx tsx scripts/bench-handwritten.ts`, ms je 1 Mio. Aufrufe, Median aus 15 abwechselnden Durchläufen. Drei Läufe
wichen beim Verhältnis um höchstens 10 % ab.

- **Unveränderlich:** dieselbe Rechnung mit denselben unveränderlichen Werten, wie man sie in JS schreibt (`some`, `filter`, Spread).
- **Schnell:** Schleifen ohne Zwischenwerte.

| Fall | JUL | Unveränderlich | Schnell | JUL gegen unveränderlich | JUL gegen schnell |
|---|---|---|---|---|---|
| `recursion/sumTo` | 5153 | 21 145 | 713 | 0,24 | 7,2 |
| `board-update/removeCards` | 206 | 322 | 136 | 0,64 | 1,5 |
| `list-search/hasAnyOf` | 171 | 150 | 93 | 1,1 | 1,8 |
| `record-update/nextTwice` | 32 | 30 | 17 | 1,1 | 1,8 |
| `callbacks/countSmall` | 25 | 18 | 6,7 | 1,4 | 3,8 |
| `callbacks/sumWithIndex` | 119 | 40 | 34 | 3,0 | 3,5 |

- **Gegen JS im gleichen Stil** ist JUL meist gleichauf, bei Listenschleifen und Selbstaufrufen schneller, weil der Emitter
  Schleifen daraus macht.
- **Gegen schnelles JS** kostet es das 1,5- bis 4-Fache, bei `sumTo` das 7-Fache.
- **Die Überlaufprüfung ist der größte Posten beim Rechnen.** Mit `+` statt `_addInteger` läuft `sumWithIndex` 3,8-mal so schnell
  (105 auf 27,5 ms). Die JS-Fassungen prüfen nicht und rechnen jenseits von 2^53 falsch.
- **Der Selbstaufruf als Schleife** weist seine Parameter per Destructuring zu. Mit einzelnen Variablen läuft `sumTo`, schon ohne
  Überlaufprüfung, noch einmal 1,6-mal so schnell (1134 auf 708 ms).

Kleine Fixtures zeigen einzelne Kosten, nicht das Tempo eines ganzen Programms.

### Native Sprachen

Rust, Odin und Jai sind erst mit dem Ziel `native` ([native-vorbereitung.md](wip/native-vorbereitung.md)) ein fairer Vergleich. Gemessen
ist keine davon.

| | Speicher | Ganzzahl zu groß | Index außerhalb | Stand |
|---|---|---|---|---|
| Rust | Besitz und Ausleihen, statisch geprüft | Abbruch (Debug) oder Umlauf (Release) | Abbruch | stabil |
| Odin | von Hand, mit eigenen Allokatoren | Umlauf | Abbruch, abschaltbar | vor 1.0, monatliche Ausgaben |
| Jai | von Hand, mit eigenen Allokatoren | nicht geprüft | Abbruch, abschaltbar | geschlossene Beta |
| JUL nativ (geplant) | nicht entschieden, Referenzzählung möglich | größere Darstellung | im Typ, vorab geprüft | in Vorbereitung |

- **Odin und Jai** sind Vorbilder für Datenlayout, Allokatoren und schnelles Übersetzen, nicht für Korrektheit: Freigegebenen Speicher zu
  benutzen verhindert dort niemand.
- **Bewiesene Indizes sparen die Prüfung.** Odin lässt seit
  [dev-2026-11](https://newreleases.io/project/github/odin-lang/Odin/release/dev-2026-11) Prüfungen weg, die beweisbar bestehen. In JUL steht
  dieser Beweis schon im Typ.
- **Bewiesene Bereiche könnten die Überlaufprüfung sparen,** in JS wie nativ. In yugioh ist bei 362 von 1009 Integer-Parametern bewiesen,
  dass sie in 64 Bit passen.

## Wo JUL sich verbessern kann

Nach Nutzen für das Ziel im Verhältnis zum Aufwand:

1. **Zugriff auf `Any` melden,** so wie JUL5011 den Aufruf eines `Any`-Werts meldet.
2. **Autonomie und Tokens messen.** Dieselben Aufgaben in JUL, TypeScript und MoonBit: Wie oft ist das Ergebnis ohne Eingriff eines
   Menschen richtig, welche Fehler blieben ohne Meldung, und wie viele Tokens kostete es? Ohne das bleiben beide Ziele eine Behauptung.
3. **Rechnen beschleunigen:** Überlaufprüfung weglassen, wo der Bereich sie ausschließt, und beim Selbstaufruf einzelne Variablen
   statt Destructuring.
4. **Gleich gebaute Typen unterscheiden** (`UserId`, `OrderId`). Eine Sprachentscheidung: Sie steht gegen strukturelle Typen als
   Mengen von Werten.
5. **Beweise als Ausbaustufe** ([jul-prove.md](backlog/jul-prove.md)). MoonBit zeigt, dass es neben der Sprache her geht. Vorher
   braucht es genug `testProperty` in echten Projekten.
6. **Pakete und CI.** Für einen Nutzer entbehrlich, für fremdes Vertrauen nicht.

## Welche Sprache für welche Frage

Vergleichspartner für eine einzelne Entscheidung:

| Frage | Sprachen | Warum gerade diese |
|---|---|---|
| Gleichheit, unveränderliche Werte, Fehler als Werte | Elm, Roc, Haskell, Clojure | Werte sind unveränderlich, Identität spielt kaum eine Rolle |
| Unions, Verengung, strukturelle Typen | TypeScript, Flow | strukturelle Typen mit Verengung im Kontrollfluss |
| Ziel JS: Einbindung, Form des erzeugten Codes | TypeScript, Elm, ReScript, Gleam | übersetzen ebenfalls nach JS |
| Ziele LLVM und WebAssembly: Speicher, Darstellung der Werte | Roc, Koka, Lean, Zig, Jai, Fil-C | Roc, Koka und Lean zählen Verweise, Zig und Jai überlassen den Speicher dem Programm, Fil-C (ein Compiler für C und C++) fängt Speicherfehler zur Laufzeit ab |
| Wertebereiche, Beweise über Index und Länge | Ada, Lean, Liquid Haskell, Rattle | Ada prüft Bereiche zur Laufzeit, wo der Beweis fehlt, Lean, Liquid Haskell und Rattle (Forschungsstand) verlangen ihn beim Übersetzen |
| Typen als Werte, abhängige Typen | Lean, Idris | Werte und Typen in einem Namensraum |
| Auswertung beim Übersetzen | Zig, Jai | gewöhnlicher Code läuft im Compiler und rechnet dort auch mit Typen |
| Reinheit und Effekte im Typ | Koka, Haskell | der Effekt steht in der Signatur |
| Asynchrone Abläufe: Fehler, Abbruch, Zeit in Tests | Effect, RxJS | Libraries für TypeScript, taugen also nicht als Vergleich für Syntax. Effect führt erwartete Fehler im Typ, RxJS arbeitet wie JUL mit push-basierten Streams, beide testen mit virtueller Zeit |
| Ändern an Ort und Stelle bei unveränderlichen Werten | Koka, Lean, Roc | sparen die Kopie, wenn es nur einen Verweis gibt |
| Benannte Argumente, Rest-Parameter | C#, Kotlin, Python, Julia | haben beides zugleich |
| Zahlen: große Integer, Brüche | Scheme/Racket, Clojure, Python | Integer ohne Überlauf, Brüche in Sprache oder Standardbibliothek |
