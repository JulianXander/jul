# Testnetz

Welche Prüfung welche Fehler findet, welche davon ein Gate ist und wo bekannte Lücken sind. Wie ein
Test geschrieben wird, steht in `CLAUDE.md` unter „Tests“, die Aufrufe mit Optionen dort unter
„Befehle“ oder im Kopfkommentar des Skripts.

## Gates

Ein Gate ist deterministisch und muss vor jedem Commit grün sein. Eine CI gibt es nicht, aufgerufen
wird von Hand. `npm run test-all` in `jul-compiler` fasst Suite, `build-all` und die beiden Prüfungen des
Language Servers zusammen, `typecheck` und `check-runtime-purity` laufen getrennt.

| Prüfung | Findet | Aufruf |
|---|---|---|
| Beispieltests | falsches Verhalten in einem bekannten Fall | `node --run test` |
| Property-Tests | Verstöße gegen eine Regel, die für alle Werte gilt (Typalgebra-Gesetze, JSON hin und zurück, Rechnen), an 500 erzeugten Fällen je Eigenschaft mit festem Seed | in der Suite |
| Differenztest | ein `branching`, das der Emitter vereinfacht und das anders entscheidet als `_branch` | in der Suite |
| Auswertungsreihenfolge | Aufrufe, die in anderer Reihenfolge laufen als geschrieben oder obwohl ihr Zweig nicht gewählt ist, an 100 erzeugten Programmen auf beiden Wegen des Emitters (`evaluation-order.test.ts`) | in der Suite |
| Soundness-Test | ein fehlerfrei geprüftes Programm, dessen Ergebnis nicht zu seinem Typ passt, dessen Rückgabetyp `Any` oder `Invalid` enthält, obwohl im Programm kein `Any` steht, oder das wirft, an 150 erzeugten Programmen. Dazu falsche Fehler: eine gleichwertige Umformung eines angenommenen Programms, die der Checker ablehnt oder die etwas anderes liefert | in der Suite |
| Cache-Prüfung | ein vorläufiges Ergebnis der Typalgebra, das trotzdem gemerkt wurde: Nach jedem Test wird jedes gemerkte neu berechnet (`JUL_VERIFY_RESULT_CACHES` in `test-setup.mjs`). Längenterme vergleicht sie nicht | in der Suite |
| Checker-Snapshot | geänderte Typen und Meldungen auf `jul-examples` | in der Suite |
| Zähler-Gate | mehr Rechenschritte im Checker, unabhängig von der Uhr | in der Suite |
| Erzeugtes JS | ungültiges JS, in fehlerfreiem Code auch einen Namen, den niemand definiert, ohne es auszuführen, für die Codebeispiele von `expectCheck` und `expectErrorCodes` und für `jul-examples` | in der Suite |
| Runtime-Abdeckung | eine exportierte Funktion der Runtime, die `runtime.test.ts` nicht aufruft, einen Export, den das erzeugte JS unter seinem Namen nicht findet, ein Builtin ohne Export, das der Checker trotzdem als Wert annimmt, und Parameternamen, die von der core-lib abweichen | in der Suite |
| Namen der core-lib | Verstöße gegen die Regeln in `naming.md`: unbekanntes Verb, gebrochene Zusage, Abkürzung, Schreibweise, fehlendes `$` | in der Suite |
| Reihenfolge der core-lib | einen Namen, der in `core-lib.jul` vor seiner Definition verwendet wird: Der Checker meldet das dort nicht, der Typ wird still `Any` und falsche Argumente fallen nicht mehr auf (`core-lib-order.test.ts`) | in der Suite |
| Bench-Fixtures | eine Fixture von `bench-runtime`, die nicht mehr kompiliert, etwas anderes liefert oder sich nicht für native übersetzen lässt, ohne Messung | in der Suite |
| Typprüfung | Typfehler im Compiler, ein `Ternary` als Wahrheitswert, unbenutzte Importe, Variablen und Parameter, ein `case`, das in den nächsten fällt | `npm run typecheck` |
| Browser-Bündel | Node-Builtins in Code, der im Playground läuft | Teil von `build-all` |
| Runtime-Reinheit | Seiteneffekte beim Laden, die das Tree-Shaking brechen | `npm run check-runtime-purity` |
| Language-Server-Tests | Fehler in den Feature-Modulen | `npm test` in `jul-language-server` |
| LSP-Snapshot | geänderte Antworten des gebauten Servers, einzige Prüfung von `server.ts` | `npm run test-snapshot` dort |

