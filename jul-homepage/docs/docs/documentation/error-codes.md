# Fehlercodes

Jede Meldung des Compilers trägt einen Code der Form `JUL1234`. Der Code ist stabil: Er ändert sich nicht, wenn der Meldungstext umformuliert oder übersetzt wird, und eine einmal vergebene Nummer wird nie wieder verwendet.

In der Konsole sieht eine Meldung so aus:

```text
my-file.jul:20:3 - SyntaxError JUL1151: Expected a nested key
```

Im Editor erscheint der Code hinter der Meldung als `jul(1151)`.

## Kategorie und Schweregrad

Jeder Code hat eine **Kategorie**, die sagt, welche Phase des Compilers das Problem gefunden hat und wie grundlegend es ist:

| Kategorie | Bedeutung |
| --- | --- |
| `syntax` | Der Code ließ sich grammatikalisch nicht lesen. Es entsteht kein brauchbarer Syntaxbaum. |
| `semantic` | Der Baum steht, aber das Konstrukt ist an dieser Stelle nicht erlaubt, ein Name kollidiert oder ein Import lässt sich nicht auflösen. |
| `type` | Der Typprüfer hat einen Widerspruch gefunden. |

Dazu einen **Schweregrad** — `error`, `warning` oder `hint`. Nur `error` bricht die Kompilierung ab. `warning` erscheint in der Ausgabe und im Editor, `hint` nur im Editor, in der Ausgabe nur mit `--hints` (`jul --hints`, `jul check --hints`, `jul test --hints`). Das Ergebnis entsteht in beiden Fällen trotzdem.

## Nummernbereiche

| Bereich | Kategorie | Thema |
| --- | --- | --- |
| 1000–1049 | syntax | Zeichen und Token |
| 1050–1099 | syntax | Erwartete Konstrukte |
| 1100–1149 | syntax | Zeilen und Einrückung |
| 1150–1199 | syntax | Nicht geparster Code |
| 1200–1249 | syntax | JSON und YAML |
| 2000–2099 | semantic | Destructuring |
| 2100–2199 | semantic | Definitionen und Ausdrücke |
| 2200–2299 | semantic | Dictionary-Felder |
| 2300–2349 | semantic | Escaped Names |
| 2350–2399 | semantic | Regex |
| 2400–2499 | semantic | Parameter |
| 2500–2599 | semantic | Verworfene Werte |
| 2700–2799 | semantic | Testdateien |
| 2800–2899 | semantic | Streams |
| 2900–2999 | semantic | Anweisungen in Kommentaren |
| 3000–3099 | semantic | Import |
| 4000–4099 | semantic | Namen und Gültigkeitsbereiche |
| 5000–5199 | type | Typprüfung |
| 5200–5249 | type | Testergebnisse |

## Warnungen abschalten

Ein Kommentar `#ignore` mit dem Code einer Warnung oder eines Hinweises schaltet diese Meldung für
die nächste Zeile ab, die weder leer noch ein Kommentar ist. Nach dem Code darf eine Erklärung stehen.
Zwischen `#` und `ignore` steht kein Leerzeichen, wie bei `#region`: `#` direkt gefolgt von einem
Wort ist eine Anweisung, `# ` mit Leerzeichen ein gewöhnlicher Kommentar.

```jul
#ignore JUL2800 lebt so lange wie die App
state = createStream(Integer initialValue = 0)
```

Abgeschaltet werden Warnungen, die in dieser Zeile beginnen, auch wenn der Ausdruck über mehrere
Zeilen geht. Beginnt die Warnung weiter unten, gehört der Kommentar direkt über diese Zeile. Fehler
lassen sich nicht abschalten.

Bei Hinweisen hakt `#ignore` eine geprüfte Stelle ab, damit `--hints` nur neue Stellen zeigt. Den
Grund schreibt man dahinter:

```jul
#ignore JUL5156 nur beim Laden, nicht im Hot Path
envWeights ?
	[Not(EvaluationWeights)] => fallback
```

