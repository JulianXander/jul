# Entwurf: Zwischendarstellung zwischen Checker und Backend

Entwurf vom 29.12.2026 zu A1, A2 und A4 aus [native-vorbereitung.md](native-vorbereitung.md). Entschieden ist, dass es die Schicht
gibt und dass sie zuerst nur JS bedient. Form und Schritte sind ein Vorschlag, die offenen Fragen stehen am Ende.

## Ziel

Sprachlogik steht einmal, vor den Backends. Ein Backend übersetzt nur noch Schreibweise und Darstellung.

```
parse → check → absenken → Zwischendarstellung → JS (heute)
                                               → C  (später, r36s-target.md)
```

Heute macht [emitter.ts](../../src/emitter/emitter.ts) beides zugleich und liefert Strings. Vier Folgen:

- Ein zweites Backend müsste Endrekursion, Vorziehen, Kurzschluss, benannte Argumente und die Listenschleifen nachbauen.
- Beim Vorziehen fällt dieselbe Entscheidung zweimal: `containsHoistable` sagt voraus, was der Emitter später tut. Irrt es sich,
  ist die Auswertungsreihenfolge falsch.
- Wo ein Wert den Typ wechselt, steht nirgends. JS braucht das nicht, C schon.
- Der Zustand liegt in Modulvariablen (`useTypeInfo`, `hoistContext`, `temporaryCount` …).

**Nicht Ziel:** schnelleres JS, neue Optimierungen, Speicherverwaltung, Layout im Speicher, Falten von Konstanten.

## Form

Ein Baum aus **Anweisungen** und **Ausdrücken** mit drei Regeln:

1. **Ein Ausdruck enthält nie eine Anweisung.** Braucht ein Teilausdruck Anweisungen (Verzweigung mit Rumpf, Listenschleife), stehen sie
   davor und legen ihr Ergebnis in eine Variable.
2. **Ausgewertet wird streng von links nach rechts,** Operanden vor der Operation. Ausnahmen sind nur `and`, `or` und `conditional`.
3. **Jeder Wert hat einen Typ, und Typen wechseln nur im Knoten `convert`.**

Skizze, nicht vollständig:

```ts
interface IrFunction {
	parameters: IrVariable[];
	rest?: IrVariable;
	body: IrStatement[];
	/** Variablen von außen, die der Rumpf liest */
	captures: IrVariable[];
	/** Nur wenn die Laufzeit die Parametertypen liest (Prädikat, Branch ohne billigen Test) */
	runtimeParameters?: IrExpression;
}

type IrStatement =
	| { kind: 'define'; variable: IrVariable; value?: IrExpression; }
	| { kind: 'assign'; variable: IrVariable; value: IrExpression; }
	| { kind: 'evaluate'; value: IrExpression; }
	| { kind: 'if'; condition: IrExpression; then: IrStatement[]; else: IrStatement[]; }
	| { kind: 'forEach'; list: IrExpression; element: IrVariable; index?: IrVariable; loop: IrLabel; body: IrStatement[]; }
	| { kind: 'block'; label: IrLabel; body: IrStatement[]; }
	| { kind: 'tailLoop'; label: IrLabel; body: IrStatement[]; }
	/** Alle Parameter gleichzeitig neu setzen und von vorn */
	| { kind: 'tailCall'; loop: IrLabel; arguments: IrExpression[]; }
	| { kind: 'leave' | 'next'; label: IrLabel; }
	| { kind: 'return'; value: IrExpression; }
	/** Kein Zweig passt. Nur nach einem Typfehler oder einer Lücke im Checker erreichbar. */
	| { kind: 'unreachable'; value: IrExpression; }
	;

type IrExpression = { type: CompileTimeType; position: SourcePosition; } & (
	| { kind: 'constant'; value: LiteralValue | undefined; }
	| { kind: 'variable'; variable: IrVariable; }
	| { kind: 'function'; function: IrFunction; }
	| { kind: 'call'; callee: IrExpression; arguments: IrExpression[]; }
	| { kind: 'builtin'; name: BuiltinName; arguments: IrExpression[]; }
	| { kind: 'integerOperation'; operation: 'add' | 'subtract' | 'multiply'; left: IrExpression; right: IrExpression; }
	| { kind: 'and' | 'or'; left: IrExpression; right: IrExpression; }
	| { kind: 'conditional'; condition: IrExpression; then: IrExpression; else: IrExpression; }
	| { kind: 'test'; test: BranchTest; value: IrExpression; }
	| { kind: 'list'; /* Elemente und Spreads */ }
	| { kind: 'record'; /* Felder und Spreads */ }
	| { kind: 'field'; record: IrExpression; name: string; }
	/** Ein Typ als Wert */
	| { kind: 'typeValue'; describes: CompileTimeType; }
	/** Gleicher Wert, anderer Typ */
	| { kind: 'convert'; value: IrExpression; }
	/** Lücke im fehlerhaften Code. Ein Backend, das nur fehlerfreien Code übersetzt, sieht sie nie. */
	| { kind: 'missing'; }
);
```

