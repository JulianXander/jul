# Undurchsichtige Fremdtypen aus TypeScript

Entwurf, nichts entschieden. Anlass ist Fund 62 in `yugioh/docs/jul-findings.md`. Stand der
Beobachtungen: 2026-12-29.

## Ausgangslage

Der TS-Import übersetzt Typannotationen rein syntaktisch, ohne TypeChecker (`typescript-parser.ts`). Was
er nicht kennt, wird `Any`, ohne Meldung am Import:

| In der TS-Signatur | heute in JUL |
|---|---|
| `KeyboardEvent`, `HTMLElement` (Typen der Umgebung) | `Any` |
| `KeyboardEvnt` (Tippfehler) | `Any` |
| `class` und `interface` mit Methoden, derselben Datei | `Any` |
| ein mit `import` geholter Typ | `Any` |
| `Map<string, bigint>`, `Promise<bigint>`, `Date` | `Any` |
| Tupel, Schnitt (`A & B`) | `Any` |
| `KeyboardEvent \| undefined` | `Any`, ein unübersetzbares Glied nimmt die ganze Union mit |

Das öffentliche Handbuch nennt diese Regel („Alles andere wird `Any`“), am Code sieht man sie nicht. Folgen:

- **Felder ungeprüft:** `event/kye` ist `Any`. Ein Fehler (JUL5010) kommt erst dort, wo ein genauer Typ
  verlangt wird, in einer Verzweigung gar nicht.
- **Argumente ungeprüft:** Eine TS-Funktion mit dem Parameter `HTMLElement` nimmt in JUL auch `5`.
- **Nicht umgewandelte Integer:** Ein `bigint` in so einem Wert bleibt `1n`, weil die Umwandlung an der
  Grenze den Typ braucht. Liest JUL das Feld, ist der Wert kein `Integer` (Fund 103).

Das geschriebene `any` und das ungewollte sind derselbe Typ. Sie zu trennen ist Empfehlung 1 in
[kritische-bewertung.md](kritische-bewertung.md), dieser Entwurf tut es für die TS-Grenze.

## Vorschlag

Ein TS-Typ, den JUL nicht übersetzen kann, wird ein **Fremdtyp**: ein Typ mit Namen, von dem JUL sonst nichts
weiß.

```ts
export function elementById(id: string): HTMLElement { … }
export function setText(element: HTMLElement, text: string): void { … }
```
```jul
element = elementById(§status§)   # HTMLElement
element.setText(§fertig§)         # ok, derselbe Fremdtyp
setText(5 §fertig§)               # Fehler: nicht bewiesen, dass 5 ein HTMLElement ist (Frage 2)
element/innerText                 # Fehler: Felder eines Fremdtyps kennt JUL nicht
```

| Vorgang | Fremdtyp |
|---|---|
| binden, in List oder Record legen, zurückgeben, an JUL-Funktionen reichen | erlaubt |
| an eine TS-Funktion reichen, die denselben Fremdtyp verlangt | erlaubt |
| an `Any` zuweisen | erlaubt, wie jeder Typ |
| `Any` an einen Fremdtyp zuweisen | Fehler JUL5010, wie bei jedem genauen Typ |
| Feld- oder Indexzugriff | Fehler |
| Interpolation, `toJson` | Fehler, soweit die Signatur dort nicht `Any` verlangt |

Wer ein Feld braucht, liest es in TS und gibt einen übersetzbaren Typ zurück, so wie `dom.ts` in yugioh statt
des `KeyboardEvent` den Alias `KeyDown` weiterreicht.

**`any` und `unknown` bleiben `Any`.** Das ist der geschriebene Ausweg für alles, was JUL frei lesen soll.

### Vorher mehr übersetzen

Undurchsichtig soll nur sein, was JUL wirklich nicht versteht. Sonst trifft die Strenge vor allem harmlose
Datentypen. Ein `interface` mit reinen Feldern übersetzt der Import schon (29.12.2026), mit Methoden,
Aufrufsignaturen oder Typparametern bliebe es ein Fremdtyp. Dafür fehlt noch:

