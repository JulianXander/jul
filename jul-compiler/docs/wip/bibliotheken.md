# Bibliotheken

Angelegt am 30.12.2026. **Stand:** Entschieden ist, dass JUL Bibliotheken bekommt und dass sie nicht mit dem Compiler ausgeliefert werden.
Schritt 1 bis 3 sind gebaut. Anlass ist der native Weg: Tic-Tac-Toe und yugioh brauchen auf dem R36S dasselbe
für Bild, Ton und Tasten ([r36s-target.md](r36s-target.md), Schritt 7).

## Entschieden

- **Ein Bibliothekssystem statt relativer Pfade in einen Nachbarordner.** Der Pfad reichte für die beiden Spiele, beide Repos müssten aber
  nebeneinander liegen, und eine Version ließe sich nie nennen. Die Mehrarbeit ist kein Gegenargument.
- **Nicht Teil von Sprache oder core-lib.** Sonst hinge jedes native Programm an SDL2.
- **Nicht mit dem Compiler ausgeliefert** (wie `vendor` bei Odin). Jede Korrektur an der Grafik bräuchte eine neue Version des Compilers, und
  fremde Bibliotheken hätten weiter keinen Weg.
- **Jede Datei einer Bibliothek lässt sich importieren,** es gelten dieselben Regeln wie für eigene Dateien.
- **Übersetzt wird nur, was erreichbar ist,** in Bibliotheken wie im Projekt selbst.

## Vorschlag

### Was eine Bibliothek ist

Ein Ordner mit Quelltext und einer `jul-config.yaml`. Übersetzt wird sie immer vom Compiler des Projekts, es gibt kein fertiges Format, das zu einer
Version von Compiler oder `runtime.c` passen muss. Passt der Quelltext nicht mehr, fällt das beim Bauen auf.

```yaml
# jul-libraries/window/jul-config.yaml
platforms: [native]
nativeLibraries: [SDL2]
```

`platforms` steht anstelle von `entryFilePath` und `targets` und nennt, wofür es die Bibliothek gibt. Ein Projekt mit einem anderen Ziel
bekommt den Fehler an seinem Import, nicht irgendwo in der Bibliothek.

### Einbinden

```yaml
# jul-config.yaml des Projekts
dependencies:
  window:
    path: ../JUL/jul-libraries/window
```
```jul
(keys$ drawImage) = import(§window:window.jul§)
```

- `dependencies` heißt es in den meisten Sprachen. `libraries` ließe offen, ob das Projekt sie braucht oder bereitstellt, und klänge neben
  `nativeLibraries` nach zwei Sorten derselben Sache.
- Das Projekt vergibt den Namen. Zwei Bibliotheken mit gleichem Namen stören sich so nicht.
- Der Doppelpunkt trennt Bibliothek und Pfad darin. `§window/window.jul§` ist schon heute ein relativer Pfad.

### Sichtbarkeit

Interna sind erreichbar. **Verworfen: nur eine Datei je Bibliothek ist die Schnittstelle** (`import(§window§)`).

- Umbauten brechen niemanden überraschend: Die Version steht fest, und wer sie anhebt, bekommt geänderte Namen und Typen vom Compiler gemeldet.
- Ungültige Werte verhindert das Verbergen nicht, Typen gelten nach Aufbau. Das leisten genaue Typen.
- Dagegen steht: Fehlt nach außen die eine Funktion, die man braucht, bleibt nur ein Fork. Und jeder öffentliche Name stünde zweimal da.

Was gedacht ist, sagen Dateiname und Doku. Wer eine Sammeldatei anbieten will, kann das. Eine Kennzeichnung für Internes, die erst später dazukommt, bräche
Projekte, die es dann schon verwenden.

### Nur Erreichbares übersetzen

Geprüft wird alles, übersetzt nur, was vom Einstieg aus erreichbar ist. Das gilt für alle Ziele und gehört nach `lowering/`.