Eine Variable ist ein Objekt, kein Name. Namen vergibt das Backend, damit entfallen die Regeln für Verdeckung und reservierte Wörter
in der Absenkung.

### Beispiel

```jul
describe = (wanted: Or(Integer Text) values: List(Integer)) :> Text =>
	found = values.exists((value) => value.equal(wanted))
	found ?
		[true] => §known§
		[false] =>
			wanted ?
				[Integer] => §number§
				[Text] => wanted
```

Zwischendarstellung, lesbar geschrieben:

```
function describe(wanted: Or(Integer Text), values: List(Integer)) -> Text
	define found: Boolean
	block b0
		forEach value: Integer in values
			if equal(convert<Or(Integer Text)>(value), wanted)
				assign found = true
				leave b0
		assign found = false
	if test(found, literal true)
		return "known"
	if test(found, literal false)
		if test(wanted, kinds [number largeInteger], sonst [text])
			return "number"
		return convert<Text>(wanted)
	unreachable found
```

Das JS dazu ist das von heute (gekürzt):

```js
const describe = (wanted, values) => {
	let found;
	_list0: {
		for (let _listIndex = 0; _listIndex < values.length; _listIndex++) {
			const value = values[_listIndex];
			if (value === wanted) {
				found = true;
				break _list0;
			}
		}
		found = false;
	}
	if (found === true) {
		return `known`
	}
	if (found === false) {
		if (typeof wanted !== 'string') {
			return `number`
		}
		return wanted
	}
	return _noBranchMatched(found);
}
```

JS lässt `convert` weg und macht aus dem Test auf die Laufzeitarten den billigsten, hier den auf die andere Seite. C macht aus dem
ersten `convert` ein Verpacken, aus dem zweiten ein Auspacken.

### Warum diese Form

| Variante | Dafür | Dagegen |
|---|---|---|
| **Baum mit den drei Regeln** (Empfehlung) | JS bleibt lesbar und so schnell wie heute, das Backend druckt fast eins zu eins | C legt die Reihenfolge der Argumente nicht fest, das C-Backend braucht einen kleinen Durchgang, der Aufrufe in Variablen zieht |
| Jeder Operand ein Name oder eine Konstante (ANF) | Reihenfolge steht für jedes Backend ausdrücklich da, Referenzzählung wird einfach | JS bekäme für jeden Teilausdruck eine Variable oder müsste sie wieder einsetzen. Dieses Einsetzen wäre neue, fehleranfällige Logik |
| Sprunggraph mit SSA | beste Grundlage für eigene Optimierungen | JS bräuchte die Schleifen und Verzweigungen zurück. Optimieren können V8 und der C-Compiler selbst |
| JS-Syntaxbaum ([emitter-js-ast.md](../backlog/emitter-js-ast.md)) | kleinerer Umbau | die Sprachlogik bliebe im JS-Backend |

Aus dem Baum lässt sich ANF mechanisch herstellen, umgekehrt nicht ohne Analyse. Deshalb steht der Baum vorn, und das C-Backend macht
daraus bei Bedarf ANF.