- **Typen aus anderen `.ts`-Dateien des Projekts** über den vorhandenen Modulauflöser. Heute übersetzt der
  Parser eine Datei für sich, das verlangt also einen Schritt nach dem Laden der Abhängigkeiten.
- **Tupel** `[A, B]`, die JUL direkt kennt.
- **`Date`**, das in JUL schon einen eigenen Typ hat. Zu prüfen ist, ob ein veränderliches JS-`Date` dafür
  taugt.

Das ist auch ohne Fremdtypen nützlich und kann zuerst kommen.

## Offene Fragen

### 1. Wann sind zwei Fremdtypen gleich?

Vorschlag: nach der **Deklaration**, nicht nach dem Namen allein. Ein Typ der Umgebung (`HTMLElement`) ist in
allen Dateien derselbe. Ein Typ aus einer Datei oder einem Paket gehört zu dieser Quelle, zwei verschiedene
`Point` sind also verschieden. Typargumente zählen mit: `Map<string, bigint>` ist nicht
`Map<string, string>`. Verglichen werden sie nur auf Gleichheit, weil JUL ihre Varianz nicht kennt.

### 2. Vererbung

`HTMLButtonElement` ist in TS ein `Element`, für JUL wären es zwei fremde Namen. Das ist der stärkste Einwand,
und `jul-examples/ui` zeigt ihn: `elementById` liefert dort `Element`, die Funktionen verlangen `HTMLElement`,
`HTMLInputElement`, `HTMLButtonElement` und `HTMLDialogElement`.

- **Nach unten** (`Element` an `HTMLInputElement`): Auch TS lehnt das ab. Der Fehler wäre berechtigt, der
  Cast gehört in die TS-Datei (`elementById` liefert den genauen Typ).
- **Nach oben** (`HTMLButtonElement` an `Element`): In TS richtig, in JUL ein falscher Fehler. „Nicht
  entscheidbar“ darf nach den [Designprinzipien](../design-principles.md) nie zu „passt nicht“ werden.

| Variante | Für | Gegen |
|---|---|---|
| **A:** verschiedene Fremdtypen sind `unknown` zueinander, also „nicht beweisbar“ (JUL5010) statt „passt nicht“ | die Meldung behauptet nichts Falsches, kein Wissen über TS nötig | auch der berechtigte Fall nach oben ist ein Fehler |
| **B:** immer Fehler | einfach, scharf | falsche Fehler, verstößt gegen das Prinzip |
| **C:** Basistypen aus `lib.dom.d.ts` und den Projektdateien lesen | genau | Parsen einer sehr großen Datei je Lauf oder eine erzeugte Tabelle, die mit der TS-Version veraltet |

**Neu zu bewerten:** Die Empfehlung war A, solange JUL5010 nur warnte. Seit dem 29.12.2026 ist es ein Fehler, und eine Verzweigung
hilft hier nicht, weil es den Typ zur Laufzeit nicht gibt (Frage 3). Mit A bräuchte jeder Fall nach oben eine eigene TS-Funktion mit
dem genauen Typ, sonst bleibt nur C.

Dasselbe gilt für einen gewöhnlichen JUL-Typ (`5` an `HTMLElement`): Ein Fremdtyp kann ein
Alias auf `string` oder `number` sein, aus einem Paket (`type Id = string`) wie aus der Umgebung
(`BodyInit` enthält `string`). JUL sieht nur den Namen und kann „passt nicht“ nicht beweisen, also auch hier
JUL5010. „Passt nicht“ wäre erst mit Variante C möglich.

### 3. Prüfung zur Laufzeit

