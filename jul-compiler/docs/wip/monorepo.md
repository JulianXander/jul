# Monorepo

## Context

JUL besteht aus fünf eigenen Git-Repos (`jul-compiler`, `jul-language-server`, `jul-examples`,
`vscode-jul-language-service`, `jul-homepage`) in einem gemeinsamen Ordner, der selbst nicht
versioniert ist. `CLAUDE.md` und `.vscode/settings.json` im Wurzelordner haben deshalb keine
History.

Die Repos ändern sich fast immer gemeinsam: In den sechs Monaten bis 2026-12-20 gab es an 56 von 69
Tagen mit Commits Commits in mehreren Repos (Compiler 949, Language Server 176, Homepage 139,
Beispiele 108, Extension 41). Eine Sprachänderung verteilt sich auf bis zu fünf Commits, die nur über
die Uhrzeit zusammenhängen. Ein alter Stand lässt sich nicht als Ganzes auschecken, weil der Language
Server über `file:` am Arbeitsstand des Compilers hängt und nicht an einem Commit. `git bisect` über
eine Regression im Language Server, die eine Compiler-Änderung ausgelöst hat, geht deshalb nicht.
Ein Worktree isoliert nur ein Repo.

## Ziel

- Ein Repo `JulianXander/jul`, das genau den heutigen Wurzelordner abbildet. Die fünf Projekte
  bleiben Unterordner mit unveränderten Namen, damit alle relativen Pfade (`file:../jul-compiler`,
  `../jul-examples`, `../../../../jul-compiler/out` usw.) weiter stimmen.
- Die History aller fünf Repos bleibt erhalten, `git log -- <pfad>` und `blame` funktionieren auf den
  neuen Pfaden.
- Build, Abhängigkeiten und Skripte bleiben, wie sie sind. Die Migration ist ein reiner Umzug der
  Repos.
- Veröffentlicht wird weiter je Projekt: `jul-compiler` auf npm, die Extension als `.vsix` bzw. im
  Marketplace, die Homepage später auf GitHub Pages.

## Entscheidungen

- **Monorepo statt Meta-Repo oder Submodules.** Ein Meta-Repo, das die fünf Ordner ignoriert,
  versioniert nur die Workspace-Dateien und hält nicht fest, welche Stände zusammenpassen.
  Submodules halten das fest, kosten aber bei jeder Änderung einen zweiten Commit für den Zeiger und
  stehen nach dem Auschecken auf einem losgelösten HEAD. Beides verwaltet die Trennung, statt sie
  aufzuheben, obwohl die Projekte keine unabhängigen Releases und keine getrennten Beteiligten haben.
- **Keine npm workspaces, die `file:`-Abhängigkeiten bleiben.** Im Monorepo zeigt `file:` auf
  denselben Checkout, damit passen die Stände pro Commit schon zusammen, und npm verlinkt den Ordner
  wie bei workspaces. Workspaces brächten nur Bequemlichkeit (ein `npm install`, eine
  `package-lock.json`, `-w` statt `--prefix`), legten die Abhängigkeiten aber ins `node_modules` des
  Wurzelordners. Daran scheitern `copy-modules` und `vsce package` der Extension, die ihr eigenes
  `node_modules` erwarten.
- **History per `git filter-repo --to-subdirectory-filter`**, nicht per `git subtree add`. Subtree
  lässt die alten Commits auf den alten Pfaden, `git log -- jul-compiler/src/...` findet sie dann nur
  mit `--follow` und `blame` springt an der Merge-Grenze. Nach `filter-repo` liegen alle Commits auf
  den neuen Pfaden.
- **Tags bekommen das Projekt als Präfix** (`jul-compiler@0.0.2` statt `v0.0.2`), in Zukunft
  ebenso `vscode-jul@…`. Jedes Projekt behält seine eigene Version.
- **Der Wurzelordner `C:\Projects\privat\JUL` wird das Repo.** Kein neuer Pfad, damit Editor-Setup,
  Claude-Projektgedächtnis (`~/.claude/projects/c--Projects-privat-JUL`) und Gewohnheiten bleiben.
- **Die alten GitHub-Repos werden archiviert, nicht gelöscht.** Ihre README zeigt auf `jul`. Links
  von außen (npm-Seite älterer Versionen, Issues) laufen damit nicht ins Leere.

## Schritte

### 1. Ausgangszustand sichern

- Alle fünf Repos committet und gepusht, keine Stashes, keine weiteren Branches oder Worktrees.
- Den ganzen Ordner `C:\Projects\privat\JUL` als `JUL-alt` daneben kopieren (mit `node_modules`),
  als Rückfallebene bis zum Ende von Schritt 5.

