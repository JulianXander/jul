# Plan: Kompilieren für den R36S (ArkOS)

Angelegt am 29.12.2026. **Stand:** Schritt 3 bis auf die Bibliotheken je Ziel und Schritt 4 sind umgesetzt (`src/emitter/c/`, `runtime.c`). Schritt 1
kommt zum Schluss (Entscheidung vom 30.12.2026), bis dahin läuft alles unter Windows. Von Schritt 5 gibt es Texte, Listen, Dictionaries, Funktionen als Wert und Errors mit Referenzzählung, dazu Float.

**Ziel:** `jul` baut aus einem JUL-Projekt ein natives Programm, das auf dem R36S aus dem Menü „Ports“ startet, ein Bild
zeigt und auf die Tasten reagiert.

**Nicht Teil des Plans:** 32-Bit-Programme, eine Veröffentlichung bei PortMaster und die heutige Oberfläche von yugioh, die auf dem
DOM aufbaut.

## Das Gerät

| | Bekannt | Quelle |
|---|---|---|
| Prozessor | RK3326, aarch64, optimieren mit `-mcpu=cortex-a35` | [mkxp-z-r36s](https://github.com/adarmiento/mkxp-z-r36s) |
| Speicher | 1 GB | [nfsu2-recompiled-r36s](https://github.com/manuelpllull/nfsu2-recompiled-r36s/blob/main/ports/r36s/package/README.md) |
| Bild | 640×480 über KMS/DRM, OpenGL ES 3.2 | mkxp-z-r36s |
| glibc | Version von ArkOS nirgends genannt, PortMaster rät für ArkOS zu 2.31 (Ubuntu 20.04) | [PortMaster](https://portmaster.games/contribute/porting/build-environments/) |
| SDL2 | erwartet PortMaster vom System, Version auf ArkOS unbekannt | [Liste zur Kompatibilität](https://gist.github.com/bmdhacks/f26dbb60dc0ff0b9bc8e043fac8b813b) |
| Tasten | Belegung über `SDL_GAMECONTROLLERCONFIG`, gesetzt vom Startskript aus `control.txt` | [PortMaster](https://portmaster.games/contribute/porting/packaging/) |
| Ort | Startskript `/roms/ports/Name.sh`, Programm im Ordner `/roms/ports/name/` | mkxp-z-r36s |

Es gibt Nachbauten des Geräts und mehrere Fassungen von ArkOS. Maßgeblich ist das vorhandene Gerät, siehe Schritt 1.

## Weg zum Binary

**Entschieden: Der Compiler erzeugt C, `zig cc` übersetzt es** ([entscheidungen.md](../entscheidungen.md)). Erprobt mit Zig 0.17.1.

| Weg | Für | Gegen |
|---|---|---|
| **C, übersetzt mit `zig cc`** | baut von Windows aus für Linux/aarch64, die glibc-Version steht im Ziel, erzeugter Code ist lesbar, C-Bibliotheken direkt nutzbar | Zig als zusätzliches Werkzeug, Überlauf und Aliasing in C sind Fallen |
| LLVM-IR direkt | volle Kontrolle, etwa bei Endaufrufen | deutlich mehr Arbeit, eigene Anbindung an C-Bibliotheken |
| JS-Bundle mit eingebetteter JS-Engine | kein neues Backend | kein Gewinn an Geschwindigkeit, auf dem Gerät vermutlich zu langsam, löst nichts aus dem Audit |

Unter Windows entsteht mit `zig cc -target aarch64-linux-gnu.2.28` ein Programm für aarch64, das nur glibc 2.17 verlangt. Zu prüfen in
Schritt 1: ob es auf dem Gerät läuft. Eine niedrige Version ist Absicht: Ein Programm läuft mit jeder neueren glibc, nicht mit einer älteren.

**Testen ohne Gerät:** Dasselbe C baut `zig cc` auch für Windows, `npm run compare-native` führt es dort aus. WSL ist auf dem Entwicklungsrechner nicht installiert, für
Logik und Speicher reicht der Lauf unter Windows, für Bild und Tasten das Gerät.

**Zig fest anbinden, ohne es mitzuliefern (offen, eigener Schritt):** Der Compiler legt die genaue Version fest, lädt sie beim ersten Build
für `native`, prüft die Prüfsumme und legt sie in einem Cache-Ordner ab. `JUL_ZIG` zeigt auf ein vorhandenes Zig. Bisher gibt es nur
`JUL_ZIG` und das `zig` aus dem PATH, ohne Prüfung der Version.

## Schritte

Jeder Schritt endet mit etwas, das läuft.

1. **Durchstich ohne JUL.** Ein von Hand geschriebenes C-Programm mit SDL2: farbiges Bild, eine Taste ändert die Farbe, eine beendet.
   Gebaut mit `zig cc`, gestartet über ein Startskript in `/roms/ports`. Nebenbei notieren: `ldd --version`, SDL2-Version, freier
   Speicher, Tastennamen. *Klärt alle Unbekannten des Geräts, bevor am Compiler etwas gebaut wird.*
2. **Vorarbeiten** aus [native-vorbereitung.md](native-vorbereitung.md), alles vor dem nativen Durchstich. Die
   Zwischendarstellung, aus der C entsteht, ist fertig.
3. **Ziel `native` in der Config** (erledigt): mit `system` und `processor`, Fehler für `.ts`/`.js`, Fehler im Code halten den Build für dieses
   Ziel auf. `runJs` und alles andere, was es nativ nicht gibt, meldet erst der Build (JUL3189), noch nicht `jul check`.
4. **Kleinste Sprache nativ** (erledigt): Integer, Boolean, Text, Funktionen, Verzweigung, `log`. Offen daraus:
   - Ein Stapelüberlauf beendet das Programm ohne Meldung, er soll wie `crash` enden.
   - `checkAssertions`, `jul test` und Coverage gibt es nativ nicht.
5. **Werte auf dem Heap:** Speicher über Referenzzählung.
   - Record, Liste, Dictionary (erledigt), mit den Funktionen der core-lib, die ohne Callback auskommen oder als Schleife übersetzt werden.
   - Der Soundness-Generator läuft gegen beide Ziele und vergleicht die Ausgaben, dazu eine Zählung nicht freigegebener Objekte (erledigt).
   - Funktionen als Wert und alle Funktionen der core-lib mit Callback über Listen und Dictionaries (erledigt). Eine core-lib-Funktion mit beliebig
     vielen Argumenten (`add`, `log`) geht noch nicht als Wert.
   - Float und Error (erledigt), mit `parseFloat`, `parseInteger` und `floatToInteger`.
   - Große Integer (erledigt): bis 64 Bit direkt im Wert, darüber als Objekt.
   - Brüche (erledigt).
   - Verzweigungen, die den vollen Typ prüfen, etwa zwischen Integer und Float (erledigt). Ein Kopf, der erst zur Laufzeit feststeht (Prädikat,
     Grenze aus einer Variable, Typparameter), und eine Funktion als Zweig gehen noch nicht.
   - Importe ganzer Dateien, `.jul`, `.json` und `.yaml` (erledigt). Die Kartendatei von yugioh (1,7 MB) baut samt Zig in 2 Sekunden.
   - `toJson` und `parseJson` (erledigt), mit denselben Fehlertexten wie in JS.
   - Offen, gehört zu den Optimierungen (siehe Schritt 6): ob große Dictionaries einen Index über ihre Schlüssel brauchen (gesucht wird linear) und ob sich ein nur
     einmal benutzter Wert ändern statt kopieren lässt.
6. **Spiellogik von yugioh ohne Oberfläche** (unter Windows erledigt, auf dem Gerät offen): `engine-bench` baut nativ und spielt dieselben
   Partien wie unter Node, alle zehn KIs entscheiden gleich, und das Programm gibt allen Speicher frei. Aus `native-util.ts` wurde
   `native-util.jul` mit einer Fassung in TypeScript und einer in C.
   - Zeiten vom 30.12.2026 (20 Partien, 10 Wiederholungen, je zwei Läufe, Windows x64), nativ gegen Node: Partien 1241 und 1280 gegen
     451 und 514 ms, Inputs anwenden 442 und 497 gegen 115 und 130 ms, legale Inputs 392 und 463 gegen 200 und 204 ms. Eine Partie der
     Lookahead-KI bis Schritt 60: 567 gegen 439 ms (ein Lauf).
   - Optimierungen kommen erst nach Schritt 9 und bekommen einen eigenen Plan (Entscheidung vom 30.12.2026). Bisher übersetzt das
     Backend ohne eigene Optimierungen. Ein Profil über
     20 Partien von `engine-bench` (30.12.2026, Rechner nebenher ausgelastet) nennt als Eigenzeit `jul_get_field` 20 %, `jul_set_builder_field`
     13 %, die Speicherverwaltung von Windows 11 %, `jul_free_object` 6 %. In `jul_combine_fields` samt allem darunter liegen 25 %.
   - Dem Szenario-Treiber der Tests und damit `search-bench` fehlt nativ `splitText`.
   - *Auf dem Gerät zeigt sich, ob es schnell genug für die KI ist.*
7. **C-Funktionen einbinden** (`native(Typ)` mit einer `.c`-Datei daneben, erledigt, auch das Binden von Bibliotheken wie SDL2), Streams mit Ereignisschleife (erledigt) und darauf Bild, Ton und Tasten.
   - SDL2 ist nicht Teil der Sprache, sondern steckt hinter einer eigenen kleinen Schnittstelle in der Bibliothek `jul-libraries/window`. Tic-Tac-Toe
     und yugioh verwenden sie beide. Das Bibliothekssystem dafür steht ([bibliotheken.md](bibliotheken.md)).
   - Fenster, Rechtecke, Text, Bilder und Tasten gibt es, geprüft unter Windows. Text und Bilder kommen über SDL2_ttf und SDL2_image. Die Schrift
     (DejaVu Sans) steckt im Programm, Bilddateien liest es ab dem Ordner, in dem es gestartet wird. Ein Bild ist eine Liste von Formen als gewöhnlicher Wert, die Funktion dafür
     bleibt rein und testbar. Tasten kommen über einen Callback: Ein Stream ist ein Zustand, sein
     aktueller Wert gilt weiter (wie bei einer HTTP-Antwort), ein Tastendruck ist gleich wieder vorbei. Ein Stream, der nach jedem Druck wieder
     Empty bekommt, ginge auch. Es bleibt ein Fall: Öffnet ein Druck ein Menü, das sofort die Tasten abonniert, reagiert es auf denselben Druck.
     Aus dem Callback lässt sich der Stream in JUL bauen, umgekehrt nicht ohne diesen Fall. Baut ihn yugioh ständig nach, kommt er in die
     Bibliothek. Die gerade gehaltenen Tasten sind ein Zustand und passen als Stream, sobald ein Spiel sie braucht.
   - Offen: Ton, mehrzeiliger Text (Kartentexte von yugioh). Ob ArkOS SDL2_ttf und SDL2_image mitbringt, zeigt das Gerät, sonst kommen sie ins Paket.
   - Gebunden wird für Linux arm64 gegen SDL2 2.0.14, SDL2_ttf 2.0.15 und SDL2_image 2.0.5 aus Debian 11. Die alten Fassungen sind Absicht: Was es dort
     nicht gibt, fällt beim Bauen auf und nicht erst auf dem Gerät. Ins Paket kommen sie nicht, das Gerät nimmt seine eigenen.
   - `npm run check-window` prüft die Bibliothek ohne Bildschirm: Tasten, Klicks, Bildpunkte und ob aller Speicher frei wird.
8. **Erstes Spiel (erledigt, unter Windows):** Tic-Tac-Toe mit eigener Oberfläche für 640×480 in `jul-examples/ui/tic-tac-toe/device`, ein eigenes Projekt neben
   der Fassung für den Browser. Beide teilen die Spiellogik. Bedienung und Bild sind reine Funktionen, ihre Tests laufen mit `jul test` in Node.
9. **Paket (erledigt, auf dem Gerät noch nicht geprüft):** Das Startskript liegt fest im Projekt unter `ports/`, der Build schreibt das Programm in den Ordner
   daneben. Kopiert wird der Inhalt von `ports`. Der Compiler weiß nichts von PortMaster.
   - Das Skript schreibt in `log.txt`, welche Bibliotheken das Gerät findet, die Ausgabe des Programms und seinen Exit-Code. Damit
     beantwortet der erste Start die offenen Fragen aus Schritt 1 zu SDL2_ttf und SDL2_image.
   - Fehlende Bibliotheken kommen nach `libs.aarch64`. SDL2_image aus Debian braucht dabei auch libjpeg, libtiff und libwebp in Debians Fassung.
   - Offen: Der Build leert den Ordner des Programms. Bilder (yugioh) und `libs.aarch64` brauchen deshalb einen Platz daneben oder einen
     Eintrag in der Config, der sie mitkopiert.

## Was die Zwischendarstellung für C noch offen lässt

Der Ablauf überträgt sich eins zu eins (von Hand an einem Beispiel probiert, nicht kompiliert): `compute` wird eine Deklaration mit Block,
`leave` ein `goto`, `convert` das Ein- oder Auspacken. Offen ist:

- **`runtimeParameters` hängt an jeder Funktion mit Parametertypen,** auch wenn niemand sie als Prädikat verwendet. Nativ wäre
  das je Funktion ein Typobjekt.
- **Generische Funktionen:** Ein Wert vom Typ `T` hat keine feste Darstellung. `convert` macht den Übergang am Aufruf sichtbar, zu
  entscheiden ist, ob verpackt oder je Typ eine Fassung erzeugt wird.

## Offene Entscheidungen

| Frage | Tendenz | Fällig vor |
|---|---|---|
| Zyklen bei der Referenzzählung | entstehen nur über Streams, `complete` löst sie auf (umgesetzt). Ob bei echten Programmen zu viel hängen bleibt, zeigt erst das Spiel | Schritt 8 |
| Regex nativ | erst, wenn ein Zielprogramm es braucht (S4 im Audit) | Schritt 6 |
| Zeichnen direkt über SDL2 oder eine eigene Beschreibung der Oberfläche | direkt über SDL2. yugioh bekäme dann eine eigene Oberfläche fürs Gerät und teilt mit der im Browser Regeln, KI, Decks und Texte. Eine gemeinsame Beschreibung für HTML und SDL2 erst, wenn zwei Oberflächen zeigen, was sie gemeinsam haben. Eine Browser-Engine mitzuliefern ist für das Gerät zu schwer | Schritt 7 |

## Risiken

- **Falsche Typen werden zu Speicherfehlern.** Jede Lücke im Checker wiegt nativ schwerer. Unbewiesene Stellen sind
  deshalb Fehler, und jeder Fehler hält den Build auf (S5 im Audit).
- **Der Prozessor ist schwach.** Ob die KI von yugioh dort spielbar ist, weiß erst Schritt 6.
