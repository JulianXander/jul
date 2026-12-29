# Ziele und Importe

Entwurf, keine Entscheidung. Frage: Wie bindet ein Projekt Code ein, den es nur für ein Ziel gibt, wenn neben Node und Browser
native Programme dazukommen?

## Stand

- `import` nimmt `.jul`, `.json`, `.yaml`, `.ts` und `.js`. Steht `native` unter den Zielen, ist ein Import von `.ts` oder `.js` ein Fehler
  (JUL3187). Einen Weg, für native etwas anderes einzubinden, gibt es noch nicht.
- In yugioh braucht die ganze Spiellogik (`game-logic.jul` samt Importen, 7 Dateien) nur einen solchen Import, `shuffleArray` und
  `includesText` aus `native-util.ts`.
- Die Config nennt die Ziele (`targets` mit `platform`), der Code kann sie nicht sehen.
- `runJs`, `httpTextRequest$`, `httpBlobRequest$` und `Blob` stehen in der core-lib, als gäbe es sie überall.

## Was unabhängig vom Weg gilt

- `.jul` und Daten (`.json`, `.yaml`) gehen auf jedem Ziel.
- `.ts` und `.js` gehen nur auf Zielen, die JS ausführen, und sind sonst ein Fehler am Import. Das gilt für die ganze Importkette:
  Eine `.jul`-Datei, die eine `.ts`-Datei braucht, ist nativ ebenso wenig brauchbar.
- Ein Projekt mit mehreren Zielen wird für jedes geprüft. Ein Fehler nennt das Ziel, für das er gilt.

## Zwei Wege

**A. Zweig im Code.** Das Ziel ist ein Wert, den der Compiler kennt.

```jul
showImage = (image: Image) :> [] =>
	target ?
		[§browser§] => import(§./image-browser.ts§)/showImage(image)
		[§native§] => import(§./image-native.c§)/showImage(image)
```

**B. Eine Datei je Ziel.** Die Signatur steht einmal in JUL, der Import nennt keine Endung. Der Compiler nimmt die Datei des Ziels und
prüft sie gegen die Signatur, eine fehlende ist ein Fehler. Die Schreibweise ist nur ein Beispiel.

```
image.jul            Signatur von showImage
image.browser.ts     Implementierung für den Browser
image.native.c       Implementierung für native
```

| | A. Zweig im Code | B. Datei je Ziel |
|---|---|---|
| Signatur | je Zweig aus der fremden Datei, sie können auseinanderlaufen | einmal, jede Datei wird dagegen geprüft |
| Neues Ziel | jeder Zweig im Projekt muss angefasst werden | eine Datei je Modul |
| Lesen | alle Fassungen nebeneinander, bei vielen Zielen lang | der Aufrufer sieht nichts vom Ziel |
| Kleine Unterschiede (ein Pfad, eine Konstante) | eine Zeile | eine eigene Datei für eine Zeile |
| Checker | muss Importe in Zweigen anderer Ziele übergehen | keine neue Regel für Verzweigungen |

## Andere Sprachen

| Sprache | Weg |
|---|---|
| Kotlin Multiplatform | B: `expect` im gemeinsamen Code, `actual` je Ziel, der Compiler verlangt jede Fassung |
| Go | B: Dateiendung `_linux.go` oder eine Zeile `//go:build`. Dass die Signaturen gleich sind, fällt erst beim Bauen des jeweiligen Ziels auf |
| Rust | A: `#[cfg(target_os = …)]` an Definitionen und Modulen. Ausgeschlossener Code wird nicht typgeprüft |
| Zig | A: `if (builtin.os.tag == .linux)`, zur Übersetzungszeit entschieden, der andere Zweig wird nicht ausgewertet |
| Gleam | B im Kleinen: `@external(erlang, …)` und `@external(javascript, …)` an einer Signatur |
| Roc | Die Anwendung hat gar keinen fremden Code, den liefert allein die Plattform, auf der sie aufbaut |

A und B schließen sich nicht aus. Rust, Zig und Go zeigen den Preis, wenn nur das gebaute Ziel geprüft wird: Der Code der übrigen
bricht unbemerkt.

## Neigung

- **Fremder Code immer über B.** Die Signatur steht einmal, der Compiler findet jede Lücke, und der Aufrufer bleibt für alle Ziele gleich.
- **A nur für Unterschiede im Verhalten,** ohne fremde Importe im Zweig, und erst, wenn ein realer Fall ihn verlangt.
- **Die core-lib nutzt denselben Weg:** Grundfunktionen als Signatur in JUL, die Implementierung als Datei je Ziel. HTTP, `runJs` und
  `Blob` ziehen in eine Bibliothek für JS-Ziele um.

## Editor

„Gehe zu Definition“ zeigt bei einem Builtin die Signatur in der core-lib, „Gehe zu Implementierung“ die Stelle in der Runtime. Gibt es
mehrere Ziele, kommt eine Auswahl dazu.

## Vorschlag

Er führt Neigung und offene Fragen auf eine Regel zurück: **`native(Typ)` ist auch in Projekten erlaubt, und die Implementierung steht in der
gleichnamigen Datei daneben.** So funktioniert die core-lib schon.

```
random.jul     shuffle = native((values: List(Any)) ~> List(Any))
random.ts      für Node und Browser
random.c       für native
```

Der Aufrufer schreibt `(shuffle) = import(§./random.jul§)`, für jedes Ziel gleich.

| Frage | Vorschlag | Warum |
|---|---|---|
| Name der Datei | Die Endung entscheidet: `.ts`/`.js` für Ziele mit JS, `.c` für native | keine neue Schreibweise |
| Node und Browser verschieden | `random.browser.ts` geht vor `random.ts` | die gemeinsame Datei ist der Normalfall |
| Betriebssystem und Prozessor | nicht im Dateinamen, das regelt C mit `#ifdef` | Unterschiede liegen dort im C-Code |
| Bibliothek nur für ein Ziel | dieselbe Regel: Fehlt die Datei für ein Ziel, ist der Import dort ein Fehler | kein eigener Begriff für „Bibliothek je Ziel“ |
| HTTP, `runJs`, `Blob` | ziehen aus der core-lib in mitgelieferte Module, für die es nur `.ts` gibt | `jul check` meldet sie dann bei native von selbst |
| Eigener C-Code in Projekten | erlaubt. Der Compiler erzeugt aus der Signatur eine Header-Datei, die der C-Code einbindet | eine falsche Signatur fällt beim Übersetzen auf, nicht zur Laufzeit |
| `.ts` direkt importieren | bleibt erlaubt, ist bei native ein Fehler | reine Browser-Projekte brauchen keine zweite Datei |

Kosten: Bei `.ts` muss der Compiler die Typen der Datei gegen die Signatur prüfen, und eine Funktion mit zwei Fassungen steht in drei
Dateien. `Blob` ist heute ein eingebauter Typ des Checkers und lässt sich nicht einfach verschieben, dafür braucht es Typen, die ein Modul
deklariert, ohne ihren Aufbau zu nennen.

## Offene Fragen

1. Gilt der Vorschlag, also `native` außerhalb der core-lib?
2. Wie importiert ein Projekt ein mitgeliefertes Modul (`import(§jul/http§)` oder anders)? Pakete für JUL gibt es noch nicht.
3. Wie deklariert ein Modul einen Typ wie `Blob`?
