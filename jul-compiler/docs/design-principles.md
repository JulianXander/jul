# Designprinzipien

Internes Arbeitsdokument, keine Doku. Zweck: Sprachentwurfs-Fragen entscheidbar machen, ohne
dieselben Argumente jedes Mal neu herzuleiten.

Ein Prinzip ist hier nur, was eine Entscheidung **hätte anders ausfallen lassen können**. Jedes
nennt deshalb, was es verbietet und was es kostet — ein Satz ohne Preis ist keine Entscheidung,
sondern eine Beschreibung. Belegt sind sie an Fragen, die tatsächlich so entschieden wurden.

## Ziel

JUL ist eine Universalsprache, deren Code man vertrauen kann, auch wenn ihn ein LLM geschrieben hat.

- **Möglichst korrekt:** Fehler zeigen sich beim Prüfen, nicht erst zur Laufzeit.
- **In Stufen:** Die Typprüfung gilt immer. Tests, Property-Tests und Beweise sind Ausbaustufen, die man dort
  einsetzt, wo es nötig ist. Die Sprache verlangt sie nie.
- **Schnell iterierbar:** Halbfertiger Code läuft, und die Prüfung antwortet beim Tippen.
- **Trotzdem möglichst performant:** Was der Checker bewiesen hat, muss das Programm zur Laufzeit nicht mehr prüfen.
- **Nicht an eine Plattform gebunden:** JavaScript ist das erste Compile-Ziel, nicht das einzige. Eine Sprachregel
  folgt deshalb nicht allein daraus, dass JavaScript es so macht.

Die Prinzipien unten sagen, wie auf dem Weg dorthin entschieden wird.

## Kurzfassung

1. **Pragmatismus** — Realer Nutzen in echten Programmen vor theoretischer Reinheit
2. **Klarheit** — Was im Code steht, ist was der Code macht
3. **Korrektheit** — Was nicht geprüft werden konnte, wird sichtbar, nicht verschwiegen
4. **Freiheit** — Melden statt verhindern, keine gültigen Programme ohne Gewinn an Korrektheit verbieten
5. **Einheitlichkeit** — Keine Ausnahmen, keine Alternativen für dieselbe Sache
6. **Endzustand** — Umstellungskosten sind kein Kriterium

Die Reihenfolge ist die praktizierte Rangfolge aus dem Kollisions-Abschnitt unten; wo dort nichts
belegt ist, ist die Position ein Erfahrungswert, kein gemessener Wert.

## Die Prinzipien im Detail

### 1. Pragmatismus

Eine Sprachentscheidung muss sich an echtem Code bewähren, nicht an Symmetrie, Vollständigkeit
oder Eleganz des Regelwerks. Eine Regel, die im realen Schreiben, Lesen und Ändern von Programmen
stört, ist falsch, auch wenn sie formal sauber ist.

#### Was optimiert wird

Realer Nutzen heißt konkret:

- **Laufzeit-Performance:** wie schnell das erzeugte Programm läuft.
- **Compilezeit-Performance:** wie schnell Parser und Checker antworten, in der CLI wie beim
  Tippen im Language Server. Gemessen wird mit dem Bench, nicht geschätzt (siehe Schritt 5 unten).
- **Feedbackloop:** wie früh und wie treffend man erfährt, dass etwas falsch ist, und was
  stattdessen geht. Prüfbar an drei Fragen: Wird der Fehler beim Tippen, beim Compilieren oder
  erst zur Laufzeit sichtbar? Nennt die Meldung die eigentliche Ursache? Bleiben Completion und
  Hover nutzbar, oder liefert der Checker dort `Any`?
- **Lesbarkeit:** wie leicht sich ein Stück Code erfassen lässt. Klarheit fragt, *ob* sich die
  Bedeutung aus der Stelle ableiten lässt, Lesbarkeit fragt, *wie mühsam* das ist.
- **Mächtigkeit:** was sich überhaupt ausdrücken lässt — in der Sprache selbst, und bei Bedarf
  auch durch Verlassen der Sprache: `native(... §js ... §)` und Importe aus `.ts`/`.js`
  sind Teil davon, keine Notlösung.
- **Editierbarkeit:** wie lokal eine Änderung bleibt; eine kleine Änderung soll keine
  Umformatierung an anderer Stelle erzwingen.