## Werkzeuge

Diese Prüfungen hängen vom Zufall oder von der Uhr ab, oder ihr Ergebnis braucht ein Urteil. Sie sind kein
Gate.

| Werkzeug | Beantwortet | Wann |
|---|---|---|
| `npm run fuzz` | Werfen oder hängen Parser, Checker und Emitter bei kaputtem Code, liegen Positionen in der Datei, ist das erzeugte JS gültig und in fehlerfreiem Code ohne undefinierte Namen, ist die Zwischendarstellung dort vollständig und hat jeder Wert den Typ, den seine Stelle verlangt? | nach einem Umbau an Parser, Checker oder Emitter, mit mehreren Seeds |
| `npm run properties` | Halten die Eigenschaften der Property-Tests auch für andere Werte? Dieselben Tests wie in der Suite, mit immer neuen Seeds | nach einem Umbau an Typalgebra oder Runtime und nach einer neuen Eigenschaft, mit mehreren neuen Seeds |
| `npm run soundness` | Passt das Ergebnis fehlerfrei geprüfter Programme zu ihrem Typ, und geht er unterwegs nicht zu `Any` verloren? Werden gleichwertige Umformungen (Empfänger statt erstem Argument, Namen statt Positionen, Zwischenvariable, vertauschtes `Or` und `And`) ebenso angenommen? Dieselbe Prüfung wie in der Suite, mit Tausenden Programmen | nach einem Umbau an Checker, Emitter, Runtime oder core-lib, mit mehreren neuen Seeds |
| `npm run mutate` | Merkt die Suite einen Fehler im Compiler? | nach neuen Tests oder einem Umbau mit `--changed`, sonst als Stichprobe |
| `npm run compare-emitted -- --against <commit>` | Erzeugt der Compiler noch dasselbe JS wie zum Commit? Über `jul-examples`, die Fixtures von `bench-runtime`, yugioh und erzeugte Programme, Namen von Hilfsvariablen und Klammern zählen nicht | nach einem Umbau am Emitter, der das JS nicht ändern soll. Sonst, um die Änderungen anzusehen |
| `npm run compare-native` | Gibt ein natives Programm dasselbe aus wie unter Node, gibt es allen Speicher frei und greift auf nichts Freigegebenes zu? Die Speicherprüfung füllt neuen Speicher mit 0xAA, damit nichts Unbeschriebenes zufällig 0 ist. Über die Programme in `scripts/native/native-programs`, die des Soundness-Generators, zufällige Floats als Text, exakte Rechnungen mit zufälligen großen Integern und Brüchen zufälliges, auch kaputtes JSON und zufällige Programme mit Streams. In denen schreibt nichts in einen beendeten Stream, dort ist auch ein Abbruch auf beiden Seiten ein Fund. Braucht Zig | nach einer Änderung an `emitter/c/`, `lowering/` oder `runtime.c`, mit mehreren neuen Seeds |
| `npm run check-window` | Kommen Tasten von Tastatur und Controller an, zeigt das Fenster Rechtecke, Text und Bilder an der richtigen Stelle, gibt `jul-libraries/window` allen Speicher frei? Ohne Bildschirm, gegen die erwartete Ausgabe in `scripts/native/window`. Braucht Zig und SDL2 | nach einer Änderung an der Bibliothek oder an der Ereignisschleife in `runtime.c` |
| `jul mutate` in yugioh | Bemerken die Tests eines JUL-Projekts Fehler in dessen Code? Prüft nicht den Compiler, sondern übt nur Neuprüfung und Bündeln im Speicher mit | nach einem Umbau an `src/mutation/`, `replace-source.ts` oder `cli/mutat*` |
| `npm run bench` | Sind Parser, Checker und Emitter auf yugioh langsamer geworden? | vor und nach einem Umbau daran |
| `npm run bench-runtime` | Ist der erzeugte Code langsamer geworden? | vor und nach einem Umbau an Emitter oder Runtime |
| `npm run bench-native` | Ist ein natives Programm langsamer geworden, und spielt es noch dieselben Partien wie unter Node? | vor und nach einem Umbau an `emitter/c/`, `lowering/` oder `runtime.c` |
| `npm run bench-native-runtime` | Welche einzelne Operation ist nativ langsamer geworden, wie steht sie zu Node, und legt ein Aufruf mehr Speicher an? Die Fälle von `bench-runtime`, der Speicher ist bei jedem Lauf gleich | vor und nach einem Umbau an `emitter/c/`, `lowering/` oder `runtime.c` |
| `npx tsx scripts/bench/bench-handwritten.ts` | Wie weit ist das erzeugte JS von handgeschriebenem entfernt? Ohne Protokoll, die Zahlen stehen in [sprachvergleich.md](sprachvergleich.md) | nach einem größeren Umbau an Emitter oder Runtime |
| `npm run bench` in `jul-language-server` | Antwortet der Server langsamer? | vor und nach einem Umbau an Server oder Checker, nach `build-all` |
| `jul-examples`, yugioh | Hält eine Änderung echten Projekten stand? | bei Änderungen an Parser, Checker oder Emitter |

