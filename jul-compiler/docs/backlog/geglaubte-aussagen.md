# Liste der geglaubten Aussagen

Idee, keine Entscheidung.

## Was es wäre

Ein Bericht über alle Stellen eines Projekts, an denen der Checker etwas glaubt, ohne es zu prüfen, mit
anklickbarer Position wie bei `jul todo`. Er beantwortet: Worauf beruht „keine Fehler“?

Vorbild ist Rattle (Sprache mit Beweisen, Forschungsstand Ende 2026): Dort nennt die Prüfung nach einem
erfolgreichen Lauf alle Axiome, auf denen die Beweise beruhen. Lean zeigt sie je Satz mit `#print axioms`.

## Was hineingehört

| Stelle | Was geglaubt wird | Heute sichtbar |
|---|---|---|
| `assume(value T)` | der Wert passt zu `T` | Warnung JUL2509, bis ein `#ignore` sie begründet, `jul test` prüft die Behauptung |
| `#ignore JUL…` | die Warnung trifft hier nicht zu | nur im Quelltext |
| `@pure` an einer TS-Funktion | sie ist rein | nur im TS-Quelltext |
| Signatur einer importierten TS-Funktion | sie liefert, was ihr Typ sagt | nein |
| `Any` | nichts, die Prüfung fällt hier aus | nur im Hover |

Im Quelltext von yugioh (`src`) gibt es 55 Zeilen mit `assume(`, 21 mit `#ignore` und 18 mit `@pure`
(Textsuche am 28.12.2026, Tests eingeschlossen). Die Größenordnung ist also überschaubar.

Nicht hinein gehört ein `assume`, dessen Typ der Checker beweist: Dort wird nichts geglaubt. Ein `assume`
mit `#ignore JUL2509` ist eine Aussage, nicht zwei, und die Begründung im `#ignore` gehört in den Bericht.

## Der schwierige Teil: `Any`

Die ersten drei Zeilen der Tabelle sind Aufzählen. Bei `Any` ist die Frage, welche Stelle zählt:

- **Gewollt oder ungewollt:** Ein geschriebenes `Any` ist eine Entscheidung. Eines, das entsteht, weil der
  Checker aufgibt, ist eine Lücke. Heute sind beide derselbe Typ. Die Trennung ist Empfehlung 1 in
  [kritische-bewertung.md](kritische-bewertung.md) und Voraussetzung für einen brauchbaren Bericht.
- **Quelle statt Folge:** Ein `Any` färbt auf alles ab, was damit rechnet. Gemeldet werden dürfte nur die
  Stelle, an der es entsteht.

## Stufen

1. `assume`, `#ignore` und `@pure` auflisten, dazu eine Summe je Art.
2. Importierte TS-Funktionen, die das Projekt aufruft, je Funktion einmal.
3. Ungewolltes `Any`, sobald es vom geschriebenen unterscheidbar ist.

## Offen

- **Form:** ein eigener Befehl neben `jul todo` oder eine Option von `jul check`. Gegen eine Diagnose
  spricht dasselbe wie bei `#TODO` ([todo.md](todo.md)): Die Stellen sind kein Fehler, und als Hinweis
  gingen sie unter.
- **Reichweite:** nur das Projekt oder auch die core-lib. Deren `native`-Signaturen sind ebenfalls
  geglaubt, stehen aber nicht in der Hand des Nutzers.
- **Nutzen über das Auflisten hinaus:** Eine Zahl, die in CI nicht steigen darf, wäre möglich. Sie misst
  aber Stellen, nicht Risiko.
