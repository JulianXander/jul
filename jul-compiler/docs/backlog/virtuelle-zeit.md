# Virtuelle Zeit in Tests

Idee, keine Entscheidung.

## Die Lücke

`delay$`, `interval$` und der Timeout von `httpRequest$` laufen über `setTimeout` und `setInterval`
([runtime.ts](../../src/runtime/runtime.ts)). Der Callback von `test` ist synchron, `_runTests`
([test-runtime.ts](../../src/runtime/test-runtime.ts)) wertet ihn aus, sobald er zurückkehrt. Ein Test
sieht von einem solchen Stream deshalb nur den Startwert: Was danach kommt, kommt nach dem Test, und ein
`assert` darin zählt nicht mehr für ihn.

Betroffen ist echter Code: In yugioh steuert `delay$` in `main.jul` das automatische Passen, die Schritte
der KI und das Auflösen der Kette.

## Was es wäre

In Tests steht die Uhr still, der Test stellt sie selbst vor:

```jul
test(
	§interval$ zählt die vergangenen Intervalle§
	() =>
		counter$ = interval$(1000f)
		advanceTime(3000f)
		assert(§drei Intervalle§ equal(counter$.getCurrentValue() 3))
)
```

- `advanceTime(durationMs)` führt alle Timer aus, die in der Spanne fällig werden, in der Reihenfolge ihrer
  Fälligkeit, bei gleicher Fälligkeit in der ihres Anlegens. Timer, die dabei entstehen, gehören dazu,
  wenn sie noch in die Spanne fallen.
- Der Callback bleibt synchron, `test` und `_runTests` brauchen kein `async`.
- Der Test dauert so lange wie seine Rechnung, nicht wie die simulierte Zeit.
- Jeder Test beginnt mit einer neuen Uhr. Offene Timer verfallen am Ende und können in keinen anderen Test
  hineinlaufen.
- Wie `test` nur in `*.test.jul` erlaubt.

## Umsetzung, grob

- Die Runtime legt Timer nur noch über eine Stelle an, die die Test-Runtime austauscht. In einem normalen
  Build darf davon höchstens ein Aufruf mehr übrig bleiben, und das Tree-Shaking muss halten
  (`check-runtime-purity`, `bench-runtime`).
- Die Uhr mit ihrer Warteschlange liegt in `test-runtime.ts` und gelangt so in keinen normalen Build.

## Offen

- **Immer oder auf Wunsch?** Gilt die virtuelle Uhr in jedem Test, warten Tests nie auf echte Zeit, und
  das Ergebnis hängt nicht vom Rechner ab. Weil `test` nicht wartet, geht dabei nichts verloren, was heute
  geprüft werden könnte.
- **`currentDate`:** Es müsste mitlaufen, sonst widersprechen sich Uhr und Timer. Dann braucht es einen
  festen Startwert. Rechnet ein Test heute mit dem echten Datum, ändert er sich.
- **TS-Importe** mit eigenem `setTimeout` sehen die virtuelle Uhr nicht. Die globalen Timer zu ersetzen,
  wie es Jest und Sinon tun, träfe auch Code, der davon nichts weiß.
- **HTTP-Anfragen** bleiben asynchron. Virtuell würde nur ihr Timeout, die Antwort kommt weiter nach dem
  Test. Testbar wird solcher Code, wenn er die Anfrage als Funktion übergeben bekommt.
- **Timer auf oberster Ebene eines Moduls** entstehen beim Laden, vor dem ersten Test. Zu welcher Uhr sie
  gehören, ist festzulegen.
- **Endlose Ketten:** Ein `delay$` mit 0 ms, das sich selbst neu anlegt, käme nie ans Ende der Spanne. Es
  braucht eine Obergrenze mit Meldung.
- **Name:** `advanceTime` ist ein Vorschlag, zu prüfen gegen [naming.md](../naming.md).

## Vorbilder

- **Effect (TypeScript), `TestClock`:** Die Zeit beginnt bei 0 und bewegt sich nur über `adjust` und
  `setTime`. Timeouts und Wiederholungen laufen über dieselbe Uhr.
- **RxJS, `TestScheduler`:** virtuelle Zeit für Streams, dazu Marble-Diagramme als Schreibweise für
  Erwartungen.
- **Jest und Sinon, Fake Timers:** ersetzen die globalen Timer.

Verwandt: Stream-Testquellen und Stream-Inspektor in [source-maps.md](source-maps.md).
