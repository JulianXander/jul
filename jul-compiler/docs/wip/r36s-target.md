# Plan: Kompilieren für den R36S (ArkOS)

Angelegt am 29.12.2026. **Stand:** nichts begonnen. Schritt 1 braucht nur das Gerät, alles ab Schritt 3 die Vorarbeiten aus
[native-vorbereitung.md](native-vorbereitung.md).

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

**Vorschlag: Der Compiler erzeugt C, `zig cc` übersetzt es.**

| Weg | Für | Gegen |
|---|---|---|
| **C, übersetzt mit `zig cc`** | baut von Windows aus für Linux/aarch64, die glibc-Version steht im Ziel, erzeugter Code ist lesbar, C-Bibliotheken direkt nutzbar | Zig als zusätzliches Werkzeug, Überlauf und Aliasing in C sind Fallen |
| LLVM-IR direkt | volle Kontrolle, etwa bei Endaufrufen | deutlich mehr Arbeit, eigene Anbindung an C-Bibliotheken |
| JS-Bundle mit eingebetteter JS-Engine | kein neues Backend | kein Gewinn an Geschwindigkeit, auf dem Gerät vermutlich zu langsam, löst nichts aus dem Audit |

Zu prüfen in Schritt 1: ob `zig cc -target aarch64-linux-gnu.2.28` auf dem Gerät läuft. Belegt ist die Schreibweise mit
glibc-Version bisher nur über [cargo-zigbuild](https://github.com/rust-cross/cargo-zigbuild/). Eine niedrige Version ist
Absicht: Ein Programm läuft mit jeder neueren glibc, nicht mit einer älteren.

**Testen ohne Gerät:** Dasselbe C baut `zig cc` auch für Windows. WSL ist auf dem Entwicklungsrechner nicht installiert, für
Logik und Speicher reicht der Lauf unter Windows, für Bild und Tasten das Gerät.

## Schritte

Jeder Schritt endet mit etwas, das läuft.

1. **Durchstich ohne JUL.** Ein von Hand geschriebenes C-Programm mit SDL2: farbiges Bild, eine Taste ändert die Farbe, eine beendet.
   Gebaut mit `zig cc`, gestartet über ein Startskript in `/roms/ports`. Nebenbei notieren: `ldd --version`, SDL2-Version, freier
   Speicher, Tastennamen. *Klärt alle Unbekannten des Geräts, bevor am Compiler etwas gebaut wird.*
2. **Vorarbeiten** aus [native-vorbereitung.md](native-vorbereitung.md), alles vor dem nativen Durchstich. Vor allem die
   Zwischendarstellung, aus der C entsteht.
3. **Ziel `native` in der Config:** `platform: native` mit Betriebssystem und Prozessor. Fehler melden für `.ts`/`.js`, `runJs` und alles
   andere, was es nativ nicht gibt. Fehler im Code halten den Build für dieses Ziel auf.
4. **Kleinste Sprache nativ:** Integer, Boolean, Text, Funktionen, Verzweigung, `log`. Integer mit 64 Bit, bei Überlauf
   zunächst Abbruch mit Meldung, nicht falsch weiterrechnen.
5. **Werte auf dem Heap:** Record, Liste, Dictionary, Closures, große Integer, Brüche, Float. Speicher über Referenzzählung.
   Ab hier läuft der Soundness-Generator gegen beide Ziele und vergleicht die Ausgaben, dazu eine Zählung nicht freigegebener Objekte.
6. **Spiellogik von yugioh ohne Oberfläche:** `engine-bench` unter Windows und auf dem Gerät, gegen Node gemessen. Aus
   `native-util.ts` ersetzen, was der Einstieg erreicht (`shuffleArray`, `nowMs`, `jsonLength`, Kommandozeile). *Hier zeigt sich, ob das
   Gerät schnell genug für die KI ist.*
7. **C-Funktionen einbinden** und darauf eine kleine Bibliothek für Bild, Ton und Tasten. Bilder und Tasten kommen in JUL als Streams an.
8. **Erstes Spiel:** Tic-Tac-Toe aus `jul-examples` mit eigener Oberfläche für 640×480.
9. **Paket:** Der Build legt Startskript und Ordner fertig zum Kopieren ab, mit Protokoll in `log.txt`.

## Offene Entscheidungen

| Frage | Tendenz | Fällig vor |
|---|---|---|
| Sprache der nativen Laufzeit | C, damit ein Werkzeug genügt. Möglichst viele Builtins in JUL selbst (Punkt A3 im Audit) | Schritt 4 |
| Zyklen bei der Referenzzählung | entstehen nur über Funktionen und Streams. Erst messen, was in echten Programmen hängen bleibt | Schritt 5 |
| Regex nativ | erst, wenn ein Zielprogramm es braucht (S4 im Audit) | Schritt 6 |
| Zeichnen direkt über SDL2 oder eine eigene Beschreibung der Oberfläche | offen, hängt daran, ob yugioh eine Oberfläche fürs Gerät bekommen soll | Schritt 7 |

## Risiken

- **Die Zwischendarstellung ist der größte Teil der Arbeit** und bringt für sich genommen nichts Sichtbares.
- **Falsche Typen werden zu Speicherfehlern.** Jede Lücke im Checker wiegt nativ schwerer. Unbewiesene Stellen sind
  deshalb Fehler, und jeder Fehler hält den Build auf (S5 im Audit).
- **Der Prozessor ist schwach.** Ob die KI von yugioh dort spielbar ist, weiß erst Schritt 6.
