# Plan: `src/compiler/` nach Zuständigkeit aufteilen

`src/compiler/` sammelt drei Dinge, die nichts miteinander zu tun haben: das Laden eines Projekts,
die Codegenerierung samt Bündeln und die CLI. Der Ordnername sagt nichts, weil das ganze Paket der
Compiler ist. `compiler/compiler.ts` (1349 Zeilen) ist selbst ein Sammelbecken aus Build, Testlauf,
TODO-Liste und Konsolenausgabe.

Ziel: Jeder Ordner hat eine Zuständigkeit, die Pipeline steht in den Ordnernamen
(`parser/` → `project/` → `checker/` → `emitter/`), und die Grenze zwischen Browser und Node ist
prüfbar.

## Zielstruktur

```
src/
  parser/  checker/  runtime/  formatter/      unverändert
  project/   project-loader, module-resolver, node-host
  emitter/   emitter, copy-sites, emit-file, bundler
  testing/   coverage, stack-location
  cli/       cli, config, jul-config-schema.json, build, test-runner, todo, console-output
  syntax-tree.ts  compiler-errors.ts  util.ts  path-util.ts  typescript-module.ts  node-util.ts
  browser.ts  test-util.ts
```

Die Tests ziehen mit ihrer Datei um. `branch-dispatch-difference.test.ts` und `hoisting.test.ts`
testen den Emitter und kommen nach `emitter/`.

**Regel:** Node-Builtins nur in `cli/` und in Dateien `node-*.ts`. Nichts außerhalb von `cli/`
importiert aus `cli/`, und eine Datei, die im Browser läuft, importiert keine `node-*.ts`.

### Begründung der Zuordnung

- **Ordnernamen nach Zuständigkeit, nicht nach Plattform:** Ein Ordner `node/` sammelte CLI,
  Testlauf, Konsolenausgabe und Dateisystem-Host nur, weil sie Node brauchen, also wieder einen
  Sammelordner. Dazu ist „Node“ im Compiler schon für Knoten des Syntaxbaums belegt. Für die
  Plattformgrenze gibt es mit dem Präfix `node-` bereits eine Konvention.
- **`project/`**: Loader und Resolver hängen gegenseitig voneinander ab (`ProjectHost` ↔
  `ModuleResolver`) und bilden zusammen den Einstieg in die Pipeline. Den Loader allein in den Root
  zu legen, würde das trennen. `node-host` ist eine Implementierung von `ProjectHost` und gehört
  deshalb hierher, das Präfix zeigt, dass es nur unter Node läuft.
- **`config.ts` in `cli/`**: Es liest die `jul-config.yaml` über `node-util` und wird nur von der
  CLI benutzt, nicht von `browser.ts` oder dem Language Server. Das Schema gehört zu ihm.
- **`bundler.ts` in `emitter/`**: Der Bundler verarbeitet nur, was `emit-file` liefert, läuft im
  Browser und ist eine einzelne Datei. Ein eigener Ordner `bundler/` mit einer Datei bringt nichts.
- **`testing/`**: `coverage` wertet die Zähler aus, die der Emitter setzt, `stack-location` rechnet
  über die `SourceMapping` des Emitters um. Beide gehören fachlich zu `jul test`, nicht zur
  Codegenerierung, und laufen ohne Node (`stack-location` nutzen Playground und Language Server).
- **`typescript-module.ts` bleibt im Root**: Es ist der Platz, über den Node-Host *und* Browser
  TypeScript setzen.
- **`node-util.ts` bleibt im Root**: `executingDirectory` ist der Ordner dieser Datei, also `out/`.
  Darauf bauen der Pfad zur core-lib und zu `runtime/runtime.js` auf. In einem Unterordner zeigte
  er eine Ebene zu tief.

### Aufteilung von `compiler.ts`

| Neue Datei (`cli/`) | Inhalt |
|---|---|
| `build.ts` | `compileProject`, `BuildTarget`, `getPlatforms`, `buildTarget`, `readRuntimeSource`, `formatBundleErrors`, `reportErrors`, `getNotFoundErrors`, Source-Map-URL |
| `test-runner.ts` | `testProject`, `TestProjectOptions`, Report (`TestReportEvent`, `toReport*`, `createTestReport`), `formatTestSummary`, `formatTestResult`, `formatLoadFailure`, `toCwdRelativeLocation`, Suche nach Testdateien |
| `todo.ts` | `listTodos`, `formatTodoList` |
| `console-output.ts` | `formatErrors`, `colorize`, `ConsoleColor`, `LiveRenderer`, Logo, Spinner, `formatMs`/`formatBytes`/`pluralize` |

Was `build.ts` und `test-runner.ts` beide brauchen (`findFiles`, Laufzeitquellen), kommt in die
Datei, deren Zuständigkeit es ist, und wird von dort importiert, nicht kopiert. `compiler.test.ts`
wird entlang derselben Grenzen aufgeteilt.

## Vorab: Import vom Checker in den Emitter