Schreibaufwand steht nicht auf der Liste. Code schreibt heute meist ein LLM, Tippen kostet fast nichts. Teuer
bleibt, ihn zu lesen und zu prüfen, auch als Diff. Daraus folgt:

- **Mehr Zeichen sind kein Gegenargument**, wenn sie an der Stelle etwas sagen, das man sonst nachschlagen müsste.
- **Mehr Zeichen sind eines**, wenn sie nur wiederholen, was schon dasteht: Auch sie müssen gelesen werden.
- **Eine kleine Änderung soll ein kleiner Diff bleiben.** Eine Regel, nach der eine Umbenennung oder ein neuer
  Parameter viele andere Stellen anfasst, kostet bei jedem Review.

#### Details

- **Realer Anlass:** Ein Konstrukt wird eingeführt, verboten oder umgebaut, weil ein realer Fall
  es verlangt — nicht „der Ordnung halber". Fehlt der Fall, bleibt die Frage liegen.
- **Pragmatismus ist nicht Kürze:** Zum Gebrauch gehört das Lesen und Verstehen. Ein Konstrukt, das
  Zeichen spart und dafür die Bedeutung verschleiert, ist nicht nützlich, sondern bequem.
  Deshalb verlor das Auto-Spread im Branching, obwohl es kürzer war.
- **Abgrenzung zu Endzustand:** Endzustand schließt *Umstellungskosten* als Argument aus, Pragmatismus
  wägt den *Gewinn*. Beides zusammen: Was dauerhaft besser zu benutzen ist, wird umgesetzt, egal
  was die Migration kostet.

#### Beispiele

- **Editierbarkeit:** Beim mehrzeiligen Funktionskopf darf `=>` eine eigene Zeile beginnen, auch
  ohne umgebrochene Rückgabetypzeile davor, damit das Löschen oder Auskommentieren dieser Zeile
  keine Umformatierung an anderer Stelle erzwingt (siehe Kollisionen).
- **Neue Syntax erst bei realem Bedarf:** Bedingte Typen sind mit `Or`/`And`/`TypeOf`
  ausdrückbar; eigene Syntax (`:?`) ist erst dran, wenn ein realer Fall ausgeschrieben unlesbar
  bleibt.
- **if ohne else:** Erzwungene Exhaustivität würde den alltäglichen Fall bedingter Ausführung
  verbieten, nur um eine Invariante zu garantieren (siehe Freiheit).

#### Kosten

Asymmetrien und Lücken bleiben stehen, bis jemand in echtem Code darüber stolpert; die Sprache
wächst auf Nachfrage, nicht nach Plan. Und die Entscheidungen hängen an der Stichprobe: yugioh
und jul-examples sind wenig Code von wenigen Autoren.

---

### 2. Klarheit

Der Leser muss die Bedeutung einer Stelle aus dem ableiten können, was dort steht. WYSIWYG: Es gibt keine verborgene Regel, die die Bedeutung von außen ändert.

#### Details: Woran man erkennt, ob es verletzt ist

- **Wertabhängige Magie:** Eine Regel darf nicht am Laufzeitwert hängen; zwei identische Zeilen müssen dasselbe bedeuten, egal welche Daten durchlaufen.
- **Nichtlokale Magie:** Eine statisch feste Regel ist Magie, wenn man zum Verstehen woanders hinsehen muss.
- **Grenze:** Implizites ist erlaubt, wenn es sich aus dem ableitet, was an derselben Stelle steht (z.B. Typinferenz).

#### Beispiele