**Andere Sprachen** (aus dem Gedächtnis, nicht nachgeschlagen): Kotlin ist der nächste Verwandte, ein baumförmiges IR mit gemeinsamen
Absenkungen für JVM, JS und native. Lean und Koka zählen Referenzen auf einer funktionalen, ANF-nahen Darstellung, Lean fügt das
Verpacken dort in einem eigenen Durchgang ein. Rust (MIR) und Swift (SIL) verwenden Sprunggraphen, sie prüfen und optimieren darauf.
PureScript übersetzt über einen kleinen funktionalen Kern (CoreFn), an dem auch fremde Backends hängen.

## Was wohin gehört

| Heute im Emitter | Künftig |
|---|---|
| Endrekursion, samt Ausnahmen (Closure, Rest-Parameter) | Absenkung |
| Vorziehen, Ausgänge (`Exit`) | Absenkung. `containsHoistable` entfällt |
| Verzweigung: `if`, `conditional` oder voller Typcheck | Absenkung |
| Listenfunktionen als Schleife | Absenkung. Die Bausteine in `inlinedListFunctions` werden Anweisungen statt JS-Strings |
| Kurzschluss, benannte Argumente, leerer Rest als Empty | Absenkung |
| Destructuring, rekursive Typen, `runtimeParameters` | Absenkung |
| Zähler für Coverage, Werte für `assert` | Absenkung, als eigene Knoten. Sie hängen am Quelltext, nicht am Ziel |
| Ganzzahlrechnung: Operator oder Helfer | Backend, anhand des Bereichs im Typ. JS fragt nach 53 Bit, C nach 64 |
| `===` oder Vergleich nach Wert | Backend, anhand der Operandentypen |
| Namen, Klammern, Source Maps, Zuschneiden der Runtime | Backend |
| Umwandlung an der TS-Grenze | Backend. Andere Ziele kennen keine TS-Importe |

**Vorziehen ohne Vorhersage:** Das Absenken eines Ausdrucks liefert `{ statements, value }`. Hat ein späterer Operand Anweisungen, kommen
die früheren vorher in Variablen, außer sie sind Konstanten oder unveränderliche Variablen. Bedingte Teile bekommen ihre Anweisungen im
eigenen Zweig, ein `and` mit Anweisungen rechts wird dabei zum `if`.

## Übergänge zwischen Typen (A2)

`convert` steht, wo ein Wert an eine Stelle mit anderem Typ kommt: Argument, Rückgabe, Definition mit Typ, Element und Feld eines
Literals, Arm einer Verzweigung und Variable, deren Typ ein Zweig eingeengt hat.

- **Quelle der Typen:** Die meisten stehen schon im `CheckResult` (`typeInfos`, `expectedTypes`, `calledFunctionTypes`). Der Checker
  schreibt nur dazu, was fehlt. Das ist weniger als in A2 vorgeschlagen, dort sollte er jeden Übergang eintragen.
- **Lückenlos durch Prüfung:** Ein Prüfer geht über die fertige Darstellung und verlangt an jeder Stelle genau den erwarteten Typ, dazu
  Regel 1, definierte Variablen und gültige Sprungziele. Er läuft in den Tests, im Fuzzer und im Soundness-Test, nicht im Build. So
  fällt ein vergessener Übergang auf, obwohl JS ihn nicht braucht.
- **Stelligkeit:** Ein einstelliger Callback an einem zweistelligen Parameter ist auch ein `convert`, von Funktionstyp zu Funktionstyp.
- **Container sind der schwierige Fall:** `List(Integer)` an `List(Or(Integer Text))` ist in JS nichts. Liegen die Zahlen nativ
  unverpackt in der Liste, wird daraus eine Kopie. Die Zwischendarstellung legt das nicht fest, sie macht die Stelle nur sichtbar. Vor dem
  C-Backend lässt sich damit auf yugioh zählen, wie oft es vorkommt, und danach die Darstellung der Elemente wählen.

## Laufzeitarten (A4)

Umgesetzt: `ValueKind` in [branch-dispatch.ts](../../src/checker/branch-dispatch.ts) nennt Arten der Sprache statt der von JS.