**Die Werkzeuge ergänzen sich.** Der Fuzzer verändert echten Code, meist zu fehlerhaftem, und prüft, ob der
Compiler das übersteht. Der Soundness-Test erzeugt gültigen Code und prüft, ob die Antwort des Checkers stimmt.
Dessen Zwischendarstellung prüft er mit (`verify-ir.ts`), auch dort, wo der Checker Aufrufe schon ausgerechnet hat.
`properties` prüft einzelne Funktionen mit erzeugten Werten und Typen, auch mit solchen, die in Code kaum
vorkommen. Alle drei ändern die Eingabe und prüfen den Compiler. Der Mutationstest ändert den Compiler und lässt
die Tests, wie sie sind, er prüft die Tests.

**Fester Seed in der Suite, neue Seeds im Werkzeug.** In der Suite wird ein Test so nur rot, wenn sich der Code
geändert hat. Dafür findet er in unverändertem Code nichts Neues mehr, das übernehmen `properties` und
`soundness`. Ein Fund kommt als Beispiel in die Suite.

## Einen Fehler des Checkers eingrenzen

1. Ein minimales Repro bauen und auch gegen den Stand vor der Änderung prüfen. Melden beide Stände dasselbe, trifft es
   den Fall nicht.
2. Bewerten, ob die Meldung berechtigt oder falsch ist. Erst dann folgen roter Test und Fix.
3. Am echten Projekt nachsehen, ob der Fall dort weg ist.

- **Das erste Repro trifft oft nicht die Ursache.** `slice` verlor den Elementtyp. Der Fehler war echt und wurde behoben,
  yugioh blieb trotzdem unverändert, die eigentliche Stelle lag woanders.
- **Eine grüne Suite reicht nicht.** Eine Änderung an der Meldung für fehlende Felder ließ alle Tests grün und erzeugte in
  yugioh zwölf falsche Fehler: Nachgeschlagen wurde auf dem rohen Typ, entschieden am aufgelösten.

## Fehlerprotokoll

[bug-log.tsv](bug-log.tsv) hat eine Zeile je behobenem Fehler, mit Tabs getrennt. Es soll zeigen, was Fehler findet und
was sie hätte finden müssen. Eingetragen werden Fehler, die schon committet waren, keine aus der laufenden Arbeit. Die
Zeile kommt in den Commit mit dem Fix.

- **commit:** `-` heißt: derselbe Commit wie die Zeile (`git blame`). Nur Nachträge nennen einen Hash.
- **bereich:** `parser`, `checker`, `emitter` (auch `lowering/`), `runtime`, `cli` (auch `project/`), `language-server`,
  `extension`, `homepage`, `werkzeuge`