Ein TS-Interface gibt es zur Laufzeit nicht. Eine Prüfung `value ? [HTMLElement] => …` hat also nichts, womit
sie prüfen könnte. JUL kennt den Fall schon bei der Signatur einer Funktion: Ein Kopf, der etwas verlangt, das
die Laufzeit nicht sieht, ist ein Fehler, außer das Argument garantiert es (`runtime-match.ts`). Vorschlag:
dieselbe Regel.

`Or([] HTMLElement)` lässt sich trotzdem verzweigen, wenn der andere Zweig geprüft wird:

```jul
element ?
	[Empty] => …
	() => …        # HTMLElement
```

Dass der Rest hier `HTMLElement` ist und nicht noch Empty enthält, stimmt nur, wenn der Zweig Empty wirklich
abfängt. Das tut er. Der Checker darf aber umgekehrt nicht schließen, `[Empty]` träfe einen Fremdtyp nie: Der
Alias aus einem Paket kann `undefined` enthalten. Überlappung mit jedem anderen Typ ist deshalb `unknown`,
und der Dispatch bleibt beim vollen Test, solange die Laufzeitart nicht bekannt ist.

Ein Zweigkopf `[HTMLElement]` ist zur Laufzeit nicht prüfbar. Der Cast gehört nach TS.

### 4. `equal`

Ein Objekt einer fremden Klasse ist zur Laufzeit nur sich selbst gleich
([entscheidungen.md](../entscheidungen.md), „Ein `equal` nach Wert“). Ein Fremdtyp kann aber auch ein Interface für
ein einfaches Objekt sein, das nach Feldern verglichen wird. Vorschlag: `equal` auf Fremdtypen erlauben und
nicht falten, wie bei Funktionen und Streams.

### 5. Wie heißt der Typ in JUL-Code?

Eine JUL-Funktion, die ein Element nimmt, will den Typ nennen:

```jul
bindText = (element: HTMLElement text: Text) => …
```

`HTMLElement` ist in JUL nicht definiert. In `jul-examples/ui/dialog` steht der Parameter deshalb ohne Typ, ist
also `Any`, und jede Weitergabe an TS würde mit Fremdtypen warnen. Ohne eine Antwort hierauf ist das Ganze
im Alltag lästig.

- **Exportierte Typen importieren:** `(HTMLElement setText) = import(§./dom.ts§)`, wenn `dom.ts` den Typ
  exportiert (`export type Element = HTMLElement`). Passt zu „Werte und Typen im selben Namensraum“ und
  hilft auch bei übersetzbaren Typen. Der Typ hat aber keinen JS-Wert, der Emitter muss ihn erzeugen.
- **Über die Funktion:** `TypeOf(elementById)/ReturnType`. Braucht nichts Neues, liest sich schlecht.
- **Eigene Deklaration in JUL** wie `external` in ReScript: doppelt zu TS, verworfen.

Empfehlung: exportierte Typen importieren.

### 6. Unbekannte Namen

`KeyboardEvnt` soll auffallen. Ohne TypeChecker weiß der Parser nur, was in der Datei deklariert, importiert
oder Typparameter ist. Ob der Rest ein Typ der Umgebung ist, sagt nur eine Namensliste.

- **Keine Prüfung:** Der Tippfehler wird ein Fremdtyp. Er fällt auf, sobald er auf den richtigen trifft, und
  im Editor meldet ihn TypeScript selbst.
- **Namensliste aus den `lib`-Dateien von TypeScript**, beim Bauen des Compilers erzeugt. Eigene globale Typen
  (`declare global`, `@types/…`) fehlen darin, ein unbekannter Name dürfte also nur eine Warnung sein.

Empfehlung: zuerst ohne Prüfung.

## Was sich im Compiler ändert

- **Parser:** Statt `Any` liefert `tsTypeToJulType` für eine unbekannte Referenz einen Knoten für den Fremdtyp.
  Eine Union mit einem solchen Glied bleibt damit erhalten.
- **Typalgebra:** eine neue Typart mit Quelle, Name und Typargumenten, in jedem `switch` über `julType`.
  Zuweisbarkeit und Überlappung nach Frage 1 und 2.