- **Integer jenseits von 2^53 − 1 sind eine eigene Art** (`largeInteger`), alle anderen Zahlen sind `number`. Die Grenze ist eine Regel der
  Sprache: Darunter ist eine ganze Zahl zugleich ein Float, darüber nie. Eine gemeinsame Art für alle Zahlen könnte `Float` und
  `9007199254740992` nicht trennen.
- **Ein Test nennt die gesuchten und die übrigen noch möglichen Arten.** Das Backend testet die Seite, die bei ihm billiger ist.
- **Der Hinweis auf eine teure Verzweigung** (`branchingFallback`) bleibt im Checker und damit für jedes Ziel gleich. Dafür muss jedes
  Backend zu je zwei Arten einen billigen Test haben.

## Randbedingungen

- **Ordner:** `src/lowering/` für Knoten, Absenkung und Prüfer. Es importiert `checker/`, nie `emitter/`. In `emitter/` bleibt das
  JS-Backend samt Bundler. Alles läuft im Browser, ohne Dateisystem.
- **Fehlerhafter Code:** Die Absenkung wirft nicht, eine Lücke wird `missing` und in JS `undefined`. Der Prüfer läuft nur über
  fehlerfreien Code.
- **Constant Folding** führt weiter JS aus. Es ruft den Übersetzer mitten in der Prüfung auf, wenn noch nicht alle Typen feststehen. Die
  Absenkung braucht dafür wie heute eine Betriebsart ohne Typen, als Parameter statt als Modulvariable. Ob später auf der
  Zwischendarstellung gefaltet wird, ist eine eigene Entscheidung: Ein Interpreter dafür wäre eine zweite Umsetzung der Semantik, und das
  wurde beim Falten schon einmal verworfen ([entscheidungen.md](../entscheidungen.md)).
- **Compilezeit:** Ein Baum mehr je Datei. `npm run bench` misst das Emittieren unter `emit`.
- **`backlog/emitter-js-ast.md` erledigt sich:** Die Knoten tragen Positionen, und das Backend kennt beim Drucken den Vorrang. Marker und
  verstreute Klammerregeln entfallen.

## Schritte

Der neue Weg entsteht neben dem alten und wird erst benutzt, wenn er alles kann. Der alte Emitter ist so lange die Referenz. Ein
Mischbetrieb mit Knoten, die fertiges JS enthalten, ist verworfen: Er trüge JS-Begriffe in die Schicht, die sie loswerden soll.

1. **Vergleich und Messung (erledigt).** `npm run compare-emitted` vergleicht das JS mit dem eines beliebigen Commits, über yugioh,
   `jul-examples`, die Fixtures von `bench-runtime` und erzeugte Programme. `npm run bench` misst auch das Emittieren. Ab Schritt 3 kommt
   der Vergleich der beiden Wege im selben Stand dazu.
2. **Laufzeitarten (A4)** im alten Emitter umstellen (erledigt).
3. **Gerüst (erledigt):** Knoten, Prüfer, JS-Backend für Konstanten, Variablen, Funktionen, Aufrufe, Records, Listen, Typen als Werte.
   Siehe „Stand“.
4. **Verzweigung und Vorziehen,** danach **Endrekursion,** danach **Listenschleifen** (erledigt). Siehe „Stand“ und „Probe für C“.
5. **Rest (erledigt):** Importe, JSON, Tests, `assert`, Coverage, Source Maps, Constant Folding, Messinstrumente. Siehe „Stand“.
6. **`convert`** an allen Stellen, der Prüfer verlangt ihn ab hier. Dafür bekommt jede Variable einen Typ (siehe „Probe für C“).
7. **Umschalten und den alten Weg löschen,** im selben Commit. `architektur.md`, `CLAUDE.md` und `backlog/emitter-js-ast.md` nachziehen.

**Maßstab beim Umschalten:** Das JS ist gleich bis auf Namen von Hilfsvariablen und Klammern, jede andere Abweichung ist einzeln
begründet. Dazu Suite, Soundness und Fuzzer mit mehreren Seeds, yugioh-Tests, Mutationstest auf der Absenkung, `bench-runtime` und die
yugioh-Suche vorher und nachher.

## Stand