- **Verstößt dagegen:** Auto-Spread im Branching — `_branch` entschied an `isRealObject`, ob ein Wert als Argumentkollektion oder Einzelwert behandelt wird. Dieselbe Zeile `x ?` bedeutete je nach Laufzeitwert etwas anderes.
- **Folge davon:** Die Klammer entscheidet über die Argumente, an der Stelle und vor der Laufzeit: `x ?` ist genau ein Argument, `(a b) ?` sind zwei, `[a b] ?` ist eines, eine Liste. Wo das `?` steht, war dafür nicht entscheidend.
- **Kein automatisches Escaping:** In einem `regex§`-Literal hätte `§(x)` einen Text escaped und ein `Regex` als Teilmuster eingesetzt. Dieselbe Schreibweise hätte je nach Typ von `x` etwas anderes bedeutet, bei `Any` erst zur Laufzeit. Interpolierbar ist deshalb nur ein `Regex`, ein Text kommt ausdrücklich über `escapeRegex(x)` hinein.
- **Signatur statt Rumpf:** Ein deklarierter Rückgabetyp ist der Typ jedes Aufrufs, der Rumpf wird nur dagegen geprüft. Galt der engere Rumpftyp, hing der Typ eines Aufrufs an Code, der woanders steht: Eine Änderung im Rumpf brach entfernte Aufrufer, obwohl die Signatur gleich blieb, und ein Aufrufer verließ sich auf Zusagen, die niemand gegeben hatte (in yugioh ein `PendingTrigger` als `EffectIdentifier`). Wer die genauere Aussage will, schreibt sie in die Signatur, mit `TypeOf(x)` oder `:?`. Ohne Deklaration gilt der Rumpftyp, das ist die Grenze von oben. Dasselbe gilt für den Typguard einer Definition (`name: T = wert`): `name` ist ein `T`, der Wert wird nur dagegen geprüft. Sonst behielt ein importiertes `cardEffects: Dictionary(CardEffect) = [ … ]` den Typ seines Literals, und `getField` mit einem unbekannten Schlüssel ergab `Any`. Ein Schnitt aus Wert und Typguard (`And(inferiert T)`) wurde verworfen: Die Anzeige hätte den Typguard zeigen müssen, der Checker hätte also anders gerechnet, als Hover und Meldungen sagen.
- **Offen:** Default-Export hängt daran, ob *irgendwo sonst* in der Datei eine Definition steht.
- **Fehlermeldungen:** Sie sprechen vom Quelltext, den der Nutzer geschrieben hat, nicht von Compiler-Interna. `multilineParser should parse until end of row` ist in 7 von 14 invaliden Snippets das Einzige, was der Nutzer sieht — gemeint ist aber `Expected )` oder `assignedValue missing`. Kombinator- und Funktionsnamen sowie Behauptungen über den Compiler sind deshalb in Meldungen verboten.
- **Abwesenheit schreiben:** Das Fehlen eines Werts ist ein eigener Fall, der in der Signatur sichtbar sein muss, nicht geschluckt wird. Kollektionstypen schließen das Leere aus; wer beides zulässt, schreibt `Or([] List(X))` (`Empty` nur, wenn die Eingabe empty sein kann oder die Implementierung selbst empty erzeugt — `slice` ja, `map` nicht).

#### Kosten

Zeichen und Wiederholung (mehrere Argumente brauchen die Klammer, `(a b) ?`); Parser-Aufbau für gute Meldungen — erst großzügig konsumieren, dann prüfen, sonst erzeugt eine strenge Regex nur eine Sammelmeldung; `Or([] List(X))` steht in `core-lib.jul` überall, laut, absichtlich.

---

### 3. Korrektheit

„Keine Fehler“ muss heißen, dass geprüft wurde. Kann der Checker etwas nicht entscheiden und könnte das Programm
dort falsch laufen, sagt er es, statt zu schweigen.

#### Details

- **Unentschieden ist ein eigenes Ergebnis:** Die Meldung sagt „nicht geprüft“, nicht „passt nicht“. Sonst behauptet
  der Checker einen Fehler, den er nicht kennt.
- **Ein weiterer Typ ist kein Schweigen:** Eine Union aller möglichen Ergebnisse ist korrekt, solange sie jeden Fall
  enthält. Ein Rückfall auf `Any` ist es nicht, weil danach nichts mehr geprüft wird.
- **Melden heißt nicht anhalten:** Auch ein Programm mit Meldungen wird gebaut und läuft. So kostet Korrektheit keine
  Iteration.
- **Nicht unnötig erzwingen:** Verlangt wird nur, was der Checker ohne Zutun prüft oder was eine Annotation an der
  Stelle klärt. Tests, Property-Tests und Beweise bleiben freiwillig, ihr Fehlen ist keine Meldung.

#### Beispiele

- **Index auf eine Liste:** `liste/5` ergibt `Or([] X)`, weil die Länge nicht feststeht. Der offene Fall steht im Typ
  und geht nicht verloren.
- **Branching ohne catchAll:** `Error` gehört in den Rückgabetyp, wenn ein Fall fehlen kann.

#### Kosten