- Was beim Laden etwas bewirkt, bleibt. Anders als bei der Runtime muss dafür niemand Regeln einhalten, der Compiler kennt die Reinheit.
- Bei `datei/name` zählt nur dieser Name, eine Datei als Wert braucht alles daraus.
- Eine `.c`-Datei kommt nur dazu, wenn eine ihrer Funktionen erreichbar ist, und nur dann wird gebunden, was sie braucht.
- `.ts` und `.js` bleiben ganz.
- Eine reine Definition mit `crash`, die niemand verwendet, bricht das Programm dann nicht mehr ab.

### Herkunft und Versionen

1. `path`: ein lokaler Ordner.
2. `git` mit `commit`, bei Bedarf mit `folder` (`jul-libraries/window` liegt im Monorepo): Quelltext aus einem Repo, immer mit festem Commit, keine Bereiche. Wie Go und Zig, ohne zentrale Stelle.
3. Eine Registry erst bei echtem Bedarf.

### Bibliotheken, die Bibliotheken brauchen

Eine Bibliothek nennt ihre eigenen unter `dependencies`, die Namen gelten nur in ihr. Je Projekt gibt es von jeder Bibliothek eine Version. Verlangen zwei
verschiedene Commits derselben dritten, ist das ein Fehler, und das Projekt legt die Version fest. Mehrere Versionen nebeneinander (npm) wären in
C nicht möglich, dort gibt es jeden Namen einmal.

### C in Bibliotheken

- **`nativeLibraries`** sagt, was gebunden wird. Wo sie liegt, weiß nur der Rechner, der baut: `JUL_NATIVE_LIBRARIES` nennt einen Ordner,
  darin je Bibliothek `include` und ein Ordner je Maschine (`cli/native-libraries.ts`). Von Hand eingerichtet, sie zu laden bleibt offen wie bei Zig.
- **Zugesagte Schnittstelle:** Das Handbuch nennt, welche Typen und Funktionen aus `runtime.c` für `.c`-Dateien gedacht sind. Alles andere ist intern.
- **Ereignisse:** C-Code meldet sich in der Ereignisschleife an (`jul_add_event_source`), damit sie auch auf ihn wartet und nicht nur auf Timer.
- **Ort:** Unsere Bibliotheken liegen im Monorepo unter `jul-libraries/`, weil sich Sprache, `runtime.c` und sie noch oft zusammen ändern.
- **Namen:** Alle `.c`-Dateien werden zusammen übersetzt, auch die Hilfsfunktionen zweier Bibliotheken können zusammenstoßen. Der C-Compiler meldet
  das. Ob eine Regel für Präfixe reicht oder jede Bibliothek einzeln übersetzt wird, ist offen.

## Was sich im Compiler ändert

- **Einen Importpfad löst nur noch eine Stelle auf** (erledigt, `importedFilePaths`). Vorher setzten ihn Parser, Referenzindex, JS-Emitter und nativer Emitter je selbst aus Ordner und Pfad
  zusammen. Ein Name braucht die Konfiguration, und die kennt der Parser nicht. Der Parser liefert, was dasteht, der Loader macht
  daraus die Datei, alle anderen lesen sein Ergebnis.
- **Die Ziele kommen vom Projekt, das baut,** nicht von der `jul-config.yaml`, die einer Datei am nächsten liegt (erledigt). In der Bibliothek
  gelten davon nur die, für die es sie gibt, die übrigen meldet der Import. Der Editor prüft eine Bibliothek für alle ihre `platforms`.
- **Language Server:** Vervollständigung der Namen, Sprung in die Bibliothek, Auto-Import mit dem Namen statt mit einem Pfad (erledigt).
- `jul check` und `jul test` in der Bibliothek selbst funktionieren wie in einem Projekt, `jul` baut dort nichts (erledigt).

## Schritte

1. Auflösung der Importpfade an eine Stelle ziehen, ohne Änderung am Verhalten (erledigt).
2. `platforms` und `dependencies` mit `path`, Import über den Namen, Fehlermeldungen, Language Server, Handbuch (erledigt).
3. `nativeLibraries` und die Anmeldung in der Ereignisschleife (erledigt). Danach geht es im Plan für den R36S mit `jul-libraries/window` weiter.
4. Nur Erreichbares übersetzen, erst nativ, dann JS.
5. `git` mit `commit`. Erst danach muss JUL für `jul-libraries/window` nicht mehr neben yugioh liegen.