- **fund:** was den Fehler gefunden hat. `typecheck`, `suite`, `properties`, `soundness`, `fuzzer`, `mutation`, `gate` (ein
  anderes Gate oder dessen Einführung), `vergleich` (`compare-emitted`, `compare-native`, LSP-Snapshot), `review` (gezieltes Durchsehen, auch
  ein Audit), `projekt` (`jul-examples`, yugioh), `nutzer`, `zufall` (beim Bauen von etwas anderem). `unbekannt` gibt es
  nur bei Nachträgen.
- **auswirkung:** `fehlt-meldung` (falscher Code geht durch), `falscher-fehler` (richtiger Code wird abgelehnt),
  `falscher-typ`, `falsche-meldung` (Fehler zu Recht, Text falsch), `falsches-ergebnis`, `ungueltiges-js`, `absturz`, `hang`,
  `langsam`, `position`, `bedienung`
- **fehler, ursache, luecke, massnahme:** kurzer Text, `-` wenn nichts zu sagen ist. `luecke` sagt, warum das Testnetz den
  Fehler nicht früher fand, `massnahme`, was die Klasse künftig abfängt.

**Auswerten**, etwa alle 25 neuen Zeilen:

- **Viele Funde durch `zufall`, `nutzer` oder `projekt` in einem Bereich:** Dort fehlt ein Generator oder eine Prüfung.
- **Dieselbe Ursache mehrfach:** Kandidat für einen TS-Typ oder eine eigene Regel wie `check-ternary`.
- **Ein Werkzeug findet lange nichts:** Sein Generator ist womöglich ausgeschöpft.

Die Zahl der Fehler je Bereich allein sagt wenig: Wo viel geändert und viel gesucht wird, findet sich auch viel. Die Zeilen
bis 30.12.2026 sind aus Commits nachgetragen und nicht vollständig.

## Überlebende Mutanten lesen

Ein Mutant, den kein Test bemerkt, ist eine Frage und noch keine Lücke:

- **Kein Test prüft das Verhalten:** Der Fall kommt als Test in die Suite. `npm run mutate -- --at datei:zeile`
  zeigt danach, ob er greift. Ergibt schon der unveränderte Code etwas Falsches, ist es ein Bug.
- **Der Code ist überflüssig:** Kein Mutant der Stelle ändert etwas, weil ein anderer Zweig den Fall schon
  abdeckt. Dann kommt der Code weg.
- **Der Mutant ändert kein Verhalten:** ein abgeschalteter Cache, ein Schnellpfad mit demselben Ergebnis,
  eine Grenze, die nie erreicht wird. Er bleibt stehen.

Für die Tests von JUL-Projekten gibt es `jul mutate`, die Überlebenden liest man genauso.

Weil es die dritte Gruppe immer gibt, hat der Anteil bemerkter Mutanten kein Ziel. Er taugt zum Vergleich
der Bereiche und nur bei gleicher Stichprobengröße.

## Bekannte Lücken

- **`cli/`:** `cli.ts`, `build.ts`, `native-build.ts`, `mutation-process.ts` und der Ablauf in `mutate.ts` haben keine Tests, sie lesen und schreiben Dateien oder starten Prozesse. Belegt sind sie
  nur durch die Aufrufe auf `jul-examples` und yugioh.
- **`server.ts`:** nur der Snapshot, siehe oben.
- **`testProperty`:** Ob der Checker nur erzeugbare Typen zulässt, vergleicht `generatable-type.test.ts` mit dem Generator, ob erzeugte
  Werte zum Typ passen, prüft ein Property-Test in `test-runtime.test.ts`. Im Playground läuft `testProperty` nur in der Probe von
  `check-browser`, nicht in einem echten Browser.
- **Extension und Homepage (Skripte und Oberfläche des Playgrounds):** keine Tests, nur `tsc` prüft die Extension. Nach dem Umzug der CLI in einen anderen
  Ordner fand der Test Explorer sie unter Windows deshalb unbemerkt nicht mehr. Der Pfad kommt jetzt aus `bin` in der
  `package.json` des Compilers.