`checker/constant-folding.ts` importiert `functionLiteralToEvaluableJs` aus dem Emitter. Damit
entsteht der Zyklus `type-algebra → constant-folding → emitter → type-algebra` (auch über
`branch-dispatch`). Jede Kante hat einen Grund: Die Typalgebra faltet Aufrufe mit bekannten
Argumenten (`tryBuildCallable`), constant folding führt Nutzerfunktionen aus, indem es sie mit dem
vollständigen Emitter übersetzt und per `new Function` instanziiert, und der Emitter erzeugt
typgesteuerten Code (`getBranchDispatch`, `resolveAlias`, `resolvePlaceholders`).

Heute ist der Zyklus beim Laden harmlos, weil kein Modul einen importierten Wert auf oberster Ebene
benutzt. Ein solcher Zugriff im Emitter, oder ein Wert-Import aus `checker.ts` im Emitter, machte
ihn je nach Einstieg zu einem `ReferenceError` beim Laden.

**Umgesetzt (21.12.2026):** Der Übersetzer kommt von außen. `initCoreLib` bekommt die
Funktion `(checkResult, literal) => string` als Parameter, seine beiden Aufrufer (`node-host.ts`,
`browser.ts`) reichen `functionLiteralToEvaluableJs` herein. Ohne `initCoreLib` läuft kein Check,
vergessen ist also unmöglich, und schon die Prüfung der core-lib braucht den Übersetzer. Fehlt er
trotzdem, wirft `tryBuildCallable`, statt still nicht zu falten. Danach gibt es in `src/` keinen
Zyklus über Wert-Importe mehr. Bench auf yugioh unverändert (parse+check 23038 → 22994 ms,
`foldableCall` 1208 vorher wie nachher).

Verworfen:
- **Emitter liest nur noch das `CheckResult`:** Der Checker müsste Dispatches auch im Language
  Server berechnen, der nie emittiert, und constant folding bräuchte den Emitter weiterhin.
- **Eigener Interpreter fürs Falten:** eine zweite Implementierung der Semantik, gefaltete Werte
  könnten vom Laufzeitverhalten abweichen.
- **Hinnehmen:** Die Falle beim Laden bliebe, und die Typalgebra zöge weiter den ganzen Emitter mit.

Der Umzug hängt nicht davon ab. Er macht die Abhängigkeit nur sichtbarer
(`../emitter/emitter.js` statt `../compiler/emitter.js`).

## Schritte

1. **`compiler.ts` aufteilen**, noch innerhalb von `compiler/`. `node --run test`, `npm run typecheck`.
2. **Dateien verschieben** mit `git mv` (die Historie bleibt so lesbar), relative Imports in `src/`
   anpassen. `node --run test`, `npm run typecheck`, `npm run build-all`.
3. **Pfade außerhalb von `src/` anpassen:**
   - `jul-compiler`: `package.json` (`main`, `bin`: `out/cli/cli.js`), `tsconfig.json`
     (Einstieg `src/compiler/cli.ts`), `test-setup.mjs` (`node-host`), `scripts/bench.ts`,
     `scripts/bench-runtime.ts`, `scripts/fuzz.ts`, `scripts/migrate-guard-early-return.mjs`,
     danach `npm i`, damit `package-lock.json` den neuen `bin`-Pfad hat.
   - `jul-language-server`: `src/server.ts`, die Tests mit `out/compiler/…` (`project-loader`,
     `node-host`, `stack-location`), `test-setup.mjs`, `package-lock.json` (`npm i`).
   - `vscode-jul-language-service/package.json`: URL des Schemas `jul-config-schema.json`.
   - `jul-homepage/docs/src/components/JulPlayground/run.worker.js`: `stack-location`.
   - Global installierte CLI neu installieren (`npm run install-cli`), sonst zeigt `jul` für
     yugioh auf den alten Pfad.
4. **Grenze prüfen:** `scripts/check-browser-bundle.mjs` meldet zusätzlich jeden Import aus `cli/`
   außerhalb von `cli/` und jeden Import einer `node-*.ts` aus einer Datei, die im Browser läuft.
   Bisher fällt so etwas erst auf, wenn webpack am Builtin scheitert.
5. **Prüfen:** Compiler-Tests, `npm test` und `npm run test-snapshot` im Language Server,
   `npm run build` der Homepage (Playground: Ausführen und Stack-Position eines fehlschlagenden
   Tests), ein paar `jul-examples` mit `check` und `test`, yugioh mit `jul test`. Ein Bench ist
   nicht nötig, am Code ändert sich nichts.
6. **Doku:** `CLAUDE.md` im Wurzelordner (Pfade, die Regel zu Node-Builtins, Aufruf
   `node ../../jul-compiler/out/cli/cli.js`), `jul-compiler/README.md`, `jul-examples/README.md`,
   Pfade in `docs/wip/CHECKER-AUDIT.md`, `docs/backlog/*` und `docs/entscheidungen.md`.
7. **Abschluss:** Entscheidung mit Begründung und den verworfenen Varianten nach
   `entscheidungen.md` (Ordner `node/`; nur nach Plattform aufteilen; Loader in den Root; Ordner
   `bundler/`), dieses Dokument löschen.

## Stand

Der Zyklus ist aufgelöst (siehe oben), der Umzug noch nicht begonnen.
