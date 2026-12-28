# Offene Checker-Lücken: Schritt für Schritt schließen

## Context

Ein Audit des Checkers (22 Snippets, die einen Fehler liefern müssten) hat neun Stellen gefunden, an
denen falscher Code stillschweigend durchgeht. Die daraus entstandenen Fixes werden einzeln
abgearbeitet.

Vorgehen: **Schritt für Schritt.** Immer nur eine Sache — zuerst ein roter Test mit vollständigem
`errors`-Objekt, dann der Fix. Die Harness bleibt unverändert. Testkommentare sagen, **was gilt**,
nicht was einmal kaputt war.

Die Fallen im Checker (Konzepte, die neue Stellen leicht falsch machen) stehen in
[typsystem.md](../typsystem.md).

## Was sich als Vorgehen bewährt hat

1. Kette im echten Code nachvollziehen.
2. **Minimales Repro** bauen und gegen den Stand davor prüfen — meldet es in beiden Ständen, trifft
   es den Fall nicht.
3. Bewerten: berechtigter Fund oder Falschfehler.
4. Nur bei Falschfehler: roter Test, dann Fix.

**Das erste Repro trifft oft nicht die Ursache.** `slice` verlor den Elementtyp — echter Defekt,
gefixt, das reale Projekt blieb trotzdem unverändert. Erst der Blick auf `rawType` neben
`dereferencedType` zeigte die eigentliche Stelle. Nicht beim ersten grünen Test aufhören.

**Ein grüner Testsatz reicht als Absicherung nicht.** Der `dereferenceFailed`-Fix hatte alle Tests
grün und erzeugte im realen Projekt trotzdem zwölf Falschfehler: nachgeschlagen wurde auf dem rohen
Typ, entschieden anhand des aufgelösten. Die Verengung erzeugt im rohen Typ ein `and`, für das
`dereferenceNameFromObject` damals keinen Fall hatte. Ohne den Durchlauf gegen echten Code wäre das
durchgerutscht.

---

## Offene Punkte

Dringlichkeit = wie viel falscher Code stillschweigend durchgeht. Bewusst nicht nach Aufwand
sortiert.

| # | Lücke | Schaden | Aufwand |
|---|---|---|---|
| 2 | Benannte Argumente gegen einen `rest`-Parameter sind nicht umgesetzt | `f(a = 1 b = 2)` gegen `(a: Integer ...args)` meldet `Can not assign dictionary to rest parameter`, die Laufzeit wirft `not implemented yet for rest dictionary` (`assignArgs`/`tryAssignArgs` in runtime.ts), Test `named-arguments-with-rest-parameter-are-not-supported` hält den Zustand fest. Vorgelagerte Design-Frage ungeklärt: was soll ein rest aus benannten Argumenten überhaupt binden? Python/Ruby trennen dafür zwei rest-Konstrukte (`*args`/`**kwargs`), keine verbreitete Sprache vereinigt beides in einem. Repro ohne Checker-Fehler existiert (Aufruf über eine `Any`-typisierte Zwischenstation, die die echte Signatur verdeckt), als nicht dringend zurückgestellt | unklar — hängt an der Design-Frage, nicht an der Umsetzung |
| 3 | `Concat`, `MapElements`, `Add`, `Subtract`, `FloatResult` und `Is` rechnet nur der Checker, zur Laufzeit werfen sie. Das erzwingt der Checker nicht (`LengthOf`, `ElementAt`, `WithElementAt` und `IndexRange` haben eine Laufzeitfassung) | Außerhalb eines Rückgabetyps wird der Aufruf ausgewertet: als Branch-Kopf (`[Concat([Integer] [Text])] => …`) und schon als Definition (`T = Concat([Integer] [Text])`). Ohne Meldung beim Bauen bricht das Programm mit `Concat() is only for type-level computation` ab | klein bis mittel, vorher entscheiden: Fehler außerhalb des Rückgabetyps oder eine Laufzeitfassung |
| 13 | Eine Verzweigung über `Any` ohne Auffangzweig (`x ?` mit nur `[1] => 2`) wird nicht gemeldet, und ihr Typ nennt den Fall ohne Treffer nicht. Findet `npm run soundness` immer wieder, etwa mit Seed 331 | Trifft kein Zweig, ist der Wert ein `Error`, den der Typ nicht nennt. Bei einem Wert mit bekanntem Typ steht `Error` im Ergebnis | klein, vorher entscheiden, ob `Error` auch bei `Any` in den Typ gehört |

---

## Gefunden, aber bewusst nicht umgesetzt

Kein akuter Schaden erkennbar, deshalb hier statt in der offenen Liste — nicht vergessen, nur
zurückgestuft.

| Lücke | Warum zurückgestellt |
|---|---|
| `getTypeErrorForParameters` meldet „not implemented yet" für jeden `argumentsType` außer dictionaryLiteral/empty/tuple/parameters | vermutlich unerreichbar: setzt voraus, dass ein `ParametersType` erwartet wird und das Argument ein `or`/`any`/`list` ist. Kein Repro gefunden, kein bekannter Schaden |

---

## Verifikation (nach jedem Schritt)

```bash
cd jul-compiler
npx mocha --import=tsx --require ./test-setup.mjs src/checker/checker.test.ts
npm run typecheck
npm test
npm run build
```

Beispiele bauen — sie laufen in keinem automatisierten Test. Referenzstand: alle OK außer `./import`
(vorbestehender Parse-Fehler `JUL1151`, unabhängig vom Checker):

```bash
cd jul-examples
for cfg in $(find . -name jul-config.yaml | sort); do
	d=$(dirname "$cfg")
	out=$(cd "$d" && node "../../jul-compiler/out/cli/cli.js" 2>&1)
	echo "$(echo "$out" | grep -q successfully && echo OK || echo FAIL)  $d"
done
```

### Yugioh — nur so ist die Messung gültig

Nicht dort bauen. Abhängigkeiten rekursiv laden und in **Post-Order** prüfen (Abhängigkeiten vor dem
Importeur, wie `compileFile`); ohne diese Reihenfolge und ohne `documents` als zweites Argument von
`checkTypes` misst der Lauf nichts — daran ist die erste Verifikation gescheitert:

```js
import { parseFile } from './src/parser/parser.js';
import { checkTypes } from './src/checker/checker.js';
const documents = {};
const checkOrder = [];
function loadDocument(path) {
	if (documents[path]) { return documents[path]; }
	const parsed = parseFile(path);
	documents[path] = parsed;
	for (const dep of parsed.dependencies ?? []) { loadDocument(dep); }
	checkOrder.push(parsed);
	return parsed;
}
```