### 2. Repos umschreiben

In einem Arbeitsordner außerhalb von `JUL` (frische Klone, nicht die Arbeitskopien, `filter-repo`
verlangt das). `git filter-repo` ist ein Python-Skript und nicht Teil von Git. Installiert seit
2026-12-20: Python 3.13 per winget (Benutzer), `git-filter-repo` 2.47.0 per pip, beides im
Benutzer-PATH.

```bash
git clone https://github.com/JulianXander/jul-compiler.git
cd jul-compiler
git filter-repo --to-subdirectory-filter jul-compiler --tag-rename v:jul-compiler@
```

Ebenso für die anderen vier, je mit eigenem Ordnernamen. `--tag-rename` nur, wo es Tags gibt (heute
nur `jul-compiler`). Prüfen: `git log --stat -3` zeigt alle Pfade unter dem neuen Ordner.

### 3. Zusammenführen

```bash
git init jul && cd jul
git commit --allow-empty -m "Monorepo"
git remote add compiler ../jul-compiler
git fetch compiler --tags
git merge --allow-unrelated-histories compiler/master -m "jul-compiler übernommen"
```

Ebenso für die anderen vier. Danach die Dateien des Wurzelordners aufnehmen: `CLAUDE.md`,
`.vscode/settings.json` und eine `.gitattributes` (`* text=auto eol=lf`, die Homepage hatte keine).
`git add --renormalize .` und prüfen, dass `git ls-files --eol` nur `i/lf` und `i/none` zeigt.

Die `.gitattributes` der Unterordner sind danach doppelt und fliegen raus. Die `.gitignore` der
Unterordner bleiben, jedes Projekt behält sein eigenes `node_modules`.

`CLAUDE.md` anpassen: Abschnitt „Was ist das hier“ beschreibt ein Repo statt fünf.

### 4. Prüfen

Im neuen Repo, nach `npm install` in jedem Projekt mit `package.json` (die `file:`-Links zeigen
jetzt in den neuen Checkout):

- `npm run test-all` in `jul-compiler`, alle Gates grün, Checker-Snapshot und LSP-Snapshot
  unverändert.
- Homepage: `npm run build` in `jul-homepage/docs`, Playground lokal ausprobieren.
- Extension: `npm run build-all-and-deploy` in `jul-compiler`, auf `jul-examples` ausprobieren.
- yugioh mit dem neu installierten Compiler bauen.

### 5. Umziehen

- `C:\Projects\privat\JUL` durch das neue Repo ersetzen (Inhalt von `jul` hinein, `.git` mit),
  `npm install` in den Projekten, `build-all-and-deploy`.
- Auf GitHub `JulianXander/jul` anlegen und pushen, inklusive Tags.
- In den fünf alten Repos einen letzten Commit mit README-Verweis auf `jul`, dann archivieren.
- `JUL-alt` löschen, wenn alles läuft.

### 6. Verweise nach außen

- `repository` in den `package.json` von `jul-compiler` und `vscode-jul-language-service` auf
  `https://github.com/JulianXander/jul.git` mit `"directory"`.
- Link auf `github.com/JulianXander/jul-compiler` in `jul-homepage/docs/docusaurus.config.mjs`
  und die Edit-Links der Homepage auf das neue Repo.

## Später, nicht Teil dieses Plans

- Extension bündeln (Client und Server mit Compiler je zu einer Datei), damit das `.vsix` ohne
  `--no-dependencies` und `copy-modules` vollständig ist und im Marketplace taugt. Heute enthält es
  keine Abhängigkeiten. Erst danach wären npm workspaces möglich, falls sie dann gewollt sind.
- `jul-compiler/package.json` bekommt ein `files`-Feld (`out`), heute landen Quellen, Tests und Docs
  im npm-Paket.
- GitHub Pages: Workflow mit `actions/upload-pages-artifact` und `actions/deploy-pages`, der
  Compiler und Language Server baut, dann die Homepage. Vorher die URL entscheiden (eigene Domain
  oder `julianxander.github.io/jul/`), `url`, `baseUrl` und `projectName` in
  `docusaurus.config.mjs` passen heute zu keiner der beiden.
- Die alten statischen Dateien im Wurzelordner der Homepage (`jul.html`, `roadmap.html`,
  `style.css`, `favicon.svg`) neben `docs/`: übernehmen oder löschen.

## Stand

Entschieden, noch nicht begonnen. Keine Voraussetzungen offen.