`src/lowering/` (Knoten, Absenkung, Prüfer) und `src/emitter/ir-to-js.ts` können alles, was der direkte Weg kann, der Build benutzt sie noch
nicht. `src/emitter/lowered-emitter.ts` hat dieselben Eingänge wie der direkte Weg, beim Umschalten genügt es, die Aufrufer umzustellen.
`npm run compare-emitted -- --lowered` vergleicht je Datei mit dem direkten Weg, im Build und mit Prüfungen und Zählern für Tests. Der
Fuzzer vergleicht mit. Die Tests zu den Meldungen von `assert` und zur Coverage laufen auf beiden Wegen.

**Probe mit umgeschaltetem Stand (29.12.2026, danach zurückgenommen):** Rot waren nur Tests, die den Text des JS vergleichen (rund 200,
sie sind beim Umschalten anzupassen), und die Zähler-Baseline: Der Checker rechnet `upperBoundOf` 3785 statt 4119 mal, weil das Backend
Typen seltener fragt. Die Tests von yugioh bestehen, auch mit Coverage, Soundness und Fuzzer sind ohne Fund.

Abweichungen von der Skizze oben:

- **Kein Knoten für Rechnungen.** `add`, `equal` und `not` bleiben Aufrufe von Builtins, das Backend wählt anhand der Operandentypen. So
  steht in der Darstellung nichts, was nur für JS gilt.
- **`destructure` ist eine Anweisung.** Ob der Wert eine Liste oder ein Dictionary ist, zeigt sich zur Laufzeit.
- **Typen als Werte haben eigene Knoten** (`dictionaryType`, `functionType`, `lazyType`) statt eines `typeValue`: Felder und Spreads sind
  Ausdrücke, die ausgewertet werden.
- **Eine Position trägt nur die Anweisung,** wie die Source Map heute.
- **`compute` statt `define` ohne Wert und `block`:** eine Variable mit dem Rumpf, der sie berechnet. `leave` nennt diese Variable, eigene
  Sprungmarken gibt es nicht. `next` gilt immer der innersten Schleife.
- **`if` hat kein `else`.** Jeder Zweig verlässt den Rumpf am Ende selbst, der letzte steht dahinter.
- **`restart` statt `tailLoop` und `tailCall`.** Endrekursion ist ein Durchgang über die fertige Darstellung einer Funktion
  (`tail-calls.ts`), keine Analyse des Syntaxbaums mehr.
- **`unmatched` ist ein Ausdruck** und geht an den Ausgang wie jedes Ergebnis.
- **`import` ist ein Ausdruck auf oberster Ebene** mit Pfad und Name des Exports. Wie die Datei im Bundle heißt und ob ein Wert aus
  TypeScript umgewandelt wird, entscheidet das Backend.
- **`assert` enthält Bedingung und Meldung als Ausdrücke.** `record` und `recordIndex` in der Bedingung merken sich Zwischenwerte. Beide
  Teile sind eigene Funktionen, nichts daraus wird vorgezogen.
- **Zähler der Coverage** sind die Anweisung `count`, außer bei einer eigenen Funktion (`counterId`): Dort zählt der Aufruf, nicht `restart`.
- **Falten hat einen eigenen Eingang** (`lowerFoldedFunction`), der keine Typen einträgt. Ohne Typen wählt das Backend keine Operatoren.
- **`measured` umschließt eine Messstelle.** Ob ein Vergleich überhaupt zu zählen ist, weiß erst das Backend.
- **Listen entstehen über `listBuilder`, `append` und `builtList`.** Eine Liste selbst ändert sich nie.

Gewollt anders als der direkte Weg:

- Benannte Argumente sind nach der Absenkung gewöhnliche, `equal(first = a second = b)` wird also auch zum Operator, und der Empfänger
  wird nicht mehr zweimal übersetzt.
- Endrekursion wird auch dann zur Schleife, wenn im Rumpf eine Listenschleife steht oder der Aufruf einen Empfänger hat. In yugioh
  betrifft das drei Funktionen.
- Eine Verzweigung auf oberster Ebene oder in der Bedingung eines `assert`, die Anweisungen braucht, wird eine einzige Funktion statt einer
  je Zweig.
