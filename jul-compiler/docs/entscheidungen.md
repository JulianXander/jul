# Entscheidungen

Getroffene Entscheidungen, vor allem verworfene Ideen, je mit Begründung, damit sie nicht neu
diskutiert oder neu gebaut werden. Ein Eintrag steht für sich: Die Begründung steht hier, nicht nur in
einem Backlog-Dokument, das später gelöscht werden kann. Ausführliches bleibt im verlinkten Dokument.

Abgrenzung: [design-principles.md](design-principles.md) sagt, *wie* entschieden wird. Hier steht,
*was* entschieden wurde. Ideen ohne Entscheidung gehören nach [backlog/](backlog/).

Neue Einträge oben. Je Eintrag: Titel, Datum, Ergebnis (verworfen, angenommen), Idee, Begründung
(bei Performance mit Messung), was stattdessen gilt, Verweise.

## Eine Verzweigung muss jeden Wert fangen (02.01.2027)

- **Angenommen** (umgesetzt, JUL5161). Hat ein Wert keinen Zweig, oder lässt es sich nicht beweisen, ist das ein Fehler. Er nennt, was übrig
  bleibt. Zur Laufzeit bricht das Programm dort ab wie mit `crash`. Bisher lieferte die Verzweigung einen `Error` und hatte ihn im Typ.
- **Anlass:** In einer Funktion mit dem Rückgabetyp `Or(X Error)` ging ein vergessener Fall ohne Meldung unter. Die Prüfung fiel also gerade
  dort aus, wo jemand Fehler ordentlich deklariert. `Error` hatte zwei Bedeutungen: erwarteter Fehler und Programmierfehler.
- **Anweisungen bleiben offen:** Eine Verzweigung als Anweisung ist das „if ohne else“, für sie geht es mit der nächsten Zeile weiter. Deshalb
  trägt der frühere Einwand nicht mehr, der Zwang verbiete bedingte Ausführung.
- **Halbfertiger Code läuft weiter,** denn ein Fehler hält den JS-Build nicht auf.
- **Bestand:** keine einzige neue Meldung in yugioh (2190 Verzweigungen), `jul-examples` und `jul-libraries`.
- **Kosten:** Eine bedingte Anweisung am Ende eines Rumpfs oder hinter `_ =` braucht den Zweig `() => []`.
- **Verworfen: ein eigener Typ `NoMatch`** statt `Error` im Ergebnis. Er fiele nur auf, wo ein Typ dasteht, und liefe sonst still weiter.

## HTTP-Fehler als eigene Records (02.01.2027)

- **Angenommen** (umgesetzt). `textRequest$` und `blobRequest$` liefern statt `Error` einen `HttpError`: `HttpTimeout`, `HttpNetworkError` oder
  `HttpStatusError`, unterschieden am Feld `type`.
- **Begründung:** Auf Timeout, Netzfehler und Status reagiert ein Programm verschieden. Als `Error` unterschieden sie sich nur im Text der
  Meldung, der Status und der Inhalt einer abgelehnten Anfrage gingen verloren.
- **Dafür braucht es keine neue Sprachfunktion,** auch kein Effektsystem: Ein vergessener Fall ist JUL5161, ein behandelter verschwindet aus dem
  Typ, und ein weitergereichter steht im abgeleiteten Rückgabetyp.
- **Kein `Error`, kein Stacktrace.** Ein Programm kann einen Stack nicht lesen, die Ursache steht in `message`. Ein Zweig `[Error]` fängt diese
  Fehler nicht.
- **`createTestHttp` bricht ohne passende Antwort ab,** wie mit `crash`. Einen `HttpNetworkError` könnte das Programm behandeln, der Test bliebe
  trotz fehlender Antwort grün.
- **Eine ungültige Adresse ist ein `HttpNetworkError`.** `fetch` meldet beides gleich. Verworfen: abbrechen, denn Adressen kommen oft aus Daten.
- **`parseInteger`, `parseFloat` und `parseJson` bleiben bei `Error`:** Es gibt nur einen Grund zu scheitern, die Meldung reicht.

## `->` ist eine geprüfte Zusage (02.01.2027)

- **Angenommen** (umgesetzt). Auf einen Funktionstyp mit `->` passt nur eine beweisbar reine Funktion, und ein Rumpf unter `->` muss beweisbar
  rein sein (JUL5101). `:>` und `~>` sagen nichts zu und nehmen jede Funktion.
- **Anlass:** Die Zusage ging verloren, sobald eine Funktion gespeichert, herausgegeben oder weitergereicht wurde. Ein `~>` in einem Feld mit `->` machte
  jeden Aufruf darüber scheinbar rein. Solange die Reinheit nur Anzeige und Bedingung fürs Falten war, fiel das nicht auf.
- **Begründung:** Eine unbewiesene Stelle ist ein Fehler, wie bei Typen. Die core-lib verlangt bei Callbacks `:>`, in `map` darf also weiter jede Funktion stehen.
- **Bestand:** yugioh, `jul-examples` und `jul-libraries` bekamen keine Meldung. Die Prüfzeit änderte sich nicht messbar.
- **`Any` weiterzugeben ist rein,** weil es niemand aufrufen kann. Sonst wäre jede Funktion über `List(Any)` unentscheidbar, in yugioh die halbe Spiellogik.
- **Verworfen: nur `~>` ablehnen, Unbekanntes durchlassen.** Über einen `:>`-Parameter ließe sich die Zusage weiter umgehen.

## Services als explizite Parameter (02.01.2027)

Anlass waren Tests mit Timern: `advanceTime` tauschte unter `jul test` eine globale Uhr aus. Keiner Funktion sah man an, dass sie von der Zeit
abhängt, `currentDate` lief nicht mit, und Timer beim Laden eines Moduls liefen auch im Test auf der echten Uhr.

- **Angenommen** (umgesetzt): Was auf die Umgebung zugreift, ist ein Service, ein gewöhnlicher Record aus Funktionen und ein normaler Parameter:
  `Clock`, `Log`, `Http`, `Random`, in Programmen etwa Dateien oder DOM. Die echten gibt es nur im Einstieg, ebenso unreines `native`, `runJs` und
  TypeScript ohne `@pure`. Importierte Dateien sind auf oberster Ebene rein. Zuschnitt und Nachbildungen nach Blood.
- **Gekennzeichnet ist die Definition, nicht der Typ.** Der Wert darf beliebig weitergereicht werden. Über Importe verfolgt der Checker den Namen.
  **Verworfen: eine Namensliste im Checker,** sie behandelt core-lib-Funktionen nach ihrem Namen. Die core-lib sagt es mit
  `native(… isEnvironment = true)`.
- **Streams sind kein Service,** sie ändern nur Speicher im Programm.
- **Verworfen: `needs`/`provide` wie in Blood.** Braucht ein Schlüsselwort und zwei Builtins und spart gegenüber Parametern nur das Argument am
  Aufruf, der Bedarf stünde ohnehin in der Signatur.
- **Verworfen: den Bedarf ableiten.** Er hinge an Funktionen, die woanders stehen.
- **Verworfen: implizite Parameter** (Scala `using`, Kotlin `context`). Am Aufruf sieht man nicht, welcher Service gilt, und ein fehlendes Argument
  hieße einmal Empty und einmal „einsetzen“. Wird das Durchreichen lästig, wäre das eine neue Entscheidung, bestehender Code bliebe gültig.
- **Verworfen: ein Effektsystem** mit jedem Effekt im Funktionstyp. `~>` und die Parameter decken den Bedarf, sonst bräuchte fast jede Funktion mit
  Callback eine Typvariable mehr.
- **Verworfen: der Stream merkt sich die Uhr,** unter der er entstand. Ungeprüft und wieder versteckter Zustand.
- **Verworfen: nur reiner Code auf oberster Ebene, auch im Einstieg.** Jedes Programm bräuchte eine Hauptfunktion.
- **Für den DOM gibt es keinen allgemeinen Service,** jedes Programm nennt, was es verwendet.
- **Kosten:** Ein neuer Timer oder eine neue Ausgabe tief unten ändert alle Signaturen darüber. Bündeln hilft wenig, weil Records geschlossen sind.

## Ausgaben mit log: ein Service (02.01.2027)

- **Angenommen** (umgesetzt): `log` ist ein Service wie Uhr und Netz (`systemLog/write`). Eine Funktion, die etwas
  ausgibt, bekommt ihn als Parameter.
- **Begründung:** Eine Ausgabe ist ein Zugriff auf die Umgebung, er steht damit ohne Ausnahme in der Signatur, und ein Test kann die Ausgaben prüfen.
- **Verworfen vorerst: `debug(value)`,** ein Builtin, das überall ausgeben darf, auch in reinem Code (Bloods `dbg`). Ohne das ändert eine Ausgabe
  zum Fehlersuchen alle Signaturen darüber.
- **Verworfen: `log` als Ausnahme** behalten oder auch in `->`-Funktionen erlauben. Beides versteckt die Ausgabe, und ein Test kann sie nicht
  prüfen.

## Rechnen mit Datum: Zeitpunkt und Kalenderdatum getrennt (02.01.2027)

- **Angenommen:** `Date` ist ein Zeitpunkt, `addDate` addiert darauf nur feste Dauern. Tage, Monate und Jahre addiert `addLocalDateTime` auf einem
  `LocalDateTime`, einem gewöhnlichen Record ohne Zeitzone. Beide sind rein. Eine Zone braucht nur die Umrechnung (`toLocalDateTime`, `toDate`), sie
  steht dort als Argument. Monate und Jahre begrenzen auf den Monatsletzten, wie `Temporal` und `java.time`.
- **Begründung:** Vorher rechnete `addDate` in der Zeitzone des Rechners, dasselbe Programm ergab je nach Rechner andere Zeitpunkte. Die Umrechnung
  bleibt unrein, weil sie an den Zeitzonen-Regeln des Rechners hängt.
- **Verworfen: alles in UTC rechnen.** Rein und wenig Arbeit, „morgen zur selben Uhrzeit“ läge über eine Zeitumstellung aber eine Stunde daneben,
  ohne dass man es am Aufruf sieht.

## Timer und Anfragen enden mit ihrem letzten Abonnenten (02.01.2027)

- **Angenommen** (umgesetzt, `stopsWithoutListeners` in `runtime.ts` und `runtime.c`). `flatSwitchMap$`, `takeUntil$` und `complete` meldeten sich
  nur ab. Überholte Anfragen liefen weiter, und eine Kette aus `delay$` und Anfrage schickte sie sogar noch ab, ein Debounce war wirkungslos.
- **Die Regel gilt nur, wo Arbeit der Runtime dahintersteckt** (`delay$`, `interval$`, HTTP), und für alles, was daraus abgeleitet ist. Ein Zustand
  wie `action$.aggregate$(…)` stürbe sonst, sobald eine vorübergehende Ansicht darauf endet.
- **Verworfen: Was in einem Aufruf von `transform$` entsteht, gehört ihm.** Am Code sieht man nicht, ob ein Stream beendet wird, und einer, der per
  `push` nach außen gelangt, würde trotzdem beendet.
- **Verworfen: ein eigener Typ `Task` oder Funktionen, die warten,** wie in Blood. Beides macht Abläufe aus mehreren Schritten lesbarer, kann aber
  nichts, was mit Streams nicht ginge, und wäre ein zweites Modell für Nebenläufigkeit. Neu prüfen, wenn sich verschachtelte
  `flatSwitchMap$` in echtem Code häufen.
- **Folge:** Wer einen Timer oder eine Anfrage nur hält, ohne sie zu abonnieren, findet sie nach dem Ende des letzten Abonnenten beendet vor.
- **Auch innere Streams zählen als Quellen.** `state$.flatSwitchMap$(request)` endet mit seinem letzten Abonnenten, sobald einmal eine Anfrage
  darin lief. Kommt die erste Anfrage erst danach, endet beides sofort. Ohne Anfrage bleibt er wie jeder Zustand.
- **Verworfen: `flatSwitchMap$` endet immer ohne Abonnenten.** Eine Auswahl zwischen reinen Zuständen stürbe mit der ersten vorübergehenden Ansicht.
- Beispiele: `jul-examples/concurrency`.

## Eine übergebene Funktion benennt ihre Parameter frei (30.12.2026)

- **Angenommen** (umgesetzt, `checkParameterName` in `checker/type-algebra.ts`). Bisher musste jeder Parameter heißen wie in der erwarteten
  Signatur. Jetzt ist nur noch ein Name ein Fehler, der dort zu einer anderen Position gehört: `map((index) => …)` bekommt den Wert, nicht die
  Position. Ein Alias (`index = value`) sagt, dass es gewollt ist.
- **Begründung:** Nach der Zuordnung zählen nur Positionen, für korrekten Code braucht man die Namen nicht. In yugioh trugen 547 von 1228
  Callback-Parametern einen Alias, meist `gameCardId = value`, und `map(double)` ging nur, wenn der Parameter zufällig `value` hieß.
