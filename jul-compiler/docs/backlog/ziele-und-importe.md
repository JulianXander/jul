# Ziele und Importe

Entwurf, keine Entscheidung. Frage: Wie bindet ein Projekt Code ein, den es nur für ein Ziel gibt, wenn neben Node und Browser
native Programme dazukommen?

## Stand

- `import` nimmt `.jul`, `.json`, `.yaml`, `.ts` und `.js`, auf jedem Ziel. Ein natives Programm kann TypeScript nicht ausführen.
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

Fällt der JS-Text aus der core-lib weg, zeigt „Gehe zu Definition“ nur noch die Signatur. „Gehe zu Implementierung“ springt dann in die
Datei des Ziels, bei mehreren Zielen mit Auswahl. Das soll stehen, bevor der Text entfällt. Dafür muss der TypeScript-Quelltext der
Runtime mitgeliefert werden, bisher ist es nur das übersetzte JS.

## Offene Fragen

1. Wie heißt die Datei je Ziel, und reicht `platform` oder braucht es Betriebssystem und Prozessor?
2. Dürfen sich Node und Browser eine Datei teilen (`image.js-targets.ts`), oder steht der gemeinsame Code in einer dritten?
3. Wie importiert ein Projekt eine Bibliothek, die es nur für ein Ziel gibt (Bild und Tasten auf dem R36S)?
4. Dürfen Projekte und Pakete eigenen nativen Code mitbringen, oder nur die mitgelieferten Bibliotheken? Eine Signatur zu C wird
   geglaubt, ein Irrtum darin ist ein falscher Speicherzugriff.
5. Was gilt für ein Projekt mit nur einem Ziel: Darf es fremden Code wie heute direkt importieren?
