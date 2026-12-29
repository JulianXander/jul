# Namen im Aufruf verlangen

Idee vom 28.12.2026, nicht entschieden und vorerst zurückgestellt.

## Ausgangspunkt

Namen im Aufruf sind freiwillig: `f(1 2)` und `f(a = 1 b = 2)` bedeuten dasselbe. Haben zwei Parameter denselben oder
einen ähnlichen Typ, bleibt eine Verwechslung unbemerkt. Beispiele aus yugioh:

```jul
moveCardToSlot(deck §main§ 2 §extra§ 1)
getStatTokenValue(lastToken key)
getHasArchetypeName(getCardData(state cardId)/name archetype)
```

Mit Namen sieht man an der Stelle, was gemeint ist:

```jul
moveCardToSlot(deck = deck fromZone = §main§ fromIndex = 2 toZone = §extra§ slot = 1)
```

Mehr Zeichen sind nach den [Designprinzipien](../design-principles.md) kein Gegenargument, wenn sie an der Stelle etwas
sagen, das man sonst nachschlagen müsste. Dagegen zählen Wiederholung (`state = state`) und größere Diffs.

## Zahlen (yugioh, 28.12.2026)

Aufrufe eigener Funktionen mit mindestens zwei geschriebenen Argumenten, ohne Rest-Parameter und Spread:

| | Aufrufe |
|---|---|
| gesamt | 2950 |
| zwei Argumente passen auch vertauscht | 572 |
| davon heißen nicht beide schon wie ihr Parameter | 482 |
| davon heißt keines wie sein Parameter | 386 |
| alle Argumente heißen schon wie ihre Parameter | 580 |

Freiwillig mit Namen geschrieben sind 42 Aufrufe eigener Funktionen. Bei den Builtins ließen sich 312 Aufrufe
vertauschen, davon 218 von `equal`, 37 von `range`, 24 vom inzwischen entfernten `assume` und 12 von `slice`.

„Vertauscht“ ist hier an den Typen der Argumente gemessen, nicht an denen der Parameter (siehe offene Fragen). Als gleichnamig
zählt eine Variable oder ein Feldzugriff, der auf den Parameternamen endet.

## Optionen

| Option | Vorteil | Nachteil |
|---|---|---|
| **A: alles bleibt** | keine Regel, kleinste Diffs | Verwechslungen bleiben unbemerkt, freiwillig schreibt kaum jemand Namen |
| **B: Namen immer** | einheitlich, jeder Aufruf erklärt sich | Umbenennen eines Parameters ändert jeden Aufruf, `state = state` und `add(args = [a b])` sagen nichts |
| **C: Namen, wo Argumente vertauschbar sind** | trifft nur, was der Checker sonst nicht bemerkt | die Regel muss man kennen, symmetrische Funktionen brauchen eine Antwort |
| **D: Namen bei nackten Literalen** (`true`, `false`, `[]`) | steht im Aufruf selbst, braucht keine Typen, trifft die unlesbarsten Stellen | Vertauschte Variablen bleiben unbemerkt |
| **E: die Funktion verlangt Namen** | der Autor weiß es am besten, gilt für alle Aufrufe gleich | neue Syntax, und der Autor muss daran denken |

**Andere Sprachen:** Swift verlangt Namen, die Funktion kann sie je Parameter abschalten (`_`). In Python kann die Funktion
sie je Parameter verlangen (hinter `*`), das ist E. In C# und Kotlin sind sie freiwillig, das ist A.

## Vorläufige Empfehlung: D als Warnung, zuerst für `true`, `false` und `[]`

Eine Variable trägt meist einen Namen, der ihre Rolle verrät. Ein nacktes Literal sagt nur seinen Wert:

```jul
moveCardsToGrave(state [cardId] costReason false)
replayToHistory(replay true)
getSelectInput([] [])
```

Aufrufe mit bekannter Signatur, ohne Rest-Parameter und mit mindestens zwei Argumenten (Empfänger mitgezählt), je Art des Literals:

| Literal | eigene Funktionen (3077) | Builtins (4607) |
|---|---|---|
| `true`, `false` | 132 | 174, davon 167 `equal` |
| `[]` | 164 | 58 |
| Zahl | 245 | 505 |
| Text | 450 | 1932 |