- **Umwandlung an der Grenze** (`getTsConversionSpec`): Ein Fremdtyp geht unverändert durch. Ein `bigint`
  darin sieht JUL nie, es kommt also auch kein `1n` mehr auf diesem Weg herein. In einer Union mit
  `bigint` (`bigint | Id`) bleibt offen, ob ein `bigint` umgewandelt werden darf.
- **Reinheit:** Ein Fremdtyp kann eine Funktion sein. Für die Argument-Regel zählt er wie `any`.
- **Anzeige:** Hover und Meldungen zeigen den TS-Namen.
- **Doku:** Tabelle und Regel „Alles andere wird `Any`“ im Handbuch.

## Betroffener Code

- **yugioh:** Nur `getInputValues(element: HTMLElement)` in `dom.ts` hat einen Fremdtyp in der exportierten
  Signatur (Textsuche). Die vier Aufrufe in `main.jul` übergeben `sender`, der als `any` ankommt, und bekämen
  JUL5010. Umstellung: `sender` in `Listener` als `HTMLElement` typisieren. Mit einem Parameter in
  `processUiEvent`, der den Typ nennt, hängt das an Frage 5.
- **jul-examples:** `ui/dialog`, `ui/dynamic-form` und `ui/tic-tac-toe` reichen DOM-Elemente zwischen
  TS-Funktionen (Frage 2). `ui/todo-list` liest `sender/parentElement` und verwendet dafür `any`, das bleibt
  erlaubt.

## Andere Sprachen

Aus dem Gedächtnis, vor einer Entscheidung nachzuschlagen:

| Sprache | Fremder Typ | Zugriff auf Felder |
|---|---|---|
| Gleam | Typ ohne Konstruktor | externe Funktion oder Decoder |
| ReScript | abstrakter Typ | `external` je Feld, ungeprüft |
| PureScript | `foreign import data` | Fremdfunktion oder Decoder |
| Elm | keiner, nur JSON-Werte | Decoder, immer geprüft |
| Kotlin/JS | `external interface`, daneben `dynamic` | deklarierte Felder, ungeprüft |

Gemeinsam ist ihnen, dass der Programmierer den fremden Typ selbst hinschreibt. JUL leitet ihn aus der
TS-Signatur ab, das ist weniger Arbeit, bringt aber Vererbung (Frage 2) und den Namen (Frage 5) als
eigene Probleme mit.

## Alternativen

- **Warnung am Import, Typ bleibt `Any`:** viel kleiner, beseitigt nur die Stille. Der Wert bleibt
  ungeprüft, und bei DOM-Typen ohne Ausweg müsste jede Stelle begründet oder auf `any` geändert werden.
  Taugt als Zwischenstufe.
- **DOM-Typen vollständig übersetzen:** in Fund 62 abgewogen und abgelehnt. DOM-Objekte sind veränderlich,
  haben Getter und Methoden, ein JUL-Record ist ein unveränderlicher Wert.
- **Nichts tun:** Die Regel steht im Handbuch, und in yugioh gibt es gerade keinen Fehler daraus.

## Einschätzung

Für den Vorschlag spricht, dass er die Lücke an der Quelle schließt. Dagegen spricht der Umfang: eine
nominale Typart in einer strukturellen Sprache, dazu importierbare Typen. Der reale Druck ist klein, in
yugioh hat eine Stelle in TS gereicht.

Möglicher Weg in Stufen, jede für sich brauchbar:

1. Mehr übersetzen: Typen aus anderen Dateien, Tupel (`interface` ist erledigt).
2. Exportierte TS-Typen importierbar machen (Frage 5).
3. Fremdtyp statt `Any`, mit `unknown` zwischen verschiedenen Fremdtypen (Frage 2, Variante A).

Entscheidend vor Stufe 3 sind die Fragen 2 und 5. Fällt eine davon schlecht aus, ist die Warnung am Import die
bessere Lösung.
