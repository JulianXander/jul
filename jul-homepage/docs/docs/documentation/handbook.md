# Handbuch

## Core concepts

### definitions
```
name = §value§
```
Mit einem Typ (Typguard) vor dem Wert wird der Wert gegen den Typ geprüft (JUL5000), und der Name
hat danach diesen Typ, auch wenn der Wert enger ist. Ohne Typguard hat der Name den genauen Typ des
Werts.
```
x = 1                        # x ist 1
y: Integer = 1               # y ist Integer
effects: Dictionary(Integer) = [
	a = 1
	b = 2
]
f = (key: Text) :> Or([] Integer) =>
	effects.getField(key)    # ohne Typguard wäre effects ein Record mit den Feldern a und b,
	                         # getField mit einem unbekannten Schlüssel ergäbe dann Any
```
Wer nur prüfen will, ohne den Typ zu verbreitern, schreibt `_: Integer = x` (siehe `_`). Steht eine
Definition als letzte Zeile eines Rumpfs, ist ihr Typguard auch der Typ des Ergebnisses, wie beim
Rückgabetyp einer Funktion.
#### destructuring
```
(
	name1
	name2
) = [
	name1 = §value1§
	name2 = §value2§
]
```

#### Reihenfolge der Definitionen
Ein Name gilt erst ab seiner Definition (JUL3202). Das betrifft auch Funktionen und Typen auf
oberster Ebene einer Datei, anders als etwa in JavaScript oder TypeScript: Eine Funktion kann nur
aufrufen, was weiter oben in der Datei steht. Hilfsfunktionen stehen deshalb vor ihren Nutzern.
```
isEven = (n: Integer) => n.modulo(2).equal(0)
countEven = (values: List(Integer)) => values.filter((value) => isEven(value)).length()
```
Umgekehrt (`countEven` vor `isEven`) meldet der Compiler `'isEven' is used before it is defined.`

