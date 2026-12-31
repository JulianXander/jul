# Bibliotheken je Ziel

Entwurf, keine Entscheidung. Wie ein Projekt eigenen Code je Ziel einbindet, ist entschieden und umgesetzt: `native(Typ)` mit einer Datei je Ziel, Zielordner
(`browser/`, `native/`) und ein Einstieg je Ziel, siehe [entscheidungen.md](../entscheidungen.md). Offen ist, was JUL selbst nur für manche Ziele mitliefert.

`runJs`, `httpTextRequest$`, `httpBlobRequest$` und `Blob` stehen in der core-lib, als gäbe es sie überall. Bei nativen Zielen meldet sie niemand.

## Neigung

Sie ziehen aus der core-lib in mitgelieferte Module, für die es nur eine `.ts`-Fassung gibt. Fehlt eine Fassung für ein Ziel, ist das schon heute
ein Fehler, `jul check` meldet sie bei native also von selbst. Bild und Tasten für den R36S kämen als Module dazu, die nur eine `.c`-Fassung haben.

## Offene Fragen

1. Wie importiert ein Projekt ein mitgeliefertes Modul (`import(§jul/http§)` oder anders)? Pakete für JUL gibt es noch nicht.
2. Wie deklariert ein Modul einen Typ wie `Blob`? Heute ist er in den Checker eingebaut. Es braucht Typen, deren Aufbau das Modul nicht nennt.
3. Wo steht die Meldung? Der Fehler einer fehlenden Fassung steht an `native`, also im mitgelieferten Modul. Der Nutzer braucht ihn an seinem
   Import.

## Verzweigen über das Ziel

Für Unterschiede im Verhalten ohne fremden Code (ein Pfad, eine Konstante) wäre ein Wert `target` kürzer als eine Datei je Ziel. Erst, wenn ein
realer Fall ihn verlangt.

Darauf aufbauend könnte ein Zweig auch aus einem Zielordner importieren (`browser/` im Zweig für `browser`). Dann reichte ein gemeinsamer Einstieg. Die
Zielordner blieben: Sie sagen, wofür die importierte Datei und ihre eigenen Importe gelten. Zu klären wäre:

1. Der Loader sammelt Importe vor dem Prüfen. Er müsste die Verzweigung über `target` schon dort erkennen, also nur in einer festen Form.
2. Die Zweige können verschiedene Typen liefern. Je Ziel gilt nur einer, geprüft wird eine Datei aber einmal für alle Ziele.
3. Der Bundler muss den Zweig der anderen Ziele samt Import weglassen.