Meldungen an Stellen, die in Wirklichkeit richtig sind: Der Schreiber muss sie mit einer Annotation, einer
Verzweigung oder einem begründeten `#ignore` klären. Zu viele davon stumpfen ab, deshalb gehört jede neue Meldung an
echtem Code ausgezählt.

---

### 4. Freiheit

Ein semantisch sinnvolles, gültiges Programm wird nicht verboten, nur um eine designmäßige Invariante zu erzwingen.
Bringt ein Verbot aber mehr Korrektheit, gewinnt die Korrektheit.

#### Details

- **Checker-Ebene:** „Nicht entscheidbar" darf nie zu „passt nicht" werden. Ob es gemeldet wird, regelt Korrektheit.
- **Sprach-Ebene:** Die Sprache arbeitet *mit* dem Benutzer, nicht gegen ihn.

#### Beispiele

- **Bedingte Typen:** nicht auflösbarer Typ ⇒ Union aller Zweigergebnisse.
- **Branching-Folding:** nur falten, wenn das Matching entscheidbar ist, sonst Union.
- **Index auf eine Liste:** `liste/5` ist erlaubt, obwohl die Länge nicht feststeht. Ein Fehler ist nur, was
  nachweislich falsch ist: `n/2` mit `n: Integer`, denn eine Zahl hat keine Positionen, und `[1 2]/3`.
- **Branching ohne catchAll:** Exhaustive Pattern Matching wird **nicht erzwungen** — das würde bedingte Ausführung (if-ohne-else) verbieten und zu unsinnigen `() => undefined`-Fallbacks zwingen, wie in Rust, wo der Programmierer gegen die Sprache kämpft statt mit ihr zu arbeiten. Stattdessen gehört `Error` in den Rückgabetyp: ehrlich statt repressiv.

#### Kosten

Keine erzwingbare Exhaustivität; kann später als *optionales* Feature dazukommen, ohne die Semantik zu ändern.

#### Beleg

[TODO](../TODO), Abschnitte zu Constant Folding und bedingten Typen; umgesetzt in `case 'branching'` in [checker.ts](../src/checker.ts).

---

### 5. Einheitlichkeit

Wenn ein neues Konstrukt einen Sonderfall in einer bestehenden Regel braucht, ist zuerst die Regel zu ändern. Zwei Schreibweisen für dasselbe sind ebenso keine Ausnahme, sondern derselbe Fehler: eine Entscheidung, die jeder Leser und Schreiber jedes Mal neu treffen muss.

#### Details

Eine allgemeine Regel mit Ausnahmenliste ist teurer als eine strengere Regel ohne. Sonderfälle einzeln zu reparieren führt zu Code-Wildwuchs. Wo es zwei Schreibweisen für dieselbe Sache gibt, ist eine zu streichen — oder beiden ein eigener Zweck zu geben, sodass es wieder zwei Sachen sind.

#### Beispiele