Ein `#ignore JUL5156` gilt nur, wo der Hinweis ermittelt wird (Editor und `--hints`). Im Build ohne
`--hints` meldet es deshalb nicht [JUL2900](#jul2900).

Im Editor bietet der Quick Fix „Suppress JUL… for this line“ den Kommentar an.

---

## Syntax

### JUL1000 — Unerwartetes Zeichen {#jul1000}

`syntax` · `error` · `Unexpected character: X while looking for: Y`

An dieser Stelle wurde ein bestimmtes Zeichen erwartet, gefunden wurde ein anderes. Typisch bei einer fehlenden schließenden Klammer oder einem vergessenen Trennzeichen.

### JUL1001 — Code endet zu früh {#jul1001}

`syntax` · `error` · `End of code reached while looking for X`

Die Datei endet, während der Compiler noch auf etwas wartet — zum Beispiel auf eine schließende Klammer oder ein abschließendes `§`.

```jul
log = systemLog/write
log(§Hallo Welt§
```

### JUL1002 — Muster am Dateiende {#jul1002}

`syntax` · `error` · `Can not match regex at end of code`

Wie JUL1001, aber beim Einlesen eines einzelnen Wortes: Die Datei ist zu Ende, bevor das erwartete Zeichenmuster beginnen konnte.

### JUL1010 — Ungültiger Name {#jul1010}

`syntax` · `error` · `Invalid name`

Ein Name muss mit einem Buchstaben beginnen und darf danach Buchstaben und Ziffern enthalten, optional gefolgt von `$`. Namen, die damit nicht darstellbar sind, müssen als Escaped Name geschrieben werden — siehe JUL2302.

### JUL1011 — Ungültiger Index {#jul1011}

`syntax` · `error` · `Invalid index syntax`

Nach dem `/` eines Indexzugriffs wurde eine Zahl ab 1 erwartet. JUL zählt Elemente ab 1, `0` ist deshalb kein gültiger Index.

```jul
log = systemLog/write
werte = [10 20 30]
log(werte/1)
```

### JUL1012 — Keine gültige Zahl {#jul1012}

`syntax` · `error` · `not a valid number`

Der Zahlenliteral-Aufbau stimmt nicht. Gültig sind ganze Zahlen (`42`), negative Zahlen (`-7`), Dezimalzahlen (`1.5`), Brüche (`1/3`) und Float-Literale mit angehängtem `f` (`1.5f`). Führende Nullen sind nicht erlaubt.

Ein Float-Literal über rund 1,8 · 10^308 ist zu groß für einen `Float`, die Meldung ist dann `number is too large for Float`.

Der Nenner eines Bruchs darf nicht 0 sein (`1/0`), die Meldung ist dann
`the denominator of a fraction can not be 0`.

### JUL1013 — Ungültige Sprachkennung {#jul1013}

`syntax` · `error` · `Unknown language identifier …`

Vor dem öffnenden `§` eines Texts steht eine unbekannte Sprachkennung. Bekannt sind `html`, `js`,
`regex` und `sql`. Der Text wird trotzdem gelesen.

```jul
query = graphql§{ user }§
```

### JUL1014 — Ungültiger Text {#jul1014}

`syntax` · `error` · `Invalid String Syntax`

Ein Textliteral zwischen `§`-Zeichen ist fehlerhaft aufgebaut. Ein einzelnes `§` innerhalb eines Textes muss als `§§` geschrieben werden.

### JUL1050 — Kein passendes Konstrukt {#jul1050}

`syntax` · `error` · `Expected one of: …`

An dieser Stelle war eines von mehreren möglichen Konstrukten erlaubt, aber keines passte. Die Meldung nennt die Namen der Parser, die versucht wurden — das ist der genaueste Hinweis darauf, was hier hätte stehen dürfen.

### JUL1100 — Zeilenanfang erwartet {#jul1100}

`syntax` · `error` · `columnIndex=…, but should be at start of line`

Das Konstrukt muss am Zeilenanfang beginnen, steht aber eingerückt oder hinter anderem Code. JUL ist zeilen- und einrückungsbasiert; die Position in der Zeile ist Teil der Grammatik.

### JUL1101 — Zeilenende erwartet {#jul1101}

`syntax` · `error` · `columnIndex=…, but should be at end of line`

Nach diesem Konstrukt darf in derselben Zeile nichts mehr folgen.

### JUL1102 — Rest der Zeile nicht lesbar {#jul1102}

`syntax` · `error` · `Unexpected ' '. Expected end of row.`

Der Anfang der Zeile ließ sich lesen, der Rest nicht. Die Meldung nennt das Zeichen, an dem der
Rest beginnt, markiert ist der Rest bis zum Zeilenende. Häufig stehen zwei Ausdrücke nebeneinander
(`x = 1 2`), oder eine nicht geschlossene Klammer zieht ihren Inhalt über mehrere Zeilen.

```jul
log = systemLog/write
x = 4 ?
	[4] =>
		log(
			4)
```

### JUL1103 — Einrückung verwendet Leerzeichen {#jul1103}

`syntax` · `error` · `Indentation uses spaces instead of tabs. Expected … tab(s).`

JUL wird ausschließlich mit Tabs eingerückt. An dieser Zeile stehen stattdessen Leerzeichen — häufig,
weil Code aus einer anderen Quelle (z. B. einem Chat) eingefügt wurde. Die Einrückung wird trotzdem
wie angegeben interpretiert, der Fehler zeigt aber, dass sie nachträglich auf Tabs umgestellt werden
sollte.

```jul
foo(
    a = 1
)
```

### JUL1104 — Windows-Zeilenende {#jul1104}

`syntax` · `error` · `Line uses \r\n (Windows) instead of \n as line ending.`

JUL-Dateien verwenden `\n` als Zeilenende. Diese Zeile endet stattdessen auf `\r\n` — häufig, weil die
Datei mit Windows-Zeilenenden gespeichert wurde. Das `\r` wird beim Parsen entfernt, die Datei
verhält sich also wie erwartet; die Zeilenenden sollten trotzdem auf `\n` umgestellt werden.

### JUL1105 — Zeile zu tief eingerückt {#jul1105}

`syntax` · `error` · `Arrow line is indented … levels deeper than the function head, expected one level.`

Eine Pfeilzeile unter einem Funktionskopf ist genau eine Ebene tiefer eingerückt als die Zeile, in der der Kopf beginnt. Diese steht zwei oder mehr Ebenen tiefer.

```jul
f = (a: Integer)
		=> a
```

Richtig ist ein Tab vor `=> a`.

### JUL1106 — Pfeil an falscher Stelle {#jul1106}

`syntax` · `error` · Meldung je nach Fall

Ein Pfeil (`->`, `:>`, `~>` oder `=>`) steht an einer Stelle, an der er nicht zum Funktionskopf gehören kann:

- Der Rückgabepfeil beendet die Kopfzeile. Er gehört an den Anfang der nächsten Zeile, eine Ebene tiefer.
- Eine Pfeilzeile steht auf gleicher Ebene wie der Kopf, oder zwischen Kopf und Pfeilzeile steht eine Leerzeile oder ein weniger tief eingerückter Kommentar.
- Die `=>`-Zeile steht vor der Rückgabepfeil-Zeile, oder es gibt eine der beiden Zeilen doppelt.
- Nach einem umgebrochenen Rückgabepfeil folgt `=>` in derselben Zeile statt in einer eigenen.

```jul
f = (a: Integer) ->
		Integer
	=> a
```

Richtig ist:

```jul
f = (a: Integer)
	->
		Integer
	=> a
```

### JUL1107 — Rückgabetyp braucht einen Block {#jul1107}

`syntax` · `error` · `Branching as return type must be written as a block below the return arrow.`

Branching und Funktionstypen dürfen als Rückgabetyp nicht in derselben Zeile wie der Rückgabepfeil stehen, sondern nur als eingerückter Block darunter.

```jul
F = (a: Integer) :> (b: Integer) :> Integer
```

Richtig ist:

```jul
F = (a: Integer)
	:>
		(b: Integer) :> Integer
```

### JUL1108 — Block nicht in eigener Zeile {#jul1108}

`syntax` · `error` · Meldung je nach Fall

Eine Funktion mit einem Rumpfblock unter dem Funktionskopf (`A function with a block body must start on
its own line.`) und ein Branching (`Branching must start on its own line.`) beginnen in einer eigenen
Zeile, wenn sie in einer Klammer stehen, als Argument, Listenelement oder Feld. Dieser Wert steht
stattdessen in der Zeile der öffnenden Klammer. Das gilt für Werte ohne Namen und für benannte
gleichermaßen. Der Wert wird trotzdem gelesen.

```jul
[].map((value) =>
	§test§
)
```

Richtig ist:

```jul
[].map(
	(value) =>
		§test§
)
```

Für ein Branching gilt dasselbe:

```jul
2.add(1 ?
	() => 1
)
```

Richtig ist:

```jul
2.add(
	1 ?
		() => 1
)
```

Ein Rumpf in derselben Zeile (`[].map((value) => §test§)`) und eine Definition außerhalb von Klammern
(`f = (value) =>` mit Block darunter) sind nicht betroffen.

### JUL1109 — Schließende Klammer nicht in eigener Zeile {#jul1109}

`syntax` · `error` · `Closing bracket must be on its own line after a multiline list.`

Eine Klammerliste, deren Felder in eigenen Zeilen stehen, wird mit einer schließenden Klammer in einer
eigenen Zeile beendet. Diese Klammer steht stattdessen hinter dem letzten Feld. Die Liste wird trotzdem
gelesen.

```jul
[
	1
	2]
```

Richtig ist:

```jul
[
	1
	2
]
```

### JUL1110 — Schließende Klammer fehlt {#jul1110}

`syntax` · `error` · `Expected closing bracket ).`

Eine Klammer wurde geöffnet, aber nicht wieder geschlossen. Die Meldung nennt die erwartete Klammer
(`)` oder `]`) und steht hinter dem letzten gelesenen Feld. Die Klammer wird trotzdem mit den bis dahin
gelesenen Feldern gelesen.

```jul
f(1 2
```

Richtig ist:

```jul
f(1 2)
```

### JUL1111 — Schließendes § fehlt {#jul1111}

`syntax` · `error` · `Expected closing §.`

Ein Text in einer Zeile beginnt mit `§`, wird aber nicht mit `§` beendet. Die Meldung steht am Zeilenende.
Der Text wird trotzdem mit dem gelesenen Inhalt gelesen.

```jul
a = §abc
```

Richtig ist:

```jul
a = §abc§
```

### JUL1112 — Mehrere Felder in einer Zeile einer mehrzeiligen Liste {#jul1112}

`syntax` · `error` · `Each field of a multiline list must be on its own line.`

Steht hinter der öffnenden Klammer ein Zeilenumbruch, ist die Liste mehrzeilig, und jedes Feld steht in
einer eigenen Zeile. Hier stehen mehrere Felder in einer Zeile. Die Meldung beginnt beim zweiten Feld.
Die Liste wird trotzdem mit allen Feldern gelesen.

```jul
[
	1 2 3
]
```

Richtig ist:

```jul
[
	1
	2
	3
]
```

Oder einzeilig:

```jul
[1 2 3]
```

### JUL1113 — Felder einer einzeiligen Liste in Folgezeilen {#jul1113}

`syntax` · `error` · `Fields of an inline list must start on the row of the opening bracket.`

Steht hinter der öffnenden Klammer kein Zeilenumbruch, ist die Liste einzeilig, und alle Felder beginnen
in der Zeile der öffnenden Klammer. Hier stehen weitere Felder in tiefer eingerückten Folgezeilen. Die
Meldung steht einmal je Folgezeile. Die Liste wird trotzdem mit allen Feldern gelesen.

```jul
x = [1 2
	3]
```

Richtig ist:

```jul
x = [1 2 3]
```

Oder mehrzeilig:

```jul
x = [
	1
	2
	3
]
```

Ein mehrzeiliges Feld, etwa eine mehrzeilige Liste, darf in einer einzeiligen Liste stehen. Das ist kein
Fehler:

```jul
x = f(a [
	b
] c)
```

### JUL1114 — Leerraum hinter der öffnenden Klammer {#jul1114}

`syntax` · `error` · `The first field of an inline list must follow the opening bracket directly.`

In einer einzeiligen Liste folgt das erste Feld direkt auf die öffnende Klammer. Hier stehen Leerzeichen
oder Tabs dazwischen. Die Liste wird trotzdem gelesen.

```jul
x = f( a b)
```

Richtig ist:

```jul
x = f(a b)
```

### JUL1115 — Leerzeichen um einen Operator {#jul1115}

`syntax` · `error` · `Expected no space before and exactly one space after ':': a: Text` ·
`Expected exactly one space before and after '=': a = 1` ·
`Expected exactly one space before and after '=>'.` · `Write a space before ?.`

Vor `:` steht kein Leerzeichen, dahinter genau eins. Um `=` und um die Pfeile `=>`, `->`, `:>` und
`~>` steht auf jeder Seite genau ein Leerzeichen. Am Zeilenende folgt dem Pfeil keins, am
Zeilenanfang steht ihm keins voran. Vor `?` und `:?` am Zeilenende steht genau ein Leerzeichen.
Hier fehlt eins oder es sind zu viele. Der Rest wird trotzdem gelesen.

```jul
f = (a:Text)=>1
x=[b =1]
F = [Text]:>Boolean
```

Richtig ist:

```jul
f = (a: Text) => 1
x = [b = 1]
F = [Text] :> Boolean
```

### JUL1116 — Mehrere Glieder in einer Zeile einer mehrzeiligen Kette {#jul1116}

`syntax` · `error` · `Each link of a multiline call chain must be on its own row.`

Beginnt ein Glied einer Aufrufkette eine eigene Zeile, ist die Kette mehrzeilig, und jedes Glied steht in
einer eigenen Zeile. Hier steht ein Glied in der Zeile vor dem ersten Umbruch oder ein zweites Glied in
einer Folgezeile. Die Meldung steht an jedem solchen Glied. Die Kette wird trotzdem mit allen Gliedern
gelesen.

```jul
x = values.filter(isEven)
	.map(double).map(increment)
```

Richtig ist:

```jul
x = values
	.filter(isEven)
	.map(double)
	.map(increment)
```

Oder einzeilig:

```jul
x = values.filter(isEven).map(double).map(increment)
```

### JUL1117 — Glied einer Kette falsch eingerückt {#jul1117}

`syntax` · `error` · `A call chain link must be indented one level deeper than the start of the expression.`

Die Folgezeilen einer Aufrufkette stehen genau eine Ebene tiefer als die Zeile, in der der Ausdruck
beginnt, Kommentarzeilen zwischen den Gliedern ebenso. Hier steht ein Glied oder ein Kommentar auf
derselben Ebene oder tiefer. Die Meldung steht an der Einrückung. Das Glied wird trotzdem an die Kette
gehängt.

```jul
f = (values: List(Integer)) =>
	result = values
	.filter(isEven)
	result
```

Richtig ist:

```jul
f = (values: List(Integer)) =>
	result = values
		.filter(isEven)
	result
```

### JUL1118 — Leerzeile in einer Kette {#jul1118}

`syntax` · `error` · `A blank line ends the call chain. Remove the blank line before the link.`

Eine Leerzeile beendet die Aufrufkette. Hier folgt danach noch ein Glied. Die Meldung steht an der
Leerzeile. Das Glied wird trotzdem an die Kette gehängt.

```jul
x = values
	.filter(isEven)

	.map(double)
```

Richtig ist:

```jul
x = values
	.filter(isEven)
	.map(double)
```

### JUL1119 — Glied einer Kette ohne Ausdruck {#jul1119}

`syntax` · `error` · `A call chain link must follow an expression on the row above.`

Eine Zeile beginnt mit einem Glied einer Aufrufkette, über ihr steht aber kein Ausdruck, an den es sich
hängen lässt: Sie ist die erste Zeile eines Blocks, steht unter einer Zeile ohne Ausdruck am Ende (etwa
`value ?`) oder ist flacher eingerückt als der Ausdruck darüber. Die Zeile wird übersprungen.

```jul
f = (values: List(Integer)) =>
	.filter(isEven)
```

Richtig ist:

```jul
f = (values: List(Integer)) =>
	values
		.filter(isEven)
```

### JUL1120 — Argumentliste eines Glieds fehlt {#jul1120}

`syntax` · `error` · `A function call in a chain needs an argument list, e.g. .length().`

Hinter dem Funktionsnamen eines Infix-Aufrufs steht eine Argumentliste, auch wenn sie leer ist. Die
Meldung steht am Funktionsnamen. Die Kette wird dahinter trotzdem weiter gelesen.

```jul
x = values.length
```

Richtig ist:

```jul
x = values.length()
```

### JUL1121 — `?` vor den Argumenten {#jul1121}

`syntax` · `error` · `Write ? at the end of the row, after the arguments: 'x ?' or '(a b) ?'.`

`?` und `:?` stehen hinter den Argumenten am Ende der Zeile. Die Verzweigung wird trotzdem gelesen.

```jul
f = (value: Integer) =>
	?(value)
		[0] => §null§
	§anders§
```

Richtig ist:

```jul
f = (value: Integer) =>
	value ?
		[0] => §null§
	§anders§
```

### JUL1122 — `?` mitten in der Zeile {#jul1122}

`syntax` · `error` · `? must be at the end of the row, the branches follow indented below.`

Hinter `?` bzw. `:?` steht nichts mehr in der Zeile, die Zweige folgen eingerückt darunter. Der Rest
der Zeile wird übersprungen.

```jul
name = value ? [0] => §null§
```

Richtig ist:

```jul
name = value ?
	[0] => §null§
	() => §anders§
```

### JUL1123 — `?` hinter einer mehrzeiligen Aufrufkette {#jul1123}

`syntax` · `error` · `? can not follow a multiline call chain. Assign the chain to a name and write 'name ?'.`

Endet eine Aufrufkette, deren Glieder in eigenen Zeilen stehen, auf `?`, stünden die Zweige auf
derselben Ebene wie die Glieder. Die Kette bekommt vorher einen Namen.

```jul
f = (values: List(Integer)) =>
	values
		.filter(isEven)
		.length() ?
		[0] => §keine§
	§einige§
```

Richtig ist:

```jul
f = (values: List(Integer)) =>
	evenCount = values
		.filter(isEven)
		.length()
	evenCount ?
		[0] => §keine§
	§einige§
```

### JUL1150 — Code nicht vollständig lesbar {#jul1150}

`syntax` · `error` · `Failed to parse until end of code`

Der Compiler konnte die Datei nicht bis zum Ende verarbeiten. Der gemeldete Ort ist die Stelle, ab der es nicht weiterging.

### JUL1151 — Schlüssel fehlt {#jul1151}

`syntax` · `error` · `Expected a nested key`

Nach dem `/` einer verschachtelten Referenz fehlt der Name oder Index.

```jul
log = systemLog/write
person = [name = §Ada§]
log(person/)
```

Richtig ist `person/name`.

### JUL1152 — Ausdruck erwartet {#jul1152}

`syntax` · `error` · `expression expected`

An dieser Stelle muss ein Wert stehen, sie ist aber leer — etwa ein fehlendes Element in einer Liste oder ein leeres Klammerpaar, wo ein Wert erwartet wird. Ebenso, wenn hinter einem Pfeil weder in derselben Zeile noch eingerückt darunter ein Ausdruck folgt (`expression expected after =>`).

```jul
f = (a: Integer) =>
x = 1
```

### JUL1200 — Ungültiges JSON {#jul1200}

`syntax` · `error` · Meldung des JSON-Parsers

Eine importierte `.json`-Datei ließ sich nicht lesen. Der Text stammt direkt vom JSON-Parser; die Position zeigt auf den Dateianfang, nicht auf die Fehlerstelle innerhalb der JSON-Datei.

### JUL1201 — Ungültiges YAML {#jul1201}

`syntax` · `error` · Meldung des YAML-Parsers

Eine importierte `.yaml`-Datei ließ sich nicht lesen. Ebenso, wenn sie etwas enthält, wofür es in JUL keinen Wert gibt: `.inf`, `.nan` oder einen Wert, der sich über einen Verweis (`*name`) selbst enthält.

---

## Destructuring

### JUL2000 — Spread beim Destructuring nicht erlaubt {#jul2000}

`semantic` · `error` · `spread not allowed for destructuring`

Auf der linken Seite einer Zuweisung darf kein `...` stehen.

### JUL2001 — TypeGuard beim Destructuring nicht erlaubt {#jul2001}

`semantic` · `error` · `typeGuard not allowed for destructuring`

An dieser Stelle des Destructurings ist keine Typangabe mit `:` erlaubt.

### JUL2002 — Wert fehlt beim Destructuring {#jul2002}

`semantic` · `error` · `assignedValue missing for destructuring`

Zum Destructuring fehlt die rechte Seite.

```jul
(a b) = [4 5]
```

### JUL2003 — Leeres Destructuring {#jul2003}

`semantic` · `error` · `destructuring fields must not be empty`

`() = …` bindet keinen einzigen Namen und ist deshalb nicht erlaubt.

### JUL2004 — Ungültiger Feldname beim Destructuring {#jul2004}

`semantic` · `error` · `… is not a valid expression for destructuring field name`

Auf der linken Seite dürfen nur Namen stehen, keine berechneten Ausdrücke.

### JUL2005 — Spread beim Destructuring noch nicht unterstützt {#jul2005}

`semantic` · `error` · `spread is not yet supported for destructuring`

Das Sammeln übriger Felder in einen Rest ist beim Destructuring noch nicht umgesetzt. Anders als die meisten Meldungen beschreibt dieser Code keine Regelverletzung, sondern eine Lücke im Compiler.

---

## Definitionen und Ausdrücke

### JUL2100 — Wert fehlt bei Definition {#jul2100}

`semantic` · `error` · `assignedValue missing for definition`

Nach dem `=` einer Definition fehlt der Wert.

```jul
x = 1
```

### JUL2101 — Spread hier nicht erlaubt {#jul2101}

`semantic` · `error` · `spread not allowed for valueExpression`

An dieser Stelle wird ein einzelner Wert erwartet, `...` ist nur innerhalb von Datenliteralen und Argumentlisten sinnvoll.

### JUL2102 — TypeGuard hier nicht erlaubt {#jul2102}

`semantic` · `error` · `typeGuard not allowed for valueExpression`

Eine Typangabe mit `:` gehört an eine Definition oder einen Parameter, nicht an einen freistehenden Ausdruck.

### JUL2103 — Definition hier nicht erlaubt {#jul2103}

`semantic` · `error` · `definition not allowed for valueExpression`

An dieser Stelle wird ein Wert erwartet, keine Zuweisung mit `=`. Das gilt auch im Block unter einem Rückgabepfeil (`Definitions are not allowed in the return type block.`).

### JUL2104 — Klammerausdruck nicht verwertbar {#jul2104}

`semantic` · `error` · `could not convert bracketedExpression to ValueExpression`

Der Inhalt der Klammer ergibt in dieser Position kein gültiges Konstrukt — etwa eine Mischung aus benannten und unbenannten Feldern, die weder Liste noch Dictionary ist.

### JUL2105 — Daten gehören in eckige Klammern {#jul2105}

`semantic` · `error` · `data literal must use square brackets [ ]`

Die Klammer kodiert in JUL die Rolle. **Runde Klammern sind Bindungsstellen** — Argumentliste, Parameterliste, Destructuring-Ziel. **Eckige Klammern sind Daten** — List, Dictionary, DictionaryType und Empty.

```jul
werte = [1 2 3]
person = [name = §Ada§]
typ = [name: Text]
leer = []
```

Ein rundes Datenliteral wie `werte = (1 2 3)` ist deshalb ein Fehler.

### JUL2106 — Argument ist ein Feldtyp {#jul2106}

`semantic` · `error` · `An argument is a value, not a type of a field. Write 'name = value'.`

Eine Argumentliste enthält Werte. Mit `:` geschrieben nennt sie Typen von Feldern.

```jul
toLowerCase(text: Text)    # Fehler
toLowerCase(text = §ABC§)
```

Ein Record-Typ als Argument steht in eckigen Klammern: `f([value: Integer])`.

### JUL2107 — Name vor einem Spread-Argument {#jul2107}

`semantic` · `error` · `A spread argument has no name. Write '...list'.`

Ein Name beschriftet genau ein Argument, ein Spread bringt beliebig viele mit.

```jul
f(...liste = [1 2])     # Fehler
f(...liste)
```

### JUL2108 — Wert eines benannten Arguments fehlt {#jul2108}

`semantic` · `error` · `The value of the argument is missing. Write 'name = value'.`

Hinter dem `=` eines benannten Arguments steht sein Wert.

```jul
f(a = )                 # Fehler
f(a = 1)
```

---

## Dictionary-Felder

### JUL2200 — TypeGuard bei Spread-Feld nicht erlaubt {#jul2200}

`semantic` · `error` · `typeGuard is not allowed for spread dictionary field`

Ein mit `...` eingefügtes Feld bringt seine Typen mit; eine eigene Typangabe ist nicht erlaubt.

### JUL2201 — Definition bei Spread-Feld nicht erlaubt {#jul2201}

`semantic` · `error` · `definition is not allowed for spread dictionary field`

Ein Spread-Feld übernimmt Werte, es kann ihnen keine neuen zuweisen.

### JUL2202 — Wert fehlt bei Dictionary-Feld {#jul2202}

`semantic` · `error` · `assignedValue missing for singleDictionaryField`

Einem benannten Feld fehlt der Wert nach dem `=`.

```jul
person = [name = §Ada§]
```

### JUL2203 — Definition in DictionaryType nicht erlaubt {#jul2203}

`semantic` · `error` · `definition is not allowed for dictionaryType field`

Ein DictionaryType beschreibt nur Typen. Statt `=` gehört dorthin ein `:`.

```jul
typ = [name: Text]
```

### JUL2204 — TypeGuard bei Spread in DictionaryType nicht erlaubt {#jul2204}

`semantic` · `error` · `typeGuard is not allowed for spread dictionaryType field`

Wie JUL2200, im DictionaryType.

### JUL2205 — TypeGuard bei Dictionary-Feld nicht erlaubt {#jul2205}

`semantic` · `error` · `typeGuard is not allowed for dictionary field`

Ein Feld eines Dictionary-Literals hat keine eigene Typangabe. Der Typ steht am ganzen Dictionary, etwa an der Definition.

```jul
person: [name: Text] = [name = §Ada§]
```

---

### JUL2206 — Optionales Feld außerhalb eines Dictionary-Typs {#jul2206}

`semantic` · `error` · `An optional field (name?: Type) is only allowed in a dictionary type.`

Ein Feld mit `?` darf im Wert fehlen. Das gilt nur für ein Feld im Dictionary-Typ, nicht für ein Dictionary-Literal, einen Parameter, eine Definition oder ein Destructuring.

```jul
person: [name: Text nickname?: Text] = [name = §Ada§]
```

---

## Escaped Names

### JUL2300 — Escaped Name über mehrere Zeilen {#jul2300}

`semantic` · `error` · `escaped name can not be a multiline string literal`

Ein in `§` geschriebener Name muss in einer Zeile stehen.

### JUL2301 — Escaped Name mit Interpolation {#jul2301}

`semantic` · `error` · `escaped name can not contain string interpolation`

Ein Name muss zur Übersetzungszeit feststehen und darf deshalb keinen eingesetzten Wert enthalten.

### JUL2302 — Ungültiger Escaped Name {#jul2302}

`semantic` · `error` · `… is not a valid expression for escapable name`

An dieser Stelle wird ein Name erwartet — entweder direkt geschrieben oder als Text zwischen `§`-Zeichen, wenn er Sonderzeichen enthält.

---

## Regex

### JUL2350 — Ungültiges Regex {#jul2350}

`semantic` · `error` · `Invalid regular expression: …`

Das Pattern eines `regex§`-Literals ist kein gültiger regulärer Ausdruck. Die Meldung stammt von
JavaScript. Das Literal hat dann den Typ `Regex` ohne bekannte Gruppen.

```jul
pattern = regex§(a§
```

### JUL2351 — Interpolation an ungültiger Stelle {#jul2351}

`semantic` · `error` · `A pattern can not be interpolated …`

Ein Teilmuster lässt sich nur dort einsetzen, wo ein ganzes Atom stehen darf, nicht in einer
Zeichenklasse, in einem Quantor, direkt nach `\` oder in einem Gruppenkopf.

```jul
inner = regex§a§
pattern = regex§[§(inner)]§
```

### JUL2352 — Doppelter Gruppenname {#jul2352}

`semantic` · `error` · `Duplicate group name …`

Zwei Gruppen eines Patterns haben denselben Namen, auch über eingesetzte Teilmuster hinweg.

```jul
inner = regex§(?<year>[0-9]{4})§
pattern = regex§(?<year>[0-9]{2})§(inner)§
```

---

## Parameter

### JUL2400 — Ungültige Parameterquelle {#jul2400}

`semantic` · `error` · `… is not a valid expression for parameter source`

Die Quelle, aus der ein Parameter befüllt wird, muss ein Name sein.

### JUL2401 — Rest-Parameter nicht am Ende {#jul2401}

`semantic` · `error` · `Rest argument must be last.`

Ein Rest-Parameter sammelt alle übrigen Werte ein und muss deshalb an letzter Stelle stehen.

```jul
f = (erster ...weitere) => erster
```

### JUL2402 — Ungültiger Parametername {#jul2402}

`semantic` · `error` · `… is not a valid expression for parameter name.`

In einer Parameterliste steht an jeder Stelle ein Name. Ein Wert ist dort nicht erlaubt.

```jul
f = (a 1) => a    # Fehler
```

Eine Funktion, die nur bestimmte Werte annimmt, nennt sie als Typ: `(a b: 1) => a`.

---

## Verworfene Werte

### JUL2500 — Wert wird verworfen {#jul2500}

`semantic` · `warning` · `This value is discarded. Expected N arguments, got M.`

Ein Argument steht im Quelltext und kommt nirgends an, weil die Parameterliste es nicht aufnimmt.

```jul
f = (a: Integer) => a
_ = f(1 2)                  # die 2 wird verworfen
```

Mehr Argumente zu übergeben ist zulässig, denn eine Parameterliste nennt Anforderungen und lässt
mehr zu. Deshalb ist dies eine Warnung — die Kompilierung läuft weiter, und der Aufruf
verhält sich wie ohne die überzähligen Argumente.

Gemeldet wird nur, was an derselben Stelle geschrieben steht. Nicht gemeldet werden ein Spread,
eine Variable mit längerem Wert, der gebranchte Wert eines `?` und alles, was ein Rest-Parameter
aufnimmt:

```jul
werte = [1 2 3]
f(...werte)             # keine Warnung

g = (...alle: Or([] List(Integer))) => alle
_ = g(1 2 3)                # keine Warnung
```

Ein Argument mit einem Namen, zu dem es keinen Parameter gibt, ist ein Fehler ([JUL2503](#jul2503)).

Eine Zuweisung verwirft nichts, dort gibt es die Warnung also nicht. Der TypeGuard prüft den
Wert, er schneidet ihn nicht zurecht:

```jul
x: [a: Integer] = [a = 1 b = 2]
x/b                     # 2 — b ist weiterhin da
```

Beim Destructuring dagegen bleibt nur, was gebunden wird:

```jul
(a) = [a = 1 b = 2]     # b = 2 wird verworfen, niemand bindet es
```

## Aufrufargumente

### JUL2501 — Benannte Argumente in falscher Reihenfolge {#jul2501}

`semantic` · `error` · `Named arguments must follow the parameter order (a, b). 'a' comes after 'b'.`

Benannte Argumente stehen in der Reihenfolge der Parameter, auch neben Argumenten ohne Namen.

```jul
f = (a: Integer b: Integer) => a
_ = f(a = 1 b = 2)          # ok
_ = f(b = 2 a = 1)          # Fehler: a steht nach b
```

Ein Argument darf fehlen, wenn der Parametertyp Empty zulässt. Die übrigen behalten ihre
Reihenfolge:

```jul
g = (a: Integer b: Or([] Integer) c: Integer) => a
_ = g(a = 1 c = 3)          # ok, b fehlt
_ = g(c = 3 a = 1)          # Fehler
```

Bei `x.f(b = 2)` belegt `x` den ersten Parameter, die benannten Argumente folgen ihm.

### JUL2502 — Spread ist keine List {#jul2502}

`semantic` · `error` · `A spread in the argument list must be a list.`

In der Argumentliste ist ein Spread nur mit einer List zulässig. Ein Dictionary oder ein Wert
unbekannten Typs ist es nicht.

```jul
f = (a: Integer b: Integer) => a
werte = [1 2]
_ = f(...werte)             # ok
namen = [a = 1 b = 2]
_ = f(...namen)             # Fehler: namen ist ein Dictionary
```

### JUL2503 — Name ohne Parameter {#jul2503}

`semantic` · `error` · `There is no parameter named 'c'. The parameters are: a, b.`

Der Name eines Arguments ist der Name eines Parameters, der noch frei ist.

```jul
f = (a: Integer b: Integer) => a
_ = f(a = 1 c = 2)          # Fehler: Es gibt keinen Parameter c
_ = 1.f(a = 2)              # Fehler: Der Wert vor dem Punkt ist schon a
_ = f(a = 1 a = 2)          # Fehler: a ist schon belegt
```

Der Name eines Rest-Parameters steht nicht im Aufruf, seine Werte stehen einzeln da oder als Spread:

```jul
g = (a: Integer ...rest: List(Integer)) => rest
_ = g(a = 1 rest = [2 3])   # Fehler
_ = g(a = 1 2 3)            # ok
_ = g(a = 1 ...[2 3])       # ok
```

Hinter einem Spread, dessen Länge nicht feststeht, hat ein Argument keinen Namen. Dasselbe gilt, wenn die
Parameternamen der Funktion nicht bekannt sind.

```jul
h = (werte: List(Integer)) => f(...werte b = 2)   # Fehler
```

### JUL2504 — Name in den Argumenten einer Verzweigung {#jul2504}

`semantic` · `error` · `An argument of a branching has no name, because each branch names its own parameters. Write only the value, or branch over a dictionary: '[name = value] ?'.`

Die Parameter einer Verzweigung nennt jeder Zweig selbst. Die Argumente vor dem `?` haben deshalb keinen
Namen.

```jul
_ = (a = 4 b = 6) ?                                  # Fehler
	(x: Integer y: Integer) => x.add(y)

_ = (4 6) ?                                          # ok, zwei Argumente
	(x: Integer y: Integer) => x.add(y)

_ = [a = 4 b = 6] ?                                  # ok, ein Argument, ein Dictionary
	[[a: Integer b: Integer]] => §zwei Zahlen§
```

### JUL2505 — `assert` nicht direkt aufgerufen {#jul2505}

`semantic` · `error` · `'assert' can only be called directly.`

`assert` wird nur direkt aufgerufen, auch in der Präfixform `§Meldung§.assert(bedingung)`, und
nicht als Wert verwendet.

```jul
pruefe = assert                         # Fehler
liste = [assert]                        # Fehler
```

### JUL2506 — Bedingung von `assert` ist immer wahr {#jul2506}

`semantic` · `warning` · `The condition of assert is always true, the assert checks nothing.`

Die Bedingung steht schon beim Compilieren als `true` fest. Das `assert` prüft nichts und kann
entfallen. In `*.test.jul` gibt es die Warnung nicht, dort ist das der Normalfall.

```jul
f = (a: Integer) =>
	assert(§gleich§ equal(1 1))         # Warnung
	a
```

### JUL2507 — Bedingung von `assert` ist immer falsch {#jul2507}

`semantic` · `warning` · `The condition of assert is always false, the assert fails every time.`

Die Bedingung steht schon beim Compilieren als `false` fest. Das `assert` schlägt bei jeder
Ausführung fehl. In `*.test.jul` ist das stattdessen [JUL5200](#jul5200).

```jul
f = (a: Integer) =>
	assert(§nie§ condition = false)     # Warnung
	a
```

### JUL2508 — Name wird nur in `assert` benutzt {#jul2508}

`semantic` · `warning` · `'…' is only used in assert, but is computed even when assert is removed. Move the computation into a function called in the condition.`

Eine lokale Definition oder ein Destructuring-Feld wird nur in den Argumenten von `assert`
referenziert. Der normale Build entfernt das `assert`, berechnet die Definition aber weiter. In
einer Funktion, die in der Bedingung aufgerufen wird, fällt die Rechnung mit dem `assert` weg.

```jul
f = (werte: List(Integer) index: PositiveInteger) =>
	anzahl = length(werte)              # Warnung: nur in assert benutzt
	assert(§im Bereich§ not(greaterInteger(index anzahl)))
	index

imBereich = (werte: List(Integer) index: PositiveInteger) =>
	not(greaterInteger(index length(werte)))
g = (werte: List(Integer) index: PositiveInteger) =>
	assert(§im Bereich§ imBereich(werte index))   # ok
	index
```

Nicht gemeldet werden dieselben Fälle wie bei [JUL3204](#jul3204), außerdem Namen aus einem
Import und alles in `*.test.jul`-Dateien, dort wird jedes `assert` geprüft.

```jul
(isPositive) = import(§./lib.jul§)
f = (a: Integer) =>
	assert(§positiv§ isPositive(a))      # ok, ein Import berechnet nichts
	a
```

### JUL2509 — Literal ohne Namen {#jul2509}

`semantic` · `warning` · `This literal does not say what it is for. Write 'mitRahmen = true'.`

`true`, `false`, `[]` und Zahlen sagen im Aufruf nur ihren Wert. Davor steht der Name des Parameters.

```jul
zeichne = (text: Text breite: Integer mitRahmen: Boolean) => text
zeichne(§hallo§ 20 true)                        # zwei Warnungen
zeichne(§hallo§ breite = 20 mitRahmen = true)   # ok
§hallo§.zeichne(breite = 20 mitRahmen = true)   # ok
```

Nicht gemeldet werden Texte, Listen, Dictionaries, Funktionen und Variablen, außerdem Argumente, zu denen es
keinen Namen gibt, und Funktionen mit nur einem Parameter:

```jul
add(1 2)                # Rest-Parameter
wert.equal(true)        # Rest-Parameter
not(true)               # ein Parameter
```

Im Editor schreibt der Quick Fix „Name the literals“ die Namen eines Aufrufs auf einmal hin.

### JUL2600 — Schreibweise passt nicht zum Wert {#jul2600}

`semantic` · `warning` · `'name' is a type and should start with an uppercase letter.` bzw. `'Name' is not a type and should start with a lowercase letter.`

Typen und Funktionen, die einen Typ liefern, beginnen mit einem Großbuchstaben, alle anderen
Werte mit einem Kleinbuchstaben. Geprüft werden Definitionen, Destructuring und Parameter.

```jul
pair = [Integer Text]           # Warnung: pair ist ein Typ
Wrap = (T: Type) => List(T)     # liefert einen Typ, also groß
X = 4                           # Warnung: X ist kein Typ
f = (t: Type) => []             # Warnung: t ist ein Typ
```

Hat die Definition einen TypeGuard, zählt dieser. Keine Warnung gibt es, wenn der Typ offen lässt,
ob der Wert ein Typ ist, etwa bei `Any`, bei gemischten Tupeln und bei Prädikaten:

```jul
x: Any = Integer                # keine Warnung
mixed = [Integer 4]             # keine Warnung
H = (T: Type) => T              # keine Warnung
```

### JUL2601 — Endung `$` passt nicht zum Wert {#jul2601}

`semantic` · `warning` · `'name' is a stream and should be named 'name$'.` bzw. `'name$' is not a stream and should be named 'name'.`

Ein Name endet auf `$`, wenn sein Wert ein Stream ist oder die Funktion einen liefert, sonst nicht. Geprüft werden
Definitionen, Destructuring, Parameter und die Felder von Records.

```jul
count = completed$(1)                    # Warnung: count$
total$ = 4                               # Warnung: total
search = () => completed$(§§)            # Warnung: search$, die Funktion liefert einen Stream
(until: Or([] Stream(Integer))) => []    # Warnung: until$, [] zählt nicht mit
```

Ein Record oder eine Liste mit Streams darin ist kein Stream. Keine Warnung gibt es, wenn der Typ offen lässt, ob der
Wert ein Stream ist, etwa bei `Any` oder `Or(Text Stream(Text))`.

Im Editor benennt der Quick Fix den Namen samt allen Verwendungen um.

---

## Testdateien

JUL2700 bis JUL2704 gelten für `test` und `testProperty`, die Meldung nennt den jeweiligen Namen.

### JUL2700 — `test` außerhalb einer Testdatei {#jul2700}

`semantic` · `error` · `'test' is only allowed in *.test.jul files.`

`test` darf nur in Dateien stehen, deren Name auf `.test.jul` endet. Nur `jul test` lädt diese
Dateien, der normale Build enthält sie nicht.

```jul
# main.jul
test(§addiert§ () => assert(§1 plus 2§ equal(add(1 2) 3)))    # Fehler
```

### JUL2701 — Testname ist kein Text-Literal {#jul2701}

`semantic` · `error` · `The name of a test must be a text literal without interpolation.`

Der Name eines Tests ist ein Text-Literal ohne Interpolation.

```jul
n = 1
test(§Fall §(n)§ () => [])      # Fehler
name = §Fall 1§
test(name () => [])             # Fehler
```

### JUL2702 — `test` nicht auf oberster Ebene {#jul2702}

`semantic` · `error` · `'test' is only allowed at the top level of a file.`

Ein `test`-Aufruf steht auf oberster Ebene der Datei, nicht in einer Funktion und nicht als Wert
einer Definition.

```jul
prüfe = () =>
	test(§a§ () => [])          # Fehler
x = test(§b§ () => [])          # Fehler
```

### JUL2703 — Doppelter Testname {#jul2703}

`semantic` · `error` · `Duplicate test name 'a' in this file.`

Innerhalb einer Datei hat jeder Test einen eigenen Namen. Gemeldet wird jedes weitere Vorkommen.
In verschiedenen Dateien dürfen Namen gleich sein.

```jul
test(§a§ () => [])
test(§a§ () => [])    # Fehler
```

### JUL2704 — `test` nicht direkt aufgerufen {#jul2704}

`semantic` · `error` · `'test' can only be called directly.`

`test` wird nur direkt aufgerufen, auch in der Präfixform `§a§.test(…)`, und nicht als Wert
verwendet.

```jul
registriere = test      # Fehler
tests = [test]          # Fehler
```

### JUL2705 — Callback von `testProperty` passt nicht {#jul2705}

`semantic` · `error` · `The callback of 'testProperty' must be a function.` bzw. `The callback of 'testProperty' must return Empty.`

Der Callback von `testProperty` ist eine Funktion, die `[]` liefert.

```jul
testProperty(§a§ §Text§)                          # Fehler
testProperty(§b§ (value: Integer) => value)       # Fehler
testProperty(§c§ (value: Integer) => assert(§gleich§ equal(add(value 0) value)))
```

### JUL2706 — Callback von `testProperty` ohne Parameter {#jul2706}

`semantic` · `error` · `The callback of 'testProperty' must have at least one named parameter. Use 'test' to run it once.`

Der Callback von `testProperty` hat mindestens einen benannten Parameter. Ohne Parameter gibt es keine Werte zu
erzeugen, dafür ist `test` da.

```jul
testProperty(§a§ () => assert(§Summe§ equal(add(1 2) 3)))    # Fehler
test(§b§ () => assert(§Summe§ equal(add(1 2) 3)))
```

### JUL2707 — Parametertyp von `testProperty` nicht erzeugbar {#jul2707}

`semantic` · `error` · `Can not generate values for parameter 'value': No values can be generated for type Any.`

Zu jedem Parameter des Callbacks erzeugt `testProperty` Werte aus seinem Typ. Gemeldet wird ein Parameter ohne Typ, mit einem
Typ, der einen anderen Parameter nennt, mit einem Typ ohne endlichen Wert und mit einem Typ, zu dem sich keine Werte
erzeugen lassen: `Any`, Funktionen, Streams, `Blob`, `Regex`, `Type`, `Not` allein und Prädikate ohne Parametertyp.

```jul
testProperty(§a§ (value) => [])                                           # Fehler
testProperty(§b§ (value: Any) => [])                                      # Fehler
testProperty(§c§ (first: Integer second: GreaterInteger(first)) => [])    # Fehler
Endless = [next: Endless]
testProperty(§d§ (value: Endless) => [])                                  # Fehler
testProperty(§e§ (value: Not(0)) => [])                                   # Fehler
testProperty(§f§ (value: And(Integer Not(0))) => [])
```

---

## Streams

### JUL2800 — Stream wird nie beendet {#jul2800}

`semantic` · `warning` · `Stream 'name$' is never completed. Call complete on it or return it.` bzw. `Stream is never completed. Assign it to a name and call complete on it, or return it.`

Ein Stream aus `createStream` oder `interval$` läuft, bis `complete` auf ihm aufgerufen wird. Steht in dem
Rumpf, in dem er entsteht, kein `complete` darauf und wird er weder zurückgegeben noch in einer
Liste oder einem Dictionary weitergegeben, läuft er für immer. Gemeldet wird auch auf oberster
Ebene.

```jul
seconds$ = interval$(delayMilliseconds = 1000f)   # Warnung
clicks = createStream(Integer initialValue = 0)
clicks/value$.complete()                # keine Warnung
clock$ = (ms: Float) => interval$(ms)   # keine Warnung, der Aufrufer bekommt den Stream
```

Ein `complete` in einem Callback zählt, auch wenn der Callback nie aufgerufen wird:

```jul
seconds$ = interval$(delayMilliseconds = 1000f)
stop = () => seconds$.complete()        # keine Warnung
```

Einen Stream als Argument zu übergeben beendet ihn nicht:

```jul
show = (value$: Stream(Integer)) => []
seconds$ = interval$(delayMilliseconds = 1000f)   # Warnung
show(seconds$)
```

Auch ein `interval$`, das nur über eine Ableitung wie `take$` verwendet wird, wird gemeldet:

```jul
f = () => interval$(delayMilliseconds = 1000f).take$(count = 1) # Warnung am interval$
g = () => interval$(delayMilliseconds = 1000f count = 1) # keine Warnung, endet nach einem Intervall
```

Nicht gemeldet werden Streams, die von selbst enden (`completed$`, `delay$`, `interval$` mit
`count`, `textRequest$` und `blobRequest$` eines `Http`), Streams, die als Parameter hereinkommen, und Ableitungen einer Quelle, die
schon gemeldet ist.

Soll ein Stream so lange leben wie die App, wird die Warnung abgeschaltet:

```jul
#ignore JUL2800 Zustand der Seite
page = createStream(Text §start§)
```

---

## Anweisungen in Kommentaren

### JUL2900 — `#ignore` schaltet nichts ab {#jul2900}

`semantic` · `warning` · `This #ignore comment suppresses nothing: the next line has no warning or hint JUL2800.`

In der Zeile nach dem Kommentar beginnt keine Warnung und kein Hinweis mit diesem Code. Meist ist die Warnung
behoben oder die Zeile verschoben worden.

```jul
#ignore JUL2800
x = 1                   # Warnung am Kommentar
```

### JUL2901 — Ungültiges `#ignore` {#jul2901}

`semantic` · `warning` · `#ignore needs the code of a warning or hint, e.g. #ignore JUL2800.` bzw. `JUL9999 is not a known code.` bzw. `JUL3201 is an error and can not be suppressed.`

Nach `#ignore` steht kein Code, ein unbekannter Code oder der Code eines Fehlers.

```jul
#ignore            # Warnung: kein Code
#ignore JUL3201    # Warnung: JUL3201 ist ein Fehler
```

### JUL2902 — Unbekannte Anweisung {#jul2902}

`semantic` · `warning` · `Unknown directive '#ignroe'. Known directives are #region, #endregion, #ignore and #TODO. For a comment, write a space after #.`

Ein Kommentar, in dem direkt nach `#` ein Wort steht, ist eine Anweisung. Bekannt sind `#region`,
`#endregion`, `#ignore` und `#TODO`. Ein gewöhnlicher Kommentar hat ein Leerzeichen nach dem `#`.

```jul
#ignroe JUL2800         # Warnung: Tippfehler
#note                   # Warnung
# note                  # keine Warnung, ein Kommentar
```

### JUL2903 — TODO in anderer Schreibweise {#jul2903}

`semantic` · `warning` · `Write TODO comments as #TODO, without a space after # and in uppercase.`

`#TODO` markiert einen offenen Punkt und wird im Editor hervorgehoben. Ein TODO am Anfang eines
Kommentars wird so geschrieben, ohne Leerzeichen nach `#` und in Großbuchstaben.

```jul
# TODO Fehlerbehandlung   # Warnung
#todo Fehlerbehandlung    # Warnung
#TODO Fehlerbehandlung    # keine Warnung
# hier fehlt ein TODO     # keine Warnung, das TODO steht nicht am Anfang
```

---

## Branching

### JUL3000 — Branching ohne Branches {#jul3000}

`semantic` · `error` · `Branching has no branches.`

`… ?` ohne einen einzigen eingerückten Branch darunter kann bei jedem Argument nie einen Wert
liefern - fast immer eine fehlende Einrückung oder unfertiger Code.

```jul
f = (value: Integer) =>
	value ?
```

### JUL3002 — Branching als Anweisung auf oberster Ebene {#jul3002}

`semantic` · `error` · `A branching can not be a top-level statement. Write '_ = … ?' for a conditional side effect.`

Ein Branching als Anweisung beendet die Funktion, in der es steht, wenn ein Zweig passt. Auf
oberster Ebene einer Datei gibt es keine solche Funktion.

```jul
log = systemLog/write
value = 0
value ?
	[0] => log(§null§)
```

Richtig ist:

```jul
log = systemLog/write
value = 0
_ = value ?
	[0] => log(§null§)
	() => []
```

### JUL3004 — Ergebnis wird verworfen {#jul3004}

`semantic` · `error` · `The result is discarded, but it is …. Use it, or discard it with '_ = …'.`

Eine Anweisung ist ein Ausdruck, dessen Wert niemand benutzt. Ihr Typ muss `[]` sein. Anweisungen sind
alle Ausdrücke eines Funktionsrumpfs außer dem letzten und alle Ausdrücke auf oberster Ebene einer Datei.

```jul
log = systemLog/write
save = (value: Integer) :> Or([] Error) =>
	value ?
		[0] => error(§Nichts zu speichern§)
	log(value)

update = (value: Integer) =>
	save(value)         # Fehler: das Ergebnis kann ein Error sein
	value.add(1)
```

Richtig ist es, das Ergebnis zu benutzen oder es mit `_` ausdrücklich zu verwerfen:

```jul
update = (value: Integer) =>
	result = save(value)
	result ?
		[Error] => result
	value.add(1)

updateAnyway = (value: Integer) =>
	_ = save(value)
	value.add(1)
```

Ist der Typ unbekannt (`Any`), etwa bei `runJs` oder einer TypeScript-Funktion ohne Rückgabetyp, lautet
die Meldung `The result is discarded, and can not be proven to be []: it is Any.` Eine
TypeScript-Funktion mit dem Rückgabetyp `void` liefert `[]`.

Hat eine Datei keine Definitionen, ist ihr letzter Ausdruck ihr Wert und wird nicht gemeldet.

Steht ein Funktionsliteral als Anweisung da, ist es meist ein Zweig, der eine Ebene zu weit links steht. Die
Meldung lautet dann `This function is never used. If it is a branch, indent it below its branching.`

```jul
f = (value: Integer) =>
	value ?
		[0] => §null§
	[1] => §eins§       # Fehler
	§etwas anderes§
```

Richtig ist:

```jul
f = (value: Integer) =>
	value ?
		[0] => §null§
		[1] => §eins§
	§etwas anderes§
```

---

## Import

### JUL3100 — Import ohne Argument {#jul3100}

`semantic` · `error` · `arguments missing for import`

`import` braucht den Pfad der einzubindenden Datei.

```jul
werte = import(§./werte.jul§)
```

### JUL3110 — Unbekannte Dateiendung beim Import {#jul3110}

`semantic` · `error` · `Unexpected extension for import: …`

Importierbar sind `.jul`, `.json`, `.yaml`, `.ts` und `.js`. Innerhalb von npm-Paketen, die für
`browser` gebündelt werden, auch `.mjs` und `.cjs`, aber keine anderen Dateien wie `.css`.

### JUL3120 — Importierte Datei nicht gefunden {#jul3120}

`semantic` · `error` · `File not found: …`

Der angegebene Pfad existiert nicht. Er wird relativ zur importierenden Datei aufgelöst.

An `native` heißt der Fehler, dass für eines der Ziele die Datei mit der
[Implementierung](handbook#eine-implementierung-je-ziel) fehlt.

```jul
werte = import(§./gibtsnicht.jul§)
```

Dieser Fehler hängt nicht vom Quelltext ab, sondern vom Dateisystem: Derselbe unveränderte Code kann fehlerfrei sein, sobald die Datei existiert.

### JUL3130 — Dynamischer Import nicht erlaubt {#jul3130}

`semantic` · `error` · `dynamic import not allowed`

Der Pfad muss ein Textliteral sein, kein berechneter Wert. Nur so kann der Compiler die Abhängigkeiten vor dem Ausführen bestimmen.

Das gilt auch für `import(…)` und `require(…)` in eingebundenen `.ts`- und `.js`-Dateien:

```ts
const helper = require(name);    // Fehler: dynamic import not allowed
```

### JUL3140 — Import an nicht unterstützter Stelle {#jul3140}

`semantic` · `error` · `import(...) is only supported as the direct value of a top-level definition or destructuring.`

`import(...)` wird nur erkannt, wenn es direkt der Wert einer Top-Level-Definition oder eines Top-Level-Destructurings ist. Verschachtelt, ohne Zuweisung oder weitergereicht wird die eingebundene Datei nicht gefunden.

```jul
import(§./werte.jul§)
```

```jul
werte = import(§./werte.jul§)
```

### JUL3150 — Testdatei außerhalb von Tests importiert {#jul3150}

`semantic` · `error` · `A *.test.jul file can only be imported from another *.test.jul file.`

Eine `*.test.jul`-Datei lässt sich nur aus einer anderen `*.test.jul`-Datei importieren.

```jul
# main.jul
hilfen = import(§./hilfen.test.jul§)    # Fehler
```

### JUL3151 — Importierte Datei tut beim Laden etwas {#jul3151}

`semantic` · `error` · `other.jul cannot be imported: line 2 does something impure when the file is loaded. Move it into a function.`

Eine importierte Datei darf auf oberster Ebene nur Dinge tun, die beweisbar rein sind. Was etwas ausgibt, einen Stream anlegt oder die Umgebung liest,
steht in einer Funktion. Die Einstiegsdatei, die niemand importiert, darf das auch auf oberster Ebene.

```jul
# other.jul
(count$) = createStream(Integer 0)                  # Fehler beim Import
createCounter = () => createStream(Integer 0)       # ok
```

### JUL3152 — Zugriff auf die Umgebung außerhalb des Einstiegs {#jul3152}

`semantic` · `error` · `'systemClock' accesses the environment and can only be used in the entry file. A test passes its own implementation.`

Nur die Einstiegsdatei darf auf die Umgebung zugreifen. Das betrifft:
- `systemClock`, `systemLog`, `systemHttp`, `systemRandom` und `runJs`
- ein `native`, dessen Typ eine unreine Funktion (`~>`) ist, enthält oder liefert
- eine Funktion aus einer TypeScript-Datei ohne `@pure`

Eine Datei, die so etwas verwendet, auch in einer Funktion, kann niemand importieren, und in einer Testdatei ist es ein Fehler. Alles andere
bekommt den Wert als Parameter. Eine Datei, die ein solches `native` nur definiert, darf importiert werden.

```jul
# page.jul
loadPage = (clock: Clock) => delay$(1000f §Ada§ clock)

# main.jul
(loadPage) = import(§./page.jul§)
page$ = loadPage(systemClock)

# page.test.jul
(loadPage) = import(§./page.jul§)
test(
	§lädt nach einer Sekunde§
	() =>
		(clock advanceTime) = createTestClock()
		page$ = loadPage(clock)
		advanceTime(1000f)
		assert(§Name§ equal(page$.getCurrentValue() §Ada§))
)
```

### JUL3153 — isEnvironment außerhalb der core-lib {#jul3153}

`semantic` · `error` · `'isEnvironment' is only allowed in the core library.`

```jul
a = native(Integer isEnvironment = true)   # Fehler
```

### JUL3160 — null in TypeScript-Typ {#jul3160}

`semantic` · `error` · `'null' is not allowed in a TypeScript type, use 'undefined'.`

Das Leere ist in JUL `undefined`. Eine importierte TypeScript-Datei darf in Typen deshalb kein `null` verwenden.

```ts
// werte.ts
export function lese(): string | null { ... }         // Fehler
export function lese(): string | undefined { ... }
```

### JUL3170 — Importierter Wert passt nicht zum Typ {#jul3170}

`semantic` · `error` · `Import type mismatch.`

Der Wert einer Datei, die mit Typ importiert wird, erfüllt den Typ nicht. Derselbe Fehler gilt, wenn
der Compiler den Wert nicht kennt, zum Beispiel beim default-Export einer TypeScript-Datei. Bei
vielen falschen Einträgen nennt die Meldung die ersten drei.

```jul
# zahlen.json: [1, 2, 3]
zahlen = import(§./zahlen.json§ List(Text))       # Fehler
zahlen = import(§./zahlen.json§ List(Integer))
```

Eine Datei über 1 MB lädt der Editor nicht, den Fehler meldet dann erst der Build.

### JUL3180 — Zyklischer Import {#jul3180}

`semantic` · `error` · `Import cycle: …`

Eine Datei importiert sich selbst, direkt oder über andere Dateien. Gemeldet wird in jeder Datei des
Zyklus am Import, der in den Zyklus führt. Die Meldung nennt den Weg aus Sicht dieser Datei.

```jul
# a.jul
(b) = import(§./b.jul§)    # Fehler: Import cycle: a.jul -> b.jul -> a.jul
a = 1

# b.jul
(a) = import(§./a.jul§)    # Fehler: Import cycle: b.jul -> a.jul -> b.jul
b = 2
```

Anders als andere Fehler hält ein zyklischer Import Build und Testlauf auf, es entsteht kein JS.

`.ts`- und `.js`-Dateien dürfen sich untereinander zyklisch importieren.

### JUL3181 — Modul nicht gefunden {#jul3181}

`semantic` · `error` · `Module not found: …` oder `Module not found for platform …: …`

Ein Import in einer `.ts`- oder `.js`-Datei lässt sich nicht auflösen. Aufgelöst wird wie in Node:
relative Pfade mit und ohne Endung (`./util.js` findet auch `util.ts`), Ordner mit `index`, Pakete
in `node_modules` samt `exports` ihrer `package.json`. Aufgelöst wird für jede Plattform unter
`targets` in der `jul-config.yaml`, gilt der Fehler nur für einige, nennt die Meldung sie.

```ts
import { format } from './format.js';    // Fehler, wenn es weder format.js noch format.ts gibt
```

Der Fehler hält Build und Testlauf auf. Ohne `jul-config.yaml` wird nichts aufgelöst.

### JUL3182 — Modul von Node im Browser {#jul3182}

`semantic` · `error` · `Node module … is not available for platform browser`

Eine `.ts`- oder `.js`-Datei importiert ein Modul von Node, gebaut wird aber auch für `browser`.

```ts
import { readFileSync } from 'fs';    // Fehler bei platform: browser
```

Ersetzt das Feld `browser` der `package.json` das Modul (`"browser": { "fs": false }`), ist der Import
im Browser ein leeres Modul und kein Fehler. Der Fehler hält Build und Testlauf auf.

### JUL3183 — JUL-Datei aus fremdem Code importiert {#jul3183}

`semantic` · `error` · `A .ts or .js file cannot import a .jul file: …`

Eine `.ts`- oder `.js`-Datei importiert eine `.jul`-Datei. JUL-Code kann `.ts` und `.js` importieren,
nicht umgekehrt. `.json` und `.yaml` lassen sich aus beiden importieren.

```ts
import { cards } from './cards.jul';    // Fehler
```

Der Fehler hält Build und Testlauf auf.

### JUL3184 — Ungültige package.json {#jul3184}

`semantic` · `error` · `Invalid package.json: …`

Beim Auflösen eines Imports in einer `.ts`- oder `.js`-Datei kam eine `package.json`, die kein
gültiges JSON ist. Der Fehler hält Build und Testlauf auf.

### JUL3185 — await auf oberster Ebene in fremdem Code {#jul3185}

`semantic` · `error` · `Top-level await is not supported in bundled .ts/.js modules`

Eine `.ts`- oder `.js`-Datei, die ins Bundle kommt, verwendet `await` außerhalb einer Funktion. Das
gilt auch für npm-Pakete, die für `browser` gebündelt werden. In einer `async`-Funktion ist `await`
erlaubt.

```ts
const config = await loadConfig();    // Fehler
```

Gemeldet wird der Fehler beim Build, der dann abbricht.

### JUL3186 — import.meta in fremdem Code {#jul3186}

`semantic` · `error` · `import.meta is not supported in bundled .ts/.js modules`

Eine `.ts`- oder `.js`-Datei, die ins Bundle kommt, verwendet `import.meta`. Das gilt auch für
npm-Pakete, die für `browser` gebündelt werden.

```ts
const here = new URL('.', import.meta.url);    // Fehler
```

Gemeldet wird der Fehler beim Build, der dann abbricht.

### JUL3187 — TypeScript oder JavaScript bei einem nativen Ziel {#jul3187}

`semantic` · `error` · `A .ts file is not available for platform native`

Eine `.jul`-Datei importiert eine `.ts`- oder `.js`-Datei, unter `targets` in der `jul-config.yaml` steht
aber auch ein natives wie `linux/arm64`. Dort gibt es kein JavaScript. `.jul`, `.json` und `.yaml` lassen sich für jedes Ziel
importieren.

```jul
(nowMs) = import(§./native-util.ts§)    # Fehler bei platform: linux/arm64
```

Eine Funktion für alle Ziele nennt ihren Typ mit `native`, siehe [Eine Implementierung je
Ziel](handbook#eine-implementierung-je-ziel).

### JUL3188 — Implementierung passt nicht zu native {#jul3188}

`semantic` · `error` · `… does not export '…'.`, `… does not match the type of '…'.`, `… can not be proven to match the type of '…'.` oder `… does not match the purity of '…'.`

Die Datei neben einer `.jul`-Datei [implementiert](handbook#eine-implementierung-je-ziel) eine Definition mit
`native` nicht so, wie ihr Typ es verlangt. Die Meldung nennt die Datei.

```jul
# clock.jul
nowMs = native(() ~> Integer)
```

```ts
// clock.ts
export function nowMs(): number { return Date.now(); }    // Fehler, number ist Float, nicht Integer
```

Richtig ist `export function nowMs(): bigint { return BigInt(Date.now()); }`.

Eine Funktion mit `->` braucht `@pure` im JSDoc, sonst gilt sie als unrein. In einer `.js`-Datei haben Parameter und
Rückgabewert den Typ `Any`.

### JUL3189 — Nicht unterstützt bei nativen Zielen {#jul3189}

`semantic` · `error` · `The core library function 'toLowerCase' is not supported for platform native yet.`

Das Programm verwendet etwas, das es für native Ziele noch nicht gibt. Die Meldung kommt beim Bauen mit
`jul`, nicht im Editor und nicht bei `jul check`. Code, den das Programm nicht erreicht, wird nicht gemeldet.

```jul
log = systemLog/write
name = toLowerCase(§JUL§)    # Fehler beim Bauen für platform: linux/arm64
log(name)
```

### JUL3190 — Bibliothek nicht gefunden {#jul3190}

`semantic` · `error` · `Unknown library '…'. Add it to dependencies in the jul-config.yaml.` oder `Library '…' can not be used. …`

Der Name vor dem Doppelpunkt im Import steht nicht unter `dependencies` in der `jul-config.yaml`, oder der Ordner dort ist
keine [Bibliothek](handbook#bibliotheken): Er hat keine eigene `jul-config.yaml`, eine ungültige oder die eines Programms.

```jul
(shuffle) = import(§cards:deck.jul§)    # Fehler ohne cards unter dependencies
```

### JUL3191 — Bibliothek nicht für jedes Ziel {#jul3191}

`semantic` · `error` · `Library '…' is not available for platform …`

Unter `targets` in der `jul-config.yaml` steht eine Plattform, die `platforms` der [Bibliothek](handbook#bibliotheken) weder selbst noch mit einer Oberkategorie nennt.
Bei `jul test` zählen nur die Ziele, nicht `node`, wo die Tests laufen.

```jul
(shuffle) = import(§cards:deck.jul§)    # Fehler bei platform: browser, wenn cards nur platforms: [node] hat
```

### JUL3192 — Datei nicht für jedes Ziel {#jul3192}

`semantic` · `error` · `File '…' is not available for platform …`

Die importierte Datei liegt in einem [Zielordner](handbook#zielordner), etwa `native`, und die importierende gilt auch für ein Ziel,
das nicht dazugehört.

```jul
(drawFrame) = import(§./native/view.jul§)    # Fehler, wenn es auch ein Ziel mit platform: browser gibt
```

---

## Namen und Gültigkeitsbereiche

### JUL3200 — Name bereits vergeben {#jul3200}

`semantic` · `error` · `… is already defined`

Der Name wurde im selben Gültigkeitsbereich schon definiert.

```jul
y = 1
y = 2
```

### JUL3201 — Name nicht definiert {#jul3201}

`semantic` · `error` · `… is not defined.`

Der Name ist weder im Code noch in der Standardbibliothek zu finden. Häufig ein Tippfehler oder ein fehlender Import.

### JUL3202 — Name vor seiner Definition benutzt {#jul3202}

`semantic` · `error` · `… is used before it is defined.`

Definitionen gelten ab ihrer Zeile. Eine Referenz weiter oben findet den Namen nicht.

```jul
log = systemLog/write
log(x)
x = 1
```

Ein Name gilt auch in seinem eigenen Typ noch nicht, bei Parametern ebenso wie bei Definitionen:

```jul
f = (values: List(values)) => 1
```

### JUL3203 — Name verdeckt äußere Definition {#jul3203}

`semantic` · `error` · `… is already defined in upper scope`

Der Name existiert bereits in einem umgebenden Gültigkeitsbereich. JUL verbietet das Verdecken, weil dabei leicht die falsche Definition getroffen wird.

### JUL3204 — Name wird nie benutzt {#jul3204}

`semantic` · `hint` · `'…' is defined but never used.`

Eine lokale Definition oder ein Destructuring-Feld wird nirgends referenziert. Der Editor stellt
den Namen ausgegraut dar, die Kommandozeile gibt den Hinweis nicht aus.

```jul
f = (a: Integer) =>
	unused = 1        # wird nie benutzt
	result = a
```

Nicht gemeldet werden Top-Level-Definitionen, die letzte Definition eines Funktionsrumpfs (sie ist
der Rückgabewert), Parameter und Felder von Dictionaries. Eine Referenz innerhalb der eigenen
Definition zählt nicht als Benutzung.

Destructuring auf oberster Ebene wird nicht exportiert, auch ein Import nicht. Ungenutzte Felder
darin werden deshalb gemeldet:

```jul
(a b) = import(§./lib.jul§)   # b wird nie benutzt
log = systemLog/write
log(a)
```

### JUL3205 — _ wird gelesen {#jul3205}

`semantic` · `error` · `'_' discards a value and can not be read.`

`_` bindet nichts. Ein Wert, der an `_` geht, lässt sich danach nicht lesen.

```jul
log = systemLog/write
f = () =>
	_ = log(§start§)
	_
```

### JUL3206 — _ als Ergebnis einer Funktion {#jul3206}

`semantic` · `error` · `'_' can not be the result. The last expression of a function is its result.`

`_ = …` verwirft einen Wert. Als letzter Ausdruck eines Rumpfs wäre der Wert das Ergebnis der
Funktion.

```jul
log = systemLog/write
f = () =>
	_ = log(§ende§)
```

Richtig ist:

```jul
log = systemLog/write
f = () =>
	log(§ende§)
```

### JUL3207 — Destructuring als Ergebnis einer Funktion {#jul3207}

`semantic` · `error` · `A destructuring has no value and can not be the result. The last expression of a function is its result.`

Ein Destructuring bindet Namen und hat selbst keinen Wert. Es kann deshalb nicht der letzte Ausdruck eines Rumpfs sein.

```jul
f = (pair: [Integer Integer]) =>
	(first second) = pair
```

Richtig ist:

```jul
f = (pair: [Integer Integer]) =>
	(first second) = pair
	first.add(second)
```

### JUL3208 — native an nicht unterstützter Stelle {#jul3208}

`semantic` · `error` · `'native' is only supported as the direct value of a top-level definition.`

`native(Typ)` steht nur direkt als Wert einer Definition auf oberster Ebene. Ihr Name ist der Name der
[Implementierung](handbook#eine-implementierung-je-ziel) in der Datei daneben.

```jul
double = native((value: Integer) -> Integer)            # ok
f = () => native((value: Integer) -> Integer)           # Fehler
```

---

## Typprüfung

### JUL5000 — Wert passt nicht zum TypeGuard {#jul5000}

`type` · `error`

Der zugewiesene Wert erfüllt den bei der Definition angegebenen Typ nicht.

```jul
x: Text = 4
```

Die Meldung nennt den tatsächlichen und den erwarteten Typ.

Ein Dictionary-Typ ist geschlossen: Ein Feld, das der Typ nicht nennt, ist nur zulässig, wenn es
Empty ist. Sonst lautet die Meldung `Unexpected field 'b'.`

```jul
x: [a: Integer] = [a = 1 b = 2]
```

### JUL5001 — Feld passt nicht zum TypeGuard {#jul5001}

`type` · `error`

Wie JUL5000, für ein einzelnes Feld beim Destructuring.

### JUL5002 — TypeGuard ist kein Typ {#jul5002}

`type` · `error`

Nach dem `:` muss ein Typ stehen. In JUL sind Typen gewöhnliche Werte — der hier angegebene ist aber keiner.

Eine Funktion ist als Typ zulässig, wenn sie rein ist und `true` liefern kann. Sonst lautet die
Meldung `A predicate used as a type must be pure.` bzw.
`A predicate used as a type must be able to return true.` Das gilt auch für eine Funktion im Kopf
einer Verzweigung:
```
isChecked = (x: Integer) ~> Boolean => true
f = (a: isChecked) => a
```

### JUL5003 — Params-Typ ist keine Argumentkollektion {#jul5003}

`type` · `error` · `Expected the params type to describe an argument collection.`

Ein Params-Typ wird gegen die Argumentkollektion geprüft, und die ist eine List oder Empty. Beschreibt er
etwas anderes, lässt sich die Funktion nicht aufrufen — und als Branch greift sie ebenfalls nie. Das gilt
auch für einen Dictionary-Typ.

```jul
f = Integer => 0     # nie aufrufbar: geprüft würde [1] gegen Integer
f = [Integer] => 0   # gemeint war das

g = [a: Integer] => 0      # nie aufrufbar
g = [[a: Integer]] => 0    # ein Argument, ein Dictionary
```

Gemeldet wird nur, wenn der Typ bewohnt ist. `Never` fällt nicht darunter, denn dort gibt es keinen
Wert, der die Regel verletzen könnte.

### JUL5004 — Spread in einem Dictionary-Typ ist kein Dictionary-Typ {#jul5004}

`type` · `error` · `Only a record type can be spread into a record type.`

Ein Spread in einem Dictionary-Typ übernimmt dessen Felder. Was kein Dictionary-Typ ist, hat keine
Felder, die sich übernehmen ließen.

```jul
Base = [a: Integer]
x: [...Base b: Text] = [a = 1 b = §§]   # ok
y: [a: Integer ...Any] = [a = 1]        # Fehler
```

### JUL5005 — Spread passt nicht zur Kollektion {#jul5005}

`type` · `error` · `Can not spread [1 2] into a Dictionary.` bzw. `Can not spread [a: 1] into a List.`

Ein Spread in einer List übernimmt Elemente, einer in einem Dictionary übernimmt Felder. In eine List
passt eine List oder Empty, in ein Dictionary ein Dictionary oder Empty.

```jul
numbers = [1 2]
user = [name = §Ada§]
a = [0 ...numbers]           # ok
b = [age = 36 ...user]       # ok
c = [0 ...user]              # Fehler
d = [age = 36 ...numbers]    # Fehler
```

### JUL5010 — Typ nicht beweisbar {#jul5010}

`type` · `error` · `Definition type can not be verified.` bzw. `Argument type can not be verified.` bzw. `Return type can not be verified.`

Der Checker kann weder beweisen noch widerlegen, dass ein Wert zu seinem Ziel passt. Zur Laufzeit
kann es deshalb schiefgehen. Geprüft werden Definitionen mit TypeGuard, Argumente und Rückgabewerte.
Die Meldung nennt den Typ des Werts und das Ziel.

```jul
log = systemLog/write
f = (a: Any) :> Text => a        # Fehler: Any lässt sich nicht an Text beweisen
g = (t: Text) => t
h = (a: Any) => g(a)             # Fehler
k = (a: Any) => log(a)           # ok: log nimmt Any
```

Eine Verzweigung beweist den Typ. Ist der andere Fall ausgeschlossen, bricht `crash` dort ab:

```jul
h = (a: Any) =>
	a ?
		[Text] => g(a)
		() => crash(§a is not a Text§)
```

In TypeScript- und JavaScript-Dateien gibt es diese Meldung nicht.

### JUL5011 — Aufruf eines Any-Werts {#jul5011}

`type` · `error` · `Calling a value of type Any is unsafe: it is not known to be a function.`

Ein Wert vom Typ `Any` wird aufgerufen. Es steht nicht fest, dass er eine Funktion ist, der Aufruf
kann zur Laufzeit scheitern.

```jul
f = (g: Any) => g(1)                        # Fehler
h = (g: (a: Integer) -> Integer) => g(1)    # ok
```

Benannte Argumente an einen `Any`-Wert gehen der Reihe nach an die Funktion, ihre Namen entfallen:

```jul
f = (g: Any) => g(a = 1 b = 2)  # wie g(1 2)
```

### JUL5012 — Zugriff auf einen Any-Wert {#jul5012}

`type` · `error` · `Reading field 'name' of a value of type Any is unsafe: it is not known to be a Dictionary. Branch on its type first, for example with [Dictionary(Any)].`

Aus einem Wert vom Typ `Any` wird ein Feld oder ein Element gelesen, oder er wird zerlegt. Es steht nicht
fest, dass es das Gelesene gibt. Fehlt es, ist das Ergebnis zur Laufzeit `[]`.

```jul
f = (a: Any) => a/name     # Fehler
g = (a: Any) => a/1        # Fehler
h = (a: Any) =>
	(name) = a                # Fehler
	name
k = (a) => a/name          # Fehler, ein Parameter ohne Typ ist Any
```

Richtig ist es, zuerst auf den Typ zu verzweigen oder ihn am Parameter anzugeben:

```jul
f = (a: Any) =>
	a ?
		[Dictionary(Any)] => a/name
		() => []
k = (a: [name: Text]) => a/name
```

### JUL5050 — Argument passt nicht zum Parameter {#jul5050}

`type` · `error`

Ein Argument des Aufrufs erfüllt den Typ des zugehörigen Parameters nicht, oder die Anzahl der Argumente stimmt nicht.

```jul
f = (n: Integer) => n
_ = f(§Text§)
```

Eine übergebene Funktion darf ihre Parameter beliebig nennen, aber nicht wie einen anderen Parameter der
erwarteten Signatur:

```jul
_ = [1 2].map((index) => index)            # Fehler: index ist der zweite Parameter
_ = [1 2].map((_ index) => index)          # ok, die Position
_ = [1 2].map((index = value) => index)    # ok, der Wert
```

### JUL5100 — Rückgabetyp passt nicht {#jul5100}

`type` · `error`

Der tatsächliche Rückgabetyp der Funktion erfüllt den deklarierten nicht.

### JUL5101 — Purity passt nicht {#jul5101}

`type` · `error` · `Purity mismatch.`

Ein Function Literal ist mit `->` (rein) deklariert, aber ein Aufruf in seinem Rumpf ist nicht beweisbar rein.

```jul
log = systemLog/write
f = () -> Empty => log(§Hallo§)
```

Das gilt auch, wenn sich die Reinheit nicht entscheiden lässt, etwa beim Aufruf eines `:>`-Parameters der
umgebenden Funktion:

```jul
outer = (callback: () :> Integer) => () -> Integer => callback()
```

Mit `callback: () -> Integer` ist der Aufruf rein, mit `() :> Integer` am inneren Literal richtet sich seine
Reinheit nach dem Rumpf. Ruft eine Funktion nur ihren eigenen `:>`-Parameter auf, wird nichts gemeldet: Ihr
Aufruf ist rein, wenn die übergebene Funktion es ist.

### JUL5150 — Branch ist keine Funktion {#jul5150}

`type` · `error` · `Expected branch to be a function.`

Die Zweige eines `?` sind Funktionen, die über ihren Kopf entscheiden, ob sie greifen.

```jul
f = (n: Integer) =>
	n ?
		[0] => §null§
	§etwas anderes§
```

### JUL5151 — Wert ist keine Funktion {#jul5151}

`type` · `error` · `Expected a function to call.`

Aufgerufen werden kann nur eine Funktion. Steht vor der Argumentliste etwas anderes, ist der Aufruf
kein Aufruf — häufig eine verwechselte Klammer, denn runde Klammern sind Bindungsstellen und keine
Datenliterale.

```jul
a = 1
a(1)
```

### JUL5152 — Zweig ist unerreichbar {#jul5152}

`type` · `warning` · `Unreachable branch detected.`

Ein Zweig eines `?` kann nie aufgerufen werden, weil sein Parametertyp bereits vollständig von 
vorherigen Zweigen abgedeckt wird. Das macht den Code-Pfad überflüssig.

```jul
f = (value: Integer) =>
	value ?
		[Integer] => 1
		# dieser Zweig wird nie aufgerufen
		[Integer] => 2
```

Bei einem Branching als Anweisung gilt dasselbe für den Code danach, die Meldung lautet dann
`Unreachable code detected. The branches above already cover every value.`

```jul
f = (value: Integer) =>
	value ?
		[Integer] => 1
	# wird nie ausgeführt
	2
```

Dasselbe gilt für einen Catch-all (`() =>`, `Any =>`) hinter Zweigen, die jeden Wert abdecken.

```jul
f = (value: Or(Integer Empty)) =>
	value ?
		[Integer] => 1
		[Empty] => 2
		# wird nie aufgerufen
		() => 3
```

Lässt sich nicht entscheiden, ob die Zweige davor jeden Wert abdecken, etwa bei einem Argument vom
Typ `Any`, wird der Catch-all nicht gemeldet.

### JUL5153 — Bedingter Typ außerhalb des Rückgabetyps {#jul5153}

`type` · `error` · `Type branching (:?) is only allowed as return type.`

`:?` steht nur als Rückgabetyp einer Funktion, als Block unter dem Rückgabepfeil.

```jul
T = Integer :?
	[Integer] => Integer
```

Richtig ist:

```jul
f = (a: Rational)
	->
		TypeOf(a) :?
			[Integer] => Integer
			() => Fraction
	=> a
```

### JUL5154 — Zweig eines bedingten Typs bindet einen Namen {#jul5154}

`type` · `error` · `A branch of :? must not bind a name in its head. Use a type as head, e.g. [Integer] => Integer.`

Der Kopf eines Zweigs von `:?` ist ein Typ oder `()`, keine Parameterliste mit Namen.

```jul
f = (a: Rational)
	->
		TypeOf(a) :?
			(x: Integer) => Integer
			() => Fraction
	=> a
```

Richtig ist `[Integer] => Integer`.

### JUL5155 — Is außerhalb der core-lib {#jul5155}

`type` · `error` · `Is is only allowed as return type of a native signature in the core library.`

`Is(parameter Typ)` steht nur in der core-lib, als Rückgabetyp der Signatur in `native(...)`. Die Funktion liefert dann
`Boolean`: `true` heißt, der Parameter liegt im Typ, `false`, dass er nicht darin liegt.

```jul
isPositive = (value: Integer) -> Is(value PositiveInteger) => value.greaterInteger(0)
```

Eine JUL-Funktion braucht `Is` nicht, die Verengung folgt aus dem Rumpf:

```jul
isPositive = (value: Integer) => value.greaterInteger(0)
```

### JUL5156 — Verzweigung prüft den vollen Typ {#jul5156}

`type` · `hint` · `Branching uses the full runtime type check: …`

Ein `?` wählt seinen Zweig zur Laufzeit mit einer vollständigen Typprüfung des Arguments gegen
jeden Kopf. Wenn die Typen es erlauben, genügt sonst ein einfacher Vergleich (etwa `x === undefined`
für `[Empty]`), der deutlich schneller ist. Die Meldung nennt, was das verhindert, und markiert das
Argument oder den Kopf des Zweigs:

- `a cheap test needs exactly one argument without spread`: `(a b) ?` oder ein Spread als Argument.
- `the argument type is …` / `the argument type contains …`: Der Argumenttyp ist oder enthält einen
  Typ, dessen Laufzeitart unbekannt ist, etwa `Any` als ganzes Argument oder als Glied eines `Or`.
- `this branch is not a function with a single type as head`: Der Zweig ist kein Funktionsliteral
  mit einem Typ als Kopf, zum Beispiel eine Referenz auf eine Funktion oder ein Kopf mit mehreren
  Parametern.
- `no cheap test separates … from …`: Der Kopf lässt sich von den übrigen möglichen Typen nicht mit
  einem einfachen Vergleich trennen, etwa zwei Records ohne ein Feld, dessen Typ ein Literal oder eine
  Union aus Literalen ist (`[event: Or(§a§ §b§)]`), oder ein Record, dessen Feldwerte nur zum Teil im
  Kopf liegen. Dazu gehört auch
  `Any` innerhalb eines Typs, sobald der Test hineinschauen müsste.

```jul
count = (cards: Or(Text List(Any))) :> Integer =>
	cards ?
		[List(Integer)] => 0    # no cheap test separates List(Integer) from Text List(Any).
	1
```

Ob jedes Element ein Integer ist, entscheidet erst die volle Prüfung. Mit dem Kopf `[Text]` genügt
der Test auf die Laufzeitart, auch mit `Any` im Elementtyp. Das Verhalten des
Programms hängt nicht davon ab. Die Kommandozeile gibt den Hinweis nur mit `--hints` aus. Eine
geprüfte Stelle, an der der volle Check gewollt ist (Daten von außen), hakt `#ignore JUL5156` mit
Grund ab.

### JUL5157 — Not nimmt nichts heraus {#jul5157}

`type` · `warning` · `Not excludes nothing: … has no value in common with the other types of And.`

Ein `Not(X)` in einem `And` schließt nur Werte aus, die auch in den übrigen Typen liegen. Hat X mit
ihnen keinen Wert gemeinsam, bleibt der Typ unverändert, das `Not` ist wirkungslos. Meist steht im
`Not` ein anderer Typ als gemeint:

```jul
# 0.5 ist eine Fraction, kein Float: der Typ ist Float
NonHalf = And(Float Not(0.5))
```

Gemeint war das Float-Literal:

```jul
NonHalf = And(Float Not(0.5f))
```

### JUL5158 — Typfunktion wird ausgewertet {#jul5158}

`type` · `error` · `'Concat' is computed by the checker only. It is allowed in a return type and in the type of a definition.`

`Concat`, `MapElements`, `Add`, `Subtract` und `FloatResult` gibt es zur Laufzeit nicht. Sie stehen im
Rückgabetyp einer Funktion oder im Typ einer Definition, nicht als Wert, Parametertyp oder Zweigkopf.

```jul
Pair = Concat([Integer] [Text])                                     # Fehler
f = (x: Concat([Integer] [Text])) => x                              # Fehler
join = (a: List(Any) b: List(Any)) :> Concat(TypeOf(a) TypeOf(b)) =>
	[...a ...b]
pair: Concat([Integer] [Text]) = [1 §a§]
```

### JUL5159 — Zweig ist zur Laufzeit nicht prüfbar {#jul5159}

`type` · `error` · `This branch can not check for Stream(Text): at runtime every stream matches, and the value can also be Stream(Or(Text Integer)).`

Zur Laufzeit ist ein Stream nur ein Stream und eine Funktion nur eine Funktion. Der Werttyp eines Streams, ob er
endet, und die Signatur einer Funktion sind dort nicht bekannt. Ein Zweigkopf darf sie nur nennen, wenn der Typ
des Werts sie schon garantiert:

```jul
# Jeder Stream, der hier ankommt, ist ein Stream(Text)
f = (x: Or(Text Stream(Text))) =>
	x ?
		[Text] => 1
		[Stream(Text)] => 2
# Fehler: [Stream(Text)] träfe auch den Stream(Integer)
g = (x: Or(Stream(Text) Stream(Integer))) =>
	x ?
		[Stream(Text)] => 1
		[Stream(Integer)] => 2
```

Ein weiteres Feld macht die Fälle unterscheidbar:

```jul
h = (x: Or([kind: §text§ value$: Stream(Text)] [kind: §number§ value$: Stream(Integer)])) =>
	x ?
		[[kind: §text§ value$: Stream(Text)]] => 1
		[[kind: §number§ value$: Stream(Integer)]] => 2
```

`Stream(Any)` als Kopf trifft jeden Stream und ist immer erlaubt.

### JUL5160 — Zugriff im Typ nicht gefunden {#jul5160}

`type` · `error` · `Failed to dereference … in type …`

Der Zugriff findet im Typ des Werts nichts. Die Meldung zeigt den Typ, in dem gesucht wurde.

Entweder liegt der Zugriff daneben — das Feld gibt es nicht, der Index liegt hinter dem Ende:

```jul
a = [a = 1]
a/b
```

```text
Failed to dereference field 'b' in type [a: 1]
```

Oder die Art des Zugriffs passt nicht zur Quelle. Ein Feldname braucht ein Dictionary, ein Index eine List:

```jul
a = [1 5]
a/name
```

```text
Failed to dereference field 'name' in type [1 5]. A field name needs a Dictionary.
```

```jul
dict = [key = 5]
dict/1
```

```text
Failed to dereference index 1 in type [key: 5]. An index needs a List.
```

Hinter einem Namen ist `/` immer ein Zugriff, auch wenn der Wert eine Zahl ist. Zum Dividieren dient
`divide`:

```jul
half = (n: Integer) => n/2
```

```text
Failed to dereference index 2 in type Integer. An index needs a List. Use divide to divide numbers.
```

### JUL5161 — Verzweigung lässt einen Wert offen {#jul5161}

`type` · `error` · `Not every value is proven to match a branch. Not covered: ….`

Eine Verzweigung, deren Ergebnis gebraucht wird, hat nicht für jeden Wert einen Zweig. Die Meldung nennt, was übrig
bleibt. Kommt ein solcher Wert zur Laufzeit an, bricht das Programm ab.

```jul
Phase = Or(§draw§ §main§ §end§)
next = (phase: Phase) -> Or(Text Error) =>
	phase ?
		[§draw§] => §main§
		[§main§] => §end§
		# §end§ fehlt
```

Richtig ist ein Zweig für den fehlenden Wert oder ein Auffangzweig `() =>`:

```jul
Phase = Or(§draw§ §main§ §end§)
next = (phase: Phase) -> Or(Text Error) =>
	phase ?
		[§draw§] => §main§
		[§main§] => §end§
		[§end§] => error(§Der Zug ist zu Ende§)
```

Soll in den übrigen Fällen nichts passieren, ist das der Zweig `() => []`. Können sie nicht vorkommen, ist es ein
Zweig mit `crash`.

Der Fehler kommt auch, wenn sich nicht beweisen lässt, dass die Zweige jeden Wert fangen:

```jul
f = (values: List(Any)) =>
	values ?
		[List(Integer)] => 1
```

Eine Verzweigung als Anweisung darf Werte offen lassen, für sie geht es mit der nächsten Zeile weiter:

```jul
f = (value: Or([] Integer)) =>
	value ?
		[Empty] => 0
	value
```

### JUL5170 — Zirkuläre Typdefinition {#jul5170}

`type` · `error` · `Circular type definition …`

Eine Definition nennt sich selbst, ohne dass ein Feld, eine List, ein Tuple, ein Stream oder eine
Funktion dazwischenliegt. Ein solcher Typ legt nicht fest, welche Werte zu ihm gehören.

```jul
Bad = Or(Integer Bad)
```

```text
Circular type definition 'Bad'. A type can only refer to itself through a field, list, tuple, stream or function.
```

Liegt ein solcher Konstruktor dazwischen, ist die Selbstreferenz erlaubt:

```jul
Tree = [
	value: Integer
	children: Or([] List(Tree))
]
```

### JUL5180 — Interpolation in Regex ist kein Regex {#jul5180}

`type` · `error` · `Only a Regex can be interpolated in a regex literal, …`

In einem `regex§`-Literal lässt sich nur ein `Regex` einsetzen. Ein Text kommt über `escapeRegex`
hinein und matcht dann genau sich selbst.

```jul
prefix = §1.5§
pattern = regex§^§(prefix)§
```

```jul
prefix = §1.5§
pattern = regex§^§(escapeRegex(prefix))§
```

---

## Testergebnisse

### JUL5200 — Test schlägt fehl {#jul5200}

`type` · `error` · `Test fails. …`

Die Bedingung eines `assert` in einer `*.test.jul` ist schon beim Compilieren `false`. Das ist der
Fall, wenn alles, was sie aufruft, pure ist und nur mit festen Werten arbeitet. Die Meldung nennt den
äußersten Aufruf mit den ausgerechneten Argumenten.

```jul
add3 = (x: Integer) => x.add(3)
test(§addiert drei§ () => assert(§1 plus 3§ equal(add3(1) 5)))
```

```text
Test fails.
equal(4 5) returns false.
```

Lässt sich das Ergebnis erst zur Laufzeit bestimmen, etwa weil die Bedingung `getCurrentDate()`
aufruft, gibt es keine Meldung. Der Test wird dann von `jul test` ausgeführt.