Eine Funktion darf sich selbst aufrufen, ein Typ darf sich selbst referenzieren (siehe
[Rekursive Typen](#rekursive-typen)). Wechselseitige Rekursion geht dagegen nicht, weil eine der
beiden Definitionen immer vor der anderen steht. Stattdessen fasst man die beteiligten Funktionen
zu einer zusammen, die sich selbst aufruft.

### Typen
Ein Typ ist eine Menge von möglichen Werten, die eine Variable annehmen kann.
Per Konvention beginnen Typvariablen und Funktionen, die Typen liefern mit einem Großbuchstaben (Pascalcase).

#### Ein Dictionary-Typ ist geschlossen
Ein Dictionary hat genau die Felder seines Typs. Ein weiteres Feld ist nur erlaubt, wenn es Empty ist:
```
x: [a: Integer] = [a = 1]           # ok
x: [a: Integer] = [a = 1 b = []]    # ok
x: [a: Integer] = [a = 1 b = 2]     # Fehler
```
Fehlt ein Feld, ist es ein Fehler, auch wenn sein Typ Empty zulässt. Dann steht das Feld mit Empty da:
```
x: [a: Integer b: Integer] = [a = 1]                # Fehler
x: [a: Integer b: Or([] Integer)] = [a = 1]         # Fehler
x: [a: Integer b: Or([] Integer)] = [a = 1 b = []]  # ok
```
Ein Feld mit `?` darf im Wert fehlen. Ist es da, muss sein Wert zum Typ passen, Empty gilt nur, wenn der Typ es zulässt:
```
x: [a: Integer b?: Text] = [a = 1]                  # ok
x: [a: Integer b?: Text] = [a = 1 b = §s§]          # ok
x: [a: Integer b?: Text] = [a = 1 b = []]           # Fehler
x: [a: Integer b?: Or([] Text)] = [a = 1 b = []]    # ok
```
Ein Wert, bei dem `b` fehlen darf, passt nicht auf einen Typ mit Pflichtfeld `b`. Das `?` ist nur in einem Dictionary-Typ erlaubt, nicht an Parametern oder in einem Dictionary-Literal.
Ein Tuple hat genau so viele Elemente, wie sein Typ nennt. Zu viele und zu wenige sind ein Fehler, ebenso eine List:
```
y: [Integer Integer] = [1 2]        # ok
y: [Integer Integer] = [1 2 3]      # Fehler
y: [Integer Integer] = [1]          # Fehler
```
Wer eine beliebige Anzahl fordern will, schreibt `List(X)`. Bei Funktionen nimmt ein Rest-Parameter die übrigen Argumente auf:
```
f = (...args: Or([] List(Integer))) => args
```
Ohne übrige Argumente ist er Empty. Seine Werte haben keinen Namen, auch wenn andere Argumente einen haben:
```
g = (a: Integer ...args: Or([] List(Integer))) => args
_ = g(a = 1 2 3)            # [2 3]
_ = g(a = 1 ...[2 3])       # [2 3]
_ = g(a = 1)                # []
```
Beim Aufruf werden überzählige Argumente verworfen. Ein Kopf eines Zweigs (`[Integer] => …`) prüft nur die Positionen, die er nennt, weitere Argumente sind zulässig.

#### Anwendungen von Typen
1. Funktionsparameter

	Insbesondere bei Verzweigung
2. Funktionsrückgabe
3. Definition

#### Die verschieden Arten von Typdefinitionen
1. Spezifischer Wert
2. Dictionary Type Literal
3. Function Type Literal
4. Builtin Types
5. Predicate Function

#### Dictionary Type Literal
```
MyDictionaryType = [
	field1: Text
	field2: Integer
]
```

#### Function Type Literal
```
MyFunctionType = (param1: Text) :> Any
```
Statt `:>` gibt es zwei weitere Pfeile, die eine Aussage über die Reinheit (Purity) der Funktion
treffen: `->` sichert unbedingt zu, dass die Funktion pure ist (deterministisch und ohne
Seiteneffekte, unabhängig davon, was ihr übergeben wird), `~>` sagt, dass sie es nicht ist. `:>`
überlässt die Purity dem Kontext: bei einem Parameter etwa der konkreten Funktion, die später
übergeben wird.

Ein Sonderfall dieses Kontexts ist die Argument-Regel für Funktionen höherer Ordnung: Ruft eine
Funktion einen eigenen funktionswertigen Parameter auf, ist der Aufruf dieser Funktion rein, sofern
alle übergebenen Funktionen ihrerseits rein sind. `map` etwa ist an sich selbst `:>` (nicht `->`):
`map(values add)` ist pure, `map(values log)` nicht, je nachdem, was als `transform` übergeben wird.

Bei einem Function Literal (mit Rumpf) bestimmt der Rumpf die Purity, wenn der Pfeil fehlt oder
`:>` geschrieben ist: lässt er sich als pure beweisen, gilt `->`; lässt er sich als unrein beweisen,
gilt `~>`; ruft er nur deshalb unentscheidbar etwas auf, weil er einen eigenen funktionswertigen
Parameter aufruft, gilt die Argument-Regel von oben. Ein geschriebenes `->` muss zum Rumpf passen —
lässt er sich nicht als pure beweisen, ist das ein Fehler (JUL5101); hängt es nur an einem eigenen
funktionswertigen Parameter, wird das geschriebene `->` ohne Fehler auf die Argument-Regel
herabgesetzt (angezeigt als `:>`). `~>` gilt dagegen immer wie geschrieben, unabhängig vom Rumpf.
Bei einem Function Type Literal (ohne Rumpf, z. B. an einem Parameter) gibt es keinen Rumpf zu
prüfen — dort gilt der Pfeil unverändert als Zusicherung, und nur eine beweisbar reine Funktion passt auf `->`.
Auf `:>` und `~>` passt jede.
```
PureFunction = (x: Integer) -> Integer
double: PureFunction = (x: Integer) => x.multiply(2)
logged: PureFunction = (x: Integer) ~> Integer => x   # Fehler: nicht beweisbar rein
```
```
myAdd = (a: Integer b: Integer) -> Integer => a.add(b)
logAndReturn = (value: Any) ~> Any =>
	log(value)
	value
```
Rückgabepfeil und `=>` dürfen auf eigenen Zeilen stehen, eine Ebene tiefer eingerückt als die Zeile,
in der der Funktionskopf beginnt. Hinter jedem Pfeil steht der Operand in derselben Zeile oder als
eingerückter Block darunter:
```
myAdd = (
	a: Integer
	b: Integer
)
	-> Integer
	=> a.add(b)

SumType = (A: Type B: Type) => Or(And(Integer And(A B)) And(Fraction Or(A B)))
mySubtract = (a: Rational b: Rational)
	->
		SumType(TypeOf(a) TypeOf(b))
	=>
		subtract(a b)
```
Die einzeilige Form bleibt gültig. Bricht der Rückgabepfeil um, bricht auch `=>` um; nur `=>`
umzubrechen und den Rückgabetyp in der Kopfzeile zu lassen ist erlaubt. Der Rückgabepfeil darf die
Kopfzeile nicht beenden (JUL1106). Branching und Funktionstypen als Rückgabetyp stehen immer als
Block unter dem Rückgabepfeil (JUL1107):
```
F = (a: Integer)
	:>
		(b: Integer) :> Integer
```
Hat ein Function Literal einen Rückgabetyp, liefert jeder Aufruf diesen Typ, auch wenn der Rumpf
enger ist. Der Rumpf wird gegen den Rückgabetyp geprüft (JUL5100). Ohne Rückgabetyp gilt der Typ
des Rumpfs. Ein Aufruf mit konstanten Argumenten wird ausgerechnet und liefert seinen Wert.
```
toCode = (n: Integer) :> Or(Integer Text) => n
useCode = (n: Integer) =>
	code: Integer = toCode(n)
	code
```
Hier meldet der Checker `code` (JUL5000): `toCode(n)` ist `Or(Integer Text)`. Ohne `:> Or(Integer
Text)` wäre `toCode(n)` ein `Integer`.

#### Predicate Function
Eine Funktion in Typ-Position ist ein Prädikat: Ein Wert erfüllt den Typ, wenn die Funktion für
ihn `true` liefert.
```
isEven = (n: Integer) => n.modulo(2).equal(0)
x: isEven = 4
f = (a: isEven) => a
```
Der Wert wird als einziges Argument übergeben. Passt er nicht auf die Parameter, erfüllt er das
Prädikat nicht; `f(§x§)` ist deshalb ein Fehler. Nur genau `true` zählt, jedes andere Ergebnis
erfüllt das Prädikat nicht.

Als Typ zulässig ist jede reine Funktion, die `true` liefern kann (sonst JUL5002). Prädikate
werden wie andere Funktionen, die einen Wert liefern, klein geschrieben.

Ein Prädikat lässt sich überall verwenden, wo ein Typ stehen kann, auch in `Or`, `And`, `Not`
und `List` und als Kopf einer Verzweigung:
```
describe = (n: Integer) :> Text =>
	n ?
		[isEven] => §gerade§
		[Not(isEven)] => §ungerade§
```
Ist der Wert konstant, wird das Prädikat schon beim Prüfen ausgerechnet: `y: isEven = 3` ist ein
Fehler. Das gilt auch für ein Prädikat, das ein Aufruf mit konstanten Argumenten liefert:
```
divisibleBy = (divisor: NonZeroInteger) =>
	(dividend: Integer) =>
		dividend.modulo(divisor).equal(0)
z: divisibleBy(5) = 44
```
Hier meldet der Checker `z`.

Das Function Type Literal ist davon nicht betroffen: `(x: Any) :> Boolean` beschreibt Funktionen
mit dieser Signatur. Wer die Menge meint, die nur genau eine bestimmte Funktion enthält, schreibt
`TypeOf(f)`.

#### Bedingte Typen
`:?` wählt einen Rückgabetyp abhängig von den Typen der Argumente, hier bei `subtract` aus der core-lib:
```
subtract = native(
	(...operands: [Rational Rational])
		->
			(TypeOf(operands/1) TypeOf(operands/2)) :?
				[Integer Integer] => Integer
				[Integer Decimal] => Decimal
				[Decimal Integer] => Decimal
				[Decimal Decimal] => Or(Integer Decimal)
				[Integer Fraction] => Fraction
				[Fraction Integer] => Fraction
				() => Rational
)
```
Die Operanden in der Klammer werden als Kollektion der Reihe nach mit den Köpfen der Zweige
verglichen. Der Kopf ist ein Typ, `()` passt auf alles. Für jeden Zweig gilt:

| Operanden ↔ Kopf | Wirkung |
|---|---|
| liegen ganz im Kopf | Ergebnis des Zweigs gilt, die folgenden Zweige werden nicht mehr betrachtet |
| haben nichts mit dem Kopf gemeinsam | Zweig wird übersprungen |
| liegen teilweise im Kopf | Ergebnis des Zweigs gilt, weiter mit dem nächsten Zweig |

Der Rückgabetyp ist die Vereinigung aller geltenden Ergebnisse:

| Aufruf | Rückgabetyp |
|---|---|
| `subtract(3 1)` mit Integern | `Integer` |
| mit einer Fraction und einem Integer | `Fraction` |
| mit zwei Decimals | `Or(Integer Decimal)` |
| mit zwei Fractions | `Rational` |
| mit einem Rational und einem Integer | `Rational` |

Trifft kein Zweig, ist der Rückgabetyp `Never`. `:?` steht nur als Rückgabetyp, und zwar immer als
Block unter dem Rückgabepfeil (JUL1107, JUL5153). Ein Zweig bindet in seinem Kopf keinen Namen
(JUL5154). Ohne Argumente, etwa im Hover auf die Funktion, zeigt der Editor die Vereinigung aller
Ergebnisse, hier `Rational`.

Eine eigene Funktion mit bedingtem Rückgabetyp wird gegen die Vereinigung aller Ergebnisse
geprüft. So bleibt erhalten, wie das Ergebnis von den Argumenten abhängt:
```
getIsBlank = (texts: Or([] List(Text)))
	:>
		TypeOf(texts) :?
			[Empty] => Empty
			() => List(Boolean)
	=> texts.map((text) => text.equal(§§))
```
Mit `texts: List(Text)` liefert der Aufruf `List(Boolean)`, mit `Or([] List(Text))` den Typ
`Or([] List(Boolean))`.

#### Rekursive Typen
Eine Typdefinition darf sich selbst referenzieren:
```
Tree = [
	value: Integer
	children: List(Tree)
]
```
Erlaubt ist das nur, wenn zwischen der Definition und der Selbstreferenz ein Feld, eine List, ein
Tuple, ein Stream oder eine Funktion liegt. Ohne einen solchen Schritt ist es ein Fehler:
```
Bad = Or(Integer Bad)
```

### Funktionen
#### Funktionen aufrufen
```
log(§hallo§)

test1 = add(1 2)
test2 = add(
	1
	2
)
test3 = 1.add(2)
```
Die runde Klammer ist die Argumentliste, eckige Klammern sind Daten. Derselbe Inhalt
bedeutet daher je nach Klammer etwas anderes:
```
myFunction(a = 1 b = 2)     # zwei benannte Argumente
myFunction([a = 1 b = 2])   # ein Dictionary als ein Argument

restFunction(1 2)           # restParameter = [1 2]
restFunction([1 2])         # restParameter = [[1 2]]
```
Die Argumente stehen in der Reihenfolge der Parameter. Ein Name beschriftet ein Argument, Argumente mit
und ohne Namen dürfen sich abwechseln. Ein Argument ohne Namen gehört zum nächsten Parameter nach dem
vorherigen Argument. Mit einem Namen lassen sich Parameter überspringen, deren Typ Empty zulässt:
```
f = (a: Integer b: Or([] Integer) c: Integer d: Integer) => [a b c d]
eins = 1

_ = f(eins b = 2 c = 3 d = 4)   # ok
_ = f(eins c = 3 d = 4)         # ok, b ist Empty
_ = f(a = 1 c = 3 eins)         # ok, der letzte Wert ist d
_ = f(c = 3 a = 1 d = 4)        # Fehler JUL2501: a steht nach c
_ = f(a = 1 x = 2)              # Fehler JUL2503: Es gibt keinen Parameter x
```
Vor `true`, `false`, `[]` und Zahlen gehört der Name, sonst gibt es eine Warnung (JUL2509). Bei einer
Funktion mit nur einem Parameter ist er nicht nötig.

Ein Rest-Parameter bekommt alle übrigen Argumente. Sie haben keinen Namen:
```
g = (a: Integer ...rest: Or([] List(Integer))) => rest

_ = g(a = 1 2 3)                # rest ist [2 3]
_ = g(a = 1)                    # rest ist Empty
```
Ein Spread in der Argumentliste muss eine List sein:
```
werte = [1 2 3]
f(...werte)                 # ok
```
Ein Dictionary lässt sich nicht spreaden (JUL2502).

Eine Kette aus Aufrufen mit `.` darf über mehrere Zeilen laufen. Dann steht jedes Glied in einer
eigenen Zeile, eine Ebene tiefer als die Zeile, in der der Ausdruck beginnt. Zwischen den Gliedern
dürfen Kommentarzeilen stehen, eine Leerzeile beendet die Kette:
```
evenDoubled = values
	.filter(isEven)
	# .filter(isPositive)
	.map(double)
```
Die erste Zeile enthält dann nur, was vor dem ersten `.` steht (JUL1116).
#### Funktionen erzeugen
```
test1 = (arg1: Text) =>
	log(arg1)
```
#### Funktionen übergeben
Eine übergebene Funktion benennt ihre Parameter frei, es zählt die Position. `map` übergibt den Wert
(`value`) und seine Position (`index`), überzählige Argumente fallen weg:
```
texts = [§a§ §bc§]

_ = texts.map((text) => text.toLowerCase())
_ = texts.map((text position) => [position text])
_ = texts.map(toLowerCase)
_ = texts.map((_ index) => index)
```
Ein Name, der in der erwarteten Signatur zu einer anderen Position gehört, ist ein Fehler (JUL5050).
Ein Alias sagt, dass die Position gewollt ist:
```
_ = texts.map((index) => index)            # Fehler: index ist der zweite Parameter
_ = texts.map((index = value) => index)    # ok, index ist der Wert
```

### Verzweigung (branching)
```
myResult = someExpression ?
	[Text] => §it is a Text§
	[4] => §it is the Integer 4§
	(x: Any) =>
		log(§hi§ x)
		§it is something else§
```

Das `?` steht mit einem Leerzeichen davor am Ende der Zeile, die Zweige stehen eingerückt darunter.
Links vom `?` stehen die Argumente, bis zum `=`, `=>` oder `:` davor bzw. über die ganze Zeile. Ein
Ausdruck ohne Klammer ist genau ein Argument. Eine runde Klammer ist die Argumentliste wie bei einem
Aufruf, mit mehreren oder gespreadeten Argumenten. Namen haben sie nicht (JUL2504). Eine eckige Klammer
ist ein einziges Argument, eine Liste. Hier zuerst ein Argument, dann zwei, dann ein Argument, die Liste `[a b]`:
```
size = count ?
	[0] => §keins§
	() => §einige§
sum = (a b) ?
	(x: Integer y: Integer) => x.add(y)
	() => 0
pair = [a b] ?
	[[1 2]] => §eins zwei§
	() => §anders§
```

Geht ein Argument über mehrere Zeilen, steht `) ?` in der letzten. Hinter einer Aufrufkette, deren
Glieder in eigenen Zeilen stehen, ist `?` ein Fehler (JUL1123), die Kette bekommt vorher einen Namen.
```
_ = and(
	first.greaterInteger(0)
	second.greaterInteger(0)
) ?
	[true] => log(§beide positiv§)
	() => []
```

Jeder mögliche Wert muss einen Zweig haben, sonst ist es ein Fehler ([JUL5161](error-codes#jul5161)). `() =>` fängt
alles, was davor nicht passt. Nur eine [Verzweigung als Anweisung](#verzweigung-als-anweisung) darf Werte offen lassen.

Wird über das Ergebnis eines Vergleichs wie `greaterInteger` oder `equal` verzweigt, hat der
verglichene Wert in jedem Zweig den passenden Typ. Das gilt auch über einen Namen für das
Ergebnis und für ein Feld, dessen Container dann auf die passende Variante eingeschränkt ist. Die
übrigen Argumente des Vergleichs müssen Literale sein oder die Länge einer benannten Liste
(`values.length()`), auch über einen Namen oder plus/minus eine Konstante.
```
takesBig = (big: GreaterInteger(1)) => big
f = (value: Integer) =>
	value.greaterInteger(1) ?
		[true] => takesBig(value)   # value: GreaterInteger(1)
		[false] => value            # value: höchstens 1

g = (value: Integer) =>
	isBig = value.greaterInteger(1)
	isBig ?
		[true] => takesBig(value)
		[false] => 0

State = Or([phase: §draw§ drawn: Integer] [phase: §battle§ attacker: Integer])
h = (state: State) :> Integer =>
	state/phase.equal(§battle§) ?
		[true] => state/attacker
		[false] => state/drawn
```

`not` kehrt die Aussage um. Ist `and(…)` true, gilt jedes Argument als true, ist `or(…)` false,
gilt jedes Argument als false. Im jeweils anderen Zweig bleiben die Typen unverändert. Die
Argumente müssen einzeln dastehen, nicht als Spread.
```
add2 = (first: Or([] Integer) second: Or([] Integer)) :> Integer =>
	and(first.equal([]).not() second.equal([]).not()) ?
		[true] => first.add(second)   # first, second: Integer
		[false] => 0

elementOrZero = (values: List(Integer) index: Integer) :> Integer =>
	and(index.greaterInteger(0) index.greaterInteger(values.length()).not()) ?
		[false] => 0
	values.getElement(index)   # Integer, ohne Empty
```

#### Verzweigung als Anweisung

Steht eine Verzweigung als Anweisung im Rumpf einer Funktion, beendet ein passender Zweig die
Funktion: Sein Wert ist das Ergebnis. Passt kein Zweig, geht es mit der nächsten Zeile weiter. Der
Code darunter sieht den Wert ohne die Typen der Zweige davor.
```
describe = (value: Or([] Integer Text)) :> Text =>
	value ?
		[Empty] => §leer§
	value ?
		[Integer] => §Zahl§
	value   # value: Text
```

Steht die Verzweigung am Ende des Rumpfs, ist sie dessen Ergebnis und braucht einen Zweig für jeden Wert (JUL5161).
Decken die Zweige jeden Wert ab, etwa mit einem Zweig `() =>`, wird der Code darunter nie
ausgeführt (JUL5152).

Wann welche Form: Eine Verzweigung als Anweisung fängt einen Sonderfall ab (Early Exit), darunter
steht der Normalfall, egal ob eine Zeile oder viele. Sonderfall ist das, was den Normalfall
verhindert: ein fehlender Wert, ein Fehler, eine nicht erfüllte Bedingung. Sind die Fälle
gleichrangig, stehen alle als Zweige da, der letzte als Catch-all `() =>`.
```
# Sonderfall abfangen, darunter der Normalfall mit eingeengtem Typ
getAtk = (atk: Or([] Integer)) :> Integer =>
	atk ?
		[Empty] => 0
	atk

# nicht umgekehrt: der Normalfall im Zweig, der Standardwert darunter sieht aus wie der Normalfall
getAtk = (atk: Or([] Integer)) :> Integer =>
	atk ?
		[Integer] => atk
	0

# gleichrangige Fälle
isKnown = (entry: Or([] Entry)) :> Boolean =>
	entry ?
		[Entry] => true
		() => false
```
Lässt sich der Sonderfall nicht direkt als Typ benennen, hilft `Not`: `[Not(Deck)] => …`.

In einem Callback beendet ein passender Zweig nur den Callback:
```
withoutTwos = [1 2 3].map(
	(value) =>
		value ?
			[2] => 0
		value
)   # [1 0 3]
```

Eine zugewiesene Verzweigung und eine Verzweigung als Argument beenden nichts. Für einen bedingten
Seiteneffekt, nach dem es weitergeht, wird die Verzweigung an `_` zugewiesen:
```
f = (value: Integer) =>
	_ = value ?
		[0] => log(§null§)
		() => []
	value.add(1)
```

Auf oberster Ebene einer Datei ist eine Verzweigung als Anweisung ein Fehler (JUL3002).

### _

Eine Anweisung, deren Wert niemand benutzt, muss `[]` ergeben (JUL3004). Einen anderen Wert verwirft man mit `_ = …`:
```
f = (x: Integer) =>
	log(x)                  # ergibt []
	_ = error(§egal§)       # verwirft den Error
	x
```

`_` steht anstelle eines Namens und bindet nichts. Der Wert wird verworfen und lässt sich nicht
lesen (JUL3205). `_` darf mehrfach im selben Rumpf und in derselben Parameterliste stehen.
```
f = () =>
	_ = log(§start§)        # Definition
	(_ second) = [1 2]      # Destructuring: überspringt eine Position
	second

indexes = [5 6].map((_ index) => index)   # Parameter: [1 2]
```

Mit Typ prüft `_` den Wert, ohne ihn zu binden: `_: Integer = x`. Als letzter Ausdruck eines
Rumpfs ist `_ = …` ein Fehler (JUL3206), dort ist der Wert das Ergebnis.

### import
```
myImportedThing = import(§./some-file.jul§)
```
Eine Datei exportiert ihre Top-Level-Definitionen (`x = …`). Top-Level-Destructuring wird nicht
exportiert, auch dann nicht, wenn es einen Import zerlegt:
```
(a) = import(§./a.jul§)    # a ist nur in dieser Datei sichtbar
b = import(§./b.jul§)      # b wird exportiert
```
Wer einen importierten Wert weitergeben will, bindet ihn mit einer Definition.

Eine Datei darf sich nicht selbst importieren, auch nicht über andere Dateien
([JUL3180](error-codes#jul3180)). Ein zyklischer Import hält Build und Testlauf auf.

Für Funktionen aus `.ts`- und `.js`-Dateien gelten eigene Regeln, siehe [TypeScript und
JavaScript](#typescript-und-javascript).

Mit einem Typ als zweitem Argument hat der Import diesen Typ. Der Compiler prüft den Wert der Datei
dagegen (JUL3170):
```
cards = import(§./cards.json§ Dictionary([name: Text attack: Integer]))
```
Ohne Typ hat ein JSON-Import den Typ seines Literals. Mit Typ lässt sich der Wert wie jeder andere
benutzen, zum Beispiel `cards.getField(key)` mit einem Schlüssel, der erst zur Laufzeit feststeht.

Eine Datei über 1 MB hat ohne Typ den Typ `Any`. Mit Typ prüft der Build sie trotzdem, der Editor
lädt sie nicht und übernimmt den Typ ungeprüft.

Eine `.jul`-Datei ohne Definitionen auf oberster Ebene hat einen Wert, den ihres letzten Ausdrucks. Ein
Import der ganzen Datei liefert ihn. Hat die Datei Definitionen, liefert er ein Dictionary daraus:
```
file = import(§./file.jul§)
log(file/someText)
```

Eine `.json`- oder `.yaml`-Datei hat genau einen Wert. Die Zahlen darin sind exakt: `1.5` ist ein Bruch,
kein Float, und ein Integer hat beliebig viele Stellen. `null`, eine leere Liste und ein leeres Objekt sind Empty.
YAML wird nach Version 1.2 gelesen, ein Datum ist dort ein Text.

### Bibliotheken
Eine Bibliothek ist ein Ordner mit Quelltext und einer eigenen `jul-config.yaml`. Statt `entryFilePath` und `targets`
steht dort unter `platforms`, für welche Plattformen es sie gibt:
```yaml
platforms: [js, linux/arm64]
```
Möglich sind die Plattformen, die ein [Ziel](#build) nennt, und Oberkategorien:

| Name | steht für |
|---|---|
| `all` | alle Plattformen |
| `js` | `node`, `browser` |
| `native` | alle Plattformen von `linux` und `windows` |
| `linux` | `linux/x64`, `linux/arm64` |
| `windows` | `windows/x64`, `windows/arm64` |

Ein Projekt nennt seine Bibliotheken unter `dependencies`, jede mit einem Namen und ihrem Ordner, relativ zur Config:
```yaml
entryFilePath: src/main.jul
targets:
  - platform: node
    outputFolder: out
dependencies:
  cards:
    path: ../card-library
```
Im Import steht der Name, dahinter nach einem Doppelpunkt der Pfad in der Bibliothek:
```
(shuffle Deck) = import(§cards:src/deck.jul§)
```
Importieren lässt sich jede Datei der Bibliothek, mit denselben Regeln wie bei eigenen Dateien. Der Compiler des Projekts prüft
und übersetzt sie mit.

Eine Bibliothek kann unter `dependencies` selbst Bibliotheken nennen. Ein Name gilt nur in dem Projekt oder der Bibliothek, in
deren `jul-config.yaml` er steht. Ein unbekannter Name ist ein Fehler ([JUL3190](error-codes#jul3190)), ebenso ein Import aus einer
Bibliothek, die es für ein Ziel des Projekts nicht gibt ([JUL3191](error-codes#jul3191)).

`jul test` läuft auch mit einer Bibliothek, die es nicht für `node` gibt. Ihre Typen und reinen Funktionen lassen sich dort verwenden,
eine Funktion mit [`native`](#eine-implementierung-je-ziel) ohne Fassung für `node` nicht: Ruft ein Test sie auf, schlägt er fehl.

Im Ordner der Bibliothek prüft `jul check` alle ihre `*.jul` außer den `*.test.jul`, und `jul test` führt ihre Tests aus. Gebaut wird sie nur
im Projekt, `jul` endet dort mit einem Fehler.

### TypeScript und JavaScript
Eine Funktion aus einer `.ts`-Datei hat in Jul den Typ ihrer Signatur. Der Compiler übernimmt die
Signatur, prüft aber weder den Rumpf noch die Werte, die zur Laufzeit zurückkommen. Stimmt die
Signatur nicht, rechnet Jul mit einem falschen Typ weiter.

In einer `.js`-Datei gibt es keine Signatur: Parameter und Rückgabewert sind `Any`, auch mit Typen im
JSDoc.

#### Übersetzung der Typen
| TypeScript | Jul |
|---|---|
| `string` | `Text` |
| `boolean` | `Boolean` |
| `number` | `Float` |
| `bigint` | `Integer` |
| `undefined`, `void` | `Empty` |
| `T[]`, `Array<T>` | `List(T)` |
| `Record<string, T>`, `{ [key: string]: T }` | `Dictionary(T)` |
| `{ a: T; b?: U }` | `[a: T b?: Or([] U)]` |
| `A \| B` | `Or(A B)` |
| `'a'`, `true` | `§a§`, `true` |
| `(x: T) => U` | `(x: T) :> U` |
| `Error` | `Error` |
| `any`, `unknown` | `Any` |

Ein `type`-Alias aus derselben Datei steht für seinen Typ, ein `interface` aus derselben Datei für einen
Typ mit seinen Feldern, auch den über `extends` übernommenen:

```ts
interface Point { x: number; y: number }
interface NamedPoint extends Point { name: string }
export function getOrigin(): NamedPoint { ... }   // () ~> [x: Float y: Float name: Text]
```

Alles andere wird `Any`, zum Beispiel ein Interface mit Methoden, eine Klasse, ein Tupel, `Promise<T>` und
ein Typ mit Typparametern oder aus einer anderen Datei. Ein
optionaler Parameter (`b?: T` oder mit Standardwert) hat den Typ `Or([] T)`.

Aus einem `Any` lässt sich nichts lesen, bevor eine Verzweigung den Typ feststellt
([JUL5012](error-codes#jul5012)). Weitergeben lässt es sich an jede Funktion, die `Any` annimmt, etwa an
eine TS-Funktion, die das Feld eines DOM-Elements liest.

#### Regeln für TS-Funktionen
Damit der Typ in Jul stimmt, hält sich die TS-Funktion an diese Regeln:

- **Leer ist `undefined`:** Eine List und ein Dictionary haben in Jul mindestens ein Element. Kann das
  Ergebnis leer sein, liefert die Funktion `undefined` statt `[]` oder `{}`, mit `| undefined` im Typ.
- **Kein `null`:** Im Typ ist es ein Fehler ([JUL3160](error-codes#jul3160)).
- **Zahlen sind endlich:** Statt `NaN` oder `Infinity` liefert die Funktion `undefined` oder einen
  `Error`, mit `| undefined` oder `| Error` im Typ.
- **Fehler werden zurückgegeben:** Eine geworfene Exception fängt Jul nicht ab, sie bricht das Programm
  ab. Ein `Error` als Rückgabewert ist dagegen ein gewöhnlicher Wert (siehe [Error](#error)).

```ts
export function getNames(text: string): string[] | undefined {
	const names = text.split(',').filter(name => name !== '');
	return names.length ? names : undefined;
}
export function readNumber(text: string): number | Error {
	const result = Number(text);
	return Number.isFinite(result) ? result : new Error(`Keine Zahl: ${text}`);
}
```
```
(getNames readNumber) = import(§./util.ts§)
# getNames: (text: Text) ~> Or(Empty List(Text))
# readNumber: (text: Text) ~> Or(Float Error)
```

#### Reinheit
Funktionen aus `.ts`- und `.js`-Dateien gelten als unrein (`~>`). Mit `@pure` im JSDoc gelten sie
als rein (`->`), geprüft wird das nicht. Hat die Funktion einen Parameter, der eine Funktion
aufnehmen kann (ein Callback, `any` oder ein Parameter ohne Annotation), gilt für sie die
Argument-Regel wie für `map`: Der Aufruf ist rein, wenn die übergebenen Funktionen rein sind.
Callback-Typen in der Signatur bleiben `:>`.
```ts
/** @pure */
export function double(a: bigint): bigint { return a * 2n; }
export function show(text: string): void { console.log(text); }
```
```
(double show) = import(§./util.ts§)
# double: (a: Integer) -> Integer
# show: (text: Text) ~> Empty
```

#### bigint und Integer
TS-`bigint` wird zu `Integer`. An der Grenze wandelt der Compiler um: Die TS-Funktion bekommt
`bigint`, Jul bekommt Integer in seiner Laufzeitdarstellung zurück (siehe [Integer zur
Laufzeit](#zur-laufzeit)), auch in Listen, Records und Callbacks. Das kostet je Aufruf. Für oft
aufgerufene Funktionen gibt es den TS-Typ `CanonicalInteger`, den man in TS selbst definiert. Er
wird nicht umgewandelt, die Funktion muss ganze Zahlen im sicheren Bereich als `number` liefern:
```ts
type CanonicalInteger = number | bigint;
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
export function next(value: CanonicalInteger): CanonicalInteger {
	if (typeof value === 'number' && value < Number.MAX_SAFE_INTEGER) {
		return value + 1;
	}
	const result = BigInt(value) + 1n;
	return result <= maxSafe && result >= -maxSafe ? Number(result) : result;
}
```

#### Eine Implementierung je Ziel
`native(Typ)` nennt nur den Typ einer Funktion. Die Implementierung steht unter demselben Namen in der
gleichnamigen Datei daneben:
```
# random.jul
shuffle = native((values: List(Any)) ~> List(TypeOf(values)/ElementType))
```
```ts
// random.ts
export function shuffle<T>(values: T[]): T[] {
	return values.toSorted(() => Math.random() - 0.5);
}
```
Wer die Funktion verwendet, importiert die `.jul`-Datei: `(shuffle) = import(§./random.jul§)`.

Welche Datei gilt, hängt vom Ziel ab ([Build](#build)). Für `node` und `browser` ist es die erste, die es
gibt:

1. `random.node.ts` oder `random.browser.ts`
2. `random.node.js` oder `random.browser.js`
3. `random.ts`
4. `random.js`

Für native Ziele ist es `random.c`. Fehlt die Datei für ein Ziel, ist das ein Fehler
([JUL3120](error-codes#jul3120)).

Der Compiler prüft jede `.ts`-Datei gegen den Typ in `native`: Sie muss den Namen exportieren, die
Signatur muss passen, und eine Funktion mit `->` braucht `@pure` ([JUL3188](error-codes#jul3188)). Bei
einer `.js`-Datei ist der Rückgabewert `Any` und passt nur zu `Any`. Bei einer `.c`-Datei prüft
`jul check` nur, ob es sie gibt.

`native` steht nur als Wert einer Definition auf oberster Ebene ([JUL3208](error-codes#jul3208)).

#### Implementierung in C
In der `.c`-Datei heißt die Funktion wie in Jul. Der Build schreibt ihre Deklaration davor, eine andere
Signatur und eine fehlende Funktion meldet der C-Compiler:
```
# text.jul
startsWith = native((text: Text prefix: Text) -> Boolean)
```
```c
// text.c
static bool startsWith(JulText *text, JulText *prefix) {
	return text->byteLength >= prefix->byteLength
		&& memcmp(text->bytes, prefix->bytes, (size_t)prefix->byteLength) == 0;
}
```

| Jul | C |
|---|---|
| `Empty` | `JulEmpty` |
| `Boolean` | `bool` |
| `Integer`, der laut Typ in 64 Bit passt | `int64_t` |
| `Float` | `double` |
| `Fraction` | `JulFraction *` |
| `Text` | `JulText *` (UTF-8, Länge in Bytes, danach ein NUL) |
| `List(…)`, Tupel | `JulList *` |
| `Dictionary(…)`, Record | `JulDictionary *` |
| Funktion | `JulFunction *` |
| `Stream(…)` | `JulStream *` |
| `Error` | `JulError *` |
| alles andere: `Integer`, `Any`, Unions wie `Or([] Text)` | `JulValue` |

Die Typen und Hilfsfunktionen stehen in `runtime.c` im Ausgabeordner, die `.c`-Datei bindet sie nicht selbst ein.
Argumente gehören dem Aufrufer. Das Ergebnis gehört der Funktion, die es bekommt: Wer ein Argument oder einen Teil davon
zurückgibt, nimmt sich vorher mit `jul_retain_…` einen eigenen Verweis. Beliebig viele Argumente (`...values`) gibt es dort nicht.
`jul_create_stateful_function` erzeugt eine Funktion mit eigenem Zustand, `jul_get_program_argument` liefert ein Argument der Kommandozeile.
Alle `.c`-Dateien eines Projekts und seiner Bibliotheken werden zusammen übersetzt, ein Name darf darin nur einmal vorkommen.

Meldet C-Code von selbst Ereignisse, etwa aus einem Fenster, meldet er mit `jul_add_event_source` eine Funktion an. Sie wird nach dem
Hauptprogramm immer wieder aufgerufen, wartet höchstens die übergebenen Millisekunden auf ein Ereignis und verarbeitet es. Bis
`jul_remove_event_source` läuft das Programm weiter:
```c
static void waitForDevice(double milliseconds) {
	// warten, dann zum Beispiel einen Callback aus Jul aufrufen:
	jul_release_tagged(jul_call(onEvent, 1, &event));
}
```

Braucht eine `.c`-Datei eine fertige C-Bibliothek, steht deren Name in der `jul-config.yaml` daneben, im Projekt oder in der
[Bibliothek](#bibliotheken):
```yaml
nativeLibraries: [SDL2]
```
Wo sie auf dem Rechner liegt, sagt die Umgebungsvariable `JUL_NATIVE_LIBRARIES`. Sie nennt einen Ordner mit diesem Aufbau:
```text
SDL2/include/        Header, eingebunden mit #include <SDL.h>
SDL2/windows-x64/    libSDL2.dll.a und SDL2.dll
SDL2/linux-arm64/    libSDL2.so
```
Der Ordner je Maschine heißt nach `system` und `processor` des Ziels. Gebunden werden die Dateien mit `.a`, `.lib` und `.so`, eine
`.dll` kopiert der Build neben das Programm.

Eine Datei mit `.node.ts` oder `.browser.ts` am Ende gehört nur zu diesem Ziel. `random.node.ts` darf also
Module von Node importieren, auch wenn `browser` unter den Zielen steht.

### Services
Was die Welt außerhalb des Programms berührt, ist ein Service: ein Record aus Funktionen, der wie
jeder andere Wert übergeben wird.
```
Log = [write: (...args: Or([] List(Any))) ~> []]

greet = (log: Log name: Text) ~> [] =>
	log/write(§Hallo §(name)§)

greet(systemLog §Ada§)
```
`systemLog` gibt aus, `systemClock` liest die Uhr und startet Timer, `systemHttp` stellt HTTP-Anfragen, `systemRandom` liefert Startwerte. Sie stehen nur in der
Einstiegsdatei zur Verfügung, andere Dateien bekommen den Service als Parameter
([JUL3152](error-codes#jul3152)). Ein Test übergibt eine eigene Fassung:
```
testLog = createTestLog()
greet(testLog/log §Ada§)
testLog/getEntries()    # [[§Hallo Ada§]]
```
`createTestClock()` liefert entsprechend `clock` und `advanceTime`, das die Zeit von Hand vorstellt. `createTestHttp`
bekommt die Antworten und liefert `http` und `getRequests` für die gestellten Anfragen:
```
load = (http: Http) =>
	http/textRequest$(§/user§ §get§ timeoutMilliseconds = 5000f)

(testHttp = http getRequests) = createTestHttp([[method = §get§ url = §/user§ response = §Ada§]])
load(testHttp).getCurrentValue()   # §Ada§
getRequests()                      # die eine Anfrage
```
Eine Anfrage ohne passende Antwort bricht ab wie mit `crash`. Beide Operationen, `textRequest$` und `blobRequest$`, liefern einen
Stream, der mit `()` beginnt und nach der Antwort beendet ist. Endet ihr letzter Abonnent, wird die Anfrage abgebrochen.

Geht die Anfrage schief, liefert der Stream einen `HttpError`. Das ist einer von drei Records, unterscheidbar am Typ:

| Typ | Felder | Bedeutung |
|---|---|---|
| `HttpTimeout` | `type = §timeout§` | Die Antwort war nach `timeoutMilliseconds` nicht vollständig da |
| `HttpNetworkError` | `type = §network§`, `message` | Es gab keine vollständige Antwort: kein Netz, Adresse nicht erreichbar oder ungültig, Verbindung abgebrochen |
| `HttpStatusError` | `type = §status§`, `status`, `body` | Der Server hat mit einem Status außerhalb von 200 bis 299 geantwortet |

```
describe = (result: Or([] Text HttpError)) -> Text =>
	result ?
		[[]] => §lädt§
		(text: Text) => text
		[HttpTimeout] => §Der Server antwortet nicht.§
		[HttpNetworkError] => §Keine Verbindung.§
		(failure: HttpStatusError) => §Abgelehnt: §(failure/body)§
```
`createTestHttp` nimmt dieselben Records als Antwort: `response = [type = §timeout§]`.

Zufall selbst rechnet rein: `drawRandomInteger` und `shuffle` bekommen einen Zustand und liefern den nächsten, gleicher
Zustand ergibt gleiches Ergebnis. Nur der Startwert kommt von außen, ein Test nennt ihn einfach selbst:
```
first = drawRandomInteger(systemRandom/createSeed() bound = 6)
first/value                                     # 1 bis 6
shuffle([1 2 3] first/nextRandomState)/shuffled # die Elemente in zufälliger Reihenfolge
```

Eigene Services bindet ein Programm über `native` oder TypeScript an. Auch sie darf nur der Einstieg verwenden
([JUL3152](error-codes#jul3152)):
```
# main.jul
(writeFile) = import(§./files.ts§)              # ohne @pure
(saveSettings) = import(§./settings.jul§)       # saveSettings = (files: Files) => …

saveSettings([write = writeFile])
```

In den Beispielen dieses Handbuchs steht `log` für
```
log = systemLog/write
```

### Kommentare
```
# hallo
```

Steht direkt nach `#` ein Wort, ohne Leerzeichen, ist der Kommentar eine Anweisung. Bekannt sind
`#region`, `#endregion`, `#ignore` und `#TODO`, ein anderes Wort ist eine Warnung
([JUL2902](error-codes#jul2902)).

#### Regions
```
#region someLabel
test1 = 1
test2 = 2
#endregion someLabel
```

#### Warnungen abschalten
```
#ignore JUL2800 lebt so lange wie die App
state = createStream(Integer initialValue = 0)
```
Siehe [Warnungen abschalten](error-codes#warnungen-abschalten).

#### TODO
```
#TODO Fehlerbehandlung für leere Antworten
response$ = systemHttp/textRequest$(url §get§ timeoutMilliseconds = 5000f)
```
`#TODO` markiert einen offenen Punkt und wird im Editor hervorgehoben. Andere Schreibweisen am
Anfang eines Kommentars, etwa `# TODO` oder `#todo`, sind eine Warnung
([JUL2903](error-codes#jul2903)).

`jul todo` listet alle `#TODO` der `*.jul` unterhalb des Ordners der `jul-config.yaml`
(ausgenommen `node_modules`, die Ausgabeordner der Ziele, Ordner mit eigener `jul-config.yaml` und Ordner, deren Name mit `.` beginnt), je mit
Position und Text. Im Terminal von VS Code lässt sich die Position anklicken:
```text
src/main.jul:12:1  Fehlerbehandlung für leere Antworten
src/ui/game-ui.jul:643:8  player 2 berücksichtigen
2 TODOs in 2 files
```

### Build
`jul` baut nach der `jul-config.yaml` im aktuellen Ordner, eine andere gibt `--config pfad` an.
`entryFilePath` nennt die Einstiegsdatei, `targets` die Ziele, mindestens eines. Geprüft wird
einmal, dann wird jedes Ziel in seinen Ausgabeordner `outputFolder` (relativ zur Config) gebaut,
das Ergebnis ist dort `bundle.js`:
```yaml
entryFilePath: src/main.jul
targets:
  - platform: browser
    outputFolder: out/web
  - platform: node
    outputFolder: out/cli
    cli: true
```
Braucht ein Ziel einen anderen Einstieg, steht `entryFilePath` bei diesem Ziel. Nennt jedes Ziel seinen eigenen, kann der gemeinsame
entfallen:
```yaml
targets:
  - platform: browser
    entryFilePath: src/web.jul
    outputFolder: out/web
  - platform: linux/arm64
    entryFilePath: src/device.jul
    outputFolder: out/device
```
#### Zielordner
Ein Ordner direkt neben der `jul-config.yaml`, der wie eine Plattform oder eine Oberkategorie heißt (`browser`, `js`, `native`,
`linux`, `linux/arm64`, …), gilt mit allem darin nur für diese Plattformen. Alle anderen Dateien gelten für jedes Ziel:
```
jul-config.yaml
game-logic.jul       für alle Ziele
browser/main.jul     nur für browser
native/main.jul      für linux/… und windows/…
```
Eine Datei importiert nur, was es für alle ihre Ziele gibt: `browser/main.jul` kann `game-logic.jul` importieren, umgekehrt ist es ein
Fehler ([JUL3192](error-codes#jul3192)). Auch `entryFilePath` darf nicht in den Ordner einer anderen Plattform zeigen. In einer
[Bibliothek](#bibliotheken) gibt es Zielordner genauso, neben ihrer `jul-config.yaml`.

Die Tests eines Zielordners laufen wie alle unter Node.js.

#### Plattformen
`platform` ist `node` (läuft mit Node.js) oder `browser` (läuft in einer Webseite, eingebunden mit
`<script>`). `cli: true` gibt es nur bei `node`: Das Bundle beginnt dann mit einem Shebang und ist
ausführbar. Jeder Build leert die Ausgabeordner vorher, deshalb dürfen die Ausgabeordner zweier Ziele
weder gleich sein noch einander enthalten.

`linux/x64`, `linux/arm64`, `windows/x64` und `windows/arm64` stehen für ein natives Programm, also eines ohne JavaScript, auf diesem
Betriebssystem und Prozessor. `jul check` und der Editor melden dafür jeden
Import einer `.ts`- oder `.js`-Datei ([JUL3187](error-codes#jul3187)). Eine Funktion mit einer
[Implementierung je Ziel](#eine-implementierung-je-ziel) prüft `jul check` auch dort.
Gebaut werden kann auch auf einem anderen System:
```yaml
targets:
  - platform: linux/arm64
    outputFolder: out/device
```
Bei `windows/x64` und `windows/arm64` öffnet Windows für das Programm ein Konsolenfenster, wenn es nicht aus einem Terminal gestartet wird. Mit
`console: false` nicht, `log` und Fehlermeldungen sind dann nur zu sehen, wenn die Ausgabe umgeleitet ist (`program.exe > log.txt`).

Im Ausgabeordner liegt danach `program`, bei Windows `program.exe`, und daneben der erzeugte C-Code. Der Build braucht
[Zig](https://ziglang.org), getestet ist Version 0.17.1. Enthält eine Datei, die der Einstieg dieses
Ziels erreicht, einen Fehler, wird das Ziel nicht gebaut.

Zig installieren:
- **Windows:** `winget install zig.zig --version 0.17.1`
- **Jedes System:** das Archiv von [ziglang.org/download](https://ziglang.org/download/) entpacken und den Ordner in den `PATH` aufnehmen

Danach das Terminal neu öffnen, `zig version` nennt die gefundene Version. Liegt Zig nicht im `PATH` oder soll eine andere Version gelten, nennt
die Umgebungsvariable `JUL_ZIG` den Pfad der `zig`-Datei.

Native Programme gibt es bisher nur für einen Teil der Sprache: Integer, Brüche, Float, Boolean, Text, Empty, Error, Listen,
Dictionaries und Unions daraus, Funktionen, Importe von `.jul`, `.json` und `.yaml`, Verzweigungen mit einem festen Typ als Kopf, [Funktionen in C](#implementierung-in-c) und einen Teil der core-lib wie `add`, `map` und `systemLog`. Alles andere meldet der Build
([JUL3189](error-codes#jul3189)).

Ins Bundle kommen alle importierten Dateien, auch `.ts` und `.js` samt den Dateien, die sie
importieren. Neben `bundle.js` liegt `bundle.js.map` (siehe [Debuggen](#debuggen)). npm-Pakete, die
eine `.ts`- oder `.js`-Datei importiert, behandeln die Plattformen verschieden:

- `node`: Das Paket bleibt außerhalb des Bundles. `bundle.js` lädt es beim Start, Node sucht es in
  `node_modules` ab dem Ordner des Bundles aufwärts. Dort muss es also installiert sein. Module von
  Node wie `fs` lassen sich ebenso importieren.
- `browser`: Das Paket kommt mit ins Bundle, zur Laufzeit braucht es kein `node_modules`. Module von
  Node gibt es dort nicht ([JUL3182](error-codes#jul3182)).

### Tests
Tests stehen in Dateien, deren Name auf `.test.jul` endet. Ein Test ist ein Aufruf von `test` mit
einem Namen und einem Callback ohne Parameter, der `[]` liefert. Geprüft wird mit
`assert(message condition)`: Der Test ist bestanden, wenn der Callback durchläuft, ohne dass eine
Bedingung `false` ist oder etwas wirft:
```jul live title="fibonacci.test.jul"
(fibonacci) = import(§./fibonacci.jul§)

test(§die 12. Zahl ist 144§ () => assert(§12. Zahl§ equal(fibonacci(12) 144)))
test(
	§die ersten Zahlen§
	() =>
		assert(§erste Zahl§ equal(fibonacci(1) 1))
		assert(§die ersten vier§ equal(map([1 2 3 4] (value) => fibonacci(value)) [1 1 2 3]))
)
```
```jul live title="fibonacci.jul"
fibonacciHelper = (
	countdown: Integer
	current: Integer
	previous: Integer
) =>
	countdown ?
		[0] => previous
	fibonacciHelper(subtract(countdown 1) add(current previous) current)
fibonacci = (x: Integer) =>
	fibonacciHelper(x current = 1 previous = 0)
```
Der Name ist ein Text-Literal ohne Interpolation ([JUL2701](error-codes#jul2701)) und innerhalb der
Datei eindeutig ([JUL2703](error-codes#jul2703)). `test` steht auf oberster Ebene der Datei
([JUL2702](error-codes#jul2702)) und wird nur direkt aufgerufen ([JUL2704](error-codes#jul2704)).

`jul test` checkt alle `*.test.jul` unterhalb des Ordners der `jul-config.yaml` samt ihrer
Importe (ausgenommen `node_modules`, die Ausgabeordner der Ziele, Ordner mit eigener `jul-config.yaml` und Ordner, deren Name mit `.` beginnt), führt die Tests aus und endet mit Exit-Code 1, sobald einer fehlschlägt oder der Code einen Fehler
hat. Fehler im Code halten den Lauf nicht auf, was der Code an einer fehlerhaften Stelle tut, ist
nicht festgelegt. Ausnahme ist ein zyklischer Import ([JUL3180](error-codes#jul3180)). Dabei entsteht
keine Datei. Für einen fehlgeschlagenen Test werden seine Stelle und die Meldung des `assert`
ausgegeben, dahinter, wenn die Bedingung ein Aufruf ist, dieser mit seinen Werten, und die
Stelle des `assert`. Lange Werte und Ausdrücke sind gekürzt, `message` nicht:
```text
✓ die 12. Zahl ist 144
✗ die ersten Zahlen (fibonacci.test.jul:4:1)
    assert failed: die ersten vier: equal([1 1 2 3] [1 1 2 4]) returned false (fibonacci.test.jul:8:3)
```
Haben die Argumente selbst Zwischenwerte, steht darunter die Bedingung mit allen Werten, eingerückt
nach Verschachtelung. Bei `assert(§beide 1§ and(fibonacci(x).equal(1) fibonacci(y).equal(1)))`:
```text
✗ Zahlen (fibonacci.test.jul:11:1)
    assert failed: beide 1 (fibonacci.test.jul:12:2)
      and(fibonacci(x).equal(1) fibonacci(y).equal(1))  →  false
        fibonacci(x).equal(1)                           →  true
          fibonacci(x)                                  →  1
            x                                           →  2
        fibonacci(y).equal(1)                           →  false
          fibonacci(y)                                  →  2
            y                                           →  3
```
Gezeigt werden Aufrufe, Verzweigungen, Namen und Feldzugriffe, ein Pfad wie `card/stats/atk` als ein
Wert. Literale, Typen und Funktionen haben keine eigene Zeile, das Innere eines Callbacks auch nicht.
Was `and` oder `or` nicht mehr auswertet, steht als `<not evaluated>` da.

Bei `equal` stehen darunter die Stellen, an denen sich die beiden Werte unterscheiden, links der
erste, rechts der zweite. Passen die Werte zusammen in eine kurze Zeile, stehen sie stattdessen selbst da:
```text
✗ Zug (events.test.jul:3:1)
    assert failed: Events: equal(events expected) returned false (events.test.jul:4:2)
      <length>:     3  ≠  2
      2/to:         §banished§  ≠  §graveyard§
      2/destroyed:  []  ≠  <missing>
      3:            [type = §draw§ player = 1]  ≠  <missing>
```
`<missing>` steht für ein fehlendes Feld oder einen fehlenden Eintrag, `[]` für den Wert Empty. Bei Listen
verschiedener Länge zählen gleiche Einträge am Anfang und am Ende nicht als Unterschied. Gezeigt werden
höchstens zehn Unterschiede, lange Texte erst kurz vor der ersten Abweichung. So auch, wenn die beiden Werte
selbst lange Texte mit gleichem Anfang sind:
```text
✗ Bericht (bericht.test.jul:3:1)
    assert failed: Bericht: bericht(3).equal(expected) returned false (bericht.test.jul:4:2)
      §…em Spielfeld liegen 3 Monster§  ≠  §…em Spielfeld liegen 4 Monster§
```

Bei `exists` und `all` steht der Eintrag dabei, der das Ergebnis entschieden hat: der Treffer, wenn `exists`
`true` liefert, und der erste unpassende, wenn `all` `false` liefert:
```text
✗ Zahlen (zahlen.test.jul:4:1)
    assert failed: keine 8 (zahlen.test.jul:2:2)
      zahlen.exists((value) => value.equal(8)).not()  →  false
        zahlen.exists((value) => value.equal(8))      →  true, entry 2: 8
          zahlen                                      →  [7 8 9]
```

Ein Test bricht beim ersten fehlgeschlagenen `assert` ab.
Bricht ein Test mit einer Exception ab, steht hinter der Meldung die Stelle in der `.jul`-Datei, an der sie
entstand, darunter der Stacktrace. Wiederholungen darin sind zusammengefasst (Pfade hier gekürzt):
```text
✗ negativ (countdown.test.jul:3:1)
    threw RangeError: Maximum call stack size exceeded (countdown.jul:4:9)
        at countDown (…/countdown.jul:4:9)
        … previous row repeated 7825 more times
        at getTotal (…/countdown.jul:7:2)
        at Object.$test1 (…/countdown.test.jul:6:3)
        at Module._runTests (…/test-runtime.ts:137:15)
        at testProject (…/test-runner.js:172:64)
        at async …/cli.js:171:13
```
Bei einem verletzten `assert` steht der Stacktrace dabei, wenn es nicht direkt im Test steht,
sondern in einer Funktion, die er aufruft.

`assert` steht auch außerhalb von Tests, etwa als Nachbedingung an der Stelle, die einen Wert
berechnet. Es steht als eigene Zeile im Rumpf und liefert `[]`:
```
abheben = (konto: Integer betrag: PositiveInteger) =>
	neu = subtract(konto betrag)
	assert(§Betrag abgezogen§ equal(add(neu betrag) konto))
	neu
```
`jul test` prüft jedes `assert`, das der Lauf erreicht, auch in importierten Dateien. Ist die
Bedingung `false`, schlägt der Test fehl, ausgegeben wie bei einem `assert` im Test:
```text
✗ abheben (konto.test.jul:3:1)
    assert failed: Betrag abgezogen (konto.jul:3:2)
      equal(add(neu betrag) konto)  →  false
        add(neu betrag)             →  4
          neu                       →  2
          betrag                    →  2
        konto                       →  5
```
Verletzt ein `assert` auf oberster Ebene einer Datei seine Bedingung, lässt sich die Testdatei nicht laden:
```text
✗ konto.test.jul failed to load
    assert failed: Startguthaben (konto.jul:9:1)
```
Die übrigen Testdateien laufen weiter.

`message` wird nur bei einem Bruch ausgewertet. Im normalen Build fällt `assert` samt Argumenten
weg, Seiteneffekte der Argumente also auch. Eine Definition, die nur in `assert` verwendet wird,
berechnet der Build trotzdem ([JUL2508](error-codes#jul2508), nicht gemeldet in `*.test.jul`
und für importierte Namen). `assert` wird nur direkt aufgerufen
([JUL2505](error-codes#jul2505)), eine Bedingung, die schon beim Compilieren feststeht, meldet der
Compiler ([JUL2506](error-codes#jul2506), [JUL2507](error-codes#jul2507)). In `*.test.jul` ist
eine solche Bedingung der Normalfall, wenn sie `true` ist, und ein fehlschlagender Test, wenn sie
`false` ist ([JUL5200](error-codes#jul5200)).

Mit `checkAssertions: true` in der `jul-config.yaml` prüft auch der normale Build jedes `assert`.
Ein Bruch wirft dann eine Exception mit Meldung, Stelle und Zwischenwerten:
```yaml
entryFilePath: main.jul
targets:
  - platform: node
    outputFolder: out
checkAssertions: true
```
Für einen Build mit Prüfungen neben dem normalen eignet sich eine zweite Config-Datei, gewählt mit
`--config`.

Bestandene Tests erscheinen grün, fehlgeschlagene rot. Was Tests oder importierte Dateien mit `systemLog`
ausgeben, steht zwischen den Ergebnissen. Die Zusammenfassung folgt am Ende neben dem Logo, etwa
`tests failed - 2 tests, 1 failed`.

Mit `--name` laufen nur die Tests, deren Name genau übereinstimmt, die übrigen zählen als
übersprungen. Gibt es keinen Test dieses Namens, endet der Lauf mit Exit-Code 1. Mit `--file`
laufen nur die Tests dieser Testdatei, eine Datei, die keine `*.test.jul` unterhalb des Projekts
ist, beendet den Lauf mit Exit-Code 1. Beide Optionen lassen sich wiederholen:
```shell
jul test --name "die 12. Zahl ist 144"
jul test --file fibonacci.test.jul --name "die 12. Zahl ist 144" --name "die ersten Zahlen"
```

Mit `--coverage` zählt `jul test`, wie oft jedes Funktionsliteral lief, und hängt an die
Zusammenfassung an, welcher Anteil mindestens einmal lief, abgerundet:
```text
tests passed - 17 tests, coverage 64 % (37/57 functions)
```
Jeder Arm einer Verzweigung ist ein eigenes Funktionsliteral, auch der Normalfall unter einer
[Verzweigung als Anweisung](#verzweigung-als-anweisung). Gezählt wird bei jedem Aufruf, bei einer
Funktion, die sich in Tail-Position selbst aufruft, einmal je Aufruf von außen, ihre Arme je
Durchlauf. Gemessen werden alle `.jul`-Dateien unterhalb des Ordners der `jul-config.yaml` außer
`*.test.jul`, `node_modules` und Ordnern mit eigener `jul-config.yaml`, auch Dateien, die kein Test importiert. Ein Arm, der nie greifen kann
([JUL5152](error-codes#jul5152)), zählt nicht mit. Mit `--file` oder `--name` bezieht sich der Anteil
weiter auf das ganze Projekt.

Mit `--report` schreibt `jul test` zusätzlich je Ereignis eine JSON-Zeile in eine Datei, mit
absoluten Pfaden und 1-basierten Positionen:
```text
{"type":"result","file":"…/fibonacci.test.jul","name":"die ersten Zahlen","location":{"file":"…/fibonacci.test.jul","row":4,"column":1},"failure":"assert failed: die ersten vier: equal([1 1 2 3] [1 1 2 4]) returned false","failureLocation":{"file":"…/fibonacci.test.jul","row":8,"column":3},"stack":"    at _assert (…)\n    at Object.$test1 (…)\n…","durationMilliseconds":0.1}
{"type":"compileFailed","errors":[{"file":"…/deck.jul","row":1,"column":17,"message":"JUL3180: Import cycle: deck.jul -> card.jul -> deck.jul"}]}
{"type":"loadFailed","file":"…/deck.test.jul","failure":"assert failed: Deck vollständig: equal(39 40) returned false","failureLocation":{"file":"…/deck.jul","row":3,"column":7},"stack":"    at …"}
{"type":"coverage","coveredCount":4,"functionCount":4,"files":[{"file":"…/fibonacci.jul","functions":[{"name":"fibonacciHelper","start":{"row":9,"column":19},"end":{"row":16,"column":70},"count":10},{"start":{"row":15,"column":3},"end":{"row":15,"column":18},"count":10},{"start":{"row":16,"column":2},"end":{"row":16,"column":70},"count":48},…],"branchings":[{"start":{"row":14,"column":2},"end":{"row":16,"column":70},"arms":[1,2]}],"lines":[{"row":9,"count":1},{"row":14,"count":10},{"row":15,"count":10},{"row":16,"count":48},…]}]}
{"type":"finished","testCount":2,"failedCount":1,"skippedCount":0}
```
`cases` steht bei einem bestandenen `testProperty` und nennt die Zahl der Fälle (`count`) und ob das alle Werte waren
(`isComplete`), `seed` steht in `finished`, wenn `--seed` angegeben ist.
`failure` fehlt bei einem bestandenen Test, `failureLocation` gibt es nur, wenn ein `assert`
verletzt ist oder der Test geworfen hat, ebenso `stack`, den Stacktrace. `compileFailed` steht da, wenn der Lauf gar nicht
beginnt, etwa wegen eines zyklischen Imports. `coverage` gibt es nur mit
`--coverage`, vor `finished`: je Datei die Funktionsliterale mit Bereich und Anzahl der Aufrufe,
`name` nur bei einer benannten Funktion, je Verzweigung ihre Arme als Indizes in `functions` und je
Zeile mit Code eine Anzahl. Eine Zeile zählt wie das innerste Funktionsliteral, in dessen Rumpf sie
steht, die erste Zeile einer Funktion wie die Definition, die Zeile eines Arms wie der Arm.
Zeilen auf oberster Ebene zählen 1, wenn die Datei geladen wurde.

In VSCode erscheinen alle Tests im **Test Explorer**, neben jedem `test(...)` und `testProperty(...)` steht ein ▶ zum
Ausführen und Debuggen. Ein fehlgeschlagener Test zeigt seine Meldung an der Stelle im Editor.
Das Profil **Coverage** startet den Lauf mit `--coverage` und färbt im Editor Zeilen, Arme und
Funktionen ein. Ausgeführt wird mit dem global installierten `jul`.

Steht schon beim Compilieren fest, dass die Bedingung eines `assert` in einer Testdatei `false` ist,
meldet der Compiler den fehlschlagenden Test sofort als Fehler ([JUL5200](error-codes#jul5200)), auch
im Editor. `jul test` führt den Test trotzdem aus und meldet ihn als fehlgeschlagen.

`test` und `testProperty` sind nur in Testdateien erlaubt ([JUL2700](error-codes#jul2700)), und eine Testdatei lässt
sich nur aus einer anderen Testdatei importieren ([JUL3150](error-codes#jul3150)).

#### Viele Werte prüfen
`testProperty` prüft eine Regel für viele Werte statt für ein Beispiel. Der Callback hat Parameter, und `jul test`
erzeugt die Werte aus deren Typen:
```jul live title="property.test.jul"
testProperty(
	§add ist kommutativ§
	(a: Integer b: Integer) => assert(§gleich§ equal(add(a b) add(b a)))
)
testProperty(
	§zweimal not§
	(value: Boolean) => assert(§unverändert§ equal(not(not(value)) value))
)
```
Bestanden ist der Test, wenn der Callback für jeden Wert durchläuft, ohne dass ein `assert` verletzt ist oder etwas
wirft. Für Name und Stelle gelten dieselben Regeln wie bei `test`, beide teilen sich die Namen einer Datei.

Gibt es höchstens so viele Werte wie Fälle, läuft jeder genau einmal, bei mehreren Parametern jede
Kombination. Sonst ist es eine Stichprobe, in der Randwerte wie 0, die Grenzen eines Bereichs und der leere Text häufig sind.
Die Ausgabe unterscheidet beides:
```text
✓ add ist kommutativ - 100 cases
✓ zweimal not - all 2 cases
```
Listen und Dictionarys sind immer eine Stichprobe.

Scheitert ein Fall, sucht `jul test` nach einfacheren Werten, die am selben Fehler scheitern, und meldet sie. Bei
`(a: Integer b: PositiveInteger) => assert(§größer als b§ greaterInteger(add(a b) b))`:
```text
✗ Summe ist größer (zahlen.test.jul:1:1)
    assert failed: größer als b (zahlen.test.jul:3:37)
      greaterInteger(add(a b) b)  →  false
        add(a b)                  →  1
          a                       →  0
          b                       →  1
        b                         →  1
    case 1 of 100, seed 1, simplified:
      a = 0
      b = 1
```
Ab vier gleichen Einträgen hintereinander steht in einer Liste einer mit der Anzahl: `[(17× 0) 5]`.

Das dritte Argument ändert die Zahl der Fälle (sonst 100) und die Höchstlänge erzeugter Listen und Dictionarys
(sonst 20). Listen in Listen sind kürzer:
```jul
testProperty(
	§map behält die Länge§
	(values: List(Integer)) =>
		assert(§gleich lang§ equal(values.map((value) => value.add(1)).length() values.length()))
	[cases = 500 maxListLength = 200]
)
```

Jeder Lauf prüft dieselben Werte, solange Name, Datei und Parametertypen gleich bleiben. Andere Werte ergibt `--seed`, eine
Zahl oder `random`. Der verwendete Seed steht in der Ausgabe, mit ihm lässt sich der Lauf wiederholen. `--cases` legt die Zahl
der Fälle für alle `testProperty` des Laufs fest und geht vor die Einstellung im Test:
```shell
jul test --seed random --cases 5000
jul test --seed 2522419742 --cases 5000
```

Erzeugt werden Zahlen, `Boolean`, `Text`, `Date`, `Error`, Literale, Listen, Tupel, Dictionarys und Vereinigungen
daraus, auch rekursive Typen. Bei `And` muss ein Teil erzeugbar sein, die übrigen, etwa `Not(0)` oder ein Prädikat, wählen aus. Ein
Prädikat allein bekommt Werte seines Parametertyps. Erfüllt von 1000 Versuchen keiner den Typ, schlägt der Test fehl. Für andere Typen
wie `Any`, Funktionen und Streams meldet der Compiler [JUL2707](error-codes#jul2707).

Eine Bedingung zwischen Parametern prüft eine Verzweigung im Callback. Die übrigen Fälle zählen als bestanden, bei
einer seltenen Bedingung prüft der Test also wenig:
```jul
testProperty(
	§Abstand ist positiv§
	(first: Integer second: Integer) =>
		greaterInteger(second first) ?
			[false] => []
		assert(§positiv§ greaterInteger(subtract(second first) 0))
)
```

#### Testlücken finden

`jul mutate` baut kleine Fehler (Mutanten) in den Code ein und führt je Mutant die Tests aus, die seine Stelle erreichen.
Bleiben sie grün, hat kein Test den Fehler bemerkt, und der Mutant steht in der Ausgabe:
```jul
getDiscount = (amount: Integer isMember: Boolean) :> Integer =>
	isMember ?
		[true] => 10
	amount.greaterInteger(100) ?
		[true] => 5
	0
```
```jul
(getDiscount) = import(§./discount.jul§)

test(
	§Mitglied§
	() => assert(§10 Prozent§ getDiscount(50 true).equal(10))
)
test(
	§großer Einkauf§
	() => assert(§5 Prozent§ getDiscount(500 false).equal(5))
)
```
```text
survived discount.jul:4:24  100 -> 101
    amount.greaterInteger(100) ?
mutation test finished - 5 mutants, 4 noticed, 1 survived, 1 more in code no test runs (1.04s)
```
Hier fehlt ein Test für den Betrag 101. Nicht jeder überlebende Mutant ist eine Lücke, manche ändern das Verhalten nicht.

| Mutation | Beispiel |
| --- | --- |
| ganze Zahl um 1 erhöhen | `100` wird `101` |
| `true` und `false` tauschen | `[true] => true` wird `[true] => false` |
| Funktion tauschen | `add` und `subtract`, `and` und `or`, `all` und `exists`, `findFirst` und `findLast` |
| Zweig entfernen | `[true] => 10` fällt weg |

Typen, Texte, `assert` und `*.test.jul` bleiben unverändert. Mutanten in Code, den kein Test ausführt, laufen nicht und
werden nur gezählt. Als bemerkt gilt ein Mutant auch, wenn der Compiler einen Fehler meldet oder die Tests nicht mehr enden.
Die Dateien selbst werden nicht geändert.

Ohne Angabe laufen 100 Mutanten, gleichmäßig über die Mutationen verteilt:
```shell
jul mutate --count 300 --seed 7
jul mutate --at src/rules --at src/discount.jul:4
jul mutate --changed HEAD
```
- `--count` legt fest, wie viele Mutanten höchstens laufen.
- `--seed`, eine Zahl oder `random`, wählt andere Mutanten aus. Derselbe Seed ergibt bei unverändertem Code dieselben.
- `--at` beschränkt den Lauf auf einen Ordner, eine Datei oder eine Zeile und lässt sich wiederholen.
- `--changed` beschränkt ihn auf Zeilen, die sich seit diesem Git-Commit geändert haben, samt neuer Dateien.

Mit `--changed` und mit `--at` nur für Dateien laufen alle passenden Mutanten, außer `--count` begrenzt sie.

Der Exit-Code ist 1, wenn der unveränderte Code Fehler hat oder ein Test fehlschlägt. Überlebende Mutanten ändern ihn nicht.

### Debuggen
Der Build schreibt neben das Bundle seine Source Map `bundle.js.map`. Stacktraces und der Debugger
zeigen damit auf die `.jul`-Datei statt auf das erzeugte JavaScript. Gemappt wird je Zeile: jeder
Ausdruck auf oberster Ebene und jeder Ausdruck in einem Funktionsrumpf. Eingebundene `.ts`- und
`.js`-Dateien sind ebenfalls gemappt.

Stacktraces zeigen nur dann auf die `.jul`-Datei, wenn Node mit `--enable-source-maps` läuft:
```shell
node --enable-source-maps out/bundle.js
```
Mit `cli: true` im Ziel steht das schon im Shebang des Bundles. `jul test` braucht
es nicht.

In VSCode lassen sich Breakpoints direkt in `.jul`-Dateien setzen. Einen Test debuggt man am
einfachsten über den Test Explorer (▶ mit Rechtsklick, „Debug Test“). Alles andere startet man im
**JavaScript Debug Terminal** (Befehl „Debug: JavaScript Debug Terminal“): Jeder Node-Prozess, der
darin läuft, hält an den Breakpoints, der Build ebenso wie ein einzelner Test:
```shell
node out/bundle.js
jul test --name "die 12. Zahl ist 144"
```
„Step into“ überspringt die Laufzeitbibliothek und landet direkt in der aufgerufenen JUL-Funktion.

## Primitives

### Empty
```
test1 = []
```

### Boolean
```
test1 = true
test2 = false
```

### Zahlen

| Typ | Werte | Beispiel |
|---|---|---|
| `Integer` | ganze Zahlen beliebiger Größe | `4` |
| `Fraction` | exakte Brüche, die keine ganze Zahl sind | `0.5`, `1/3` |
| `Decimal` | jede `Fraction`, die sich exakt als Dezimalzahl schreiben lässt | `0.5` |
| `Rational` | `Or(Integer Fraction)` | `4`, `0.5` |
| `Float` | 64-Bit-Fließkommazahlen | `4f`, `0.5f` |

#### Integer
```
test1 = 4
```

##### Grenzen
`GreaterInteger(n)` ist der Typ der ganzen Zahlen größer als `n`, `LessInteger(n)` der Typ der
ganzen Zahlen kleiner als `n`. Beide Grenzen sind strikt, `n` selbst gehört nicht dazu, und beide
enthalten nur ganze Zahlen.
```
x: GreaterInteger(0) = 1   # ok
y: GreaterInteger(0) = 0   # Fehler
z: GreaterInteger(0) = 1f  # Fehler
PositiveInteger = GreaterInteger(0)
```
Eine inklusive Grenze entsteht mit `Or`, ein Bereich mit `And`:
```
# 1 bis 10, beide inklusive
Index = And(
	PositiveInteger
	Or(10 LessInteger(10))
)
```

##### Zur Laufzeit
`Integer` ist unbeschränkt. In JavaScript ist ein Integer eine `number`, solange er im sicheren
Bereich liegt (±2^53 − 1), darüber ein `bigint`. Der Compiler wählt die Darstellung nach dem Wert,
im Jul-Code ändert sich nichts. Liegt der Bereich einer Rechnung laut Typ sicher darin (etwa mit
Grenzen wie oben), entfällt die Prüfung auf Überlauf.

#### Fraction
Zwei ganze Zahlen mit `/` dazwischen, ohne Leerzeichen, sind ein exakter Bruch, ebenso eine Zahl mit
Dezimalpunkt und ohne `f`. Der Compiler kürzt ihn, ein Bruch mit Nenner 1 ist ein Integer.
```
a = 0.5    # Fraction, Zähler 1, Nenner 2
b = 0.50   # dasselbe wie 0.5
c = 2.0    # Integer 2
d = -0.5   # Zähler -1, Nenner 2
e = 0.5f   # Float
f = 1/3    # Zähler 1, Nenner 3
g = 2/6    # dasselbe wie 1/3
h = 1/2    # dasselbe wie 0.5
i = 4/2    # Integer 2
```
Ein Bruch wird als Dezimalzahl angezeigt, wenn er eine ist, sonst mit `/`: `1/2` als `0.5`, `2/6` als
`1/3`. Das gilt für `systemLog/write`, in einem Text mit `§(…)` und in Fehlermeldungen.

Nur zwischen zwei Zahlen bildet `/` einen Bruch. Hinter einem Namen ist es ein Zugriff: `list/3` ist
das dritte Element. Zum Rechnen mit Variablen dient `divide(a 3)`.

`Fraction` ist ein eigener Typ, kein Record. Zähler und Nenner liest man mit `x/numerator`
(`NonZeroInteger`, trägt das Vorzeichen) und `x/denominator` (`GreaterInteger(1)`). Ein Bruch entsteht
aus einem Literal oder durch Rechnen, ein Record mit denselben Feldern ist keiner:
```
half: Fraction = divide(2 4)                       # 0.5
wrong: Fraction = [numerator = 1 denominator = 2]  # Fehler
```

#### Decimal
`Decimal` ist jede `Fraction`, die sich exakt als Dezimalzahl schreiben lässt: Ihr Nenner hat nur die
Primfaktoren 2 und 5. `0.5` und `1/2` sind ein `Decimal`, `1/3` nicht.
```
a: Decimal = 0.5            # ok
b: Decimal = 1/3            # Fehler
```
`add`, `subtract` und `multiply` liefern für Integer und Decimals wieder einen Integer oder einen
Decimal. `divide` liefert `Rational`.

#### Rational
`Rational` ist `Or(Integer Fraction)`. Die Rechenfunktionen `add`, `subtract`, `multiply`
und `divide` rechnen exakt mit `Rational` und liefern einen Integer, wo das Ergebnis ganzzahlig ist.
```
x = add(0.5 1)      # 1.5
y = add(0.5 0.5)    # Integer 1
z = divide(1 3)     # 1/3
```

#### Float
Eine Zahl mit angehängtem `f` ist eine 64-Bit-Fließkommazahl. Sie rechnet schnell, aber gerundet.
Exakt rechnen `Integer` und `Fraction`. Ein Float ist immer endlich, `NaN` und `Infinity` gibt es nicht.
```
a = 4f
b = 0.5f
c = add(0.1 0.2)          # exakt 0.3
d = addFloat(0.1f 0.2f)   # 0.30000000000000004
```
Für Float gibt es eigene Rechenfunktionen: `addFloat`, `subtractFloat`, `multiplyFloat` und
`divideFloat`. Der Divisor darf nicht `0f` sein. Ist das Ergebnis zu groß für einen Float (über rund
1,8 · 10^308), liefern sie einen `Error`. Schließen die Typen der Argumente das aus, ist der
Rückgabetyp `Float`, sonst `Or(Float Error)`:
```
half = (x: Float) => divideFloat(x 2f)                      # Float
next = (x: Float) => addFloat(x 1f)                         # Float
sum = (x: Float y: Float) => addFloat(x y)                  # Or(Float Error)
ratio = (x: Float y: NonZeroFloat) => divideFloat(x y)      # Or(Float Error)
safeRatio = (x: Float y: GreaterFloat(1f)) => divideFloat(x y)   # Float
```

`GreaterFloat(n)` ist der Typ der Floats größer als `n`, `LessFloat(n)` der Typ der Floats kleiner
als `n`. `n` selbst gehört nicht dazu:
```
x: GreaterFloat(0f) = 0.5f   # ok
y: GreaterFloat(0f) = 0f     # Fehler
Share = And(Or(0f GreaterFloat(0f)) Or(1f LessFloat(1f)))   # 0 bis 1, beide inklusive
```

`toInteger` rundet zu einem Integer: `§down§` ab, `§up§` auf, `§towardZero§` schneidet die
Nachkommastellen ab, `§nearest§` rundet zur nächsten ganzen Zahl, bei `.5` weg von der Null.
```
_ = toInteger(value = 2.5f §nearest§) # 3
_ = toInteger(value = -2.5f §down§) # -3
```

`parseFloat` liest einen Text und liefert `Or(Float Error)`, einen Error, wenn er keine Zahl oder
die Zahl zu groß für einen Float ist.

Ein Integer passt überall, wo ein `Float` erwartet wird, wenn er sicher im Bereich ±(2^53 − 1)
liegt: ein Literal oder ein Typ mit beiden Grenzen. Ein `Integer` ohne Grenzen passt nicht, er
könnte größer sein und würde gerundet. Umgekehrt passt ein ganzzahliges Float-Literal in diesem Bereich
an `Integer`, der Typ `Float` nicht.
```
x: Float = 6                                              # ok
d = divideFloat(5 2)                                      # ok
i: Integer = 4f                                           # ok
j = (a: Float) :> Integer => a                            # Fehler
f = (a: Integer) => divideFloat(a 2f)                     # Fehler
g = (a: And(Integer GreaterInteger(0) LessInteger(10))) => divideFloat(a 2f)   # ok
```

Fraction und Float sind disjunkt: `0.5` passt nicht an `Float`, `0.5f` nicht an `Fraction` oder
`Rational`. Umwandeln mit `toFloat`, bei einem unbeschränkten `Rational` mit dem Rückgabetyp
`Or(Float Error)`.
```
f: Float = 0.5                   # Fehler
g: Float = 0.5f                  # ok
h: Float = 0.5.toFloat() # ok
```

`2` und `2f` sind derselbe Wert, ganze Zahlen im Bereich ±(2^53 − 1) sind also Integer und Float
zugleich. Eine Verzweigung über `Or(Integer Float)` schickt einen ganzzahligen Float in den
Integer-Zweig.

### Text

#### Inline
```
test1 = §hallo§
```

#### Multiline
```
test1 = §
	Hallo
	# Kommentar (nicht Teil des Werts)
	Welt
§
```
Der Wert ist `"Hallo\nWelt"`. Die Zeilen sind durch Umbrüche getrennt, die Einrückung und der Umbruch vor
dem schließenden `§` gehören nicht dazu. Eine Leerzeile vor dem `§` ergibt einen Umbruch am Ende.

#### Interpolation
```
test1 = 4
test2 = §test1: §(test1)§
```

#### Eingebettete Sprachen
Eine Sprachkennung direkt vor dem öffnenden `§` kennzeichnet Text in einer anderen Sprache. Bekannt
sind `html`, `js`, `regex` und `sql`, eine andere Kennung ist ein Fehler (JUL1013). Folgt auf `kennung§`
ein Zeilenumbruch, ist der Text mehrzeilig, sonst einzeilig.
```
greeting = html§<b>Hallo</b>§
htmlText = html§
	<div>
		Hallo Welt
	</div>
§
```
Escapes und Interpolation gelten wie in jedem Text. Ein Text mit `regex` ist kein Text, sondern ein
`Regex` (siehe unten).

#### JSON
`parseJson` liest einen Text, `toJson` schreibt einen Wert. Eine JSON-Zahl mit Nachkommastellen wird
exakt gelesen, als `Decimal`, und als Zahl geschrieben. `parseJson(toJson(x))` ist wieder `x`. Ein Exponent über 10000 oder
unter -10000 ist ein `Error`.
```
_ = parseJson(§[0.5,1]§)    # [0.5 1]
_ = toJson([a = 0.5])        # §{"a":0.5}§
```
Ein Bruch, der kein `Decimal` ist, hat in JSON keine exakte Zahl. `toJson` nimmt ihn nicht an, er wird
vorher umgewandelt oder ausgeschlossen:
```
f = (x: Rational) => toJson(x)    # Fehler
g = (x: Rational) =>
	x ?
		[Fraction] =>
			toJson([numerator = x/numerator denominator = x/denominator])
		[Integer] => toJson(x)
```

Das Ergebnis von `parseJson` ist ein beliebiger JSON-Wert oder ein `Error`. Vor dem Lesen stellt eine
Verzweigung fest, was es ist. Ein Record-Typ passt nur, wenn er alle Felder nennt, `Dictionary(JsonValue)`
passt auf jedes JSON-Objekt:
```
getUserName = (json: Text) :> Or(Text Error) =>
	user = parseJson(json)
	user ?
		[Not(Dictionary(JsonValue))] => error(§Kein Objekt§)
	name = user/name
	name ?
		[Not(Text)] => error(§name fehlt§)
	name

log(getUserName(§{"name":"Ada","age":36}§))    # §Ada§
```

#### Regex
Ein `regex§`-Literal ist ein regulärer Ausdruck, zur Laufzeit ein JavaScript-`RegExp` mit dem Flag `u`:
`.` passt auf ein ganzes Zeichen, auch auf `😀`. Der
Typ kennt die Gruppen des Patterns, ein ungültiges Pattern ist ein Fehler (JUL2350).
```
datePattern = regex§^(?<year>[0-9]{4})-(?<month>[0-9]{2})(-(?<day>[0-9]{2}))?$§
```
Mehrzeilig werden die Zeilen ohne Umbruch und ohne Einrückung verbunden, Kommentarzeilen sind erlaubt:
```
datePattern = regex§
	# Jahr
	^(?<year>[0-9]{4})-
	# Monat
	(?<month>[0-9]{2})
§
```

`matchRegex(text pattern)` sucht das erste Match. Ohne Match ist das Ergebnis Empty, sonst ein Record:

- `namedCaptures`: ein Feld je benannter Gruppe, Empty ohne benannte Gruppen.
- `unnamedCaptures`: das ganze Match, dann jede Gruppe in der Reihenfolge ihrer öffnenden Klammer.

Eine Gruppe, die sicher am Match beteiligt ist, hat den Typ `Text`, eine unter `?`, `*`, `{0,…}`
oder in einem Zweig von `|` den Typ `Or([] Text)`.
```
captures = matchRegex(§2026-10§ datePattern)/namedCaptures
# Or(Empty [year: Text month: Text day: Or(Empty Text)])
```

Interpolierbar ist nur ein `Regex`. Es wird als Einheit eingesetzt, ein Quantor dahinter gilt für das
ganze Teilmuster. Ein Text kommt über `escapeRegex` hinein und matcht dann genau sich selbst
(JUL5180):
```
separator = escapeRegex(§.§)
versionPattern = regex§^([0-9]+)§(separator)([0-9]+)$§
```

Ein Pattern, das erst zur Laufzeit feststeht, erzeugt `parseRegex(text)`. Das Ergebnis ist
`Or(Regex Error)`, seine Gruppen sind unbekannt: Die Captures sind dann `Or([] Text)`.

## Complex values

### Error

Ein Error ist ein gewöhnlicher Wert mit einer Meldung. Er wird zurückgegeben, nicht geworfen.
`error` erzeugt einen Error aus einem Text.

```
fail = error(§Etwas ist schiefgegangen§)
```

Funktionen, die scheitern können, geben `Or(X Error)` zurück. Der Aufrufer unterscheidet die Fälle
über den Typ.

```
parse = (text: Text) => parseFloat(text) ?
	(e: Error) => error(§Keine Zahl§)
	(n: Float) => n
```

#### crash

`crash` bricht das Programm mit einer Meldung ab. Es ist für Fälle da, die nur durch einen Fehler im Programm
eintreten können. Ein Fehler, mit dem zu rechnen ist, wird als `Error` zurückgegeben.

```
Card = [name: Text]
getCard = (cards: List(Card) id: PositiveInteger) :> Card =>
	card = cards.getElement(id)
	card ?
		[[]] => crash(§Ungültige Karten-Id§)
		[Card] => card
```

`crash` kehrt nie zurück, sein Rückgabetyp ist `Never`, der Typ ohne Werte. Der Typ einer Verzweigung enthält
deshalb nur die übrigen Zweige, hier `Card`.

`crash` ist rein (`->`): Wird das Ergebnis eines Aufrufs nicht verwendet, kann der Aufruf entfallen. In `jul test`
schlägt ein Test fehl, der `crash` erreicht.

### Date

## Container

| Container | Wert heißt | Identifier | Typ des Identifiers |
|---|---|---|---|
| List | Element | Index (ab 1) | PositiveInteger |
| Dictionary | Feld | Key | Text |

### List
Eine List besteht aus Elementen.
Jedes Element wird über seinen Index angesprochen, einen 1-basierten PositiveInteger.

Inline
```
test1 = [1 2 3 4 §hallo§]
```

Multiline
```
test1 = [
	1
	2
	true
	[1 2 3]
	[
		4
		5
		6
	]
]
```

#### Index prüfen
`getElement` liefert Empty, wenn der Index hinter dem Ende liegt. Ist geprüft, dass der Index
nicht größer ist als die Länge derselben Liste, liefert es nur den Elementtyp. Die Prüfung kann
eine Verzweigung über einen Vergleich sein (siehe [Verzweigung](#verzweigung-branching)) oder ein
Typmuster im Branch-Kopf. Die Länge einer anderen Liste genügt nicht.
```
elementOrEmpty = (values: List(Integer) index: PositiveInteger) =>
	values.getElement(index)   # Or([] Integer)

elementOrZero = (values: List(Integer) index: PositiveInteger) :> Integer =>
	index.greaterInteger(values.length()) ?
		[true] => 0
	values.getElement(index)   # Integer

elementOrZeroByPattern = (values: List(Integer) index: PositiveInteger) :> Integer =>
	index ?
		[GreaterInteger(values.length())] => 0
	values.getElement(index)   # Integer
```

### Dictionary
Ein Dictionary besteht aus Feldern.
Jedes Feld wird über seinen Key angesprochen, einen Text.

Inline
```
test1 = [a = 1 b = 2]
```

Multiline
```
test1 = [
	key1 = 1
	key2 = 3
	blub = [
		sub1 = §hallo§
	]
]
```

#### Feld eines Dictionary
Ein `Dictionary(X)` nennt seine Keys nicht, jeder kann fehlen. Ein Feld hat deshalb den Typ `Or([] X)`, im
Zugriff wie im Destructuring.
```
f = (prices: Dictionary(Integer)) :> Integer =>
	apple = prices/apple   # Or([] Integer)
	apple ?
		[Empty] => 0
	apple                  # Integer
```

#### Schlüssel prüfen
`getField` liefert Empty, wenn der Key fehlt. `KeyOf(dictionary)` ist der Typ der Keys, die genau
dieses Dictionary hat, auch mit leerem Wert. Mit einem solchen Key liefert `getField` nur den
Elementtyp. Ein Text wird zum Key über `hasField` oder ein Typmuster im Branch-Kopf. Die Keys eines
anderen Dictionary gleichen Typs genügen nicht, ebenso wenig die eines Aufrufergebnisses: Zwei Aufrufe
liefern vielleicht verschiedene Werte.
```
cards: Dictionary(Card) = …
CardId = KeyOf(cards)

getCard = (id: CardId) :> Card =>
	cards.getField(id)   # Card

cardOrDefault = (id: Text) :> Card =>
	id ?
		[Not(CardId)] => defaultCard
	cards.getField(id)   # Card

knownIds = (ids: List(Text)) :> Or([] List(CardId)) =>
	ids.filter((value) => cards.hasField(value))
```
Keys, die das Dictionary selbst liefert, sind schon vom Typ `KeyOf`: der Key im Callback von
`mapFields`, `findField` und `findKey` und das Ergebnis von `findKey` (oder Empty).
```
allIds = cards.mapFields((value key) => key).toList()   # Or([] List(CardId))
```
Bei einem Record-Typ ist jedes Pflichtfeld ein Key: `x: KeyOf(r) = §a§` mit `r = [a = 1]`. Ein Feld mit
`?` darf fehlen und ist deshalb keiner.

### Stream
Ein Stream repräsentiert einen Wert, der sich über die Zeit verändern kann.
Der Stream enthält immer den aktuellen (letzten) Wert, beginnend mit einem Startwert.
`createStream(Typ Startwert)` liefert `[value$ = … push = …]`: `value$` ist der Stream, mit `push` wird der Wert geändert.
Wer nur den Stream hat, kann ihn lesen, aber nicht ändern.
Auf Wertänderung kann mit subscribe reagiert werden.
Wenn der Stream completed ist, dann kann sicht der Wert nicht mehr ändern.
Per Konvention enden Streamvariable und Funktionen, die Streams liefern mit $ (Finnish Notation).

#### Stream Operationen
TODO
getCurrentValue
ValueType
subscribe
complete

#### Stream erzeugen
```
counter = createStream(Integer initialValue = 0)
counter/push(1)
_ = counter/value$.getCurrentValue()    # 1
(value$ push) = createStream(Integer initialValue = 0)
```
TODO

#### Stream transformieren

`aggregate$` faltet die Werte eines Streams wie `aggregate` die einer Liste und liefert nach jedem Wert den neuen Stand. Die Argumente sind
der Typ des Standes, der Startwert und die Funktion, die aus Stand und Wert den nächsten Stand macht. Die Funktion läuft auch auf dem
aktuellen Wert des Streams.

Ein Stream meldet einen Wert, der dem vorigen gleicht, nicht noch einmal:

```
(amount$ = value$ pay = push) = createStream(Or([] Integer) initialValue = [])

addAmount = (total: Integer amount: Or([] Integer)) -> Integer =>
	amount ?
		[[]] => total
		[Integer] => add(total amount)

total$ = amount$.aggregate$(Integer initialValue = 0 addAmount)
total$.subscribe((total) => log(§Summe:§ total))    # Summe: 0
pay(5)                                              # Summe: 5
pay(5)                                              # gleicher Wert, keine Meldung
pay(2)                                              # Summe: 7
```

Sollen zwei gleiche Ereignisse beide zählen, müssen sie sich unterscheiden, zum Beispiel durch eine laufende Nummer.

## Vergleichen

`equal` ist `true`, wenn beide Werte gleich sind:

- Zahlen, Texte und Booleans nach Wert, auch Brüche: `equal(0.5 0.5)` ist `true`.
- Listen Eintrag für Eintrag, Dictionaries Feld für Feld. Ein Feld mit dem Wert `[]` ist nicht dasselbe wie ein fehlendes Feld.
- Dates nach Zeitpunkt, Errors nach Meldung, ein Regex nach Muster.
- Funktionen, Streams und Blobs sind nur sich selbst gleich, ebenso Objekte einer Klasse aus TypeScript oder JavaScript, zum Beispiel eine `Map`.

Zwei große, gleiche Werte vergleicht `equal` bis zum letzten Eintrag. Ist es auf beiden Seiten derselbe Wert, steht das Ergebnis sofort fest.

## Schnellen Code schreiben

Records, die oft gelesen und kopiert werden (Spielzustand, Simulationen, Schleifen über viele Elemente), laufen am schnellsten, wenn alle Werte eines Typs dieselben Felder haben.

- **Pflichtfelder statt `?`:** Ein Typ ohne `?`-Felder hat in jedem Wert dieselbe Schlüsselmenge. Ein `?`-Feld, das mal fehlt und mal da ist, erzeugt Werte mit verschiedener Form.
- **Jedes Feld im Literal nennen, auch leere:** `b: Or([] X)` verlangt `b = []` im Literal. Das ist gewollt, der Schlüssel steht dann immer da.
- **Kopieren mit Spread:** `[...state turn = 2]` behält die Schlüsselmenge von `state`. Der Wert danach hat dieselben Felder wie vorher.
- **`?` nur dort, wo ein fehlender Schlüssel etwas bedeutet:** zum Beispiel bei JSON-Daten, in denen das Feld fehlen darf und `null` etwas anderes heißt.

```
# alle Zustände haben dieselben Felder
Counter = [value: Integer note: Or([] Text)]
a: Counter = [value = 1 note = []]
b: Counter = [...a value = 2]

# Werte mit und ohne note haben verschiedene Schlüssel
Label = [value: Integer note?: Text]
c: Label = [value = 1]
d: Label = [value = 1 note = §x§]
```

## Namenskonventionen

| Notation | betrifft | Beispiel |
|---|---|---|
| Camel case | Variablen, Parameter, Felder | myVariable |
| Pascal case | Typen | MyType |
| Finnish Notation | Streams und Funktionen, die einen liefern | myTimer$, search$ |
| Kebap case | Dateinamen | my-example.jul |