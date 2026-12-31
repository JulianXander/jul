# Optimierungen für native Programme

Entwurf vom 30.12.2026, noch keine Entscheidung. Anlass: `engine-bench` von yugioh braucht nativ etwa 2,5-mal so lange wie unter Node (1241 gegen
451 ms, Schritt 6 in [../wip/r36s-target.md](../wip/r36s-target.md)). Das Backend optimiert bisher selbst nichts, nur `zig cc -O2`.

## Was Zeit kostet

Profil über 20 Partien, der Rechner war nebenher ausgelastet:

| Stelle | Anteil | Ursache im Code |
|---|---|---|
| `jul_combine_fields` samt allem darunter | 25 % | `[...state feld = v]` legt **jedes Mal eine neue Form** an, sucht jeden Schlüssel einzeln und zählt ihn hoch, füllt einen Zwischenspeicher aus `malloc` und kopiert ihn ins Ergebnis |
| `jul_get_field` | 20 % Eigenzeit | `x/feld` vergleicht der Reihe nach die Schlüssel, bei jedem Zugriff neu |
| Speicherverwaltung von Windows | 11 % | zum Teil die Zwischenspeicher aus Zeile 1, die Freilisten der Runtime gelten dort nicht |
| `jul_free_object` | 6 % | Freigeben der Kopien |

Die Anteile überschneiden sich. Fielen Zeile 1 und 2 ganz weg, bliebe mit rund 680 ms immer noch mehr als unter Node. Es braucht also mehr als
diese beiden Schritte, was genau, zeigt erst ein neues Profil danach.

## Wie andere es machen

Aus dem Gedächtnis zusammengestellt, vor einer Entscheidung an den Quellen prüfen.

| Sprache | Speicher | Feldzugriff | Unveränderlicher Record mit einem neuen Feld |
|---|---|---|---|
| Koka, Lean 4 | Referenzzählung | feste Stelle aus dem Typ | ändert an Ort und Stelle, wenn der Zähler 1 ist |
| Roc | Referenzzählung | feste Stelle, je Typ eigener Code | Records liegen meist unverpackt, Listen ändert es bei Zähler 1 an Ort und Stelle |
| Swift | Referenzzählung | feste Stelle | Kopie erst beim Schreiben, wenn ein zweiter Verweis besteht |
| OCaml, Haskell | Garbage Collector | feste Stelle | kopiert die Felder, Anlegen ist nur ein Zeigerschritt |
| Erlang, Elixir | Garbage Collector je Prozess | Suche in den Schlüsseln | kopiert die Werte, **teilt die Schlüssel** |
| JavaScript (V8) | Garbage Collector | gemerkte Form je Zugriffsstelle (Inline Cache) | kopiert, die Form ist geteilt |

JUL steht mit unveränderlichen Werten und Referenzzählung bei Koka, Lean und Roc. Bei den Records steht es bei Erlang und V8: Die Reihenfolge der Felder
ist sichtbar (`log`, `toJson`), zwei Werte desselben Typs können sie verschieden haben.

## Optionen

| | Was | Wirkt auf | Aufwand | Risiko |
|---|---|---|---|---|
| A | **Form teilen:** Bringt der Spread keinen neuen Schlüssel, behält das Ergebnis die Form der Quelle, kopiert werden nur die Werte | Zeile 1 und 3 | klein, nur Runtime | klein |
| B | **Form je Zugriffsstelle merken** (Inline Cache): gleiche Form wie zuletzt, dann gleiche Stelle | Zeile 2 | klein, wirkt erst nach A | klein |
| C | **Feste Stelle aus dem Typ** statt B | Zeile 2 | groß: Anordnung je Typ, Umwandlung beim Übergang zwischen Typen, Reihenfolge für `log` und `toJson` getrennt halten | groß |
| D | **An Ort und Stelle ändern,** wenn der Zähler 1 ist | Zeile 1 und 4, `setElement` in Schleifen | mittel: Der letzte Verbraucher muss den Wert übernehmen, heute sind Argumente nur geliehen | mittel, ein Fehler ändert fremde Werte |
| E | **Text-Unions als Zahl** (`Or(§win§ §tie§)`) | Vergleiche in Verzweigungen | mittel | mittel, Übergang zu `Text` |
| F | **Schalter für den Prozessor** (`-mcpu=cortex-a35`, `-O3`) | alles, nur auf dem Gerät messbar | sehr klein | klein, legt das Programm auf den Prozessor fest |
| G | **Zustand gebündelt freigeben oder Garbage Collector** | Zeile 3 und 4 | sehr groß | groß, einen Garbage Collector verwirft [entscheidungen.md](../entscheidungen.md) schon |

Zu D gehört [inplace-mutationen.md](inplace-mutationen.md). In JS scheitert die Idee daran, dass Eindeutigkeit bewiesen werden muss. Nativ steht sie im
Zähler, der Beweis entfällt. Offen ist, wie oft der Zähler bei yugioh wirklich 1 ist: Der Verlauf hält alte Zustände fest.

## Vorschlag

1. **Messen festhalten (erledigt):** `npm run bench-native` baut `engine-bench` für beide Ziele, lässt sie abwechselnd laufen und vergleicht auch das
   Ergebnis der Partien. Offen ist ein neues Profil auf ruhigem Rechner.
2. **A (erledigt), dann B.** Median aus 7 Läufen vor und nach A: Partien 1330 gegen 1066 ms, Inputs anwenden 497 gegen 306 ms, legale Inputs
   unverändert (453 gegen 450 ms). Node braucht 499, 127 und 222 ms. Beide sind durch das Profil belegt, bleiben in Runtime und C-Emitter und ändern an der Sprache nichts.
3. **Neu messen, auch auf dem Gerät.** Reicht es dort für die KI, ist hier Schluss.
4. **Für D zuerst zählen,** wie oft der Zähler an den Kopierstellen 1 ist. Danach entscheiden.
5. **C und E nur,** wenn das Profil dann noch auf Feldzugriff und Textvergleich zeigt. G nicht.
