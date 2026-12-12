# Website

Die Homepage von JUL, gebaut mit [Docusaurus](https://docusaurus.io/).

## Voraussetzung

Die Playgrounds bündeln Compiler und Language Server aus `jul-compiler/out` und
`jul-language-server/out`. Vorher also im Compiler bauen:

```
cd ../../jul-compiler
npm run build-all
```

## Installation

```
npm i
```

## Entwicklung

```
npm start
```

Startet einen lokalen Server und öffnet den Browser, Änderungen erscheinen ohne Neustart. Die
englische Fassung startet `npm run start-en`.

Vor `start` und `build` erzeugt `scripts/generate-examples.mjs` die Beispielseiten unter
`docs/examples` aus `jul-examples`. Die erzeugten Seiten nicht von Hand ändern, sondern die Quelle in
`jul-examples`.

## Build

```
npm run build
```

Schreibt die statische Seite nach `build`. Ansehen mit `npm run serve`.