- **Typen und Länge:** Eine Parameterliste nennt Anforderungen und lässt mehr zu — `f(1 2)` und `f(a = 1 b = 2)` sind derselbe Aufruf, der Aufruf verwirft das Überzählige. Ein Record-Typ und ein Tupeltyp sind geschlossen: Sie haben genau die Felder bzw. die Länge, die sie nennen, und jedes andere Feld ist Empty. Die Zuweisung verwirft nichts, deshalb darf sie nichts übersehen: Aus einem offenen Record-Typ ließe sich ein optionales Feld weglassen, das der Wert in Wirklichkeit trägt (`[a: Integer]` an `[a: Integer b: Or([] Integer)]`, obwohl der Wert `b = §s§` hat). Dasselbe gilt für Feldzugriff, Spread und Intersection, die einen deklarierten Record ohnehin als vollständig behandeln. Bei einem Tupel hängt zudem alles an der Gestalt: Länge, Index und die Elemente, die ein Spread oder `map` sieht. Als offene Anforderung widersprach sich der Tupeltyp: Der Checker machte `List(X)` zur Teilmenge von `[X]`, rechnete mit der Länge aber exakt weiter, sodass eine Union aus `[n]` und einer `List` danach die Länge 1 hatte.
- **Checker-Helfer:** Fünf separate Funktionen (`getElement`, `lastElement`, `length`, `setElement`, `map`), die alle über `Or` verteilen und bei Unbekanntem zurückfallen — war eine Ausnahmenliste. Richtig wäre ein Konstrukt statt fünf Fällen.
- **Klammer-Regel:** rund = Bindungsstelle, eckig = Daten — ausnahmslos.
- **Keine Magie für Typen:** Was für Typen gebraucht wird, wird zuerst als gewöhnlicher Wert bzw. gewöhnliche Funktion versucht, statt einer Ausnahme extra Typ-Syntax zu geben. `Or`, `And`, `Not`, `TypeOf`, `Without` sind normale Funktionen, nicht Syntax. Bedingte Typen sind heute schon ausdrückbar, aber nur als `Or(And(And(TypeOf(a) Integer) …) …)` — unbenutzbar. Erst wenn das unlesbar bleibt, ist die Ausnahme (neue Syntax) gerechtfertigt (Schwelle, an der `:?` gerade steht).
- **Spread:** `x` und `...x` bedeuten Verschiedenes → beide erlaubt, weil es zwei verschiedene Sachen sind, keine Ausnahme.
- **Purity-Pfeile:** Die Argument-Regel für Funktionen höherer Ordnung steckte als Sonderfall in `->` (unbedingt rein, außer bei Funktionsargumenten), während `:>` unbenutzt blieb, obwohl es „unbestimmt, wird über den Kontext aufgelöst" schon bedeutete. Statt der Ausnahme in `->` trägt jetzt `:>` den bedingten Fall (`pureIfArgsPure`) als dritten Auflösungsmechanismus neben Parametertyp und Rumpf-Inferenz — ein Pfeil sagt wieder genau eine Sache.
- **Offen:** `() => x` und `Any => x` matchen beide jeden Wert und sind für Typverengung gleichwertig — sind sie zu verbieten oder kommt eines weg?

#### Kosten

Umstellung der gesamten Codebasis (die Klammer-Regel brauchte ein Migrationswerkzeug); Lesbarkeit an der Grenze zur neuen Typ-Syntax; Bequemlichkeit im Einzelfall, Arbeit an Altlasten.

---

### 6. Endzustand

Umstellungskosten sind kein Kriterium. Zu bewerten ist allein, welche Sprache dauerhaft besser zu lesen, zu ändern und zu erklären ist.

#### Details

- Verbietet: „bleibt so, weil eine Änderung teuer wäre" als Argument.
- Kostet: wiederholte Migrationen fremder Codebasen.
- **Verfallsdatum:** Gilt nur, solange die Sprache in Entwicklung ist — das ist der aktuelle Zustand. Sobald die Sprache als fertig erklärt wird, kippt das Prinzip in sein Gegenteil: Breaking Changes sind dann für immer ausgeschlossen, unabhängig davon, wie gut das bessere Endziel wäre. Die anderen Prinzipien kennen diesen Bruch nicht.

#### Beispiel

Das Infix-Branching mit Auto-Spread hätte alles bleiben können, weil es nichts kostet. Aber nach diesem Prinzip war das egal.

## Wenn Prinzipien kollidieren

Sie tun es regelmäßig. Die bisher praktizierte Rangfolge (daraus ergibt sich die Gewichtung oben):

- **Klarheit schlägt Kürze.** Sichtbarkeit im Quelltext vor weniger Zeichen — der ganze Auto-Spread-Fall.
- **Klarheit schlägt Einheitlichkeit.** Verlangt die Sichtbarkeit eine zweite Schreibweise — `x` und
  `...x` —, ist das kein Verstoß gegen Einheitlichkeit: die beiden bedeuten dann Verschiedenes, und genau
  das ist der Zweck.
- **Korrektheit schlägt Freiheit.** Ein verpasster Fehler ist teurer als eine Meldung zu viel: Der Schreiber sieht
  die Meldung und kann sie klären, den verpassten Fehler sieht niemand.
- **Pragmatismus schlägt Korrektheit** beim Aufwand: Keine Prüfung darf die Iteration bremsen, und Beweise sind nie
  Pflicht.
- **Freiheit schlägt Lesbarkeit — bis zu einem Punkt.** Erst wenn ein realer Fall im
  bestehenden System ausgeschrieben unlesbar bleibt, ist neue Syntax dran. Das ist die Schwelle,
  an der `:?` gerade steht.