- Der Zähler eines Zweigs steht in der Source Map beim Zweig statt bei der Verzweigung.
- Ein Wert kommt nur in eine Hilfsvariable, wenn danach Anweisungen laufen und man die Reihenfolge merken könnte. Der direkte Weg legt in
  so einer Anweisung jeden Aufruf in eine. Der Vergleich setzt solche Hilfsvariablen ein und sieht die Reihenfolge deshalb nicht, die
  prüft `evaluation-order.test.ts` an erzeugten Programmen, die auf beiden Wegen laufen.

YAML und JSON ohne Typen gehen weiter ohne Syntaxbaum direkt vom Wert zu JS (`emit-file.ts`).

## Probe für C

Das Beispiel oben, aus der erzeugten Darstellung von Hand nach C übertragen (nicht kompiliert):

```c
Text describe(Value wanted, IntegerList *values) {
	bool found;
	{
		if (values == NULL) { found = false; goto found_end; }
		for (size_t i = 0; i < values->length; i++) {
			int64_t value = values->items[i];
			if (equal(value_from_integer(value), wanted)) { found = true; goto found_end; }
		}
		found = false;
	}
found_end:
	if (found == true) { return text_known; }
	if (found == false) {
		if (wanted.kind != KIND_TEXT) { return text_number; }
		return value_to_text(wanted);
	}
	abort_unmatched();
}
```

Der Ablauf überträgt sich eins zu eins: `compute` wird eine Deklaration mit Block, `leave` ein `goto`. Es fehlt:

- **Variablen haben keinen Typ.** Bei `define` steht er am Wert, bei `compute`, beim Element einer Schleife und bei Parametern nirgends. C
  braucht ihn für die Deklaration, `convert` braucht ihn als Ziel. Gehört zu Schritt 6.
- **Typen sind Verweise.** Der Typ von `wanted` ist `TypeOf(wanted)`, erst aufgelöst steht dort `Or(Integer Text)`. Das Backend braucht je
  Variable den aufgelösten Typ, das erledigt derselbe Schritt.
- **Der Typ eines Elements ist unbekannt,** wenn der Callback keinen Parameter dafür hat. Heute steht dort `Any`.
- **`convert`** an den zwei Stellen, an denen oben `value_from_integer` und `value_to_text` stehen (Schritt 6).
- **`unmatched` liefert in JS einen Error als Wert,** auch wo der Typ `Text` verspricht. Nativ geht das nicht, dort muss es abbrechen.
- **`runtimeParameters` hängt an jeder Funktion mit Parametertypen,** auch wenn niemand sie als Prädikat verwendet. Nativ
  wäre das je Funktion ein Typobjekt.
- **`captures` fehlt** noch, C braucht die Liste für Closures. Sie lässt sich aus dem Baum berechnen.

## Risiken

- **Doppelte Pflege während der Schritte 3 bis 6.** Eine Sprachänderung am Emitter wäre in beiden Wegen fällig. In dieser Zeit
  sollte daran nichts anderes gebaut werden.
- **Die Form passt nicht zu C.** Bis zum Durchstich prüft das nur die Probe oben, an einem kleinen Beispiel.
- **Generische Funktionen:** Ein Wert vom Typ `T` hat nativ keine feste Darstellung. `convert` macht den Übergang am Aufruf sichtbar, ob
  verpackt oder je Typ eine eigene Fassung erzeugt wird, entscheidet das C-Backend.

## Offene Entscheidungen

| Frage | Empfehlung |
|---|---|
| Baum oder ANF | Baum mit den drei Regeln |
| Typ je Wert: Typ des Checkers oder eigene Darstellungstypen | Typ des Checkers. Layouts leitet das native Backend daraus ab, JS braucht sie nicht |
| Neuer Weg neben dem alten oder Umbau an Ort und Stelle | daneben, mit dem alten als Referenz. Umbau an Ort und Stelle ließe sich nur an den Tests prüfen |
| Muss das JS gleich bleiben | ja, bis auf Hilfsnamen und Klammern. Verbesserungen kommen danach einzeln und gemessen |