- **Verworfen: Namen gar nicht prüfen** (TypeScript, C#, Java, Kotlin, Rust). Vertauschte und ausgelassene Parameter gleichen Typs fielen nicht
  auf, der Typcheck sieht sie nicht.
- **Verworfen: exakte Namen beibehalten.** Es fände auch `map((i) => …)` mit `i` als gemeintem Index und einen umbenannten Parameter in einem
  Callback-Typ. Das wiegt die Aliasse nicht auf, bei Aufrufen fällt eine Variable ohne Namen auch nicht auf.

## Die Argumentliste ist immer eine Liste, Namen sind Beschriftung (30.12.2026)

- **Angenommen** (umgesetzt, Zuordnung in `parser/argument-binding.ts`). Bisher machten Namen aus der Argumentliste ein Dictionary, und
  entweder hatten alle Argumente einen Namen oder keines. Jetzt beschriftet ein Name ein Argument. Eines ohne Namen gehört zum nächsten
  Parameter nach dem vorherigen Argument, ein Name darf Parameter überspringen, aber nicht zurückgehen. Nach der Zuordnung rechnen Checker,
  `lowering/` und Laufzeit nur noch mit Positionen.
- **Begründung:** Wegen eines `false` musste der ganze Aufruf Namen tragen, und jede Stelle, die Argumente las, kannte zwei Fälle.
- **Unbekannter Name:** Fehler, das Argument hat keine Position. Überzählige Argumente ohne Namen bleiben eine Warnung (JUL2500).
- **Rest-Parameter:** Er bekommt die übrigen Positionen auch neben Namen. Sein eigener Name ist im Aufruf ein Fehler, denn ein Name
  beschriftet genau ein Argument.
- **Verzweigung:** Namen sind dort ein Fehler. Ein Name braucht einen Parameter, auf den er zeigt, und jeder Zweig hat eigene. Wer nach
  Feldern verzweigt, übergibt ein Dictionary.
- **Verworfen: erst Positionen, dann Namen** (Python, früher C# und Kotlin). In 138 von 532 Aufrufen in yugioh, denen vor einem Literal der
  Name fehlte, steht dahinter noch ein anderes Argument. Das bräuchte dann auch einen Namen. C# 7.2 und Kotlin 1.4 haben die Regel gelockert.
- **Verworfen: nach einem übersprungenen Parameter keine Position mehr** (C#, Kotlin, Scala). Dort nötig, weil Namen in anderer Reihenfolge
  stehen dürfen. In JUL ist die Reihenfolge fest, der nächste Parameter also eindeutig.
- **Verworfen: die gemischte Liste als dritter Fall neben Liste und Dictionary.** Jede Stelle, die Argumente liest, müsste drei Fälle kennen.

## Name vor `true`, `false`, `[]` und Zahlen (30.12.2026)

- **Angenommen** als Warnung (JUL2509) mit Quick Fix. Eine Variable trägt meist einen Namen, der ihre Rolle verrät, ein nacktes Literal sagt
  nur seinen Wert: `moveCardsToGrave(state [cardId] costReason false)`. In yugioh fehlten dafür rund 1000 Namen.
- **Ausgenommen** sind Rest-Parameter, Funktionen ohne bekannte Namen, Funktionen mit nur einem Parameter und Parameter namens `_`. Der
  Empfänger zählt wie ein Argument in der Klammer: `state.getLegalInputs(1)` erklärt die `1` nicht.
- **Warnung statt Hinweis:** Die CLI zeigt Hinweise nur mit `--hints`, ein Agent sähe die Regel nie. Der Ausweg ist mechanisch, die Meldung
  nennt ihn.
- **`equal`, `greaterInteger`, `greaterFloat`, `compareOrdinal`, `range`, `subtract`, `subtractFloat`, `divide`, `divideFloat` und `modulo`
  nehmen einen Rest-Parameter mit Tupeltyp** (`...values: [Any Any]`). Das heißt „hier zählen Positionen“. `Is` versteht dafür `values/1`.
  `x.equal()` ist damit ein Fehler, es heißt `x.equal([])`.
- **Verworfen: Namen immer.** Umbenennen eines Parameters ändert jeden Aufruf, `state = state` sagt nichts.
- **Verworfen: Namen, wo das Argument nicht wie sein Parameter heißt.** Die strengere Prüfung, sie fände auch vertauschte Variablen. 76 % der
  Aufrufe eigener Funktionen in yugioh bräuchten Namen statt 18 %, oft ohne Gewinn (`gameState = newGameState2`). In den 20 Aufrufen, in denen
  ein Argument wie ein anderer Parameter heißt, war das jedes Mal gewollt. Ließe sich später ergänzen, was heute verlangt wird, verlangt sie auch.
- **Verworfen: Namen, wo Argumente vom Typ her vertauschbar sind.** Symmetrische Funktionen bräuchten eine Ausnahme. Symmetrie aus dem Rumpf
  abzuleiten ist im Allgemeinen nicht entscheidbar, sie zu markieren wäre neue Syntax, die niemand prüft.
- **Verworfen: am primitiven Typ des Parameters festmachen.** Träfe 1135 statt 537 von 3177 Aufrufen, meist Textliterale, und `[]` fiele meist
  durch, weil der Parameter eine Liste ist. Ob ein Aufruf einen Namen braucht, sähe man ihm nicht an.
- **Verworfen: Aufrufe mit nur einem geschriebenen Argument oder Parameter namens `first` und `second` ausnehmen.** Das erste lässt gerade
  die unklaren Aufrufe mit Empfänger durch, das zweite ist eine versteckte Regel über Bezeichner.
- **Andere Sprachen:** Swift verlangt Namen, die Funktion schaltet sie je Parameter ab. Für Boolean-Literale warnen Kotlin (IDE), Scala
  (Compiler) und Deno (Linter).

## Streams nativ: Kreise löst `complete` auf (30.12.2026)

- **Angenommen** (umgesetzt, Abschnitt „Stream“ in `runtime.c`). Ein Stream und die von ihm abgeleiteten verweisen aufeinander, die
  Referenzzählung gibt solche Kreise nie frei. `complete` löst sie auf, ein beendeter Stream behält nur seinen letzten Wert. Ein Stream,
  den niemand beendet und an dem etwas hängt, lebt bis zum Ende des Programms.
- **Verworfen: eine Suche nach Kreisen zur Laufzeit.** Sie kostete bei jedem Freigeben etwas, auch in Programmen ohne Streams, und
  unterbräche das Spiel zu Zeiten, die niemand bestimmt. In JUL entstehen Kreise nur über Streams, und deren Ende steht schon im Programm.
- **Verworfen: schwache Verweise von der Quelle zum abgeleiteten Stream.** `subscribe` auf einem abgeleiteten Stream, den sonst niemand
  hält, bekäme dann keine Werte mehr, anders als in JS.
- **Nach dem Programm läuft eine Ereignisschleife,** bis kein Timer mehr offen ist, wie in Node.

## Zahlen in Daten: Exponent bis 10000 (30.12.2026)

- **Angenommen** (umgesetzt, `_createDecimal` in `runtime.ts`, `jul_read_json_number` in `runtime.c`). `parseJson` und der Import von JSON und
  YAML lesen Zahlen exakt. `1e999999999` sind elf Zeichen und eine Milliarde Ziffern, ein Text von außen konnte das Programm so beenden.
  Ein Exponent über 10000 oder unter -10000 ist deshalb ein `Error`. Float reicht nur bis 308, echte Daten liegen weit darunter.
  Ausgeschriebene Ziffern sind nicht begrenzt, sonst wäre `parseJson(toJson(x))` nicht immer `x`.
- **Fehlertexte von `parseJson` zählen Zeichen,** keine UTF-16-Einheiten. So sind sie für jedes Ziel gleich.

## Datendateien: ein geparster Wert für alle Ziele (30.12.2026)

- **Angenommen** (umgesetzt, `parser/yaml-parser.ts`, `emitter/js/js-text.ts`, `emitter/c/data-to-c.ts`). Der Parser liest JSON und YAML in
  denselben Wert (`ParsedFile.data`), daraus schreibt jedes Backend seinen Code. Den Syntaxbaum einer Datendatei liest nur der Checker.
  Vorher ging jedes Format einen eigenen Weg, und bei YAML passte der Wert nicht zum Typ: `null` und `[]` kamen in JS so an statt als
  Empty, große Zahlen gerundet, eine Dezimalzahl brach den Compiler ab.
- **YAML liest Zahlen wie JSON:** exakt, eine Dezimalzahl ist ein Bruch. Ein Schlüssel ist sein Text, `1.50` bleibt `1.50`.
- **Nativ stehen Daten fertig im Programm. Verworfen: sie beim Start mit Aufrufen aufbauen.** Bei einer Datei von 1,7 MB wäre `main` eine Funktion
  mit Zehntausenden Aufrufen. **Verworfen: das JSON zur Laufzeit lesen.** Der Wert steht beim Übersetzen fest.
- **Der Import einer `.jul`-Datei mit Definitionen ist nativ kein Wert,** `datei/name` meint die Definition selbst. Das Dictionary entsteht
  nur, wo das Programm es als Ganzes braucht. So darf die Datei auch Typen definieren, die es nativ nicht als Wert gibt.

## Verzweigungen nach dem vollen Typ in nativen Programmen (30.12.2026)

- **Angenommen** (umgesetzt, `emitter/c/ir-to-c.ts`). Unterscheidet kein einfacher Test die Zweige (`Or(Integer Float)`, `Decimal`, `Any`),
  prüft das Programm den Wert gegen den Typ im Kopf. Der Compiler schreibt dafür je Typ C-Code, für Listen, Tupel, Dictionaries und Records
  je eine Funktion. Ein Typ, der sich selbst enthält, ruft seine eigene wieder auf.
- **Verworfen: Typen als Werte zur Laufzeit, wie in JS.** Der Typ im Kopf steht fast immer beim Übersetzen fest, und nur für diese Stelle
  bräuchte jeder Typ ein Objekt. Was erst zur Laufzeit feststeht (ein Prädikat, eine Grenze aus einer Variable, ein Typparameter), meldet der
  Build.
- **Eine Funktion als Zweig wird gemeldet:** Ihr Typ nennt nicht, was sie wirklich prüft, der Wert dahinter darf mehr annehmen.

## Mutationstest für JUL-Projekte: `jul mutate` (30.12.2026)

- **Angenommen** (umgesetzt, `src/mutation/`, `cli/mutate.ts`). Der Befehl baut kleine Fehler in den Code eines Projekts ein und meldet
  die, die kein Test bemerkt. Coverage zeigt nur, dass Code gelaufen ist, nicht, dass ein `assert` sein Ergebnis prüft.
- **Probe an yugioh vorab:** Von 102 Mutanten überlebten 29, davon 7 echte Testlücken in den Spielregeln, 10 in der KI, 8 ohne Wirkung, 4
  unklar. Der wertvollste Fund war ein zu lockerer Test: 285 Szenarien, die einen Fehler erwarten, nahmen jeden Fehler an.
- **Eigener Befehl und Bericht, verworfen: Teil von `jul test`, Gate oder Zielquote.** Er ist zu langsam, und ein Teil der Mutanten ändert
  kein Verhalten. Das entscheidet nur ein Blick in den Code.
- **Mutationen:** ganze Zahl erhöhen, Builtin tauschen, `true`/`false` tauschen, Zweig entfernen. **Verworfen: Bedingung umdrehen**, zu grob,
  16 von 17 wurden bemerkt. **Verworfen: Grenze verschieben** (`a > b` zu `a + 1 > b`), in den Regeln waren 5 von 6 Überlebenden ohne
  Wirkung.
- **Geändert wird nur der Text im Speicher,** danach werden die Datei und ihre Importeure neu geprüft. Verworfen: eine Kopie des Projekts mit
  `jul check` und `jul test` je Mutant, das dauerte rund 11 s je Mutant.
- **Verworfen: alle Mutanten in einem Build mit Umschalter zur Laufzeit.** Der Emitter lässt Prüfungen weg, die der Typ ausschließt, ein
  Mutant kann den Typ aber ändern.
- **Je Mutant laufen nur die Tests, die seine Funktion erreichen,** ermittelt aus den Zählern der Coverage. Ein Test, der die Funktion ohne
  Mutation nicht erreicht, erreicht sie auch danach nicht, bis dahin läuft alles gleich. Für Code, der beim Laden läuft, laufen alle.
  Geprüft an yugioh: 106 Überlebende, die nur gegen ausgewählte Tests liefen, und 150 Mutanten in Code ohne Test liefen gegen alle 948
  Tests, keiner machte einen Test rot. Es ist eine Stichprobe aus rund 6400 Mutanten.
- **Kindprozesse mit Zeitlimit:** Ein Mutant kann endlos laufen, und Node gibt geladene Module nie frei (rund 15 MB je Mutant). Ein Prozess
  wird deshalb nach 50 Mutanten ersetzt. Als Standard läuft ein Prozess je 3 Kerne und je 4 GB Speicher: Auf 7 Prozessen brauchten 61 Mutanten
  47 s, auf 6 und 8 fast gleich viel, 11 brachten nichts mehr.
- **Laufzeit an yugioh:** 3,4 s je Mutant und Prozess, die Stichprobe von 100 dauert 67 s.
- **Ausgabe nur im Terminal.** Eine Anzeige im Editor kommt erst, wenn sie jemand vermisst.

## Property-Tests mit `testProperty` (30.12.2026)

- **Angenommen** (umgesetzt, `runtime/test-runtime.ts`, `checker/generatable-type.ts`). Ein Test prüft eine Regel für viele Werte, `jul test`
  erzeugt sie aus den Parametertypen des Callbacks. Der Typ beschreibt den Generator schon, andere Sprachen brauchen dafür eigene
  Generatoren daneben.
- **Verworfen: `property` als Name.** Funktionen sind Verben, und es ließe sich als Feld eines Dictionary lesen. **Verworfen: `test`
  schaltet selbst um**, wenn der Callback Parameter hat. Ein versehentlicher Parameter machte aus einem Beispieltest still einen
  Zufallstest.
- **Fester Seed, je Test eine eigene Folge** aus Seed, Datei und Name. Ein Lauf ist wiederholbar, und ein neuer Test davor oder
  `--name` ändert die Werte nicht. Der Preis: Ohne Codeänderung findet ein normaler Lauf nichts Neues, dafür gibt es `--seed random`.
- **Kleine Wertebereiche laufen vollständig.** Für einen reinen Callback ist das ein Beweis. Listen und Dictionarys zählen nie als
  vollständig: Ihre Höchstlänge ist eine Einstellung und steht nicht im Typ.
- **Verkleinern mit höchstens 1000 Versuchen, verworfen: Zeitlimit.** Damit hinge das gemeldete Gegenbeispiel vom Rechner ab. 4000
  Versuche brachten in yugioh kaum kleinere Beispiele. Ein Kandidat zählt nur, wenn er am selben `assert` oder an derselben Exception
  scheitert.
- **Ein nicht erzeugbarer Typ ist ein Fehler.** Ein Test, der nichts prüft, darf nicht grün sein.
- **Prädikate** bekommen Werte ihres Parametertyps, die sie dann filtern. Verworfen: Ein Prädikat allein ist ein Fehler. Der Checker
  vereinfacht `And(Integer isEven)` zu `isEven` und kann beides nicht unterscheiden.
- **Einstellungen als drittes Argument, verworfen: in der `jul-config.yaml`.** Die passenden Werte sind je Test verschieden.
- **Verworfen: eigene Generatoren als Argument.** Was kein Typ beschreibt, baut der Test aus einer Liste von Entscheidungen: Jede Zahl
  wählt per Modulo einen der gerade erlaubten Schritte. So lässt sich auch ein Spielverlauf verkleinern, ein Seed als Parameter nicht.
- **Der Checker prüft den Callback mit einer eigenen Regel.** „Funktion mit beliebigen Parametern“ lässt sich als Typ nicht ausdrücken,
  wegen der Kontravarianz müsste der Parametertyp leer sein.
- **Erprobt in yugioh:** Der dortige Fuzzer mit eigenen Seeds und eigenem Startskript besteht jetzt aus `testProperty`-Aufrufen. Zwei absichtlich
  eingebaute Fehler fand er mit 40 Spielen je Test. Lange Listen entscheiden: Mit bis zu 400 Einträgen fanden 200 Spiele den
  häufigeren Fehler 101-mal, mit kurzen (im Mittel 10) 4-mal.
- **Offen:** [jul-prove.md](backlog/jul-prove.md) und Kleineres in der `TODO`.

## Brüche in nativen Programmen, `rationalToFloat` rundet genau (29.12.2026)

- **Angenommen** (umgesetzt, `emitter/c/`, `runtime.c`). Ein Bruch ist ein Objekt mit Zähler und Nenner, immer gekürzt, wie in JS. `Rational` ist
  ein Wert mit Kennung. `add`, `subtract` und `multiply` rechnen zuerst mit Integern in 64 Bit, erst der langsame Weg für große Zahlen fragt nach
  Brüchen. Reine Integer-Rechnungen kostet das nichts.
- **`rationalToFloat` liefert den nächstgelegenen Float,** in beiden Zielen. JS rundete vorher Zähler, Nenner und Quotient einzeln: War einer der
  beiden größer als 2^53, lag das Ergebnis in etwa einem von drei Fällen um einen Schritt daneben. Verworfen: das nativ genauso nachbauen. Die
  core-lib verspricht den nächstgelegenen, und zwei sichere Integer brauchen weiter nur eine Division.

## Große Integer in nativen Programmen (29.12.2026)

- **Angenommen** (umgesetzt, `emitter/c/`, `runtime.c`). Integer ist auch nativ unbeschränkt. Bis 64 Bit liegt die Zahl direkt im Wert, darüber
  verweist er auf ein Objekt mit ihren Stellen zur Basis 2^32. Was in 64 Bit passt, liegt nie als Objekt, sonst müsste jeder Vergleich beide
  Formen kennen.
- **Der Typ entscheidet:** Nur wenn sein Bereich in 64 Bit passt, ist ein Integer ein `int64_t`. Sonst ist er ein Wert mit Kennung, derselbe
  wie bei `Any` und in Listen.
- **Kosten:** Reine Rekursion und Schleifen über unbeschränkte Integer brauchen unter Windows x64 etwa doppelt so lang wie mit `int64_t` und
  Abbruch bei Überlauf (`fibonacci(40)` 0,9 s statt 0,45 s, eine Summe über 200 Millionen Schritte 0,55 s statt 0,2 s).
- **Verworfen: ein Wort mit Kennungsbit** (63 Bit oder Zeiger), eine eigene Darstellung nur für Integer. Unter Windows wäre die Rekursion um gut
  40 % schneller, weil 16 Bytes dort über den Speicher übergeben werden. Mit der Aufrufregel von Linux, die sie in Registern übergibt, sind beide
  gleich schnell, nur eine reine Schleife ist mit dem Wort um ein Drittel schneller. Das wiegt eine weitere Darstellung samt Umwandlungen nicht auf.
  Gemessen in C von Hand unter x64, auf ARM noch nicht.
- **Verworfen: eine fertige Bibliothek** (GMP). Sie müsste für jedes Ziel mitgebaut werden. Multiplikation, Division und Umwandlung in Text
  brauchen hier quadratisch viele Schritte, das merkt man erst bei Zahlen mit Tausenden Stellen.

## Float und Error in nativen Programmen (29.12.2026)

- **Angenommen** (umgesetzt, `emitter/c/`, `runtime.c`). Ein Float ist ein `double`, ein Error ein Objekt mit seiner Meldung.
- **Derselbe Wert, dieselbe Kennung:** Steht ein Float in einem Wert mit Kennung (`Any`, Liste, Union), trägt eine ganze Zahl bis ±(2^53 − 1)
  die Kennung von Integer. `equal`, Literale und Verzweigungen brauchen dann keinen Sonderfall für `1` und `1f`
  ([integer-darstellung.md](integer-darstellung.md)). Verworfen: Float behält seine Kennung, dann müsste jeder Vergleich beide Fälle kennen.
- **Auf Überlauf geprüft wird nur, wenn der Typ Error zulässt.** Schließt der Bereich der Operanden ihn aus, bleibt die nackte Rechnung.
- **Jede Rechnung rundet einzeln** (`FP_CONTRACT OFF`). Sonst fasste C Multiplikation und Addition auf ARM zusammen, und das Ergebnis hinge vom
  Prozessor ab.
- **Als Text dieselben Ziffern wie in JS:** so wenige, wie den Float eindeutig machen. `compare-native` vergleicht das mit zufälligen Zahlen.

## Funktionen als Wert in nativen Programmen (29.12.2026)

- **Angenommen** (umgesetzt, `emitter/c/`, `runtime.c`). Ein Funktionswert ist ein Objekt mit Referenzzählung: ein Zeiger auf den Code und
  Kopien der Variablen von außen, die der Rumpf verwendet.
- **Kopieren genügt,** weil sich eine Variable nach dem Entstehen der Funktion nicht mehr ändert. Setzt eine Schleife sie neu, behält die Funktion
  den Wert ihrer Runde.
- **Keine Zyklen:** Eine Funktion enthält nur, was es vor ihr gab. Ruft sie sich selbst auf, verwendet sie den Wert, der gerade läuft. Erreicht
  sie ihre eigene Definition auf einem Umweg (`f = wrap(() => f())`), meldet der Build das (JUL3189).
- **Eine Aufrufregel für alle Funktionswerte:** Argumente als Array mit ihrer Anzahl, jeder Wert mit Kennung. Ein Callback darf weniger Parameter
  haben als sein Typ und engere Ergebnisse liefern, ohne dass jemand ihn umwandelt. Verworfen: je Signatur ein eigener C-Typ. Jede Zuweisung an
  einen weiteren Funktionstyp bräuchte dann eine Hülle, eine Liste von Funktionen je Element.
- **Bekannte Funktionen ruft das Programm weiter direkt auf,** mit den Darstellungen ihrer Typen. Den Funktionswert dazu gibt es nur, wenn
  jemand ihn verwendet.

## Speicher nativer Programme: Referenzzählung (29.12.2026)

- **Angenommen** (umgesetzt, `runtime.c`, `emitter/c/`). Texte, Listen und Dictionaries zählen ihre Verweise. Argumente sind geliehen, ein
  Ergebnis gehört dem Aufrufer.
- **Warum zählen:** Werte sind unveränderlich, Zyklen entstehen daher nicht. Es gibt keine Pausen, und der Speicher bleibt klein. Ein
  Garbage Collector bräuchte eine Übersicht aller Verweise auf dem Stapel, die C nicht liefert.
- **Freigeben ist Sache der Variable,** nicht des Übersetzers: `cleanup` (Clang und GCC) gibt sie am Ende ihres Blocks frei, auch bei `goto` und
  `return`. Verworfen: Freigaben an jedem Ausgang einzeln erzeugen. Jede vergessene wäre ein Leck, jede doppelte ein falscher Zugriff.
- **In Listen und Dictionaries liegt jeder Wert mit Kennung** (16 Bytes). `List(Integer)` ist damit schon eine `List(Or(Integer Text))`. Verworfen:
  Zahlen unverpackt in der Liste. Jeder solche Übergang wäre eine Kopie, in yugioh sind es 639 Stellen.
- **Records desselben Literals teilen sich ihre Form** (die Schlüssel). Ein Feld wird über den Schlüssel gesucht, meist genügt der Vergleich
  zweier Adressen.
- **Freigeben ohne Rekursion,** eine Million verschachtelter Listen liefe sonst über den Stapel.
- **Freilisten je Größe statt `malloc`:** 20 Millionen kurzlebige Records brauchen unter Windows 0,32 bis 0,46 s statt 0,77 s, Node 0,30 s.

## `exists` verlangt ein Prädikat mit Boolean (29.12.2026)

- **Angenommen** (umgesetzt). Bisher durfte es `Any` liefern, und JS entschied nach seiner Vorstellung von wahr: `§§` und `0` galten als false. `all`,
  `filter` und `findFirst` verlangten schon Boolean. Gefunden hat es der Vergleich nativer mit JS-Programmen.

## Native Programme über C und Zig (29.12.2026)

- **Angenommen** (erste Stufe umgesetzt, `emitter/c/`, `runtime.c`, JUL3189). Für native Plattformen erzeugt der Compiler C, `zig cc` übersetzt es.
- **Warum Zig:** Es baut unter Windows Programme für Linux und ARM, die Version der glibc steht im Ziel. Ein Programm läuft mit jeder neueren glibc,
  nicht mit einer älteren. Zig steht nur in `native-build.ts`, das C übersetzen auch GCC und Clang.
- **Zig wird nicht mitgeliefert,** entpackt sind es 398 MB. Wer nur JS baut, braucht es nicht.
- **Der Anwender installiert Zig selbst** (31.12.2026). Das Handbuch nennt die getestete Version, und scheitert das Übersetzen mit einer anderen, nennt die
  Meldung beide. Verworfen: Der Compiler lädt eine feste Version beim ersten Build. Dafür bräuchte er Download, Prüfsummen und
  einen Cache, und der Build hinge am Netz (offline, Proxy, CI). Von Zig nutzt er nur den C-Compiler mit gängigen Optionen, eine andere Version
  bricht ihn selten.
- **Der Typ bestimmt die Darstellung.** Ein `Integer` ist ein `int64_t`, eine Union ein Wert mit Kennung. Den Übergang macht `convert` aus der
  Zwischendarstellung. Verworfen: jeder Wert mit Kennung, dann kostet jede Rechnung ein Aus- und Einpacken.
- **Eine C-Datei für das ganze Projekt, nur mit erreichten Funktionen.** Was niemand aufruft, muss sich nicht übersetzen lassen.
- **Was noch nicht geht, ist ein Fehler an seiner Stelle** (JUL3189), alle auf einmal und ohne Folgefehler. Nie falsch weiterrechnen: Ein Überlauf
  über 64 Bit bricht das Programm nicht ab, die Zahl wird zu einem Objekt (siehe „Große Integer in nativen Programmen“).
- **Jeder Aufruf ist eine eigene C-Anweisung,** C legt die Reihenfolge von Argumenten nicht fest.
- **Fehler im Code halten den Build auf,** anders als in JS. Ein falscher Typ wäre ein falscher Speicherzugriff.
- **Betriebssystem und Prozessor stehen in der Config** (`linux/arm64`), ohne Vorgabe. Sonst hinge das Ergebnis vom Rechner ab, der baut.
- **Verworfen: LLVM-IR direkt.** Mehr Kontrolle, aber deutlich mehr Arbeit und eine eigene Anbindung an C-Bibliotheken.
- **Verworfen: JS-Bundle mit eingebetteter JS-Engine.** Kein Gewinn an Geschwindigkeit, auf schwachen Geräten vermutlich zu langsam.

## `native(Typ)` in Projekten: eine Datei je Ziel (29.12.2026)

- **Angenommen** (umgesetzt, JUL3188, JUL3208). `shuffle = native(Typ)` in `random.jul` nennt den Typ, die Implementierung steht als
  `random.ts` (Node und Browser), `random.node.ts`, `random.browser.ts` oder `random.c` daneben. So arbeitet auch die core-lib. Löst die
  Regel vom selben Tag ab, nach der `native` nur in der core-lib steht.
- **Begründung:** Die Signatur steht einmal, jede Fassung wird dagegen geprüft, und jede fehlende ist ein Fehler. Ein neues Ziel bekommt eine
  Datei, die `.jul`-Dateien bleiben unverändert. Kotlin Multiplatform (`expect`/`actual`) macht es genauso.
- **Eine Fassung ist eine gewöhnliche Abhängigkeit** mit den Zielen, für die sie gilt. Laden, Fehlermeldung, Neuprüfung im Editor und Bündeln laufen
  über dieselben Wege wie bei einem Import.
- **Die Reinheit wird eigens verglichen,** strenger als in der Zuweisbarkeit: Auf eine Signatur mit `:>` passt keine unreine Fassung.
- **Umgewandelt wird nach dem Typ des TS-Exports,** nicht nach der Signatur: Dort steht, ob die Funktion `bigint` oder `CanonicalInteger` nimmt.
- **`x.node.ts` und `x.browser.ts` werden nur für ihr Ziel aufgelöst,** auch als gewöhnliche Hilfsdatei. Sonst wäre `fs` in der Fassung für Node ein
  Fehler, sobald es ein Ziel `browser` gibt. Verworfen: das Ziel vom Importeur erben. Eine Datei hätte dann je nach Ladereihenfolge
  andere Fehler, und der Editor kennt beim Öffnen keinen Importeur.
- **`Is(...)` bleibt der core-lib vorbehalten,** die Zusicherung kann niemand prüfen.
- **`jul test` verlangt immer die Fassung für Node,** dort laufen die Tests.
- **Verworfen: Code als Text in `native`.** Ohne Typcheck, Editor und Source Map, gemeinsame Hilfsfunktionen und Importe hätten keinen Platz, und
  jedes neue Ziel änderte die `.jul`-Datei. Als zweites Argument für Einzeiler ließe er sich später ergänzen.
- **Verworfen: das Ziel als Wert, `import` in Zweigen.** Die Signaturen der Zweige können auseinanderlaufen, und der Checker müsste Importe
  anderer Ziele übergehen. Für Unterschiede im Verhalten ohne fremden Code offen, bis ein realer Fall ihn verlangt.
- **Verworfen: Betriebssystem und Prozessor im Dateinamen.** Solche Unterschiede liegen im C-Code, dort gibt es `#ifdef`.
- **Eigener C-Code ohne erzeugte Header-Datei** (umgesetzt, `emitter/c/`). Der Compiler schreibt die Deklarationen aus den Signaturen in sein C und
  bindet `random.c` per `#include` dahinter ein. Eine falsche Signatur ist dann ein Fehler des C-Compilers. Einen Header gibt es gar nicht, auch die
  Laufzeit ist Teil derselben Übersetzung. Eigene Übersetzungseinheiten hätten je eine Kopie ihres Zustands, etwa der freien Speicherplätze.
- **Was in C nicht geht, meldet erst, wer die Funktion verwendet** (beliebig viele Argumente, ein Stream in der Signatur). Dieselbe `.jul`-Datei
  kann für JS mehr anbieten.

## Code je Ziel: Plattformen, Zielordner, Einstieg (31.12.2026)

Anlass war Tic-Tac-Toe: eine Spiellogik, eine Oberfläche für den Browser und eine für native Programme. `native(Typ)` hilft nur, wo eine einzelne
Funktion je Ziel anders ist und ihre Fassung in TypeScript oder C steht, nicht bei ganzen Programmteilen in JUL.

**Plattformen**

- **Angenommen** (umgesetzt, `util.ts`, `config.ts`). Eine Plattform ist `browser`, `node` oder ein System mit Prozessor (`linux/arm64`). Ein Ziel nennt
  genau eine. Windows und Linux haben eigene Schnittstellen wie Browser und Node, und manche C-Bibliothek gibt es nur für einen Prozessor.
- **Oberkategorien nennen, wofür Code geht:** `js`, `native`, `linux`, `windows` und `all`. Sie stehen bei Bibliotheken und als Zielordner, nicht
  im Ziel. Aufgelöst werden sie beim Lesen der Config, dahinter gibt es nur Plattformen. `all` gilt auch für Plattformen, die später dazukommen.
- **Grenze:** „arm64 auf jedem System“ braucht je System einen Eintrag.
- **Verworfen: eigene Felder für System und Prozessor.** Eine Bibliothek nur für x64 bräuchte ein weiteres Feld, und „arm64 nur unter Linux“
  ließe sich nicht sagen. So lässt sich eine ungültige Kombination gar nicht hinschreiben.
- **Verworfen: die Oberkategorie in jeder Plattform** (`js/browser`, `native/linux/arm64`). Ein Vergleich von vorn ersparte die Tabelle der
  Oberkategorien, im Ziel sagt der Vorsatz aber nichts Neues. `browser` hieße außerdem anders als in `x.browser.ts`.
- **Verworfen: `-` als Trennzeichen** (`linux-arm64`). `/` zeigt die Ebenen und passt zu den Ordnern.

**Zielordner**

- **Angenommen** (umgesetzt, JUL3192). Ein Ordner direkt neben der `jul-config.yaml`, der wie eine Plattform oder Oberkategorie heißt, gilt nur dafür.
  Alles andere gilt für alle Ziele der Config. Bibliotheken haben dieselben Zielordner.
- **Eine Datei importiert nur, was es für alle ihre Ziele gibt,** wie bei Bibliotheken (JUL3191).
- **Der Ort entscheidet, nicht der Importeur,** wie bei `x.browser.ts`. Sonst hinge die Prüfung einer Datei davon ab, wer sie zuerst lädt, und der
  Editor kennt beim Öffnen keinen Importeur.
- **Unter `jul test` kommt `node` zu jeder Datei dazu,** auch in `browser` und `native`. So laufen Tests für die reinen Teile einer Oberfläche.
- **Ein Zielordner ohne passendes Ziel bleibt ohne Meldung.** Ein Import daraus ist ohnehin ein Fehler.
- **Der Language Server liest jede Config einmal** und erst nach einer Änderung neu. Gelesen bei jedem Import dauerte das Öffnen einer Datei in yugioh
  18 statt 13 ms, einmal gelesen 13,9 ms.
- **Verworfen: das Ziel im Dateinamen für JUL-Dateien** (`ui.native.jul`). Jede Hilfsdatei bräuchte die Endung.
- **Verworfen: Zielordner in der Config nennen.** Feste Namen sind dieselbe Regel wie `x.browser.ts`, und zwei native Ziele teilen sich `native/` von
  selbst. Ein zufällig so genannter Ordner fällt durch den Fehler am Import auf.
- **Verworfen: Ordner je Gerät** (`r36s`). Bildschirm und Eingabe kennt nur das Projekt, für den Compiler ist ein Raspberry Pi dasselbe Ziel. Dafür
  reicht ein eigener Einstieg.
- **Nicht statt der Zielordner: Importe in den Zweigen einer Verzweigung über das Ziel** (wie Zig). `native/game-view.jul` importiert selbst `window` und
  bliebe für den Browser ein Fehler, außer sie erbt ihr Ziel vom Importeur. Zusätzlich zu den Zielordnern ist es offen
  ([backlog/ziele-und-importe.md](backlog/ziele-und-importe.md)).

**Einstieg je Ziel**

- **Angenommen** (umgesetzt). Ein Ziel kann `entryFilePath` nennen, sonst gilt der gemeinsame Einstieg der Config. Liegt er im Ordner einer anderen
  Plattform, ist das ein Fehler in der Config. Verschiedene Programme bleiben verschiedene Configs, hier ist es dasselbe Programm je Ziel.
- **Geprüft werden alle Einstiege in einem Lauf,** gebaut wird jedes Ziel von seinem aus. Ein Fehler hält nur die Ziele auf, deren Einstieg die Datei
  erreicht. Sonst verhinderte ein Fehler in der Browser-Oberfläche den nativen Build.

## Fremder Code je Ziel (29.12.2026)

- **Angenommen** (umgesetzt, JUL3187). Native Plattformen stehen in der Config. `.jul` und Daten gehen auf jedem Ziel, `.ts` und `.js` nur
  auf denen, die JS ausführen. Gemeldet wird am Import in der `.jul`-Datei. Wer sie einbindet, braucht keine zweite Meldung.
- **Geprüft wird für jedes Ziel der Config,** nicht nur für das gebaute. Go, Rust und Zig zeigen den Preis der anderen Wahl: Code für die
  übrigen Ziele bricht unbemerkt.
- **Der Fehler hält den Build der JS-Ziele nicht auf,** für sie gilt er nicht.
- **Bundler und Resolver nehmen nur `JsPlatform`,** eine native Plattform kommt dort laut Typ nicht an.

## Typwechsel als eigener Durchgang über die Zwischendarstellung (29.12.2026)

- **Angenommen** (umgesetzt, `insert-conversions.ts`). Wo ein Wert an eine Stelle mit anderem Typ kommt, steht der Knoten `convert`: Argument,
  Rückgabe, Variable, Teil eines Literals, eingeengte Variable, Callback mit weniger Parametern. JS braucht das nicht, in C ist es das
  Ein- und Auspacken. Der Prüfer (`verify-ir.ts`) verlangt an jeder Stelle genau den Typ, den sie festlegt, ein vergessener Übergang
  fällt also auf, bevor es ein zweites Backend gibt.
- **Verworfen: schon beim Absenken umwandeln.** Jeder JS-Build zahlt dann für etwas, das er wegwirft: Emittieren von yugioh 178 statt 123 ms, im
  kalten Prozess rund 450 statt 200 ms. Als eigener Durchgang, den nur Prüfer und typgebundene Backends aufrufen, bleibt es bei 116 ms.
- **Verworfen: der Checker trägt jeden Übergang ins `CheckResult` ein.** Welchen Typ eine Stelle verlangt, steht schon in der
  Zwischendarstellung (`value-types.ts`), es fehlten nur die Typen der Variablen.
- **Gleich sind zwei Typen, wenn der Wert zur Laufzeit denselben trägt** (`getErasedType`): Verweise auf Parameter, offene Längen und Schlüssel,
  Parameternamen und Reinheit zählen nicht. Aliasnamen auch nicht.
- **`convert` steht nie in `convert`,** gewechselt wird immer vom Typ aus, mit dem der Wert entstanden ist. Sonst wird eine eingeengte Variable
  erst in den engen Typ umgewandelt und am nächsten Aufruf wieder zurück. Aus demselben Grund liest ein Zugriff aus dem Record, wie er
  ist, und wandelt nur das Feld um. Beides zusammen spart in yugioh 1592 von 11372 Übergängen.
- **Literale entstehen gleich im verlangten Typ,** umgewandelt werden ihre Teile und nicht die fertige Liste.
- **Ohne `convert`** bleiben Spread und Destructuring (dort wird ohnehin jedes Teil einzeln kopiert) und Builtins: Für sie gelten die Typen des
  Aufrufs, das Backend wählt die passende Fassung.
- **Gezählt in yugioh** (ohne Tests, statische Stellen): 9780 Übergänge, davon 4609 Konstanten, 3900 nur in eine Union hinein oder heraus,
  639 mit einem Container, der innen anders ist, 632 übrige.

## Zwischendarstellung zwischen Checker und Backend (29.12.2026)

- **Angenommen** (umgesetzt). Der geprüfte Syntaxbaum wird in einen eigenen Baum abgesenkt (`lowering/`), aus dem das Backend JS schreibt
  (`ir-to-js.ts`). Der Emitter, der direkt aus dem Syntaxbaum Strings zusammensetzte, ist gelöscht.
- **Begründung:** Endrekursion, Vorziehen, Kurzschluss, benannte Argumente und Listenschleifen braucht jedes Ziel, im alten Emitter waren sie mit
  JS-Text verwoben. Er entschied außerdem zweimal, ob ein Ausdruck Anweisungen braucht, und wo das nicht übereinstimmte, lief der Code
  in falscher Reihenfolge.
- **Form:** ein Baum aus Anweisungen und Ausdrücken. Ein Ausdruck enthält nie eine Anweisung, ausgewertet wird von links nach rechts, jeder
  Wert trägt den Typ des Checkers. Variablen sind Objekte, Namen vergibt das Backend.
- **Rechnungen und Vergleiche bleiben Aufrufe von Builtins.** Ob `add` ein Operator wird, entscheidet das Backend anhand der Operandentypen,
  JS fragt nach 53 Bit, C nach 64. In der Darstellung steht so nichts, was nur für ein Ziel gilt.
- **Vorziehen ohne Vorhersage:** Das Absenken eines Ausdrucks liefert Anweisungen und Wert. Hat ein späterer Operand Anweisungen, kommen die
  früheren in Variablen, wenn man die Reihenfolge sonst merken könnte.
- **Verworfen: jeder Operand ein Name oder eine Konstante (ANF).** JS bekäme für jeden Teilausdruck eine Variable oder müsste sie wieder
  einsetzen. Aus dem Baum lässt sich ANF für ein natives Backend mechanisch herstellen, umgekehrt nicht.
- **Verworfen: Sprunggraph mit SSA.** JS bräuchte Schleifen und Verzweigungen zurück, optimieren können V8 und der C-Compiler selbst.
- **Verworfen: nur ein JS-Syntaxbaum im Emitter.** Der kleinere Umbau, aber die Sprachlogik bliebe im JS-Backend. Seine Vorteile gibt es
  auch so: Klammern setzt das Backend nach Vorrang, Stellen für die Source Map trägt der Baum, Markerzeichen im Text sind weg. Ein roher
  JS-Baum für Optimierungen nach dem Emittieren fehlt weiter, bisher braucht ihn nichts.
- **Verworfen: Mischbetrieb mit Knoten, die fertiges JS enthalten.** Er trüge JS in die Schicht, die es loswerden soll. Der neue Weg entstand
  neben dem alten und wurde bis zum Umschalten je Anweisung mit ihm verglichen.
- **Gleich geblieben ist das JS** bis auf Namen von Hilfsvariablen und Klammern. Gewollt anders: Benannte Argumente werden auch zum Operator,
  Endrekursion wird auch mit Listenschleife im Rumpf oder mit Empfänger zur Schleife, und eine Verzweigung auf oberster Ebene, die Anweisungen
  braucht, wird eine Funktion statt einer je Zweig.
- **Messung** (alt gegen neu, abwechselnd): yugioh-Suche −0,8 % (95 %: −3,3 bis +2,4 %) bei gleichen Entscheidungen, `bench-runtime` im Mittel
  −1,0 %, Emittieren von yugioh 123 ms wie vorher.

## Zugriff auf `Any` ist ein Fehler (29.12.2026)

- **Angenommen** (umgesetzt, JUL5012). `a/name`, `a/1` und `(name) = a` sind Fehler, wenn über `a` nichts bekannt ist, auch bei einem
  Parameter ohne Typ. Der Ausweg ist eine Verzweigung, etwa auf `Dictionary(Any)`. Damit ist der letzte stille Umgang mit `Any` weg:
  Aufruf (JUL5011), Spread und Übergabe an einen genaueren Typ (JUL5010) waren schon Fehler.
- **Begründung:** Ein Tippfehler im Feldnamen oder ein Wert ohne Felder ergab still Empty. Eine Meldung kam erst, wenn das Ergebnis an
  eine Stelle mit Typ gelangte, und dann dort statt am Zugriff. `Any` heißt „irgendein Wert“, nicht „nicht prüfen“, so auch `unknown` in
  TypeScript und `any` in Go.
- **Bestand:** yugioh hatte bei 5315 Zugriffen keine solche Stelle, `jul-examples` eine (ein DOM-Element, jetzt liest es eine TS-Funktion).
- **JSON ist nicht betroffen:** `parseJson` liefert `Or(JsonValue Error)`, ein Zugriff darauf war schon ein Fehler (JUL5160).
- **Keine Folgemeldung:** Ein Import, den der Loader gemeldet hat, liefert `Invalid` statt `Any`, ebenso ein Name aus einem gescheiterten
  Destructuring. Eine übersprungene große Datei bleibt `Any`, sie ist kein Fehler.
- **Verworfen: nur ein Hinweis.** Die CLI zeigt Hinweise nur mit `--hints`, ein Agent sähe ihn nicht.
- **Verworfen: geschriebenes `Any` erlauben, nur entstandenes melden.** Beim Aufruf gibt es die Unterscheidung auch nicht.
- **Verworfen: ein eigener Zugriff für unsichere Werte** (`a?/name`). Eine zweite Schreibweise für das, was die Verzweigung schon kann.

## Ein verworfenes Ergebnis ist ein Fehler (29.12.2026)

- **Angenommen** (umgesetzt, JUL3004). Eine Anweisung hat den Typ `[]`. Hat sie einen anderen oder einen unbekannten Typ, ist das ein
  Fehler, der Ausweg ist `_ = …`. Das gilt im Rumpf für jede Anweisung außer der letzten und auf oberster Ebene für jede, außer der
  letzten einer Datei ohne Definition, denn die ist ihr Wert. JUL3003 (Funktion wird nie benutzt) geht darin auf.
- **Begründung:** Fehler sind in JUL Werte. Verschwindet einer still, ist das schlechter als eine Exception, die wenigstens abbricht.
  Die Regel gilt für jeden Typ, denn auch ein verworfenes `setField` ist ein Irrtum: Werte sind unveränderlich, die Zeile bewirkt nichts.
- **Callbacks:** `forEach`, `repeat` und `subscribe` verwerfen das Ergebnis ihres Callbacks und verlangen deshalb `[]` statt `Any`.
- **Bestand:** in yugioh 13 Anweisungen und 6 Callbacks. Eine davon war ein Bug: Die Anzahl der zu wählenden Monster ging verloren, im
  Dialog stand die Meldung eines `Error`. Die übrigen kamen fast alle von TS-Funktionen ohne `: void` und rekursiven Funktionen ohne
  Rückgabetyp, beide liefern `Any`.
- **Kosten:** Ein Ausdruck zum Ausprobieren mitten in einer Datei braucht `_ =`. Die Prüfzeit änderte sich nicht messbar.
- **Es zählt der berechnete Typ,** nicht der deklarierte: Faltet ein Aufruf zu `[]`, kommt keine Meldung, denn es geht nichts verloren.
- **Verworfen: nur melden, wenn der Typ `Error` enthält** (wie Rust bei `Result`). Das hätte den Bug in yugioh nicht gefunden und wäre
  eine Sonderregel für einen Typ.
- **Verworfen: Fehler automatisch weiterreichen** (Exceptions, geprüft wie in Swift). Neben `Error` als Wert wäre das ein zweiter Weg für
  dieselbe Sache.
- **Verworfen: Funktionen markieren,** deren Ergebnis zählt (`#[must_use]`) oder verworfen werden darf (`@discardableResult`). `_ =` steht
  dort, wo verworfen wird, eine Markierung an einer anderen Stelle.

## Ziel der Sprache, Korrektheit vor Freiheit (29.12.2026)

- **Angenommen.** JUL ist eine Universalsprache, deren Code man vertrauen kann, auch wenn ihn ein LLM geschrieben hat
  ([design-principles.md](design-principles.md), „Ziel“). JavaScript ist nur das erste Compile-Ziel.
- **Folge:** Ein verpasster Fehler gilt als teurer als eine Meldung zu viel, vorher war es umgekehrt. Das Prinzip „Freiheit“ ist
  aufgelöst: Was nicht entscheidbar ist, regelt „Korrektheit“, was nicht verboten wird, „Iterierbarkeit“.
- **Autonomie vor Tokeneffizienz:** Die Sprache soll alles melden, was ein Agent selbst beheben kann, bevor ein Mensch das Ergebnis
  benutzt. Eine Meldung mehr kostet Tokens, ein stiller Fehler das Vertrauen.
- **Verworfen: Tests oder Beweise verlangen.** Sie bleiben freiwillige Ausbaustufen, sonst leidet die schnelle Iteration.
- **Verworfen: bei gleichwertigen Optionen die vertrautere Schreibweise nehmen,** weil LLMs JUL kaum kennen und Ungewohntes
  Tokens kostet. Der Nachteil schwindet mit mehr JUL-Code im Training, die Schreibweise bliebe dauerhaft.

## Native: kein falscher Speicherzugriff (29.12.2026)

- **Angenommen,** noch nicht umgesetzt (das Ziel `native` gibt es noch nicht). Drei Regeln:
  - **Jeder Fehler hält den nativen Build auf.**
  - **Stapelüberlauf und Speichermangel enden wie `crash`:** Abbruch mit Meldung.
  - **Funktionen von außen (C) brauchen an der Grenze einen festen Typ,** `Any` ist dort ein Fehler.
- **Begründung:** In JS ergibt ein falscher Typ einen falschen Wert oder eine Exception. Nativ liest das Programm fremden Speicher und
  rechnet unbemerkt falsch weiter. Der Code verlässt sich auf die geprüften Typen, also müssen sie stimmen.
- **Abweichung von JS:** Dort wird auch fehlerhafter Code gebaut und läuft. Zum Ausprobieren von halbfertigem Code bleibt das JS-Ziel.
- **Rest:** Die Signatur einer C-Funktion wird geglaubt. Ist sie falsch, hilft keine der Regeln.

## Kein JS-Text in der core-lib (29.12.2026)

- **Angenommen** (umgesetzt). `native` nennt nur noch den Typ und bei `Error` und `Fraction` die Felder. Die Implementierung steht allein
  in `runtime.ts`, der Editor springt mit „Gehe zu Implementierung“ dorthin.
- **Begründung:** Der Text lief nie und musste von Hand synchron bleiben. Er war es nicht: 43 Zeilen rechneten noch mit `bigint`, obwohl
  kleine Integer längst `number` sind. Ein weiteres Ziel hätte eine dritte Fassung daneben gebraucht. Die core-lib ist damit halb so
  lang (944 statt 1887 Zeilen).
- **Was die Übereinstimmung prüft:** Tests vergleichen Namen und Parameternamen mit der Runtime und verlangen zu jedem Builtin eine
  Stelle, zu der der Editor springen kann.
- **Der Quelltext der Runtime** wird aus `src/runtime` gelesen und schreibgeschützt gezeigt, wie die core-lib selbst.
- **Verworfen: den Text aus `runtime.ts` erzeugen.** Er wäre aktuell, aber eine Kopie an einer Stelle, die für jedes Ziel gelten soll.

## Eine unbewiesene Stelle ist ein Fehler (29.12.2026)

- **Angenommen** (umgesetzt). JUL5010 (Typ nicht beweisbar) und JUL5011 (Aufruf eines `Any`-Werts) sind Fehler, für jedes Ziel.
  Die Option `warnUnknown` entfällt.
- **Begründung:** Zur Laufzeit wird an diesen Stellen nichts geprüft. In JS rechnet ein falscher Wert still weiter, nativ würde ein Text
  als Zahl gelesen. Der Ausweg kostet nur Schreibaufwand: eine Verzweigung, im unmöglichen Zweig `crash`.
- **Bestand:** yugioh hatte keine solche Stelle, `jul-examples` zwei. Damit der Ausweg überall geht, beweist der Checker jetzt auch
  `Concat` gegen `Concat`, wenn jeder Teil in den an seiner Stelle passt.
- **Gebaut wird weiter,** wie bei jedem anderen Fehler. Nur `jul check` und der Exit-Code ändern sich.
- **Weiter geglaubt** werden die Rückgabetypen importierter TypeScript-Funktionen.
- **Verworfen: nur für native ein Fehler.** Dasselbe Programm wäre je nach Ziel richtig oder falsch, und Pakete für JS wären nativ
  nicht brauchbar.
- **Verworfen: die Option behalten.** Abgeschaltet verschweigt sie Lücken, und eine Einstellung im eigenen Projekt sagt nichts über
  den Code eines Pakets.

## `crash` statt `assume` (29.12.2026)

- **Angenommen** (umgesetzt, `assume` gibt es nicht mehr). `crash(message)` bricht das Programm ab und kehrt nie zurück, sein Rückgabetyp ist der leere
  Typ. Steht es im unmöglichen Zweig einer Verzweigung, beweist der Checker den Typ des Ergebnisses selbst.
- **Begründung:** `assume` behauptet einen Typ, den ein normaler Build nicht prüft. In JS ergibt ein Irrtum einen falschen Wert, nativ
  falsche Speicherzugriffe. Mit `crash` ist kein Typ mehr unbewiesen, ein Irrtum endet mit einer Meldung. Rust (`panic!`) und Roc
  (`crash`) machen es genauso.
- **Nur für Programmierfehler.** Ein erwartbarer Fehler bleibt ein `Error`-Wert.
- **Kosten:** Geprüft wird in jedem Build, soweit der Typ den Fall offen lässt. Gegen Empty ist das ein Vergleich, gegen `Any` der ganze
  Wert. In der KI-Suche von yugioh (der `GameState` je Knoten) dauerte ein Durchgang damit 7,5 statt 1,8 s.
- **Werte über TypeScript:** Statt einen Wert durch TypeScript zu reichen und als `Any` zurückzubekommen, übergibt JUL eine Funktion ohne
  Parameter, die ihn aus ihrer Umgebung nimmt. So braucht es weder Prüfung noch Behauptung.
- **Verworfen: ganz ohne Abbruch.** Der unmögliche Fall wandert in den Rückgabetyp. In yugioh müssten 156 Aufrufer von `getGameCard`
  ihn behandeln, meist ohne sinnvolle Antwort.
- **Verworfen: `expect(value Type)`,** eine immer geprüfte Umwandlung. Sie verhält sich gleich, braucht aber eine Sonderregel im
  Compiler, und der unmögliche Fall steht nicht im Code.
- **Verworfen: `assume` nur nativ prüfen.** Dasselbe Programm bräche je nach Ziel ab oder rechnete still falsch weiter.
- **Verworfen: `assume` für heiße Stellen behalten und per Linter-Regel verbieten.** Eine kleine Prüfung (Index, Empty) ist ein Vergleich,
  eine große (`Any` gegen einen ganzen Record) ließ sich in yugioh durch eine andere Schnittstelle vermeiden. Eine Regel im eigenen
  Projekt schützt nicht vor einem falschen `assume` in einem Paket. Wieder aufgreifen, wenn eine Messung eine Stelle zeigt, an der
  weder eine andere Schnittstelle noch nativer Code hilft. Dann standardmäßig verboten und je Projekt freigegeben, auch für Pakete.
- **Verworfen: abhängige Typen,** die eine Id an ihre Liste binden. Der Beweis wäre nach jeder Änderung des Zustands neu zu führen.

## Schlüssel eines Dictionary: sortiert nach Codepoints (29.12.2026)

- **Angenommen.** `toList`, `findField`, `findKey`, `mapDictionary`, `toJson` und die Anzeige von Werten besuchen die Felder nach
  Schlüssel sortiert, in der Ordnung von `compareOrdinal`.
- **Anlass:** Bisher galt die Reihenfolge von JavaScript (ganzzahlige Schlüssel zuerst, dann wie eingefügt). `equal([b = 1 a = 2]
  [a = 2 b = 1])` ist `true`, `toList` lieferte trotzdem Verschiedenes.
- **Begründung:** Es ist die einzige Regel, bei der gleiche Werte gleiche Ergebnisse liefern. Nativ ist sie die billigste: Die Felder
  eines Records liegen fest im Layout, eine Reihenfolge zur Laufzeit gibt es nicht.
- **Kosten** in JS nur beim Durchlaufen, vor dem Umbau gemessen: `toList` mit 5 Feldern 0,03 auf 0,42 µs, mit 1000 147 auf 277 µs, auf
  den Kartendaten von yugioh (3678 Schlüssel) 0,66 auf 0,84 ms.
- **Verworfen: Einfügereihenfolge.** Gleiche Werte verhielten sich weiter verschieden, Schlüssel wie `§1§` müssten in JS kodiert werden,
  und `getField` kostete 24 statt 21 ns.
- **Ausnahme:** `log` gibt das JS-Objekt an die Konsole, die zeigt ihre eigene Reihenfolge.

## Text ist eine Folge von Codepoints (29.12.2026)

- **Angenommen.** Halbe Zeichen (einzelne UTF-16-Surrogate) gibt es in einem Text nicht. `splitText` mit leerem Separator und `.`
  in einem Regex nehmen ganze Codepoints, `compareOrdinal` ordnet nach ihnen, `parseJson` meldet ein halbes Zeichen als Error.
- **Begründung:** UTF-16 ist eine Eigenheit von JavaScript, in UTF-8 lassen sich halbe Zeichen nicht darstellen. Weil es weder Länge
  noch Index für Text gibt, war die Änderung klein.
- **Folge für Regex:** Jedes Pattern bekommt das Flag `u`. Unnötige Escapes wie `\-` außerhalb einer Zeichenklasse sind damit Fehler.
- **Offen:** Ein Text aus TypeScript kann ein halbes Zeichen enthalten, an der Grenze prüft das niemand (TODO).

## Grenze zwischen Integer und Float bei 2^53 − 1 (29.12.2026)

- **Angenommen** als Regel der Sprache, für jedes Target gleich. Begründung und Verhalten stehen in
  [integer-darstellung.md](integer-darstellung.md) unter „Integer und Float“.

## Verzweigung: Unentscheidbares gilt nicht als erschöpfend (29.12.2026)

- **Angenommen,** seit dem 02.01.2027 als Fehler statt als `Error` im Typ („Eine Verzweigung muss jeden Wert fangen“). Ein branching
  ohne Auffangzweig hat nur dann kein `Error` im Typ, wenn die Köpfe beweisbar jeden Wert fangen. Bisher zählte eine Stelle, die sich nicht entscheiden lässt, als abgedeckt (`List(Any)` mit dem Kopf
  `[List(Integer)]`, ein Kopf an einem Parameter wie `[GreaterInteger(a)]`).
- **Begründung:** Zur Laufzeit rutscht dort ein Wert durch und das Ergebnis ist `Error`, der Typ versprach das Gegenteil.
  `Error` im Typ ist im Zweifel ungenau, ohne ihn ist er falsch.
- **Folgen:** yugioh und `jul-examples` bekamen keine neue Meldung.

## Vorläufige Ergebnisse der Typalgebra vermerken die Bausteine selbst (29.12.2026)

- **Angenommen.** Caches, Annahmen und Notbremsen stehen in `checker/result-cache.ts`. Wer Vorläufiges liest, bekommt es
  nur über einen Baustein, der das vermerkt, und ein Cache merkt sich nur geschlossene Ergebnisse.
- **Anlass:** Vorher erhöhte jede Stelle einen globalen Zähler von Hand. Der Cache für angewendete Typfunktionen prüfte ihn
  nicht und behielt `Integer`, wo nach der Prüfung des Arguments `Never` richtig war.
- **Dazu eine Prüfung in der Suite:** Jedes gemerkte Ergebnis wird nach dem Test neu berechnet. Ohne den Vermerk für
  Annahmen, Notbremsen oder Aliase in Prüfung wird sie rot.

## Bruchliteral `1/3` (28.12.2026)

- **Angenommen.** Zwei ganze Zahlen mit `/` dazwischen sind ein Bruch, gekürzt wie `0.50`: `2/6` ist `1/3`, `4/2` der
  Integer 2. Das Vorzeichen steht vor dem Zähler, `1/0` ist ein Fehler.
- **Anlass:** Für 1/3 gab es kein Literal. Meldungen zeigten `divide(1 3)`, `log` das JS-Objekt und die Interpolation
  `[object Object]`.
- **Begründung:** Die Schreibweise war frei, ein Index auf eine Zahl ist immer ein Fehler. Ob `/` ein Bruch oder ein
  Zugriff ist, steht an der Stelle selbst: Links steht ein Zahlenliteral oder nicht.
- **Anzeige überall gleich** (`log`, Interpolation, Hover, Meldungen): `0.5`, wenn es eine Dezimaldarstellung gibt, sonst
  `1/3`. Beides ist ein Literal mit demselben Wert, geprüft über zufällige Brüche in `runtime.test.ts`. Mit Punkt ist es
  ein `Decimal`, mit `/` nicht. Browser-Konsolen zeigen weiter das Objekt, sie werten die Darstellung für Node nicht aus.
- **Kosten:** `/` hat zwei Bedeutungen, und `a/3` sieht nach einer Division aus. Der Checker meldet das bei einer Zahl
  und nennt `divide`, bei `Any` nicht. 0.5 hat zwei Schreibweisen, ein Verbot von `1/2` wäre die schlechtere Ausnahme.
- **Verworfen:**
  - `divide(1 3)` in `log` und Meldungen, `1/3` nur im Text: zwei Darstellungen für einen Wert.
  - `0.333…` oder gerundet: verschweigt, dass der Wert exakt ist. `0.(3)`: kaum bekannt, bei 1/97 96 Stellen lang.
  - `1/1024` ab einer Länge mit `/` statt als Dezimalzahl: Die Anzeige sagte nicht mehr, ob es ein `Decimal` ist.

## Typ-Ids wachsen ohne Obergrenze (28.12.2026)

- **Anlass:** Ab Id 2^26 merkten sich `Or` und `And` ihre Ergebnisse nicht mehr, im Language Server nach rund 2.200 Neuprüfungen
  einer großen Datei. Die Grenze stammte von einem Zahlenschlüssel aus zwei Ids, den es nicht mehr gibt.
- **Es gilt:** keine Grenze. Gemessen an yugioh (parse + check, Median):

  | erste Id | mit Grenze | ohne Grenze |
  |---|---|---|
  | 1 | 1813 ms | (nie erreicht) |
  | 2^26 | 2079 ms (ein Lauf) | 1870 ms |
  | 2^30 | | 1820 ms |
  | 2^31 | | 2077 ms |
  | 2^40 | | 2008 ms |

  Langsamer wird es erst jenseits des Smi-Bereichs, nach zehntausenden Neuprüfungen einer großen Datei. Die Ergebnisse bleiben gleich.
- **Verworfen: die Ids zu Beginn jeder Prüfung zurücksetzen.** Dateien, die nicht neu geprüft werden, behalten ihre Typen. Zwei
  verschiedene Typen hätten dann dieselbe Id, und die Caches verwechselten sie.

## Ein Bereich ganzer Zahlen hat im `And` eine Schreibweise (28.12.2026)

- **Anlass:** `Or(GreaterInteger(2) And(GreaterInteger(1) Not(2)))` behielt je nach Reihenfolge die eine oder die andere Seite.
- **Es gilt:** Ein `And`, das nur ganze Zahlen beschreibt, wird zu unterer Grenze, oberer Grenze und den Lücken im Inneren. Treffen
  sonst zwei Schreibweisen derselben Menge aufeinander, bleibt nach fester Rangfolge die einfachere.
- **Preis:** Eine Meldung nennt `LessInteger(4)`, auch wenn `And(Integer Not(GreaterInteger(3)))` dasteht. Eine geschriebene Grenze
  behält ihren Namen (`And(PositiveInteger LessInteger(4))`).
- **Verworfen: nur die Rangfolge.** Sie sieht zwei ganze Typen. Verteilt sich ein `And` über ein `Or`, stehen die Schreibweisen
  einzeln darin, und das Ergebnis hängt weiter an der Reihenfolge.
- **Verworfen: auch `Or` zusammenziehen** (`Or(0 PositiveInteger)` zu `GreaterInteger(-1)`). Die core-lib und Nutzer schreiben die
  Aufzählung, weil sie besser lesbar ist, und die Rangfolge genügt dort.
- **Verworfen: nur an der Grenze des sicheren Bereichs zusammenziehen** (`Or(LessInteger(-9007199254740991) And(LessInteger(-1) Float))`
  zu `LessInteger(-1)`). Die neue Schreibweise trifft auf andere, die sich überlappen, und das Ergebnis hing wieder an der
  Reihenfolge (25 bis 43 Funde je Property-Lauf). Stattdessen beweist die Zuweisbarkeit, dass ganze Zahlen auf ein `Or` passen, das
  ihren Float-Teil und den Rest in verschiedenen Choices abdeckt (`integerPartsFit`).

## Ein Branch-Kopf verlangt nur, was die Laufzeit prüft (28.12.2026)

- **Anlass:** `x ? [Stream(Text)] => …` nahm bei `x: Or(Stream(Text) Stream(Integer))` auch den `Stream(Integer)`. Die Laufzeit
  prüft nur, ob es ein Stream ist, der Checker verengte trotzdem auf `Stream(Text)`. Bei Funktionen dasselbe mit der Signatur.
- **Es gilt:** Ein Kopf ist ein Fehler (JUL5159), wenn ein Wert seine Laufzeitprüfung besteht, ohne zu ihm zu gehören. Maßgeblich ist,
  was nach den Zweigen davor noch ankommen kann. Erlaubt bleibt, was der Typ des Arguments garantiert: `[Stream(Text)]` bei
  `Or(Text Stream(Text))`, oder Records, die ein anderes Feld unterscheidet.
- **Verworfen: der Checker verengt nur auf das Prüfbare** (`[Stream(Text)]` gäbe `Stream(Or(Text Integer))`). Der Kopf sagte dann etwas
  anderes, als im Zweig gilt.
- **Verworfen: eine Warnung.** Der Zweig rechnet mit einem falschen Typ, das ist nie gewollt.
- **Verworfen: Werttyp und Signatur zur Laufzeit mitführen.** Kostet bei jedem Stream und jeder Funktion, und Funktionen aus
  JavaScript haben keine.

## `createStream` liefert Stream und Schreibfunktion (28.12.2026)

- **Anlass:** `Stream` ist kovariant, das Builtin `push` nahm aber jeden Stream. Ein `Stream(Integer)`, beschrieben als
  `Stream(Or(Integer Text))`, bekam so ohne Meldung einen Text. Auch in einen abgeleiteten Stream (`map$`, `take$`) ließ sich
  schreiben, er lief dann seiner Quelle davon.
- **Es gilt:** `createStream(ValueType initialValue)` ersetzt `create$` und liefert
  `[value$: Stream(X) push: (value: X) ~> []]`. Schreiben kann nur, wer `push` hat, das Builtin `push` gibt es nicht mehr.
  `Stream(X)` ist nur lesbar und bleibt kovariant. Dass sich die Schreibfunktion nur verengen lässt, folgt aus der
  Kontravarianz der Parameter, eine neue Typregel braucht es nicht.
- **Vorbild:** `createSignal` in SolidJS trennt ebenso Lesen und Schreiben, Kotlin und C# trennen es über zwei Typen.
- **Preis:** Lesestellen sind länger (`state/value$.getCurrentValue()`). Bei nur einer Quelle hilft Destructuring:
  `(value$ push) = createStream(Integer 0)`.
- **Laufzeit:** Eine Quelle anzulegen kostet 0,045 statt 0,037 µs, das Schreiben gleich viel (alt und neu abwechselnd gemessen).
- **Verworfen: `Stream` invariant.** Verbietet richtige Programme (`ticks$: FiniteStream(Integer) = interval$(100f 3)`) und
  bräuchte für die Stream-Funktionen der core-lib eine Ausnahme. In abgeleitete Streams ließe sich weiter schreiben.
- **Verworfen: ein eigener Typ zum Schreiben** (`Sink(X)`, kontravariant). Er zöge sich durch Typalgebra, Anzeige und Runtime und
  sagt als Parametertyp dasselbe wie `(value: X) ~> []`. Wer den Wert weitergibt, gibt das Schreibrecht immer mit.
- **Verworfen: ein Paar** (`(state$ pushState) = …`). Zwei Namen je Quelle, und beim Weitergeben zwei Argumente, die sich
  zwischen gleichartigen Quellen unbemerkt vertauschen lassen.
- **Verworfen: die Lücke lassen** wie TypeScript. Der Checker verlässt sich beim Weglassen von Prüfungen auf den Typ.
- **Name:** ohne `$`, weil das Ergebnis kein Stream ist. `createSource` schied aus, `source$` heißt in der core-lib der
  Eingangsstream.
- **Offen:** `complete` nimmt weiter jeden Stream, ein Leser kann also die Quelle eines anderen beenden (TODO).

## Ein Destructuring ist kein Ergebnis (28.12.2026)

- **Entschieden:** `(a b) = wert` als letzter Ausdruck eines Rumpfs ist ein Fehler (JUL3207), wie `_ = …`
  (JUL3206).
- **Begründung:** Ein Destructuring bindet Namen und hat keinen Wert, auf Dateiebene galt das schon
  (`julHasDefaultExport`). Der Checker gab ihm im Rumpf still `Any`, der Emitter erzeugte `return let a;`, also
  ungültiges JS. Bestand gab es deshalb nicht.
- **Verworfen:** Den ganzen rechten Wert zurückgeben, wie eine einfache Definition ihren Wert. Die gebundenen Namen
  wären dann immer ungenutzt, `wert` allein sagt dasselbe.

## Ein Rest-Parameter sammelt nur Positionen (28.12.2026)

- **Anlass:** Jeder Aufruf mit Namen scheiterte an einer Funktion mit Rest-Parameter, auch der eindeutige `f(a = 1)`
  gegen `(a: Integer ...args)`.
- **Es gilt** seit dem 30.12.2026, was unter „Die Argumentliste ist immer eine Liste“ steht: Der Rest bekommt auch neben
  Namen die übrigen Positionen, sein eigener Name ist im Aufruf nicht erlaubt.
- **Verworfen: der Rest wird bei Namen zum Dictionary** (`args = [b = 2]`). Er wäre je nach Aufruf eine Liste oder ein
  Dictionary, und jeder Rumpf müsste beides behandeln.
- **Verworfen: ein zweiter Rest für Namen** (`**kwargs` in Python, ähnlich in Ruby und Julia). Neue Syntax ohne
  Anwendungsfall, ein Parameter mit Dictionary-Typ leistet dasselbe. Ließe sich später ergänzen.
- **Leerer Rest:** Ohne übrige Argumente ist der Rest Empty. JS liefert ein leeres Array, der Emitter wandelt es am Anfang
  des Rumpfs um, außer der Typ schließt Empty aus.

## Ein `equal` nach Wert statt `equal` und `deepEqual` (28.12.2026)

- **Anlass:** `equal` war `===`, `deepEqual` verglich den Inhalt. `equal(0.5 0.5)` und `equal([1] [1])` waren `false`, der
  Zweigkopf `[0.5]` verglich dagegen den Wert. Die Identität war beobachtbar, obwohl Werte in JUL unveränderlich sind und
  „dasselbe Objekt“ deshalb keine sinnvolle Frage ist.
- **Es gilt:** `equal` vergleicht nach Wert, `deepEqual` und ein Vergleich nach Identität entfallen. Der Compiler darf
  gleiche Werte zusammenlegen. Wer „hat sich etwas geändert?“ wissen will, lässt es sich von der Funktion sagen, die
  geändert hat, wer „dasselbe Ding“ meint, vergleicht eine Id.
- **Andere Sprachen:** Mit unveränderlichen Werten ist der normale Vergleich der nach Wert (Haskell, Elm, Roc, Lean, F#,
  Clojure, auch Rust und Python). Nach Identität vergleichen Java, JavaScript und Scheme (`eqv?`), dort sind Objekte
  veränderlich. Am nächsten ist Lean mit `withPtrEq`: Der Vergleich der Adresse ist nur eine Abkürzung, die am Ergebnis
  nichts ändern darf.
- **Emitter:** `===`, wenn eine Seite laut Typ kein Objekt ist. Sonst steht vor dem Aufruf eine Vorprüfung
  (`a === b || typeof a === 'object' && equal(a, b)`), wenn beide Operanden Namen oder Feldzugriffe sind. Dass `===` und
  `equal` dann dasselbe liefern, prüft ein Property-Test in `runtime.test.ts`.
- **Messung (Suchzeit der KI in yugioh, `ab-search.js`):** Mit bloßem Aufruf 5,0 % langsamer (3,5 bis 6,5 %), fast allein
  durch einen Listenhelfer mit Parametern vom Typ `Any`: 36 Mio. Vergleiche zweier Ids. Den Aufruf in der Runtime klein
  zu machen, half nicht, V8 baut ihn in großen Funktionen trotzdem nicht ein. Mit der Vorprüfung bleiben 1,3 % (0,1 bis
  3,1 %) gegenüber `===`. Teuer ist sonst nur, einen ganzen Spielzustand zu vergleichen (9 %).
- **Funktionen, Streams und Blobs** sind nur sich selbst gleich, denn ihr Inhalt lässt sich nicht (sofort) vergleichen. Hier
  bleibt die Identität beobachtbar, das Constant Folding lässt solche Vergleiche deshalb aus. Ein Fehler im Checker wie in
  Haskell, F# oder Roc ließe sich später ergänzen, müsste aber auch Funktionen in Kollektionen erfassen.
- **Objekte fremder Klassen** (`Map`, `URL`, DOM-Elemente, Klassen aus TypeScript) sind ebenfalls nur sich selbst gleich
  (29.12.2026). Vorher zählten ihre sichtbaren Felder: Zwei verschiedene `Map` haben keine und waren gleich, ein Stream
  meldete die zweite deshalb nicht. Ob eine Klasse Zustand hat, den die Felder nicht zeigen, ist von außen nicht zu
  erkennen, und ein falsches „gleich“ verschluckt eine Änderung, ein falsches „ungleich“ löst höchstens eine unnötige aus.
  - Verworfen: `Map` und `Set` nach Inhalt vergleichen (hilft anderen Klassen nicht, und sie sind veränderlich), die
    Klassen einzeln aufzählen (nie vollständig), nur Objekte ganz ohne sichtbare Felder so behandeln (eine Klasse mit
    teils privaten Feldern bliebe falsch).
- **Verworfen: nur Brüche nach Wert** (wie `eqv?` in Scheme). Behebt `0.5`, die Falle `equal([1] [1])` bleibt.
- **Verworfen: `equalsByReference` und `equalsByValue`,** auch ein zusätzliches `equalReference`. Der häufigste Vergleich
  bekäme den längsten Namen, und die Identität bliebe beobachtbar.
- **Verworfen: Warnung bei teuren Vergleichen.** Der Checker sieht nur Typen. Ob ein Vergleich teuer ist, hängt davon ab,
  ob es dasselbe Objekt ist und wie früh der erste Unterschied kommt. Das zeigt der Zähler: mit `JUL_COUNT_COMPARISONS=1`
  bauen, dann `scripts/bench/count-comparisons.mjs`.

## Ein Schnitt mit Platzhaltern wird nicht über seine Schranken zu Never (28.12.2026)

- **Anlass:** `npm run properties` fand `List(And(x y))` mit `x: Text` und `y: Or([] List(Text))`. Der Schnitt hat für
  keinen Aufrufer einen Wert, die Liste davon also auch nicht, und trotzdem hieß es, sie passe nicht zu `Text`.
- **Was gilt:** Der Schnitt bleibt stehen, wie er geschrieben ist. Erst wenn eine offene Kollektion nicht passt, prüft die
  Zuweisbarkeit über die Schranken, ob sie überhaupt einen Wert hat (`isOpenCollectionWithoutValue`).
- **Verworfen: den Schnitt schon beim Bauen zu Never machen,** wenn sich die Schranken nicht überlappen. Die Schranke
  einer Länge ist `PositiveInteger`, auch wenn die Liste leer sein kann. Der Vergleich mit 0 galt dadurch als unmöglich
  (falsches JUL5152). Außerdem antwortete die Typalgebra öfter „unbekannt“ (116 statt höchstens 88 Fälle im Test für
  `[A ...t]`), und Schranken wurden 13 bis 23 % öfter gelesen.

## Soundness-Test: erzeugte Programme, Gate und Skript

- **27.12.2026, angenommen** (`src/soundness.test.ts`, `npm run soundness`, `scripts/soundness/soundness*.ts`).
- **Idee:** Ein Programm ohne Fehlermeldung ausführen und das Ergebnis gegen den geprüften Typ halten. Der Emitter
  lässt Prüfungen weg, die der Typ ausschließt, ein falscher Typ rechnet also still falsch weiter.
- **Es gilt:** Programme entstehen nach Typen gesteuert, die Werte kommen als Argumente von außen, sonst rechnet das
  Constant Folding sie weg. Verglichen wird mit dem Rückgabetyp, in den die Typen genau dieser Argumente eingesetzt
  sind: Nur so fallen Fehler in bedingten und offenen Typen auf. Die Prüfung liest den Typ des Checkers selbst statt
  über sein Laufzeitobjekt, weil Längen und offene Rechnungen keines haben, und antwortet dreiwertig. Eine unbewiesene
  Stelle (JUL5010) ist ein Fehler.
- **Gate und Skript:** In der Suite laufen 150 Programme mit festem Seed (0,4 s), sie sichern den Stand. Neue Fehler findet nur
  die Suche mit vielen Programmen und neuen Seeds, deshalb gibt es sie als Skript wie den Fuzzer.
- **Verworfen:** nur vorhandene Beispiele ausführen (findet Kombinationen, an die schon jemand gedacht hat) und nur
  die Argumente erzeugen (die meisten Funde brauchten zwei verschachtelte Aufrufe).
- **Was daraus folgte:**
  - `slice` zählt nicht mehr vom Ende. Start und Ende klemmen am Rand der Liste, wie es der Typ schon sagte.
  - Ein Spread, der nicht zur Kollektion passt, ist ein Fehler (JUL5005) statt eines stillen `Any`.
  - Tupel verschiedener Länge haben keinen gemeinsamen Wert und passen nie zueinander.
  - `KeyOf` eines Typs, dessen Werte verschiedene Schlüssel haben (Union, Feld mit `?`, Empty), bleibt als
    Knoten stehen. Als Quelle zählen seine möglichen Schlüssel, als Ziel die sicheren. Eine einzige Union für beide
    Richtungen war immer in einer davon falsch.
  - `equal` faltet nicht, wenn das Ergebnis daran hängt, ob zwei Funktionen dasselbe Objekt sind: Das sagen die
    Typen nicht.

## setElement verlangt einen Index in der Liste

- **27.12.2026, angenommen** (`setElement` in `core-lib.jul`, `withElementAtFromTypes` und `fitsLengthLimit` in
  `type-algebra.ts`).
- **Anlass:** `setElement` verlängerte die Liste, wenn der Index hinter dem Ende lag, und füllte die Lücke mit
  Empty. Kannte der Checker den Index nicht, stand das nicht im Typ: `[1 2].setElement(i §x§)` galt als Paar,
  `List(Integer)` blieb `List(Integer)`.
- **Es gilt:** `index` hat den Typ `And(PositiveInteger Not(GreaterInteger(length(values))))`, die Länge bleibt
  gleich. Angehängt wird mit `[...values x]`. Ein sicher falscher Index ist ein Fehler am Argument, ein
  unbewiesener ebenso (JUL5010). `values` ist `List(Any)`: Auf einer leeren Liste gibt es keinen gültigen
  Index, der Fehler zeigt so auf die Liste. Die Laufzeit prüft nichts, wie bei `modulo`.
- **Warum nicht wie `getElement`:** Beim Lesen heißt Empty „hier steht nichts“. Beim Schreiben gibt es kein
  Ergebnis, das für einen falschen Index richtig wäre.
- **Verworfen:**
  - Empty im Elementtyp (`List(Or([] X))`, verlängern wie bisher): Jedes spätere Lesen müsste mit Lücken
    rechnen. In yugioh 49 Fehler, obwohl alle 98.907 Aufrufe der Tests innerhalb der Liste liegen.
  - Empty als Ergebnis: nicht unterscheidbar von einer leeren Liste, ihr Inhalt ginge still verloren.
  - Error als Ergebnis: meldet den Fehler erst, wo das Ergebnis verwendet wird.
  - Außerhalb nichts ändern (wie Elm und Roc): Ein falscher Index bliebe still.
  - Grenze `length + 1`: ließe keine Lücken zu, aber ein Index um eins daneben bliebe unbemerkt, und die
    Länge stünde nicht mehr fest (`[A B].setElement(i x)` wäre ein Paar oder ein Tripel).
- **Kosten in yugioh:** eine Verzweigung mit `crash` in `setGameCard`, das 49 Stellen ersetzt. Eine Id ist als Index nur durch
  eine Invariante des Spiels gültig, das kann der Checker nicht beweisen.

## Gespeicherte Sichten aufgelöst, die Sicht bleibt in der Typalgebra

- **27.12.2026, angenommen** (umgesetzt, `checker/type-algebra.ts`, `checker/checker.ts`,
  `checker/branch-dispatch.ts`, Vervollständigung im Language Server). Fortsetzung von
  „Schranken-Sicht vom Typ getrennt“.
- **Anlass:** Für manche Ausdrücke stand im `CheckResult` die obere Schranke eines Parameters statt des
  rohen Typs. Als Quelle ist das nur ungenau, über `TypeOf(v)` wird der gespeicherte Typ aber zum Ziel
  und nimmt zu viel an: `d ? [[a: Integer]] => v = d/a` und danach `q: TypeOf(v) = 5` ging durch, ebenso
  `e = [...d b = 1]` mit `q: TypeOf(e) = [a = 5 b = 1]`. Eine Sicht direkt zu speichern verhinderte die
  Marke schon, die Lecks entstanden über Ableitungen (Feld, Element, Alias oder Nachschlagen auf einer
  Sicht), die die Marke verlieren.
- **Was gilt:**
  1. Die Typalgebra gibt nach außen nur rohe Typen und Antworten. Wer die Gestalt eines offenen Typs
     braucht, bekommt sie beschrieben: oben die Form der Schranke, darunter Zugriffe auf genau diesen
     Wert (`describeCollectionByAccesses`, `describeRecordByAccesses`). So ein Typ ist roh und darf
     gespeichert werden. Wer eine Antwort braucht (ist eine Funktion, ein Literal, passt in Boolean),
     fragt mit dem rohen Typ (Region „Antworten über einen rohen Typ“), die Anzeige über
     `upperBoundToString`. `upperBoundOf` ist nicht mehr exportiert.
  2. Ein Feld oder eine Position hat eine Form: `TypeOf(d)/a` ist `TypeOf(access(d a))`, als Typ gelesen
     derselbe Typ wie `d/a`. Eigenschaften des Typs (`ElementType`, `ValueType`, …, `typePropertyNames`)
     bleiben Zugriffe auf den Typwert.
  3. Nach einer Verengung, beim Destructuring und beim Index- und Namenszugriff wird der Zugriff auf den
     rohen Typ gespeichert. Ob es den Schlüssel gibt, prüft weiter der Nachschlagetyp, entlang des
     ganzen Pfads.
  4. Eine offene Quelle (Aneinanderreihung, Spread, erwarteter Typ eines Literals, Branch-Abdeckung) wird
     roh übergeben. Bewiesen „für keinen Aufrufer“ ist, wenn sich die Schranken nicht überlappen und die
     Quelle einen Wert hat. Unerreichbar heißt für die Abdeckung „für keinen Aufrufer“.
  5. Die Marke `UpperBoundView` bleibt. Sichten verlassen die Typalgebra noch an drei Stellen, nur zum
     Lesen: die Zweige der Schranke für die Laufzeittests des Branchings und die Feldsymbole
     (`getUpperBoundChoices`), die Schranke ohne Alias im Language Server (`getResolvedUpperBound`) und
     `getLookupType` für die Prüfung, ob ein Schlüssel nachweislich fehlt. Die Marke hält sie dort vom
     Speichern ab. Der ursprüngliche Plan, sie mit dem Export von `upperBoundOf` überflüssig zu machen,
     ging nicht auf: Die Zweige einer Schranke sind keine Ableitung, die sich roh beschreiben lässt.
- **Verworfen:**
  - Beim Feldzugriff auf einen Typwert die Schranke lesen und nur bei einem Record vereinheitlichen.
    `upperBoundOf` ohne den Kontext der laufenden Traversierung wirft bei einem gebundenen Parameter
    (Callback in der Signatur von `combine$`), am Aufruf fehlt der Kontext des geöffneten Callbacks.
  - Jede Stelle der Branch-Abdeckung nach den Zweigen ihrer Schranke zerlegen
    (`Or(And(x []) And(x Integer))`). Richtig, aber in yugioh `assignabilityChecks` +21 %,
    `upperBoundOf` +75 %, Laufzeit +11 %.
  - Beim Spread einer Union von Records nur die Zugriffe speichern. Jeder Zugriff wäre die Union aller
    Zweige, die Zweige wären nicht mehr zu unterscheiden. Ein Zweig behält für Felder, die nicht in allen
    Zweigen gleich sind, zusätzlich seinen Feldtyp (`And(TypeOf(s)/a Integer)`).
- **Nebenbei behoben:**
  - Für eine Position eines Typwerts fehlte der Zugriff: `TypeOf(p)/1` wurde still `invalid` und ließ
    jeden Wert zu.
  - Ein Feld oder eine Position von `Never` ist `Never`, nicht `Any`. Nach einem frühen Rücksprung wurde
    so ein ganzer Parameter `Any` (in yugioh 50 Warnungen, 2 Fehler).
  - Ein Platzhalter als Quelle gegen eine offene Union wurde nur über seine Schranke verglichen,
    `(x: Text) :> Or(TypeOf(x) Integer) => x` meldete einen Fehler.
  - `name([name = §Bob§])` hat den Typ `§Bob§`.
- **Messung** (yugioh, gepaart je dreimal, vor und nach dem Umbau der Aufrufer von `upperBoundOf`):
  29,5 / 32,5 / 31,3 s gegen 31,7 / 30,2 / 29,1 s, im Rauschen. `upperBoundOf` 5,15 → 1,84 Mio. (−64 %),
  `assignabilityChecks` 5,344 → 5,394 Mio. (+0,9 %). Die Zugriffe beim Record-Spread kosten im
  Stressmuster `stateMachine` mehr `assignabilityChecks` (651 → 1502), sie laufen einzeln gegen jeden
  Zweig der Union.

## Wert- und Typ-Platzhalter, Identität am Wert

- **27.12.2026, angenommen** (umgesetzt, `isTypePlaceholder`, `canTakeValueTerm`,
  `getCalledFunctionTypeOfOpen` in `checker/type-algebra.ts`, `withExpressionValueTerm` und
  `withArgumentReturnType` in `checker/checker.ts`).
- **Anlass:** Der Aufruf eines Parameters lieferte nur den Rückgabetyp der Schranke, die Verbindung zum
  übergebenen Argument ging verloren (JUL5010 in `jul-examples/ui/dynamic-form` und
  `core-lib/aggregate`, ein Falschfehler JUL5050 mit `read: (input: Any) :> Integer`).
- **Entscheidungen:**
  1. Ob ein Platzhalter einen Wert oder einen Typ bezeichnet, entscheidet sein Pfad. Ein Parameter und
     ein Feld-, Index- oder Bereichszugriff darauf bezeichnen einen Wert, ein Pfad über eine
     Eigenschaft des Typs (`ReturnType`, `ElementType`, `typePropertyNames`) einen Typ mit vielen
     Werten. Nur ein Wert hat eine Identität (Länge, Schlüssel). Vorbild sind die stabilen Pfade von
     Scala.
  2. Ein Platzhalter kann seine ganze Schranke sein: Ein Aufrufer kann ein Argument übergeben, das sie
     ausschöpft. Passt eine offene Quelle mit den Schranken nachweislich nicht in ein festes Ziel und
     hat sie dann einen Wert, ist das ein Fehler (die Standardregel für beschränkte Typvariablen,
     System F<:).
  3. Die Identität entsteht am Wert, einmal je Ausdruck: eine Bindung über ihren Pfad, ein
     Aufrufergebnis je Aufrufausdruck, ein Wert vom Typ eines Typ-Platzhalters über
     `And(Schranke mit Term, Platzhalter)`.
  4. Der Aufruf eines Parameters oder eines Felds davon liefert
     `And(Rückgabe der Schranke TypeOf(f)/ReturnType)`, unnormalisiert. Den Funktionstyp liest die
     Typalgebra für Parameter und Felder roh.
- **Verworfen:**
  - Die Einteilung allein, ohne Identität am Ausdruck: Sie behob einen falschen Längenbeweis zwischen
    zwei Ergebnissen von `findFirst`, nahm aber auch derselben Bindung ihre Länge und Schlüssel und
    meldete `a.mapDictionary((value key) => key)` als JUL5050.
  - Ein frischer Term je Auswertung von `KeyOf` für Werte: Erwarteter und erschlossener Schlüssel
    im selben Aufruf passen nicht zusammen. Das war schon vorher ein Falschfehler bei
    `make().mapDictionary(…)` über einen Funktionsparameter. Der frische Term bleibt nur für Typen
    ohne Wert (eine Annotation `KeyOf(Dictionary(Integer))`).
  - Den Schnitt der Aufrufregel zu normalisieren: Er kürzt sich auf den Platzhalter, dessen Schranke
    die Rückgabe der Schranke ist, und dem Wert fehlt dann der Teil, an dem sein Term hängt.
- **Nebenbei behoben:** Ein Aufruf über ein Feld nahm den angenäherten Funktionstyp, an einer
  Parameterposition `TypeOf(x)` stand dann `Never`. `o/f(x)` mit `o: [f: (a: TypeOf(x)) :> Any]` war
  ein Falschfehler. Der Checker ruft `upperBoundOf` nicht mehr auf.
- **Messung** (yugioh, gepaart je dreimal gegen den Stand davor `21705c73`): `upperBoundOf` +1,6 %,
  `assignabilityChecks` +0,75 %. parse+check 28,2/26,2/26,5 s gegen 27,3/26,9/27,2 s, geteilt
  1716/1651/1624 ms gegen 1738/1680/1683 ms, also etwa 1 bis 2 %. Language Server gepaart:
  didChange, tippen, hover, completion gleich, „dauertippen -> diagnostics“ 557/510 ms gegen
  600/565/570 ms (n = 3 je Lauf, streut in der Historie zwischen 330 und 570 ms).

## Typ-Pfade statt Typparametern

- **27.12.2026, Typparameter verworfen.**
- **Idee:** Typparameter wie in TypeScript (`<R>(read: (input: Any) :> R) :> Stream(R)`) statt Pfaden wie
  `TypeOf(read)/ReturnType`. Die Signatur liest sich leichter, und ob ein Platzhalter für einen Typ oder
  für einen Wert steht, wäre Syntax statt einer Regel im Checker.
- **Warum nicht:** Typparameter ersetzen nur die Typ-Hälfte. Längen-Terme, `KeyOf` und Feldpfade sind
  Aussagen über einen bestimmten Wert und brauchen dessen Identität, also einen Pfad. Mit Typparametern
  hätten zwei Ergebnisse vom Typ `R` dieselben Schlüssel, was bei einer offenen Schranke wie
  `Dictionary(Integer)` falsch ist. JUL hätte dann zwei Mechanismen nebeneinander. Dazu kämen eine
  Inferenz am Aufruf (Unifikation, Varianz, Verbreiterung von `7` zu `Integer`) und ein zweiter
  Namensraum nur für Typen, gegen den Grundsatz, dass Werte und Typen im selben Namensraum leben. Pfade
  brauchen keine Inferenz, der Typ des Arguments wird eingesetzt. Ein ausdrückliches Typargument
  braucht ebenfalls keine eigene Syntax: Typen sind Werte, es ist ein gewöhnlicher Parameter vom Typ
  `Type` (wie bei den Typfunktionen der core-lib, `(ElementType: Type) -> Type`). Das Einzige, was
  Typparameter darüber hinaus böten, ist das Weglassen am Aufruf, und das leisten die Pfade.
- **Statt dessen:** Pfade für beides. Ein Pfad über Felder eines Parameters steht für einen Wert, ein
  Pfad über Typ-Eigenschaften (`ReturnType`, `ElementType`, `ValueType`) für einen Typ ohne
  Wert-Identität (siehe „Wert- und Typ-Platzhalter, Identität am Wert“). Ist die Schreibweise zu sperrig, bekommt sie
  eine kürzere Form, kein zweites Konzept.

## Integer und Float überlappen

- **27.12.2026, angenommen** (umgesetzt, `getIntegerRange` in `type-algebra.ts`, `_isInteger` in `runtime.ts`).
- **Anlass:** Der Checker hielt die Typen für disjunkt, ließ `1` aber an `Float` zu. `1` passte damit zu `Float` und zu
  `Not(Float)`, und ein `[Integer]`-Zweig über einem `Float` galt als unerreichbar, obwohl die Laufzeit ihn nimmt.
- **Regel:** Die Typen beschreiben die Mengen der Laufzeit. Gemeinsam sind ihnen die ganzen Zahlen bis ±(2^53 − 1),
  darüber ist ein Integer ein `bigint` und eine `number` nur Float. Deshalb passt auch `4f` an `Integer`, der Typ `Float`
  nicht.
- **`_isInteger` nahm auch ganzzahlige `number` über 2^53 an.** Ein so großer Float kam in den Integer-Zweig und verletzte
  dort die Zusage, dass große Integer `bigint` sind.
- **Verworfen: die Typen disjunkt lassen und `1` nicht an `Float` zuweisen.** Der Checker behauptete dann weiter eine
  Trennung, die es zur Laufzeit nicht gibt.
- **Messung:** yugioh parse+check geteilt 1633 auf 1622 ms, Zähler unverändert.

## Float ist immer endlich

- **27.12.2026, angenommen** (umgesetzt, `getFloatSet` und `floatResultFromTypes` in `type-algebra.ts`, `_checkFloat` in
  `runtime.ts`, `FloatResult` in der core-lib).
- **Anlass:** Die Typregeln setzten voraus, dass `NaN` und `±Infinity` nicht zu `Float` gehören, die Laufzeit hielt es
  nicht ein: `divideFloat`, `rationalToFloat`, `parseFloat` und sehr lange Literale konnten beides liefern.
- **Was gilt:** Geprüft wird nur, wo ein nicht endlicher Wert entstehen kann. Ob eine Rechnung überlaufen kann,
  entscheidet der Bereich der Operanden: Nur dann steht `Error` im Rückgabetyp, und nur dann prüft die Laufzeit. `Float`
  ist selbst ein Bereich (±`Number.MAX_VALUE`), deshalb bleibt auch `divideFloat(x 2f)` ein `Float`.
- **Bereichsrechnung:** Gerechnet wird mit den Enden in normaler Float-Arithmetik, die Rundung ist monoton. Floats sind
  diskret, alle Enden sind deshalb inklusive (`GreaterFloat(0f)` beginnt bei 5e-324). Dass ein Typ
  ohne `Error` nie überläuft, prüfen Property-Tests in `type-algebra.test.ts`, darauf verlässt sich der Emitter.
- **Ein Typknoten für alle Rechnungen** (`floatResult` mit der Operation) statt je einem wie bei `Add` und `Subtract`:
  Sie unterscheiden sich nur in der Rechnung mit den Enden.
- **TS-Grenze:** Vertrag statt Prüfung, wie beim leeren Array. `number` heißt endlich, eine TS-Funktion, die `NaN` liefern
  kann, annotiert `number | undefined`.
- **Verworfen:**
  - `NaN` und `±Infinity` gehören zu `Float`, wie in den meisten Sprachen: ohne Kosten, aber mit `NaN` ist die Verengung
    über `greaterFloat` falsch, und `floatToInteger` müsste scheitern können.
  - Auf ±`Number.MAX_VALUE` begrenzen: Der Rückgabetyp bliebe überall `Float`, das Ergebnis wäre still falsch.
  - Nur zur Laufzeit prüfen, ohne Bereiche: Jede Division bekäme einen `Error`, auch die durch `2f`.
  - `number` an der TS-Grenze prüfen: Die Kosten wachsen mit der Größe von Listen und Records, und `number` wäre der
    einzige TS-Typ, dessen Inhalt geprüft wird. Bei `bigint` ist die Arbeit dort eine Umwandlung der Darstellung.
  - `number` immer als `Or(Float Error)` übersetzen: Jeder Aufruf müsste einen Fall behandeln, den fast keine Funktion hat.
- **Messung:** `isFinite` nach einer Rechnung ist nicht messbar (Division 0,86 bis 1,01 ns ohne, 0,88 bis 1,04 ns mit),
  teuer war die variadische Form mit `reduce` (2,0 gegen 0,5 ns). Fixture `float-arithmetic`, einzeln gemessen: `scale`
  (kein Überlauf möglich) 2,76 auf 2,0 ms, `sumOrZero` (mit Prüfung) unverändert. Im vollen Lauf mit allen Fixtures liegt
  `scale` bei 7,3 ms. yugioh parse+check geteilt, dreimal abwechselnd alt und neu: 1715 bis 1724 gegen 1705 bis
  1763 ms, im Rauschen. Das Bench-Protokoll zeigt +12 %, dort liegen vorher und nachher aber zeitlich auseinander.

## Fraction als eigener Typ, Decimal für JSON

- **27.12.2026, angenommen** (umgesetzt, Klasse `_Fraction` in `runtime.ts`, `Fraction` und `Decimal` in der core-lib).
- **Anlass:** `Fraction` war ein Record aus Zähler und Nenner, jeder passende Record also ein Bruch, auch ein
  ungekürzter. `subtract` versprach für `4/2 - 2` eine `Fraction` und lieferte den Integer 0, `0/5` ging als
  `NonZeroRational` durch und ergab in `divide` den Nenner 0, und `2/4` war für `equal` ungleich `0.5`. Als
  Record-Typ lässt sich „gekürzt“ nicht ausdrücken, das ist eine Beziehung zwischen zwei Feldern. Außerdem schrieb
  `toJson` einen Bruch als Objekt, las eine Dezimalzahl aber als Bruch.
- **Was gilt:** Ein Bruch ist immer gekürzt, entsteht nur aus Literal, Rechnung oder JSON-Zahl und ist kein Dictionary.
  Zur Laufzeit ist er eine eigene Klasse. `Decimal` ist die Teilmenge mit exakter Dezimaldarstellung, `JsonValue` enthält
  `Decimal` statt `Rational`. Damit gilt `parseJson(toJson(x)) = x` mit demselben Typ, geprüft über zufällige Werte in
  `runtime.test.ts`. `add`, `subtract` und `multiply` führen aus den Dezimalzahlen nicht hinaus und sagen das im
  Rückgabetyp, sonst bräuchte jeder gerechnete Wert vor `toJson` eine Verzweigung.
- **Anzeige:** als Literal, siehe „Bruchliteral `1/3`“.
- **Verworfen:**
  - Beim Record bleiben, mit engeren Feldern (`NonZeroInteger`, `GreaterInteger(1)`) und `Rational` in `subtract`:
    kleiner, aber `2/4` bliebe ein Bruch, und die JSON-Form hinge vom Wert ab.
  - Im Typguard auf gekürzt prüfen statt einer Klasse: Der ggT liefe bei jeder Prüfung, und ein zufällig gekürzter Record
    wäre zur Laufzeit ein Bruch, im Checker nicht.
  - `Decimal` als eigener Datentyp neben `Fraction`: 0.5 gäbe es zweimal, für `equal` verschieden, und alle
    Rechenfunktionen müssten beide kennen.
  - `toJson` für 1/3: ein `Error` (jeder Aufrufer müsste ihn behandeln, auch ohne Brüche), Runden (ändert den Wert still)
    oder ein Objekt (kommt als Dictionary zurück. Erkennt `parseJson` es als Bruch, wird umgekehrt ein Dictionary mit
    denselben Feldern zum Bruch).
  - Brüche in `toJson` ganz ablehnen: Was `parseJson` liefert, ließe sich nicht wieder schreiben.
- **Messung:** `equal` prüft die Klasse erst am Ende und nur bei zwei Feldern. Zwei `instanceof` vor dem
  Feldvergleich kosteten bei Dictionaries 28 % (88 auf 113 ms), so ist es kein Unterschied.

## Schranken-Sicht vom Typ getrennt, Rumpf rigid geprüft

- **27.12.2026, angenommen** (umgesetzt, `checker/type-algebra.ts`, `checker/checker.ts`,
  `checker/check-result.ts`, Hover und Signaturhilfe im Language Server). Das Konzept steht in
  [typsystem.md](typsystem.md), Abschnitte „Rigid“ und „Die Schranken-Sicht“.
- **Anlass:** Rückgabe und Annotation lösten vor dem Vergleich beide Seiten gegen die Schranken auf.
  `(x: Integer) :> TypeOf(x) => 5`, `(x: Integer y: Integer) :> TypeOf(x) => y` und `z: TypeOf(x) = 5`
  gingen still durch, ebenso ein Rumpf, der einen bedingten Rückgabetyp nur in der Vereinigung seiner
  Zweige erfüllte (`=> 0.5` gegen `[Integer Integer] => Integer () => Fraction`). Ob die Regel für
  offene Ziele galt, entschied jede Aufrufstelle selbst, indem sie das Ziel vorher auflöste oder nicht.
- **Was gilt:** Drei Sorten von Typen (roh, eingesetzt, Schranken-Sicht), zwei Fragen an ein offenes
  Ziel (`checkAssignability` „für jeden Aufrufer“, `fitsNoCaller` „für keinen“), die Sicht mit der
  Marke `UpperBoundView` und nur mit Varianz genähert. Eine Traversierung mit vier Betriebsarten wie
  `TypeMap` in Scala 3. Der Rumpf wird rigid geprüft, mit Rechenregeln für offene Quellen (Parameter
  über seine Schranke, bedingtes Ziel je Zweig unter einer Bedingung aus Treffern und Ausschlüssen,
  Rückgabe je Arm einer Verzweigung). Die Argumente einer Typfunktion (`Tree(T)`) werden gleichläufig
  traversiert: Ein Alias mit Argumenten entsteht nur bei der Selbstanwendung im eigenen Rumpf, jede
  andere Anwendung wird gefaltet, und in core-lib, Beispielen und yugioh steht kein solches Argument an
  einer Parameterposition (geprüft 26.12.2026).
- **Verworfen:**
  - Die Grenze zwischen rohem und eingesetztem Typ zu ziehen. Beide sind exakt und taugen als Ziel,
    verlustbehaftet ist nur die Sicht.
  - Die Großzügigkeit bei bedingten Typen (Rumpf gegen die Vereinigung aller Zweige). Ein Aufruf liest
    den Zweig, den seine Argumente treffen, also wird je Zweig geprüft.
  - Die Sicht als Ziel ganz zu verbieten. „Passt für keinen Aufrufer“ ist gegen die Sicht richtig und
    gegen das rohe Ziel falsch (`Empty` gegen `TypeOf(x)` mit `x: Any`).
  - Die Marke als vollständigen Schutz. TypeScript typisiert strukturell, ein abgeleiteter Wert
    verliert die Marke. Die Stellen, die sie nicht findet, wurden einzeln durchgesehen.
  - Unabhängige Flags im Kontext der Traversierung (`argument`, `valueTerms`, `contravariant`). Sie
    gelten nur in bestimmten Kombinationen und brauchten Ausnahmen beim Umkehren der Richtung. Die
    Richtung gehört zur Stelle, die Betriebsart ist ein Wert.
  - Eine eigene Rekursion für die Näherung wie `TypeApproximator` in Kotlin. Sie verdoppelte den
    Abstieg (Öffnen der Funktionstypen, Operationen), die Betriebsarten unterscheiden sich nur an drei
    Typarten.
  - Die Sicht ohne Varianz (`upperBoundOf` ersetzte überall durch die Schranke). Unter `Not`
    und an Funktionsparametern ist das eine Untermenge, `And(Integer Not(TypeOf(b)))` wurde `Never`.
  - Die Signatur eines Aufrufs gleich beim Prüfen zu bilden. Das zweite Einsetzen kostete etwa 4 %
    auf yugioh, sie entsteht erst beim Lesen (Hover, Signaturhilfe).
  - Ein Aufruf eines Parameters mit `TypeOf(f)/ReturnType`, dazu ein frischer Term für `KeyOf` über
    einen Typ-Platzhalter und „ein disjunkter Choice macht den Schnitt unpassend“. Zurückgenommen,
    weil die Flicken die Ursache verdecken (Wert- und Typ-Platzhalter ungetrennt), gelöst unter
    „Wert- und Typ-Platzhalter, Identität am Wert“.
  - Den Empfänger eines Aufrufs (`a` in `a.f()`) aufgelöst zu lesen, die übrigen Argumente roh. Das
    meldete `x.f()` gegen `(a: TypeOf(x)) :> Any` als Fehler und ließ `t$.push(v)` mit dem Werttyp
    eines anderen Streams still durch. Der Empfänger ist jetzt ein Argument wie jedes andere, auch für
    den erwarteten Callback-Typ und den Rückgabetyp. Die damit sichtbare Lücke (der Callback-Index
    über ein Tupel gegen `Or(1 2)`, bei Positionsargumenten schon vorher) wird an der Wurzel
    geschlossen: Eine Integer-Grenze mit Platzhalter wird für den Bereich exakt ausgerechnet.
  - Für die Signatur am Aufruf die Schranke eines offenen Arguments einzusetzen (der Empfänger tat das
    bisher, `values: Or(Empty List(Text))`). An der Parameterstelle verspricht die Schranke zu viel.
    Die Projektion roh einzusetzen zeigte `TypeOf(values)/ElementType`, wo `values` das des Aufrufers
    meint. Es bleibt die Deklaration, wie bei Positionsargumenten.
- **Messung** (yugioh, parse+check, HEAD und neuer Stand abwechselnd im selben Zeitraum): HEAD 26,2
  und 26,4 s, neu 26,2 und 25,8 s, neutral. Zähler-Baseline: `upperBoundOf` 5261 → 4616,
  `assignabilityChecks` 5831 → 5916. Roher Empfänger: 26,3 → 25,7 s, neutral, `upperBoundOf`
  4616 → 3707, `assignabilityChecks` 5916 → 6307.

## Fallunterscheidung als Formel über `TypeOf` statt bedingtem Typ

- **27.12.2026, verworfen.** Die drei Tests dazu sind gestrichen.
- **Idee:** Ein Rückgabetyp unterscheidet Fälle über `And` und `Or` der Parametertypen, etwa
  `Or(And(Integer TypeOf(a) TypeOf(b)) And(Fraction Or(TypeOf(a) TypeOf(b))))` für eine Subtraktion,
  die bei zwei Integern Integer und sonst Fraction liefern soll, auch hinter einer Typfunktion.
- **Begründung:** Die Formel sagt etwas anderes. `And(TypeOf(a) TypeOf(b))` ist der Schnitt der beiden
  Werte, nicht „beide sind Integer“, bei `a = 3`, `b = 1` also schon `Never`. `And(Fraction Or(…))` ist
  eine Fraction, die gleich `a` oder `b` ist. Kein Rumpf erfüllt das, seit der Rumpf gegen den rohen
  Rückgabetyp geprüft wird, meldet der Checker es. Eine richtige Formel ohne Fallunterscheidung gibt es
  nicht.
- **Was gilt:** Der bedingte Typ `(TypeOf(a) TypeOf(b)) :? [Integer Integer] => … () => …`, wie bei
  `subtract` in der core-lib. Er steht nur im Rückgabetyp (JUL5153 außerhalb). `:?` in einer
  Typfunktion ist eine offene Ausbaustufe, siehe [backlog/conditional-types.md](backlog/conditional-types.md).

## Gebundene und freie Parameter-Referenzen

- **25.12.2026, angenommen** (umgesetzt, `checker/type-algebra.ts`, `syntax-tree.ts`,
  `checker/checker.ts`). Das Konzept steht in [typsystem.md](typsystem.md), Abschnitt
  „Funktionstypen“.
- **Anlass:** Jeder Verweis auf einen Parameter zeigte über die Identität eines Objekts auf seine
  Funktion. Ein Funktionstyp im Rückgabetyp unterschied deshalb seine eigenen Parameter nicht von
  denen der umgebenden Funktion: `getter2 = (value: Integer) :> (other: TypeOf(value)) :> TypeOf(other)`
  meldete für `getter2(5)(5)` fälschlich `Can not assign 5 to TypeOf(value)`, `MapElements` mit
  Callback-Typ ließ `z: List(Integer) = f([§a§])` durch. Ein Neubau des Funktionstyps konnte Verweise
  brechen, Funktionstypen ließen sich nicht internieren, und drei Umgehungen hielten das zusammen.
- **Was gilt:** Wie in Lean und Coq (locally nameless). Ein freier Verweis zeigt auf eine Identität,
  solange der Rumpf geprüft wird, ein gebundener trägt seinen Abstand zum Binder. Der Funktionstyp
  entsteht geschlossen und kennt die Identität nicht mehr, auch Prädikat-Fakten, Contract und die
  deklarierte Signatur im eigenen Rumpf sind geschlossen. Ein Teil einer Signatur wird nur geöffnet
  herausgenommen. Die Traversierung steigt geöffnet in Funktionstypen ab, Öffnen und Schließen benennen
  nur um. Funktionstypen und Parameter-Verweise sind interniert. In den Tests wirft eine lose
  Referenz (`JUL_VERIFY_BOUND_REFERENCES`).
- **Verworfen: Binder zählen statt öffnen.** Die Traversierung zählte die Funktionstypen über der
  aktuellen Stelle und ließ gebundene Verweise darunter stehen. Die normalisierenden Konstruktoren und
  Faltungen, die sie unterwegs aufruft (ein Schnitt fragt `subtypeRelation`, `MapElements`, Zugriffe auf
  Bereiche), stellen ihre Fragen aber in neuen Traversierungen ohne diese Zahl, dort kam ein gebundener
  Verweis lose an, schon beim Prüfen der core-lib. Der geöffnete Abstieg zeigt keiner Frage einen
  gebundenen Verweis.
- **Verworfen: ein loser Verweis steht für seine Schranke.** Das hätte die Lücken still vergröbert:
  Beim Einsetzen mit zufällig passender Tiefe wäre das falsche Argument eingesetzt worden, ohne dass
  ein Test es bemerkt. Stattdessen wirft er in den Tests. Die Prüfung fand drei Stellen, die einen
  Teil ungeöffnet nahmen: `classifyTypenessOnPath`, die Rückgabetypen der Branches eines `?` (jetzt
  mit den Argumenten eingesetzt) und Prüf-Helfer der Tests.
- **Verworfen: die Schranke am gebundenen Verweis** (`upperBound`). Sie doppelte die Parameterliste
  und musste beim Schließen je Parameter berechnet werden, beim Öffnen steht sie ohnehin dort.
- **Meldungen zeigen den Funktionstyp generisch, der Hover mit Schranken, wo sie stimmen.** Eine
  Meldung zeigt den Typ, mit dem der Checker rechnet: Mit Schranken sähe `(x: Integer) -> TypeOf(x)`
  aus wie `(x: Integer) -> Integer`, und eine Meldung, deren Unterschied in dieser Beziehung liegt,
  zeigte zwei gleich aussehende Seiten. Der Hover beantwortet „was kommt ungefähr heraus“
  (`toDisplayType`): Er setzt die Schranke nur ein, wo sie eine obere Schranke ist, an einer Stelle
  mit umgekehrter Richtung (Parameter, `Not`) bleibt der Name, `(x: Integer y: TypeOf(x)) => y` zeigt
  `(x: Integer y: TypeOf(x)) -> Integer`. Die Signaturhilfe setzt die Argumente des Aufrufs ein.
  Verworfen: die Schranke überall einsetzen (an einem Parameter ist sie keine Schranke, `y: Integer`
  ließe Argumente zu, die der Aufruf ablehnt), den Hover roh wie TypeScript oder Kotlin (an jedem
  Ausdruck `TypeOf(index)` statt `GreaterInteger(0)`) und die Sicht des Checkers anzeigen (`Never` an
  jedem Callback-Parameter, der an einem äußeren Parameter hängt).
- **Messung** (yugioh, parse+check, Basis und neuer Stand abwechselnd im selben Lauf): der geöffnete
  Abstieg allein +16 % (23,9 s gegen 27,8 s), vor allem GC, Neubauten nicht internierter Funktionstypen
  und Schlüssel-Strings. Mit internierten Funktionstypen und Verweisen (Hash statt Schlüssel-String),
  einer Zusammenfassung der Verweise je Typ und `(Any) => Any` als Konstante gleich schnell (fünf
  Runden, 24,12 s gegen 24,09 s). Bench gegenüber dem letzten Eintrag −6 %, geteilt −9 %, die
  Zuweisbarkeitsprüfungen auf den Beispielen −9 %.

## Stacktrace bei einem fehlgeschlagenen Test

- **24.12.2026, angenommen** (umgesetzt, `runtime/test-runtime.ts`, `cli/test-runner.ts`,
  `testing/stack-text.ts`).
- **Anlass:** `jul test` nannte nur die innerste `.jul`-Stelle. Lag sie in einer Funktion mit mehreren
  Aufrufern (Helfer, Invariante im Programmcode), war nicht zu sehen, welcher Aufruf im Test es war.
- **Idee:** Den Stacktrace der Laufzeit ausgeben, unverändert bis auf zusammengefasste Wiederholungen.
  Ohne das hätte eine Endlosrekursion tausende gleiche Zeilen. Zusammengefasst werden auch Gruppen von
  Zeilen (Rekursion über einen Callback). Der Testlauf hebt dafür `Error.stackTraceLimit` auf: Mit den
  üblichen zehn Einträgen stünde bei einer Endlosrekursion der Weg dorthin nicht darin.
- **Bei `assert` nur, wenn weitere `.jul`-Stellen darin stehen.** Direkt im Test sagt er
  nicht mehr als die Stelle, und eine Änderung, die viele Tests bricht, gäbe hunderte Zeilen ohne Inhalt.
  Im Report (`--report`) steht er immer.
- **Verworfen: interne Einträge herausfiltern** (Runtime, Testlauf). Es spart wenige Zeilen, und mit einer
  falschen Regel fehlte die entscheidende. **Verworfen: nur die Stelle des laufenden `assert` nennen.** Das
  hülfe nicht bei einer Exception außerhalb eines `assert`.
- **Offen:** Test Explorer und Playground zeigen den Stacktrace nicht (`TODO`).

## Zwischenwerte in der Meldung eines `assert`

- **24.12.2026, angenommen** (umgesetzt, `lowering/assert-values.ts`, `_assert` in `runtime.ts`).
- **Anlass:** Jul-Finding 87 in yugioh. Die Meldung nannte nur den äußersten Aufruf mit seinen
  Argumenten: `not(true) returned false` bei `x.equal(3).not()`, bei `and` und `or` gar keine Werte.
  In einem Build mit `checkAssertions` (Fuzz) enthielt die Exception nie Werte.
- **Idee:** Werte mitschreiben statt Aufrufe umschreiben, wie Power Assertions in Groovy und Kotlin
  oder `#expect` in Swift Testing. Der Emitter legt um das fertige JS eines Teilausdrucks
  `_v(id, …)`, das den Wert merkt und unverändert zurückgibt. Es wird nichts doppelt ausgewertet, und
  `and` und `or` brechen weiter früh ab. Meldung und Quelltexte entstehen nur im Fehlerfall, die
  Werte gehören zu dem einen `assert`. An Funktionsliteralen (Callback, Arm einer Verzweigung) hört es
  auf, sie laufen mehrfach oder gar nicht.
- **Für jedes `assert`**, nicht nur in `*.test.jul`: Der größte Nutzen liegt bei Nachbedingungen im
  Programmcode, die ein Fuzz-Lauf bricht. Deshalb baut `runtime.ts` den Text, nicht die Test-Runtime.
- **Eine Zeile, solange der Baum nicht mehr sagt:** Hat kein gezeigter Wert selbst Zwischenwerte,
  bleibt es bei `equal(3 4) returned false`.
- **Unterschiede bei `equal`** (Jul-Findings 5 und 91): Zwei lange, fast gleiche Werte sagen gekürzt
  nichts. Ergab ein `equal` der Bedingung `false`, nennt die Meldung die abweichenden Stellen mit Pfad.
  Dafür merkt sich die Bedingung auch Operanden, die Literale sind. Bis 80 Zeichen für beide Werte
  zusammen bleibt es bei der Zeile mit den Werten.
- **Auch bei Texten:** Zwei lange Texte beginnen kurz vor der ersten Abweichung. Haben sie keinen längeren
  gemeinsamen Anfang, sagt die Zeile schon alles. Ein `equal`, dessen Operanden laut Typ Zahlen, Booleans,
  Empty oder kurze Text-Literale sind, bekommt dafür kein JS.
- **Entscheidender Eintrag bei `exists` und `all`:** Der Treffer bzw. der erste unpassende Eintrag steht
  hinter dem Ergebnis (`true, entry 2: 8`). Beide Funktionen hören dort auf, es genügt also, den Index des
  letzten Aufrufs zu merken (`_recordIndex` um den Callback). Ohne einzelnen Verursacher (`exists` ergab
  `false`, `all` ergab `true`) steht nur die Liste da. In einem `assert` bleiben die beiden dafür ein
  Aufruf statt einer Schleife an Ort und Stelle.
- **Verworfen: `expected` und `actual` anzeigen.** `equal` ist symmetrisch und kennt die Rollen nicht,
  es bleibt bei links und rechts. **Verworfen: ein eigenes `assertEqual`.** Es wäre eine zweite
  Schreibweise für dieselbe Prüfung.
- **Verworfen: ein minimaler Listen-Diff (LCS).** Gleiche Einträge am Anfang und am Ende zu überspringen
  deckt den häufigen Fall ab, einen fehlenden oder zusätzlichen Eintrag. Bei gleicher Länge wird nach
  Position verglichen.
- **Verworfen: `not`, `and` und `or` einzeln behandeln.** Das wären Sonderfälle für drei Funktionen,
  jede andere Verschachtelung bliebe ohne Werte.
- **Verworfen: Säulendiagramm wie power-assert (JS).** Es zerfällt bei mehrzeiligen Bedingungen und
  langen Werten.
- **Verworfen: Teilausdrücke nach dem Bruch erneut auswerten.** Falsch bei Effekten (`log`, Streams).
- **Messung** (yugioh, abwechselnd je drei Läufe): `jul test` neu 6,2, 6,0 und 5,8 s, alt 6,2, 5,8 und
  6,2 s. 500 Fuzz-Spiele mit `checkAssertions` neu 2,9, 3,1 und 3,1 s, alt dreimal 3,1 s. Ohne
  `checkAssertions` fällt `assert` wie bisher weg.

## Type Guards nur für aufgelöste Typen

- **24.12.2026, angenommen** (umgesetzt, `checker/type-algebra.ts`, Language Server `util.ts`).
- **Anlass:** Jul-Finding 51 in yugioh. Ein Aufruf über einen Wert, dessen Typ ein Alias auf einen
  Funktionstyp ist (`search: Search`), war `Any`, weil `getReturnTypeFromFunctionType` den Alias
  nicht auflöste. Ein Alias ist ein Knoten im Typgraphen (`julType: 'alias'`). Jede Stelle, die nach
  der Art eines Typs fragt, musste selbst an `resolveAlias` denken, und wer es vergaß, landete still
  im Rückfall-Zweig. Bei der Umstellung zeigten sich weitere solche Stellen: Rest-Parameter über einen
  Alias, `JUL5011` und `assume` bei einem Alias auf `Any`, Streams über einen Alias-Rückgabetyp
  (`JUL2800`, `complete`), generische Rückgabetypen über einen Alias oder Parameter, Färbung und
  Vervollständigung im Language Server.
- **Idee:** Zwei Arten von Abfragen, wie `isa`/`getAs` in Clang und Swift (Sugar-Knoten neben dem
  kanonischen Typ). Die Type Guards (`isFunctionType` usw.) und die Funktionen, die über `julType`
  verzweigen, nehmen nur `ResolvedType` (`Exclude<CompileTimeType, CompileTimeAliasType>`).
  TypeScript meldet damit jede Stelle, die einen möglicherweise unaufgelösten Typ prüft. Für rohe
  Typen gibt es auflösende Zugriffe (`asFunctionType`, `asParametersType`, `asListType`,
  `asDictionaryLiteralType`). Fragt eine Stelle nach dem Knoten, nicht nach dem Typ (nur ein
  geschriebener Parameterlisten-Kopf ist offen: `getWrittenParameters`; das Abflachen von Unions und
  Streams in der Normalisierung behält Aliasnamen), prüft sie `julType !== 'alias'` ausdrücklich.
  Kein Cast. Der Funktionstyp eines Aufrufs kommt aus einer Quelle (`getCalledFunctionType`, löst
  Alias und Parameterverweis auf), auch für das Einsetzen der Platzhalter im Rückgabetyp.
- **Verworfen: Aliase in der Normalisierung auflösen und den Namen nur zur Anzeige mitführen** (wie bei
  Unions seit Finding 22 und `aliasName` an Dictionary-Typen). Der Alias-Knoten trägt mehr als den
  Namen. **Rekursion:** `Node = [left: Or([] Node)]` und `Tree(T)` sind unendliche Typen, der Knoten
  hält den Graphen endlich, und ein Alias, dessen Definition gerade geprüft wird, steht für den
  späteren Typ (auch TypeScript behält dafür eine verzögerte Typreferenz). **Anzeige:** Der Name müsste
  an jede Typart und in deren Schlüssel beim Internieren. **Bedeutung über den Namen:** Der Emitter
  erkennt `CanonicalInteger` am Alias. Gleichheit spricht nicht für das Auflösen, Typen sind je
  Prüflauf ohnehin interniert (`internType`). Die Absicherung über `ResolvedType` bleibt auch dann
  nötig, weil rekursive und noch nicht fertig geprüfte Aliase Knoten bleiben. Das Auflösen wäre also
  höchstens eine Fortsetzung für nicht rekursive Aliase, kein Ersatz.
- **Messung** (yugioh, A/B abwechselnd je zwei Runden): parse+check geteilt neu 1527 und 1541 ms, alt
  1542 und 1524 ms. Ungeteilt neu 25,9 und 25,8 s, alt 25,7 und 24,3 s, im Rauschen dieser Messung.
  Die Zähler bleiben gleich (`inferType`, `upperBoundOf`, `assignabilityChecks` je etwa −0,01 %), im
  Test-Korpus `upperBoundOf` +0,1 %. Das erzeugte JS ist für die Runtime-Fixtures und
  yugioh byte-identisch, mit `search: Search` statt des ausgeschriebenen Typs unterscheidet es sich nur
  in Parameter-Metadaten. Language Server (completion, semanticTokens) ohne messbaren Unterschied. Ein
  Cache des aufgelösten Typs am Alias ist damit nicht nötig.
- **Folgen:** In yugioh stehen die sechs `search`-Parameter wieder als `search: Search`, `check` und
  879 Tests grün. Im LSP-Snapshot schlägt die Vervollständigung in Textliteralen vom Alias-Typ `Cell`
  (tic-tac-toe) jetzt die drei passenden Texte vor statt aller Symbole.

## Ordner in `src` nach Zuständigkeit

- **21.12.2026, angenommen** (umgesetzt).
- **Idee:** `src/compiler/` aufteilen. Es sammelte das Laden eines Projekts, die Codegenerierung samt
  Bündeln und die CLI, und `compiler/compiler.ts` (1349 Zeilen) war selbst ein Sammelbecken aus Build,
  Testlauf, TODO-Liste und Konsolenausgabe. Der Ordnername sagte nichts, weil das ganze Paket der
  Compiler ist.
- **Was gilt:** Die Ordner folgen der Pipeline: `parser/`, `project/` (Loader, Resolver, `node-host`),
  `checker/`, `emitter/` (Emitter, `emit-file`, Bundler), dazu `runtime/`, `testing/` (Coverage,
  Stack-Positionen) und `cli/` (CLI, Config, `build`, `test-runner`, `todo`, `console-output`).
  Node-Builtins nur in `cli/` und in Dateien `node-*.ts`, und nur diese importieren aus `cli/` oder
  eine `node-*.ts`. `check-browser` prüft das im Quelltext, auch für Dateien, die `browser.ts` nicht
  erreicht und webpack deshalb nicht sieht.
- **Verworfen: ein Ordner `node/`** für alles, was Node braucht. Er sammelte CLI, Testlauf,
  Konsolenausgabe und Dateisystem-Host nur nach Plattform, also wieder einen Sammelordner, und „Node“
  ist im Compiler für Knoten des Syntaxbaums belegt. Die Plattformgrenze zeigt das Präfix `node-`.
- **Verworfen: nur nach Plattform teilen** (`compiler/` für alles Browserfähige, daneben Node). Die
  wichtigste Grenze wäre gezogen, `compiler/` bliebe aber gemischt.
- **Verworfen: der Loader allein im Wurzelordner.** Loader und Resolver hängen gegenseitig voneinander
  ab (`ProjectHost` ↔ `ModuleResolver`), sie bleiben zusammen in `project/`.
- **Verworfen: ein Ordner `bundler/`.** Der Bundler ist eine Datei, verarbeitet nur, was `emit-file`
  liefert, und liegt deshalb in `emitter/`.
- **Verworfen: der Testlauf in `testing/`.** `test-runner.ts` braucht Node (Module-Hooks, Umleiten von
  `console`, Report-Datei) und benutzt Fehlerausgabe und Runtime-Laden aus `build.ts` sowie
  `console-output.ts`. In `testing/` hinge der Baustein, den auch der Playground nutzt, an `cli/`.
  `jul test` ist ein Befehl der CLI wie Build und `jul todo`.
- **`node-util.ts` bleibt im Wurzelordner:** `executingDirectory` ist sein Ordner, also `out/`, darauf
  bauen die Pfade zur core-lib und zur Runtime auf.
- **Vorab aufgelöst:** Constant folding importierte den Emitter und schloss den Zyklus
  `type-algebra → constant-folding → emitter → type-algebra`. Den Übersetzer bekommt der Checker jetzt
  über `initCoreLib`, `checker/` importiert nichts aus dem Emitter. Verworfen: der Emitter liest nur das
  `CheckResult` (der Language Server berechnete Dispatches, die er nie braucht, und das Falten bräuchte
  den Emitter weiter), ein eigener Interpreter fürs Falten (zweite Implementierung der Semantik), den
  Zyklus hinnehmen (Falle beim Laden). Bench auf yugioh unverändert.

## Monorepo

- **20.12.2026, angenommen** (umgesetzt, Repo `JulianXander/jul`).
- **Idee:** `jul-compiler`, `jul-language-server`, `jul-examples`, `vscode-jul-language-service` und
  `jul-homepage` in einem Git-Repo statt fünf, die Projekte bleiben Unterordner mit ihren Namen.
- **Begründung:** Die Repos änderten sich fast immer gemeinsam, in den sechs Monaten davor an 56 von
  69 Tagen mit Commits in mehreren Repos. Eine Sprachänderung verteilte sich auf bis zu fünf Commits,
  ein alter Stand ließ sich nicht als Ganzes auschecken (der Language Server hing per `file:` am
  Arbeitsstand des Compilers, nicht an einem Commit), `git bisect` über Projektgrenzen ging nicht, ein
  Worktree isolierte nur ein Repo, und `CLAUDE.md` im Wurzelordner war unversioniert.
- **Verworfen:** ein Meta-Repo, das die fünf Ordner ignoriert (versioniert nur die Wurzeldateien,
  hält nicht fest, welche Stände zusammenpassen). Submodules (ein zweiter Commit für jeden Zeiger,
  losgelöster HEAD nach dem Auschecken). Beides verwaltet die Trennung, statt sie aufzuheben, obwohl
  die Projekte keine unabhängigen Releases und keine getrennten Beteiligten haben.
- **Verworfen: npm workspaces.** Im Monorepo zeigt `file:` auf denselben Checkout, die Stände passen
  damit je Commit zusammen, und npm verlinkt den Ordner wie bei workspaces. Workspaces brächten nur
  Bequemlichkeit (ein `npm install`, eine Lock-Datei), legten die Abhängigkeiten aber ins
  `node_modules` des Wurzelordners, an dem `copy-modules` und `vsce package` der Extension scheitern.
  Jedes Projekt behält seine `package.json` und sein `node_modules`, es gibt keine Root-`package.json`.
- **Verworfen: `git subtree add`.** Die alten Commits blieben auf den alten Pfaden, `git log` auf eine
  Datei fände sie nur mit `--follow`. Stattdessen `git filter-repo --to-subdirectory-filter` je Repo,
  danach ein Merge pro Repo: Alle Commits liegen auf den neuen Pfaden.
- **Was gilt:** Veröffentlicht wird je Projekt aus seinem Unterordner, `repository` in der
  `package.json` nennt `directory`. Tags tragen das Projekt als Präfix (`jul-compiler@0.0.2`). Die
  alten Repos sind archiviert und verweisen auf `jul`.

## Eigener Bundler statt webpack

- **20.12.2026, angenommen** (umgesetzt, `bundle` in `src/emitter/js/bundler.ts`, Resolver in
  `src/project/module-resolver.ts`).
- **Idee:** Der Compiler bündelt selbst, ohne webpack, `source-map-loader` und `es-module-lexer`, mit
  einem Bundler für CLI, `jul test` und Playground. Er liest nur über den `ProjectHost`, läuft also
  auch im Browser und ohne IO im Test.
- **Begründung:** Fast die Hälfte des Builds war webpack, vor allem das Laden von webpack selbst und
  das Neueinlesen der Maps. Was webpack dafür löst, hat JUL für den eigenen Code schon: Den Modulgraphen
  kennt `loadFile`, die Runtime schneidet `shakeRuntime` zu, die Zuordnungen für die Map liegen als
  `SourceMapping` vor.
- **JUL-Module** (`.jul`, `.json`, `.yaml`) per Scope Hoisting: Runtime auf oberster Ebene, danach jedes
  Modul in Importreihenfolge in einem Block `{ … }`, der seinen Wert in `var $$m<id>` ablegt. Ein Import
  wird am Anfang des Blocks einmal gebunden (`const a = $$m3.a`). Die Reihenfolge ist eindeutig, weil
  Zyklen verboten sind (Eintrag unten). Der Block macht `const`/`let` lokal, nichts wird umbenannt, im
  Debugger heißen die Namen wie im Quelltext. `$$` erzeugt der Emitter sonst nie. Verworfen: jeden Namen
  auf oberster Ebene umbenennen wie webpack. Das bräuchte für jede Referenz die Unterscheidung zwischen
  oberster Ebene und lokal, und die Namen trügen im Debugger Präfixe.
- **Fremde Module** (`.ts`/`.js`, bei `browser` auch npm-Pakete) je in einer Modulfunktion, die
  `$$require(id)` beim ersten Zugriff aufruft, wie `__webpack_require__` oder `__commonJS` bei esbuild.
  Geschrieben wird weiter ESM, CommonJS ist nur die innere Form im Bundle. Umgeschrieben wird mit
  `transpileModule` (`module: CommonJS`, `esModuleInterop`): ESM-Imports sind live, jede Verwendung von
  `import { x }` muss zu `a.x` werden, und das braucht eine Scope-Analyse, die TypeScript fertig liefert.
  Ein CommonJS-Paket passt ohne Umschreibung, Zyklen in fremdem Code gehen wie in Node. Grenzen: `await`
  auf oberster Ebene (JUL3185) und `import.meta` (JUL3186) sind Fehler, das Bundle ist ganz strict, aus
  einem fremden Modul fällt nichts Ungenutztes heraus.
- **npm-Pakete je Plattform:** bei `node` extern, Node lädt sie zur Laufzeit aus `node_modules`. Damit
  gehen `await` auf oberster Ebene, `__dirname`, dynamisches `require`, optionale Abhängigkeiten und
  native Addons, und der Build läuft nicht durch `node_modules`. Bei `browser` gebündelt, Node-Module
  sind ein Fehler (JUL3182). Fremder Code darf keine `.jul`-Datei importieren (JUL3183): JUL ruft fremden
  Code, nicht umgekehrt. npm-Pakete werden aufgelöst, aber weder geparst noch geprüft, ihre Typen
  bleiben `Any`.
- **Der Loader löst fremde Imports schon auf**, mit demselben Resolver und für jede Plattform der Ziele,
  damit der Editor einen falschen Import sofort zeigt und nicht erst der Build.
- **Tests über ein Bundle:** `jul test` und der Playground bündeln die Testdateien als Einstiege, damit im
  Test derselbe Code läuft wie im Build. Verworfen: weiter jedes Modul einzeln laden (Hooks in der CLI,
  Blob-URLs im Playground). Dafür müsste der Testlauf fremden Code ebenso übersetzen und jeden Import
  über den Resolver lenken, zwei Wege zum Ausführen, die auseinanderlaufen können. Ein Ladefehler trifft
  nur die Einstiege, die das gescheiterte Modul importieren. Danach brauchte niemand mehr die Ausgabe je
  Datei, der Emitter kennt nur noch den Block im Bundle.
- **Source Map in einem Durchgang:** die `SourceMapping`s der JUL-Module und die Maps von
  `transpileModule`, je um die Startzeile verschoben, die Runtime zeilengleich über ihre eigene Map bis
  `runtime.ts`. npm-Pakete ohne Map.
- **Messung** (yugioh, gegen den letzten Stand mit webpack, `ddf3ab7`, je Prozess mit Start, Median aus
  7 Läufen abwechselnd): Build `jul-config.yaml` 2,83 s → 1,89 s, `search-bench` 2,62 s → 1,69 s.
  Beispiele in `jul-examples` je etwa 1,1 s → 0,57 s. Bundle 3,82 → 3,86 MB (+1 %), Map 4,09 → 1,49 MB.
  Suche (`ab-search.js`, beide Bundles fertig, 16 Runden): +1,8 % (95 %: −1,5 bis +5,1 %), kein
  Unterschied nachweisbar, `inputs_hash` gleich. `engine-bench`, `bench` und `positions` liefern bis auf
  die Zeiten dieselbe Ausgabe, die Engine-Zeiten im Median aus 10 Läufen gleich. yugioh und die
  UI-Beispiele im Browser wie vorher, die Node-Beispiele mit derselben Ausgabe.
- **webpack bleibt nur** als devDependency für `npm run check-browser` in Compiler und Language Server,
  das prüft, ob sich der Browser-Einstieg bündeln lässt, wie es die Homepage tut.
- **Verweise:** `bundler.test.ts`, `module-resolver.test.ts`, Fehlercodes JUL3181 bis JUL3186 in
  `error-codes.md` der Homepage, Abschnitt „Build“ im Handbuch.

## Ziele in der Config (targets)

- **20.12.2026, angenommen** (umgesetzt, `jul-config-schema.json`, `config.ts`).
- **Idee:** Die Config beschreibt einen Build (Einstieg, gemeinsame Optionen), `targets` die Ziele, je
  mit `platform`, `outputFolder` und `cli` (nur `node`). `targets` ist Pflicht, ein Ziel
  ist eine Liste mit einem Eintrag. Verschiedene Programme bleiben mehrere Configs, dasselbe Programm kann
  je Ziel einen eigenen Einstieg haben (siehe „Code je Ziel: Plattformen, Zielordner, Einstieg“).
- **Begründung:** Ob ein npm-Paket ins Bundle kommt, welche Bedingungen in `exports` gelten und welche
  Form das Bundle hat, hängt an der Plattform. Ein Projekt kann für beide bauen.
- **Verworfen: Ziele mit Namen und `--target`** für ein einzelnes Ziel. `jul` baut immer alle Ziele, wer
  eines allein bauen will, legt eine eigene Config an (`--config`). Ohne Namen gibt es nichts, das
  eindeutig sein oder zur Option passen muss.
- **Verworfen: ein einziges Ziel je Config.** Dann prüfte jede Plattform denselben Code erneut, und ein
  Projekt für Browser und native Programme bräuchte zwei.
- Geprüft wird einmal, gebündelt je Ziel. Ausgabeordner zweier Ziele dürfen weder gleich sein noch
  einander enthalten. `jul test` und `jul todo` lassen alle Ausgabeordner aus, `jul test` läuft immer
  unter Node. Ohne `jul-config.yaml` (Language Server) gibt es kein Ziel, dann prüft der Loader keine
  Plattform.

## Runtime im Compiler zuschneiden

- **27.09.2026, angenommen** (umgesetzt, `shakeRuntime` in `src/runtime/runtime-shaking.ts`).
- **Idee:** Ins Bundle kommt nur der Teil der Runtime, den das Programm erreicht. Der Compiler
  entscheidet das selbst, statt es dem Tree-Shaking eines fremden Bundlers zu überlassen.
- **Umsetzung:** `shakeRuntime` zerlegt `runtime.js` mit dem TS-Parser in Deklarationen und behält
  die, die von den Runtime-Namen der Module aus erreichbar sind (`EmittedModule.runtimeNames` je Modul).
  Erreichbarkeit geht nach Namen, das schätzt nach oben ab. Eine weggelassene Deklaration wird durch
  ihre Zeilenumbrüche ersetzt, die Map der Runtime gilt weiter.
- **Voraussetzung:** Die Runtime hat beim Laden keine Seiteneffekte, jeder Aufruf auf oberster Ebene
  ist `/*#__PURE__*/` markiert (`npm run check-runtime-purity`). Verworfen: die nachgestellten Aufrufe
  (`_createFunction(map, …)`) per Konvention der Definition zuschlagen, deren Namen sie als erstes
  Argument haben. Das wäre dieselbe Disziplin in anderer Form.
- **Anders als zuerst gedacht** ohne einen beim Build des Compilers vorberechneten Graphen der
  Deklarationen: Zerlegt wird bei jedem Bündeln.
- **Grenze:** Eingebettetes JS, das auf Runtime-Namen zugreift, sieht das Zuschneiden nicht. `native`
  enthält keinen Code, `runJs` ist ein indirektes `eval` im
  globalen Scope.
- **Weiter offen:** Runtime in Module aufteilen oder als Paket referenzieren
  ([backlog/runtime-linking.md](backlog/runtime-linking.md)).

## Source Maps auf Statement-Ebene

- **26.09.2026, angenommen** (umgesetzt, seit dem eigenen Bundler aus den Zuordnungen aller Module in
  einem Durchgang).
- **Idee:** Stacktraces und Breakpoints zeigen auf die `.jul`-Stelle statt auf das erzeugte JS, wie bei
  fast allen Sprachen, die nach JS kompilieren.
- **Mapping auf Statement-Ebene:** jeder Ausdruck auf oberster Ebene und in einem Funktionsrumpf, auf
  seinen Anfang. Das reicht für die richtige Zeile im Stacktrace und Breakpoints pro Zeile. Ausdrucksebene
  ist eine spätere Stufe ([backlog/source-maps.md](backlog/source-maps.md)).
- **Die Stellen trägt der Baum:** Jede Anweisung der Zwischendarstellung hat ihre Position, die Zuordnungen
  entstehen beim Ausgeben (`js-printer.ts`). Bis 29.12.2026 schrieb der Emitter Strings und darin Markerzeichen,
  die ein zweiter Durchlauf wieder entfernte.
- **Im Build eine `.map`-Datei neben dem Bundle, im Testlauf inline**, weil der Testlauf nichts schreibt.
  Für Stacktraces im Build braucht Node `--enable-source-maps`, bei `cli: true` steht es im Shebang
  (`#!/usr/bin/env -S node --enable-source-maps`).
- **Debuggen über das JavaScript Debug Terminal von VSCode**, verworfen: eigene Launch-Konfiguration oder
  eigener Debug-Adapter. Das Terminal hängt sich an jeden Node-Prozess, der darin startet, auch an
  `jul test --name …`. Die Extension meldet `.jul` für Breakpoints an.

## Zyklische Imports verboten

- **20.12.2026, angenommen** (umgesetzt).
- **Idee:** Eine Datei, die sich über ihre Importe selbst erreicht, ist ein Fehler (JUL3180), gemeldet in
  jeder Datei des Zyklus am Import, der in den Zyklus führt. Bisher lieferte der Import im Zyklus
  stillschweigend `Any`.
- **Begründung:** Das stille `Any` schwächte die Typen, ohne dass es jemand merkte. Zur Laufzeit
  wirft ein Modul im Zyklus einen `ReferenceError`, wenn es einen importierten Wert auf oberster Ebene
  liest, bevor das andere Modul ihn initialisiert hat. Ohne Zyklen ist die Reihenfolge der Module
  eindeutig, darauf baut Scope Hoisting im eigenen Bundler (Eintrag „Eigener Bundler statt webpack“ oben).
  Der Playground lehnte Zyklen beim Verknüpfen schon ab. yugioh hatte keinen.
- **Gemeldet an jedem Import im Zyklus**, nicht nur am schließenden: Welcher Import einen Zyklus
  schließt, hängt von Einstiegsdatei und Ladereihenfolge ab, CLI und Editor meldeten sonst
  verschiedenes. Erkannt wird auf den `dependencies` aller geladenen Dateien, nicht auf dem Ladeweg,
  weil der Language Server Dateien im Cache hält und ein Zyklus über eine geladene Datei nicht durch
  den Loader läuft.
- **Hält den Build auf:** Eine Ausnahme zu „Immer emittieren“ (unten). Sonst müsste der Bundler
  einen Zyklus aufbrechen können, nur um JS zu erzeugen, dessen Verhalten offen ist. Der Fehler bleibt
  ein Fehler in der Datei, damit der Editor ihn zeigt. Dass er aufhält, ist eine Eigenschaft des Codes
  (`blocksBuild` in `errorInfos`), nicht ein Sonderfall im Build.
- **Messung:** `bench` vor und nach der Erkennung im Loader ohne Änderung über das Rauschen hinaus.
- **Verweise:** Block „zyklischer Import“ in `project-loader.test.ts`, „liefert kein JS bei einem
  zyklischen Import“ in `browser.test.ts`.

## Listenfunktionen der Runtime als Schleife statt Array-Methode

- **19.12.2026, angenommen** (umgesetzt).
- **Idee:** `map`, `filter`, `filterMap`, `findFirst`, `findFirstIndex`, `findLast`, `findLastIndex`,
  `forEach`, `exists`, `all` und `aggregate` in `runtime.ts` rufen den Jul-Callback in einer `for`-Schleife
  mit `index + 1` auf, statt über `Array.prototype.map` usw. mit einem Arrow, der den Index umrechnet.
  `sort` braucht den Vergleicher, er ist benannt (`compareJs`).
- **Begründung:** Je Element fällt ein Aufruf weg, je Aufruf der Listenfunktion eine Closure. Im
  CPU-Profil verschwinden die letzten anonymen Rahmen aus Jul-Code, der Callback steht direkt unter
  `map`. Gleiches Verhalten, weil Jul-Listen keine Lücken haben und unveränderlich sind. yugioh-Suche
  (`ab-search.js --base-bundle`, `inputs_hash` gleich): Suite −2,4 % (95 %: −4,9 bis +0,4 %), in der
  Wiederholung −4,5 % (−6,4 bis −2,0 %), Menge games −5,9 % (−7,5 bis −4,6 %). `bench-runtime`:
  `callbacks/*`, `list-search/*` und `comparison/*` 10 bis 16 % schneller.
- **Verweise:** Tests im Abschnitt „Listenfunktionen mit Callback“ in `runtime.test.ts`.

## Namen für anonyme Funktionen per Zuweisung im Ausdruck

- **19.12.2026, angenommen** (umgesetzt, im Emitter immer an, ohne Schalter). Löst die Entscheidung vom
  01.12.2026 weiter unten ab.
- **Idee:** Anonyme Funktionen behalten die Form Arrow und bekommen ihren Namen per Zuweisung mitten im
  Ausdruck: `_createFunction((updatePendingTriggers$filter2 = (value) => {…}), …)`, deklariert mit `let`
  am Anfang der erzeugten JS-Funktion, in der die Zuweisung läuft. V8 übernimmt den Variablennamen als
  Funktionsnamen (NamedEvaluation). Schema wie am 01.12.
- **Begründung:** Die Kosten vom 01.12. hingen an der Form `function` (8 Bytes mehr je Closure), nicht am
  Namen. Mit Zuweisung bleibt die Closure so groß wie ohne Namen (96 Bytes, Mikrotest Node 24). Die
  Variable liest keine Closure, sie bleibt ein Register. yugioh-Suche: Suite +1,4 % (95 %: −1,4 bis
  +4,5 %) und in der Wiederholung −1,3 % (−3,6 bis +1,0 %), Menge games −0,4 % (−2,7 bis +2,0 %), je
  `ab-search.js --base-bundle`, `inputs_hash` gleich. Kein Verlust nachweisbar. Bundle +3,1 %. Im
  Suchprofil sinkt die Eigenzeit in Frames ohne Namen von 13,1 % auf 1,7 % (Labor).
- **Verworfen dabei:** `const name = …` vor der Anweisung (braucht eine Sammelstelle für Anweisungen, die
  Closure entstünde auch in nicht genommenen Zweigen), Methode `({ name() {} })` (ein Objekt je
  Erzeugung), `Object.defineProperty(fn, 'name', …)` (352 Bytes je Closure, wirkt nicht im CPU-Profil),
  Namen nur in einem Profiling-Build (gemessen würde ein anderes Bundle). Ebenso ein Schalter in
  `EmitOptions`: Die Emitter-Tests prüften dann eine Ausgabe, die es im Build nie gibt.
- **Bekannte Lücke:** Die Modulfunktionen fremder Module im Bundle bleiben ohne Namen.
- **Verweise:** `createFunctionName` in `ir-to-js.ts`, Tests im Abschnitt
  „Namen anonymer Funktionen“ in `emitter.test.ts`, yugioh `docs/jul-findings.md` Finding 93.

## Branching: `?` am Zeilenende hinter den Argumenten

- **02.12.2026, angenommen** (umgesetzt).
- **Idee:** `x ?` statt `?(x)`, ohne das frühere Auto-Spread. Vor dem `?` steht eine Argumentliste,
  ein einzelner Ausdruck braucht keine Klammer: `x ?` ist ein Argument, `(a b) ?` sind zwei, `[a b] ?`
  ist eines, eine Liste. Ebenso `TypeOf(x) :?`. Das `?` steht mit einem Leerzeichen davor am
  Zeilenende und greift nach links bis zum `=`, `=>` oder `:` davor, sonst über die ganze Zeile. Hinter
  einer Aufrufkette mit Gliedern in Folgezeilen ist es verboten (JUL1123).
- **Begründung:**
  - In yugioh haben 2113 von 2114 Branchings genau ein Argument. Der Normalfall wird kürzer und
    kommt ohne Klammer aus.
  - Man liest in Datenrichtung, und das `?` am Zeilenende leitet die Branches ein wie `=>` den Rumpf.
  - Das Problem des alten `x ?` war das Auto-Spread, nicht die Stellung: Ob `x` eine
    Argumentkollektion ist, entschied der Laufzeitwert. Jetzt entscheidet die Klammerart, an der
    Stelle und vor der Laufzeit.
  - Die Einwände gegen `(x) ?` (Eintrag darunter) gelten für `(a b) ?` weiter, betreffen aber nur die
    Fälle mit mehreren Argumenten: in yugioh einen, in der core-lib drei Typ-Branchings.
- **Verworfen dabei:** Mehrere Werte nur als Tupel (`[a b] ?`). Eindeutig, aber die Köpfe würden zu
  `[[Deck Deck AgentKind AgentKind]]`.
- **Umstellung:** `scripts/migrations/migrate-branching-postfix.mjs`. Die alte Schreibweise wird weiter gelesen
  und gemeldet (JUL1121).

## Branching mit nachgestelltem Fragezeichen: `(x) ?`

- **02.12.2026, verworfen** (nicht gebaut).
- **Idee:** Die Argumente des Branchings stehen in Klammern vorne, das `?` dahinter:
  `(a b) ?` statt `?(a b)`, mit den Branches eingerückt darunter. Wie beim früheren `x ?` liest man in
  Datenrichtung, erst den Wert, dann die Fallunterscheidung. Die Zeile hätte dieselbe Form wie
  Funktionsliteral `(a b) => …` und Destructuring `(a b) = …`: Klammer, Operator, Rest. Das `?` stünde
  am Zeilenende direkt vor den Branches und würde sie einleiten wie `=>` den Rumpf, statt durch die
  Argumentliste von ihnen getrennt zu sein. Auto-Spread käme damit nicht zurück, die Argumentliste
  stünde ausdrücklich da.
- **Begründung:**
  - Gleiche Form, entgegengesetzte Bedeutung: In `(a b) =>` und `(a b) =` ist die Klammer ein Muster
    und legt `a` und `b` neu an. In `(a b) ?` wäre sie eine Argumentliste, die vorhandene `a` und `b`
    auswertet, das Muster steht in den Branch-Köpfen. `(a b) = pair` und `(a b) ?` sähen bis zum
    Operator gleich aus. Ob die Klammer Namen anlegt oder benutzt, entschiede erst das Zeichen danach,
    das verstößt gegen [Klarheit](design-principles.md).
  - Die Klammer kodiert die Rolle: Eine Argumentliste steht hinter etwas (`f(x)`), Parameterliste und
    Destructuring-Ziel stehen vorne. In `?(x)` steht das `?` an der Stelle des aufgerufenen Teils, als
    Platzhalter für die Branches darunter. Das ist kein gewöhnlicher Aufruf, die Rolle der Klammer ist
    aber eindeutig. In `(x) ?` stünde eine Argumentliste vorne, wo sonst nur Muster stehen. Dass die
    Branches außerhalb der Klammer stehen, gilt für beide Schreibweisen und spricht für keine.
  - Ein `(…)` am Zeilenanfang wäre dreifach mehrdeutig (Parameterliste, Destructuring, Branching). Der
    Parser müsste weiter vorausschauen, Fehlermeldungen würden ungenauer.
  - Mit `?` vorne sieht man schon am ersten Zeichen, dass verzweigt wird. Verschachtelte Branchings
    haben ihr `?` in derselben Spalte wie ihre Einrückung, statt am Ende unterschiedlich langer Zeilen.
- **Stattdessen:** Zunächst blieb `?(…)`. Noch am selben Tag ersetzt durch `x ?` mit `(a b) ?` nur
  für mehrere Argumente (Eintrag darüber): Dort trifft der Einwand nur die seltenen Fälle.
- **Nebenbefund:** Benannte Argumente im Branching (`(a = 4 b = 6) ?`) nutzt in yugioh keines der rund
  2100 Branchings. Seit dem 30.12.2026 sind sie ein Fehler, siehe „Die Argumentliste ist immer eine Liste“.

## Gefaltete Werte emittieren

- **01.12.2026, verworfen** (nicht gebaut, nicht gemessen).
- **Idee:** Ein Aufruf, den der Checker per constant folding ausgerechnet hat (`tryFoldCall`), wird
  als Konstante emittiert statt als Aufruf: `addInteger(2 3)` zu `5` statt `addInteger(2, 3)`.
- **Begründung:**
  - Nicht reproduzierbar: Das Faltbudget gilt global pro Check-Lauf, ein erschöpftes Budget heißt
    still „nicht gefaltet“. Dieselbe Datei bekäme je nach Projekt und Prüfreihenfolge anderen Code.
  - Tests liefen über einen anderen Weg: Gefaltet wird über `functionLiteralToEvaluableJs`, ohne
    Typinformation, Dispatch und Tail-Call-Schleife. Ein gefalteter Testaufruf prüfte diesen Weg
    statt des erzeugten Codes, und die Coverage meldete die getestete Funktion als nicht gelaufen.
  - Geringer Nutzen: Reine Aufrufe mit konstanten Argumenten stehen vor allem in Tests und
    Konstanten auf oberster Ebene, die einmal beim Laden laufen. In heißem Code hängen die Argumente
    von Laufzeitwerten ab. Ein großer gefalteter Wert stünde dagegen wörtlich im Bundle.
- **Stattdessen:** Folding bleibt Sache des Checkers und macht nur Typen genauer. Der Emitter liest
  den gefalteten Typ nicht als Wert.

## Namen für anonyme Funktionen im erzeugten JS

- **01.12.2026, verworfen** (gebaut in `ffbb1a3`, danach zurückgenommen). Abgelöst am 19.12.2026 durch
  die Zuweisungsform, siehe „Namen für anonyme Funktionen per Zuweisung im Ausdruck“ oben.
- **Idee:** Callbacks, Branch-Arme, die Auswertung des Branch-Arguments und die inline erzeugten
  Listenschleifen als benannte Funktionsausdrücke ausgeben (`function updatePendingTriggers$filter2() {…}`),
  damit sie in CPU-Profilen und Stacktraces nicht als „(anonymous)“ stehen. Im yugioh-Suchprofil lagen
  32,7 % der Eigenzeit in anonymen Frames (14 % Listenschleifen, 11 % Branch-Arme, 6 % Callbacks).
  Schema: `<innerste benannte Funktion>$<aufgerufene Funktion|branch|branching|fn><Zähler>`. Ein `$` in der
  Mitte kommt in JUL-Namen nicht vor, Konflikte waren also ausgeschlossen.
- **Begründung:** Die yugioh-Suche wurde 2,7 % langsamer (95 %: +1,9 bis +3,7 %, `ab-search.js
  --base-bundle`, 14 Runden), das Bundle 4,5 % größer. Ursache ist die Funktionsart, nicht der Name: Eine
  `function`-Closure ist 8 Bytes größer als ein Arrow (Platz für `prototype`, 112 statt 104 Bytes mit
  Kontext), anonyme und benannte `function` kosten gleich viel. Die IIFEs werden je Aufruf wirklich
  allokiert, die Scavenges stiegen um 4,5 %.
- **Stattdessen:** In yugioh ordnet `scripts/bench/source-map.js` anonyme Frames über die Source Map der
  JUL-Zeile und der umgebenden Definition zu, ohne Laufzeitkosten.
- **Folge:** Branch-Arme und Listenschleifen als Anweisungen statt als IIFE auszugeben, ist damit
  aufgewertet (Punkt 1 in [js-performance-plan.md](wip/js-performance-plan.md)).

## Coverage für `jul test`

- **01.12.2026, angenommen** (umgesetzt, `jul test --coverage`).
- **Idee:** Melden, welcher JUL-Code in keinem Test läuft, vor allem welche Arme von `?`.
- **Einheit ist das Funktionsliteral**, gezählt wird jeder Aufruf. Branch-Arme sind Funktionsliterale,
  damit ist Branch-Coverage enthalten, auch für den flachen Rest nach einem Wächter. Zähler je Statement
  gibt es nicht: Ein JUL-Rumpf läuft ohne `return` mittendrin ganz durch, Zeilen werden aus den
  Funktionsliteralen abgeleitet.
- **Zähler im Emitter, verworfen: V8-Coverage.** Der Emitter bildet Arme oft nicht als eigene
  JS-Funktion ab (Dispatch, if-Blöcke, Tail-Call-Schleifen, inline Listenschleifen). V8-Daten müssten
  über jede dieser Formen auf JUL zurückgerechnet werden, ein Zähler am Rumpf zählt in jeder Form
  dieselbe Einheit. Ohne `--coverage` emittiert der Emitter nichts davon.
- **Basis der Quote** sind die instrumentierten Funktionsliterale. Arme, die der Dispatch weglässt,
  zählen nicht, der Checker meldet sie schon als unerreichbar (JUL5152).
- **Gemessen wird das ganze Projekt**, auch Dateien, die kein Test importiert (sie gehen mit 0 ein),
  ohne `*.test.jul` und ohne eingebundene `.ts`/`.js`/`.json`/`.yaml`. Kosten an yugioh: 5,4 s auf
  5,9 s.
- **Nur Bericht, verworfen: Gate mit Mindestquote, lcov, HTML-Bericht, Coverage im Playground.** In der
  Konsole steht nur die Gesamtzahl in der Schlusszeile (abgerundet, 100 % nur, wenn alles lief), Details
  zeigt VSCode über das Coverage-API des Test Explorers.

## Immer emittieren

- **17.11.2026, angenommen** (umgesetzt).
- **Idee:** Fehler halten den Emit nicht mehr auf. `jul` (Build), `jul test` und der Playground
  erzeugen JS auch aus Code mit Syntax- oder Typfehlern, nur `jul check` emittiert nicht. Die Fehler
  werden weiter gemeldet, der Exit-Code ist dann 1 („build finished with errors“, „tests finished
  with errors“). Der Schweregrad `error` heißt damit „Exit-Code 1“, nicht mehr „kein Emit“.
- **Begründung:** Im Playground sperrte ein beim Prüfen schon fehlschlagender Test (`JUL5200`) den
  Knopf „Prüfen“, und in fast jeder Übung des Tutorials ist das der Ausgangszustand. Ein Programm,
  das zum Teil kaputt ist, soll trotzdem laufen, soweit es eben läuft.
- **Was an einer Fehlerstelle gilt:** Das Verhalten ist undefiniert, sinnvolles JS wird dort nicht
  erzeugt. Zwei Dinge sind trotzdem garantiert: Der Emitter stürzt nicht ab, und die Ausgabe ist
  gültiges JS, sonst scheitert das Bündeln und auch der intakte Teil läuft nicht. Eine Lücke wird
  `undefined`, ein Import einer fehlenden Datei liefert `undefined` für jeden importierten Namen.
  Zwei Versuchsreihen mit zusammen 53 kaputten Eingaben fanden zehn Abstürze im Emitter, je einer ist
  jetzt ein Test („Emitter mit Fehlern im Code“ in `emitter.test.ts`, gültiges JS geprüft mit dem
  Parser von TypeScript).
- **Ausnahmen:** Projektfehler halten Build und Testlauf weiter auf. Ohne Einstieg gibt es nichts zu
  bauen. (Gleiche Ausgabepfade waren ebenfalls ein Projektfehler, bis der eigene Bundler die
  Ausgabe je Datei abschaffte.) Der Playground zeigt
  `JUL5200` weiter in der Fehlerliste, weil Tests dort erst auf „Prüfen“ laufen.
- **Messung:** `bench` und `bench-runtime` vor und nach dem Umbau ohne Änderung über das Rauschen
  hinaus, für fehlerfreien Code ist das erzeugte JS gleich.
- **Später möglich:** An einer Fehlerstelle statt `undefined` mit der Prüfmeldung abbrechen.

## Lernressourcen mit Compiler im Browser

- **16.11.2026, angenommen** (umgesetzt in `jul-homepage/docs`).
- **Idee:** Tutorial, Handbuch und Beispiele mit Playgrounds, die im Browser prüfen und ausführen, ohne
  Server.
- **Monaco, verworfen: VSCode im Browser** (`monaco-vscode-api`, `monaco-languageclient`). Das wäre nur
  nötig, um `server.ts` unverändert zu betreiben, und kostet mehrere MB. Stattdessen laufen die
  Feature-Module des Language Servers im Compiler-Worker, eine dünne Schicht setzt sie auf die
  Monaco-Provider um. Daraus folgt die Regel, dass diese Module nicht an der LSP-Verbindung hängen.
- **Shiki, verworfen: Prism**, der Standard in Docusaurus. Prism versteht keine TextMate-Grammatik, mit
  Shiki bleibt `jul.tmLanguage.json` der Extension die einzige Quelle, auch für Monaco.
- **Zwei Worker:** Der Compiler blockiert sonst beim Prüfen der core-lib und beim Tippen die Seite, der
  Nutzercode läuft getrennt, damit eine Endlosschleife per `terminate()` endet.
- **Im Browser wird nicht gebündelt.** Die Module bekommen Blob-URLs, die Importpfade werden im Code
  ersetzt. Eine Import-Map ging nicht, in Workern gilt sie nicht.
- **Mehrere Dateien untereinander, verworfen: Reiter.** Tutorial und Beispiele haben wenige kurze
  Dateien, so steht alles gleichzeitig im Blick, auch die schreibgeschützte Testdatei einer Übung, deren
  Testnamen die Anforderungen sind.
- **Tests auf Knopfdruck**, sonst läuft der Code nach jeder Prüfung von selbst. Die Testnamen stehen
  vorher als Checkliste der Anforderungen da, „Prüfen“ hakt sie ab.
- **Keine semantischen Tokens im Playground.** Monaco färbt im Standalone-Betrieb einen Tokentyp ohne
  Theme-Regel in der Standardfarbe statt in der Farbe der Grammatik, die Playgrounds sähen anders aus als
  die statischen Blöcke daneben.
- **Immer dunkel**, ohne Umschalter: Logo und Farben sind für dunklen Grund gemacht, jede Farbe müsste
  sonst in zwei Modi gepflegt werden.
- **Beispiele werden aus `jul-examples` erzeugt**, verworfen: von Hand kopieren. Beim Erzeugen werden sie
  gebaut, ausgeführt und getestet, damit keines veraltet.
- **Reihenfolge des Tutorials** nach Abhängigkeiten: `test` und `equal` kurz im ersten Kapitel, weil
  jede Übung Tests hat. Typen vor Verzweigung, weil auf oberster Ebene ein Name ohne Typguard den Typ
  seines Literals hat und ein Wertzweig daneben unerreichbar wäre (JUL5152). Verzweigung vor eigenen
  Funktionen, weil Zweige Funktionen sind. Klammern, Records und Tupel ohne eigenes Kapitel, sie kommen
  mit Aufrufen, Listen und Typen.

## Der deklarierte Rückgabetyp gilt immer

- **03.11.2026, angenommen** (umgesetzt).
- **Idee:** Hat eine Funktion einen deklarierten Rückgabetyp, ist er der Typ jedes Aufrufs. Der
  Rumpftyp wird nur dagegen geprüft und verlässt die Funktion nicht, auch dann nicht, wenn die
  Prüfung fehlschlägt: Der Fehler gehört an die Rückgabe, nicht an jeden Aufrufer. Ohne Deklaration
  gilt der Rumpftyp. Vorher war die Deklaration nur eine Obergrenze, der Aufruf trug den engeren
  Rumpftyp, außer bei `Any` oder Platzhaltern im deklarierten Typ. Ein rekursiver Aufruf sah damit
  einen anderen Typ als ein Aufrufer von außen.
- **Begründung:** Prinzip „Signatur statt Rumpf“ ([design-principles.md](design-principles.md),
  Klarheit): Der Typ eines Aufrufs hing an Code, der woanders steht, und Aufrufer verließen sich auf
  Zusagen, die die Signatur nicht gab. In yugioh ging so ein `PendingTrigger` als `EffectIdentifier`
  durch.
- **Messung** (Versuch vor dem Umbau, Bench yugioh): parse+check geteilt von 934 auf 635 ms,
  ungeteilt von 12,5 auf 9,9 s. `assignabilityChecks` im Checker-Snapshot von 6048 auf 5998.
- **Was stattdessen gilt:** Wer die genauere Aussage will, schreibt sie in die Signatur, mit
  `TypeOf(x)` oder bedingt mit `:?`. Eine grobe Deklaration (`:> Any`) gibt ab jetzt genau das weiter,
  das zeigt sich als `JUL5010` beim Aufrufer. Ein gefalteter Aufruf liefert weiter seinen
  ausgewerteten Wert.
- **Folgen:** Im Versuch an yugioh 3 Fehler, 37 Warnungen und 2 überflüssige `assume`. Alle ließen
  sich durch genauere Signaturen beheben (Platzhalter wie `TypeOf(values)/ElementType`, bedingt mit
  `:?`) oder waren echte Befunde, darunter der Verstoß gegen einen geschlossenen Record oben.

## Formatter: die Form folgt einem Zeichen

- **26.10.2026, angenommen** (umgesetzt, `src/formatter`, Language Server `formatting.ts`).
- **Idee:** Klammerlisten und Aufrufketten zwischen ein- und mehrzeiliger Form umstellen, ohne jedes
  Feld von Hand umzubrechen. Ein Zeilenumbruch direkt hinter der öffnenden Klammer (bei Ketten: hinter
  der Basis) macht die Form mehrzeilig, sonst ist sie einzeilig. Umbrechen heißt Enter, zusammenziehen
  heißt den Umbruch löschen (wie die „magic trailing comma“ bei Black).
- **Verworfen: eine Zeilenbreite.** Der Nutzer entscheidet die Form, der Formatter stellt sie nur her.
- **Abweichungen sind Fehler, aber vollständig geparst** (JUL1112, JUL1113): Der Baum enthält alle
  Felder, damit der Formatter sie umstellen kann. Als `error` bleibt die kanonische Form eindeutig.
  QuickFixes dafür gibt es nicht, das Formatieren deckt sie ab.
- **Durchgänge statt rekursivem Renderer:** Je Durchgang wird die äußerste falsch geformte Liste je Pfad
  neu geschrieben und neu geparst, Edits überlappen so nie. Felder werden wörtlich übernommen, nur
  verschoben.
- **Sicherheitsnetz:** Weicht der Syntaxbaum ohne Positionen nach dem Formatieren ab, bleibt der Code
  unverändert. Kommentare zwischen Feldern verhindern deshalb das Zusammenziehen, sie würden zu
  Beschreibungen.
- **Enter formatiert sofort** (`onTypeFormatting`), weil VSCode die neue Zeile zwischen zwei Feldern
  nicht tiefer einrückt. Zusammenziehen löst kein getipptes Zeichen aus, nur Format-on-save.

## Unerreichbarer Catch-all wird gemeldet

- **23.12.2026, angenommen** (umgesetzt, `applyBranchHead` in `checker/branch-coverage.ts`).
- **Idee:** Ein Catch-all (`() =>`, `Any =>`) hinter Zweigen, die beweisbar jeden Wert abdecken,
  ist unerreichbar und wird als JUL5152 gemeldet, wie der Rest eines Rumpfs an derselben Stelle.
  Lässt sich die Abdeckung nicht entscheiden (`Any` als Argument), bleibt er erreichbar.
- **Verworfen: der defensive Rückfall.** Vorher galt ein geschriebener Catch-all immer als
  erreichbar, er durfte zur Sicherheit dastehen. Er schützt aber vor nichts: Ein Wert unbekannter
  Herkunft hat den Typ `Any`, dann ist nichts beweisbar abgedeckt und der Catch-all bleibt stehen.
  Abgewehrt hätte er nur Lücken im Checker. Dafür machte er die Abdeckung blind: Kommt zu einer
  Union eine Variante dazu, landet sie still im Rückfall, ohne ihn ist sie ein Fehler (JUL5161).
- **Verworfen: der Beweis für jeden Kopf.** Er fände auch andere Köpfe, die nur nachweislich leere
  Rest-Boxen überlappen, kostete in yugioh aber 10 % mehr `assignabilityChecks` (6,33 auf 6,97 Mio.). Für
  einen Catch-all allein sind es 0,9 %. Andere Köpfe entscheidet weiter die Überlappung mit dem Rest.
- **Folgen:** In yugioh 12 neue Warnungen, alle an Catch-alls.

## Dreiwertige Antworten des Checkers als Strings

- **27.12.2026, angenommen** (umgesetzt, Typ `Ternary` in `checker/type-algebra.ts`).
- **Idee:** Zuweisbarkeit, Teilmenge, Überlappung, Integer-Bereich und gefaltetes Prädikat antworten
  mit `'yes' | 'no' | 'unknown'` statt `true | false | undefined`. Bei `boolean | undefined` kompiliert
  `!subtypeRelation(…)` und heißt „nein oder unbekannt“, abgesichert war das nur durch einen Kommentar.
  Mit Strings lehnt TypeScript jeden Vergleich mit `true`/`false` ab, beim Umbau hat es so alle
  Stellen bis auf zwei gemeldet.
- **Verworfen: die Lint-Regel** (`strict-boolean-expressions`). Das Projekt hat kein ESLint, und der
  Typ sichert die Regel ohne weiteres Werkzeug.
- **Grenze:** `if (x)` und `x !== undefined` auf einem `Ternary` kompilieren weiter. Genau daran lagen
  die zwei Stellen, die TypeScript nicht gemeldet hat (`folded` in `predicateOverlapsWith` und im
  Prädikat-Fall von `checkAssignabilityAtDepth`). `'no'` wäre dort als ja durchgegangen. Diese Formen
  meldet `scripts/check-ternary.mjs` über die TypeScript-API, es läuft als Teil von `npm run typecheck`.
- **`fitsNoCaller` bleibt `boolean`:** Es kennt nur „bewiesen“ und „nicht bewiesen“, sein Name
  sagt, wofür `true` steht.
- **Messung:** yugioh parse+check 25,8 → 26,0 s (+1 %, im Rauschen), geteilt 1,77 → 1,61 s. Die Zähler
  (`assignabilityChecks`, `upperBoundOf`) sind unverändert, der Checker entscheidet gleich.

## Ein Typ ohne Wert ist Never

- **27.12.2026, angenommen** (Konstruktoren in `syntax-tree.ts`).
- **Idee:** `List(Never)`, `Dictionary(Never)`, ein Tupel mit einer Position vom Typ `Never` und ein
  Record mit einem Pflichtfeld vom Typ `Never` sind `Never`. Typen sind Mengen von Werten, zwei Typen
  mit denselben Werten sind derselbe Typ. Eine Liste und ein Dictionary schließen das Leere aus
  (`Empty` ist ein eigener Typ), ohne möglichen Wert gibt es sie also nicht.
- **Anders als in TypeScript, Scala, Kotlin und Haskell:** Dort ist `never[]` bzw. `List[Nothing]` der
  Typ der leeren Liste und hat einen Wert. In JUL ist das `Empty`.
- **Warum normalisieren statt nur erkennen:** Ohne die Normalisierung sieht jede Stelle, die nach `Never`
  fragt, einen leeren Typ nicht. Die Gesetze der Typalgebra mit offenen Typen fanden das:
  `fitsNoCaller` meldete `List(And(Date TypeOf(u)))` mit `u: [Integer Integer]` als „passt für
  keinen Aufrufer“ in eine Union, die genau diesen Typ nennt.
- **Ausgenommen:** `Stream(Never)` ist ein Stream, der nichts liefert, und hat einen Wert. Ein optionales
  Feld vom Typ `Never` darf fehlen, der Record besteht.
- **Messung:** Zähler der core-lib leicht gesunken (`assignabilityChecks` 6354 → 6341).

## Branch-Abdeckung zerlegt einen offenen Wert nicht nach seiner Schranke

- **27.12.2026, verworfen** (`branch-coverage.ts`).
- **Idee:** Die Abdeckung bekommt die Argumente roh. Damit sie die Zweige eines Parameters `x: Or([] Integer)`
  trotzdem sieht, wird jede Stelle zu `Or(And(x []) And(x Integer))`: derselbe Wert, die Zweige an x
  gebunden, und die Schranke verlässt die Typalgebra nicht.
- **Warum nicht:** Richtig, aber teuer. In yugioh `assignabilityChecks` +21 %, `upperBoundOf` +75 %,
  Laufzeit +11 %: Jeder Schnitt ist ein neuer Typ, an dem die Caches vorbeigehen.
- **Statt dessen:** Die Stellen bleiben roh, die beiden Fragen, die Zweige brauchen, beantwortet die
  Typalgebra mit dem rohen Typ (`upperBoundsOverlap` für „für keinen Aufrufer“, `missesUncaughtChoices` für
  „trifft nur noch abgefangene Zweige“). Kosten in yugioh +0,9 % `assignabilityChecks`.

## Fuzzer als eigenes Skript, ohne Gate

- **04.10.2026, angenommen** (`scripts/fuzz.ts`).
- **Warum:** Der Language Server prüft beim Tippen ständig kaputten Code. Parser und Checker dürfen dabei nie
  werfen, müssen fertig werden und Positionen in der Datei melden. Das lässt sich für jede Eingabe prüfen,
  ohne das richtige Ergebnis zu kennen. Gefunden wurden damit falsche Positionen und eine Endlosrekursion bei
  rekursiven Records.
- **Eingaben:** zufällig veränderte Dateien aus `jul-examples`, je Runde ein bis drei Änderungen. Jede Prüfung
  läuft in einem Worker, sonst hielte eine Endlosschleife den Fuzzer selbst an.
- **Ende hinter der Datei:** Der Anfang der Zeile nach der letzten gilt als gültiges Ende, der Parser meldet
  so einen Ausdruck, dem am Dateiende etwas fehlt (`() ?`).
- **Faltbudget:** Der Fuzzer meldet auch, wenn weit mehr gefaltet wird, als `initialFoldBudget` je Datei
  erlaubt. Dann stoppt ein leeres Budget die Auswertung nicht. In der Suite steht dafür kein Test, weil schon
  das Leeren des Budgets etwa 40 ms kostet.
- **Verworfen:**
  - Teil der Suite: Er hängt an Zufall und Laufzeit und braucht Sekunden statt Millisekunden. Ein Fund kommt
    stattdessen als Beispiel in die Suite.
  - Von der Abdeckung gesteuertes Fuzzing (Jazzer.js): eine Abhängigkeit mehr, veränderte echte Dateien
    genügten für Funde. Nicht ausprobiert.

## Mutationstest als eigenes Skript, ohne Gate

- **27.12.2026, angenommen** (`scripts/mutate.ts`, Übersicht in [testnetz.md](testnetz.md)).
- **Warum:** Abdeckung zeigt, welcher Code läuft, nicht, ob ihn ein Test prüft. Die erste Stichprobe
  (180 Mutanten) ließ 53 unbemerkt. Dahinter steckten zwei Bugs: Das Constant Folding verwechselte
  Aufrufe mit verschiedenen Funktionen als Argument, und `slice` auf einem Tupel mit offener Grenze hatte
  den Typ der Elemente statt einer Liste.
- **Verworfen:**
  - Gate oder Zielquote: Ein Teil der Mutanten ändert kein Verhalten (Cache, Schnellpfad). Eine Quote
    verlangt dafür Tests, die nichts prüfen.
  - Stryker: eine Abhängigkeit mehr für das, was Suche über den TypeScript-Baum, Kopie des
    Arbeitsverzeichnisses und Aufruf der Suite schon leisten. Nicht ausprobiert.

## Ein Schnitt mit einem offenen Typ bleibt stehen

- **28.12.2026.** `And(TypeOf(x) Or([] List(Any)))` wird beim Bauen nicht zu `TypeOf(x)`, auch wenn die
  Schranke von `x` in der Union liegt. Dass ein `x` darin liegt, beweist die Zuweisbarkeit: Mit der Schranke
  `Or(A B)` ist `x` die Vereinigung aus `And(A x)` und `And(B x)`, jeder Teil darf in einem anderen Zweig des
  Ziels liegen.
- **Verworfen: beim Bauen zusammenfassen.** Am Aufruf kann für `TypeOf(x)` auch `Any` eingesetzt werden, dann
  trägt nur noch der andere Teil des Schnitts Wissen. `mapDictionary` schreibt seinen Rückgabetyp deshalb so
  und ergab mit einem Argument vom Typ `Any` danach eine `List` statt eines `Dictionary`.

## Verzweigung über Any ohne Auffangzweig enthält Error

- **Seit dem 02.01.2027 ein Fehler** statt `Error` im Typ („Eine Verzweigung muss jeden Wert fangen“).
- **28.12.2026.** `(x: Any) => x ?` mit nur `[1] => 2` hat den Typ `Or(2 Error)`, wie bei einem Wert mit
  bekanntem Typ. Vorher zählte `Any` als abgedeckt, weil nichts entschieden sei. Entschieden ist es aber: `Any`
  kann jeder Wert sein, auch einer, den kein Kopf nennt.
- **Kosten:** keine neue Meldung in yugioh und jul-examples.
- **Ausnahme:** Hat ein Argument schon einen gemeldeten Fehler, kommt kein `Error` dazu, das wäre ein Folgefehler.

## Typfunktionen ohne Laufzeitfassung sind ausgewertet ein Fehler

- **28.12.2026.** `Concat`, `MapElements`, `Add`, `Subtract` und `FloatResult` rechnet nur der Checker. Wo der
  Emitter den Typ ausschreibt (Definition, Parametertyp, Zweigkopf), meldet der Checker JUL5158. Erlaubt sind sie,
  wo der Typ im JS nicht vorkommt: im Rückgabetyp, im Typ einer Definition und in einem Funktionstyp.
- **Verworfen: eine Laufzeitfassung.** Sie müsste die Rechnung des Checkers ein zweites Mal pflegen, und für
  `MapElements` fehlen der Runtime die Rückgabetypen der Funktionen.

## Unbenutztes und Durchfallen meldet TypeScript, kein ESLint

- **30.12.2026, angenommen** (`tsconfig.json` der drei Projekte): `noUnusedLocals`, `noUnusedParameters`,
  `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noImplicitOverride` sowie unerreichbarer Code und unbenutzte
  Labels als Fehler. Ein Parameter, den eine Signatur verlangt, heißt `_name`. In Compiler und Language Server
  meldet Unbenutztes nur der Typecheck, nicht der Build.
- **Anlass:** `noFallthroughCasesInSwitch` fand einen Fehler in `parseJson`: Eine nicht geschlossene Liste fiel in
  den Zweig für Objekte und meldete das falsche Zeichen. Die Tests prüften nur, dass ein Fehler kommt.
- **Verworfen: ESLint** mit `typescript-eslint`. Ein Probelauf (15 s für den Compiler, 5 s für den Language Server)
  lieferte vor allem Rauschen (947-mal `!`, Hunderte Meldungen zu `any`), und in den angesehenen Treffern keinen
  Fehler, den TypeScript nicht auch meldet. Am ehesten lohnte `no-floating-promises` (4 Treffer in `server.ts`).
- **Zurückgestellt: `exactOptionalPropertyTypes`** (152 Treffer), ein eigener Umbau.

## `aggregate$`: Zustand aus einem Strom (31.12.2026)

Anlass war Tic-Tac-Toe: Ein Zustand aus Änderungen ließ sich nur mit einem Subscriber bauen, der in eine zweite Quelle schreibt.

- **Angenommen** (umgesetzt): `aggregate$(source$ AccumulatorType initialValue callback)`. Name nach [naming.md](naming.md). **Verworfen:
  `scan$`**, ein zweites Wort für dieselbe Operation.
- **Der `callback` läuft auch auf dem Startwert der Quelle,** wie bei `map$`. Ein Ereignisstrom beginnt mit `[]`. **Verworfen: den ersten Wert
  überspringen.** Er ginge bei Quellen verloren, deren erster Wert zählt, und `createStream` verlangte trotzdem einen Startwert, dann eben eine
  erfundene Aktion.
- **Keine eigene Art von Ereignis-Streams.** Ein Stream verwirft einen Wert, der dem vorigen gleicht. Ein Ereignis mit eigener Identität gleicht
  keinem anderen, ohne Identität muss es wiederholbar sein. Grenzen: Beim Ableiten kann die Identität verloren gehen, und lokale Ereignisse haben
  keine von selbst. Das native Tic-Tac-Toe faltet seine Tasten deshalb nicht: Zweimal „unten“ käme nur einmal an.
- **Beispiele:** `jul-examples/ui/tic-tac-toe` faltet Aktionen, `jul-examples/ui/pixel-board` überträgt Deltas von einem Server. Server und Client
  stehen dort in `.ts`-Dateien, die Sprache ist dafür nicht ausgebaut.

## Namen der Builtins und `$` als Regel (02.01.2027)

Die Regeln stehen in [naming.md](naming.md), ein Test prüft sie an der core-lib. Vorbild für die Verbliste mit Zusagen war Blood.

- **`$` ist in Programmen Pflicht,** als Warnung (JUL2601). Es ist die einzige Namensregel, die etwas über den Typ sagt, sie
  braucht keine Wortlisten. **Verworfen: die übrigen Regeln auch in Programmen prüfen.**
- **`equal`, `greaterInteger` und `greaterFloat` bleiben** ohne `is`. Sie stehen an der Stelle von Operatoren, `x.equal(3)`
  liest sich schon als Frage. Die meisten Sprachen haben dafür Operatoren und stellen die Frage nicht.
- **`ElementType` bleibt auch bei Dictionary** (vorerst). Ein Name für den Werttyp beider Container. Gegen `FieldType`: Bei
  einem Record hat jedes Feld seinen eigenen Typ, und `MapElements`, `ElementAt`, `WithElementAt` gelten für beide.
- **Aus Blood nicht übernommen:** `sort` gegen `sorted` (JUL ändert keine Werte), `as_` und `into_` (beschreiben Leihen und
  Übernehmen), den Namensraum weglassen (Builtins sind global), `len` und `id` als Kurzformen.
- **`any` statt `exists`: verworfen,** es läse sich wie der Typ `Any`.

## Felder eingebauter Typen stehen in der core-lib (24.11.2026)

Anlass war `Error/message`: Das Feld war in der Typalgebra fest verdrahtet, Go to Definition und Hover hatten kein Ziel.

- **Angenommen** (umgesetzt). `native(Type [message: Text])` nennt als zweites Argument (`Fields`) die Felder der Instanzen. So
  deklariert sind `Error` und `Fraction`. Beide bleiben nominal: Ein Record `[message = §x§]` ist kein `Error`, ein `Error` passt nicht auf
  `[message: Text]`.
- **`native` ersetzt `nativeFunction` und `nativeValue`.** Eine Signatur ist auch nur ein Typ, ein Konstrukt genügt.
- **Ein Stream hat keine Felder,** den aktuellen Wert liefert `getCurrentValue`. Mit einem Stream arbeitet man sonst auch nur über
  Funktionen. Der Name `getValue` ist als Parametername verbreitet, und ein Builtin lässt sich nicht verdecken (JUL3203).
- **Verworfen: `Fields` als Typfunktion**, damit `getValue` ein Feld des Streams bleibt. Neue Mechanik in der Typalgebra für ein einziges
  Feld. Zu entwerfen erst, wenn ein Typ Daten trägt, die von seinem Parameter abhängen.
- **Verworfen: `completed` als Feld des Streams.** Der Wert ändert sich, ein Feldzugriff gilt aber als rein.
- **Verworfen: `length` als Feld einer Liste.** Die Funktion `length` kennt die genaue Länge, das Feld wäre nur `Integer`. Außerdem ist `/` auf
  einer Liste ein Zugriff per Index.
- **Verworfen: `Error` als Schnitt aus nominalem Kern und Record.** Die Verengung `x ? [Error] => …` müsste einen Schnitt abziehen, ob das
  überall sauber aufgeht, ist offen. Der Record ist außerdem geschlossen, ein JS-Error hat weitere Felder (`stack`).
- **Verworfen: ein eigenes `nativeType`.** Typen sind Werte, die Sprache trennt sie sonst nirgends.
- **Verworfen: `Fields` als erstes Argument.** Dort steht der Typ des Werts selbst, `Error` läse sich als Record. Weglassen geht nur hinten.
- **Verworfen: nur im Language Server auf `Error = …` springen.** Das landet beim Typ statt beim Feld und ergänzt eine Sonderbehandlung.

## Ältere Entscheidungen

Bisher in den Themendokumenten verstreut, hier nur mit Kurzbegründung und Verweis.

- **Schnitt aus Wert und Typguard bei `name: T = wert`: verworfen.** Die Anzeige hätte den Typguard
  zeigen müssen, der Checker hätte also anders gerechnet, als Hover und Meldungen sagen. Es gilt
  „Signatur statt Rumpf“ ([design-principles.md](design-principles.md)).
- **`httpRequest$` mit zwei Streams (`progress$`, `response$`): verworfen.** Offen bliebe, welcher beim
  Beenden die Anfrage abbricht, und der Typ wird umständlicher ([backlog/http-request.md](backlog/http-request.md)).
- **Compiler-Fehler für einen `[Integer]`-Branch vor `[Float]`: verworfen**, er würde gültigen Code
  ablehnen. **Float anders darstellen (Box oder Brand): verworfen**, das verschiebt die Kosten auf Float
  und erschwert Interop ([integer-darstellung.md](integer-darstellung.md)).
- **Laufzeit-Optimierungen ohne Gewinn:** `equal`, `not` und `getElement` ausschreiben, `add` ohne
  Rest-Parameter, Index nur bei Bedarf (`fn.length`), Spreads als Literal ausschreiben, Schlüssel
  alphabetisch sortieren. Messungen in [js-performance-plan.md](wip/js-performance-plan.md), „Gemessen, kein
  Gewinn“.