- **Performance:** Ohne Uhr geprüft wird nur der Checker (Zähler-Gate). Werden Parser, Emitter, Runtime oder
  Server langsamer, zeigt das nur ein Bench, den jemand aufruft.
- **Bench-Protokoll:** Einzelne Fixtures und der Gesamtlauf von `bench-runtime` stehen im selben Protokoll und
  werden miteinander verglichen. Manche Fälle sind einzeln deutlich schneller (`float-arithmetic/scale` etwa
  2 statt 7 ms), der Alarm ist dann falsch. Vor einem Schluss daraus abwechselnd alt gegen neu messen.
- **Runtime-Abdeckung:** Das Gate sieht nur, ob ein Test die Funktion aufruft, nicht ob er jeden Zweig erreicht oder das
  Ergebnis prüft. Das beantwortet `npm run mutate -- --area runtime`. Fertige Coverage-Werkzeuge messen falsch: Im
  Testlauf ist die Runtime zweimal geladen, als ES-Modul und als CommonJS.
- **Soundness:** Der Test findet nur, was der Generator erzeugt. Es fehlen Imports, Streams
  mit Timern, `subscribe` und die meisten eigenen generischen Funktionen,
  abgedeckt ist davon nur, dass eine Funktion ihre Parameter zurückgibt oder in einem Parametertyp nennt. Von einem Stream wird nur
  der Wert geprüft, den er am Ende hat. Bei Funktionen und Streams als Ergebnis, bei Prädikaten zwischen ihren Schranken und bei
  offenen Längen entscheidet der Wert allein nicht über den Typ, solche Aufrufe zählt das Skript als „nicht
  entscheidbar“.
- **Falsche Fehler:** Lehnt der Checker richtigen Code ab, fällt das nur auf, wenn er eine gleichwertige Schreibweise
  annimmt (`soundness-variants.ts`). Lehnt er alle ab, verwirft der Soundness-Test das Programm, ohne zu wissen, ob die
  Meldung stimmt. Das betrifft gut die Hälfte der erzeugten Programme.
- **Erzeugtes JS wird nur im Soundness-Test und in Einzelfällen ausgeführt.** Sonst wird nur geprüft, ob es gültig ist
  und jeder Name definiert (`scripts/emitted-js/emitted-js-check.ts`). Greift ein Name vor seiner Definition zu oder rechnet das JS
  etwas Falsches, fällt das in einem Programmteil, den kein Generator schreibt, nicht auf.
- **Typwechsel:** Der Prüfer der Zwischendarstellung verlangt, dass jeder Wechsel als `convert` dasteht. Ausgeführt werden sie nur im
  nativen Backend. Ohne `convert` bleiben Spread, Destructuring und
  Builtins, dort prüft er nichts.
- **Native Programme:** Verglichen werden gut drei Viertel der erzeugten Programme, die übrigen brauchen Dinge, die es
  nativ noch nicht gibt, vor allem Regex und Typen als Werte. Streams mit Timern prüft nur ein von Hand geschriebenes Programm. Ausgerechnete Aufrufe kommen dabei nicht vor, der Vergleich schaltet das ab. In der Suite steht nur, wie das C aussieht, übersetzt wird es dort nicht. Die Prüfung des Speichers gibt Plätze
  nicht wieder aus, das tun nur die von Hand geschriebenen Programme ohne diese Prüfung. Programme für Linux/arm64 entstehen,
  ausgeführt hat sie noch niemand.
- **Lücken im Emitter werden zu `undefined`.** Trifft er einen Knoten, den der Checker hätte melden müssen, ist das JS
  gültig. `import` im Rumpf einer Funktion war so ein Fall. In fehlerfreiem Code meldet der Fuzzer so eine Lücke
  (`verify-ir.ts`), in fehlerhaftem ist offen, was das JS tut.
- **Bekannte falsche Typen,** die der Generator ebenfalls auslässt, stehen unter „Soundness-Lücken“ in
  [wip/typsystem-audit.md](wip/typsystem-audit.md).