- **Boolean und Empty** sind die klaren Fälle, zusammen höchstens 296 Aufrufe eigener Funktionen.
- **Text** erklärt sich meist selbst (`§main§`, `§cardActivation§`).
- **Zahlen** sind gemischt: `getElement(1)` ist klar, `runMatch(deck §greedy§ §scripted§ 1 1500 1)` nicht.
- **Ausgenommen** sind Rest-Parameter, Funktionen ohne bekannte Namen und Aufrufe mit nur einem geschriebenen Argument
  (`x.equal(true)`).
- **Keine Warnung bei `first` und `second`:** Heißt der Parameter nur nach seiner Position, erklärt sein Name nichts. Das
  deckt symmetrische Funktionen ab, ohne Symmetrie erkennen zu müssen: `equal`, `getIsSameSet`. Es gilt auch für
  `greaterInteger(first second)`, dort hilft der Name ebenso wenig. Von 346 Aufrufen mit `true`, `false` oder `[]` und
  mindestens zwei geschriebenen Argumenten fallen damit die 24 von `equal` weg, andere symmetrische sind unter den 45
  häufigsten Funktionen nicht dabei.
- **Verworfen: Symmetrie aus dem Rumpf ableiten** (Parameter tauschen, Rümpfe vergleichen). Das ist im Allgemeinen nicht
  entscheidbar. Schon `getIsSameSet` scheitert: Der Rumpf prüft gleiche Länge und `getIsSubset(first second)`, getauscht
  steht dort etwas anderes. Außerdem erzeugte eine Änderung im Rumpf Warnungen bei den Aufrufern.
- **Verworfen: Symmetrie markieren.** Neue Syntax für eine Handvoll Funktionen, und niemand prüft, ob die Angabe stimmt.
- **Stabil:** Die Regel hängt am Aufruf und an der Signatur, nicht an inferierten Typen. Eine Änderung an anderer Stelle
  erzeugt keine Warnung.

C fände zusätzlich vertauschte Variablen, hat aber die offenen Fragen unten. Es ließe sich später ergänzen.

### Voraussetzung: Positionen und Namen mischen

Heute ist `f(1 b = 2)` ein Fehler (JUL2104). Wegen eines `false` müsste der ganze Aufruf Namen tragen, auch
`state = state`. Mit erst Positionen, dann Namen bliebe die Änderung klein:

```jul
moveCardsToGrave(state [cardId] costReason destroyed = false)
```

C#, Kotlin, Python und Swift erlauben das Mischen. Die Reihenfolge ist in JUL ohnehin vorgeschrieben (JUL2501). Zu klären: Eckige
Klammern bleiben entweder Liste oder Dictionary, gemischt werden dürfte nur die Argumentliste.

## Offene Fragen

Die ersten drei betreffen nur C.

- **Typen der Argumente oder der Parameter?** An den Argumenten gemessen, kann eine Änderung am Typ einer Variablen einen
  Aufruf zur Warnung machen, der sich selbst nicht geändert hat. An den Parametern gemessen, hängt es nur an der Signatur
  und gilt für alle Aufrufe gleich. Das passt besser zu „Signatur statt Rumpf“, trifft aber vermutlich eine andere Zahl
  von Aufrufen. Noch nicht gezählt.
- **Symmetrische Funktionen:** Reicht auch hier die Ausnahme für `first` und `second`?
- **Übliche Reihenfolgen:** Muss `range(1 10)` Namen tragen?
- **Umbenennen:** Mit mehr Namen im Aufruf ändert ein neuer Parametername mehr Stellen. Wie oft das vorkommt, ließe sich an der
  Historie von yugioh zählen.
- **Kosten im Checker:** Der Vergleich je Aufruf ist quadratisch in der Zahl der Argumente, an der Signatur gemessen
  aber je Funktion nur einmal nötig. Mit dem Bench messen.

## Nächster Schritt

Entscheiden, ob Positionen und Namen gemischt werden dürfen. Davon hängt ab, wie viel D an Rauschen kostet.