- **Einheitlichkeit schlägt Endzustand.** Kohärenz vor Umstellungskosten, siehe Klammer-Regel.
- **Klarheit schlägt Vertrautheit.** Kein Konstrukt, nur weil andere Sprachen es so schreiben.
- **Pragmatismus schlägt Einheitlichkeit.** Beispiel Editierbarkeit: Eine lokale Änderung soll keine Umformatierung an
  anderer Stelle erzwingen. Beim mehrzeiligen Funktionskopf darf `=>` eine eigene Zeile beginnen,
  auch wenn davor keine umgebrochene Rückgabetypzeile steht. Damit gibt es für einen mehrzeiligen
  Rumpf zwei Schreibweisen (`=>` am Zeilenende oder in eigener Zeile). Die strengere Regel mit
  genau einer Schreibweise hätte verlangt, beim Löschen der Rückgabetypzeile die `=>`-Zeile
  umzuformatieren. Aus demselben Grund darf zwischen Kopf und `=>`-Zeile ein Kommentar stehen,
  damit sich die Rückgabetypzeile auskommentieren lässt. Kosten: die zweite Schreibweise, und eine versehentlich eingerückte
  `=>`-Zeile wird still zum Funktionskopf statt zum Fehler.

## Wie eine Entscheidung getroffen wird

1. **Ist-Zustand am Code beschreiben**, nicht aus der Erinnerung. Beim Auto-Spread im Branching
   stellte sich heraus, dass `isRealObject` etwas anderes prüfte als gemeint war. Dazu gehört,
   die **benachbarten Konstrukte danebenzulegen**: Ob an einem Konstrukt etwas fehlt oder ob dort
   die Regel der Sprache steht, sieht man erst im Vergleich. Bei der Argumentliste sah „zu kurz
   meldet, zu lang nicht" nach einer Lücke aus — bis Dictionary und Parameterliste danebenlagen
   und dasselbe taten.
2. **Die begrenzende Randbedingung vorab benennen**, sonst wird eine Option diskutiert, die es
   nicht gibt.
3. **Optionen ausschreiben, inklusive „alles bleibt"**, alle an demselben Beispielcode.
   Verworfene bleiben mit Begründung stehen.
4. **An echtem Code auszählen** — yugioh (~5800 Zeilen) und [../jul-examples](../../jul-examples).
   Die Zahlen sagen, *was anzufassen ist*, nicht *was sich lohnt* (Prinzip Endzustand).
5. **Performance-Behauptungen messen, nicht schätzen**, vor und nach dem Umbau und am größeren
   Ziel. Aufrufzahlen und Laufzeit sind verschiedene Größen und stehen nicht füreinander ein:
   Der Cache für `upperBoundOf` sparte 99 % der Aufrufe und nur 17 % der Zeit — zu wenig
   gegen das Risiko, dass Typen nach dem Erzeugen noch mutiert werden. Das kostet zwei Messläufe
   je Umbau, und niemand ruft sie automatisch auf.
6. **Abhängigkeiten zu offenen Punkten prüfen.** Ein anderer Fix kann die Frage vorwegnehmen: bei
   Auto-Spread hat die fehlende Verengung für Feldpfade fast alle typbezogenen Argumente
   aufgelöst.
7. **Empfehlung mit Begründung**, und benennen, welches Prinzip den Ausschlag gab.

### Vergleich mit anderen Sprachen

Ein Vergleich zeigt, welche Optionen es gibt und was sie dort gekostet haben. Er entscheidet nicht:
„Andere machen es so“ ist kein Argument (Klarheit schlägt Vertrautheit). Aussagekräftig ist eine
Sprache nur, wenn sie in der gefragten Sache dieselbe Randbedingung hat wie JUL. JS ist dabei ein Ziel
unter mehreren möglichen: Was nur wegen der JS-Laufzeit gilt, begründet keine Regel der Sprache.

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

- **Gegenbeispiele zählen mit.** Java zeigt bei der Gleichheit, was es kostet, wenn `==` bei
  Zahlobjekten die Referenz vergleicht.
- **Fehlt ein Konstrukt in einer Sprache, ist das auch eine Antwort:** Elm und Roc kommen ohne
  benannte Argumente und Rest-Parameter aus und übergeben einen Record oder eine Liste.

Große Fragen bekommen ein eigenes Dokument neben diesem, kleine bleiben in [TODO](../TODO). Die
Grenze ist praktisch: sobald es Optionen mit Kosten auf beiden Seiten gibt, lohnt das Dokument.
