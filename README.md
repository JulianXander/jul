# JUL

Die Universalsprache für Code, dem man vertrauen kann.

JUL ist eine statisch geprüfte Programmiersprache für Node.js, Browser und native Programme. Für Node.js
und Browser entsteht JavaScript, native Programme entstehen über C. Das native Ziel ist in Arbeit und
unterstützt erst einen kleinen Teil der Sprache.

Dieses Repo enthält Compiler, Editor-Unterstützung, Beispiele und Homepage.

```jul
divisibleBy = (divisor: NonZeroInteger) =>
	(dividend: Integer) =>
		dividend.modulo(divisor).equal(0)

repeat(
	100
	(index) =>
		message = index ?
			[divisibleBy(15)] => §FizzBuzz§
			[divisibleBy(5)] => §Buzz§
			[divisibleBy(3)] => §Fizz§
			Any => index
		log(message)
)
```

## Projekte

| Ordner | Inhalt |
| --- | --- |
| [jul-compiler](jul-compiler/README.md) | Compiler, CLI, Runtime und core-lib |
| [jul-language-server](jul-language-server/README.md) | Language Server (LSP) |
| [vscode-jul-language-service](vscode-jul-language-service/README.md) | VSCode-Extension |
| [jul-examples](jul-examples/README.md) | Lauffähige Beispielprojekte |
| [jul-libraries](jul-libraries) | Bibliotheken in JUL, `window` für Bild und Tasten nativer Programme |
| [jul-homepage](jul-homepage/docs/README.md) | Homepage mit Dokumentation und Playground |

Jedes Projekt hat seine eigene `package.json`, npm-Befehle laufen immer im jeweiligen Ordner.

## Setup

[Node](https://nodejs.org) ab Version 22.15 installieren, dann im Wurzelordner:

```bash
npm i --prefix jul-compiler && npm i --prefix jul-language-server && npm i --prefix vscode-jul-language-service
```

Das installiert die Abhängigkeiten von Compiler, Language Server und Extension. Die Homepage hat ihre
[eigene Anleitung](jul-homepage/docs/README.md).

Für native Programme braucht der Compiler zusätzlich [Zig](https://ziglang.org) 0.17.1, unter Windows
`winget install zig.zig --version 0.17.1`. Programme mit der Bibliothek `window` brauchen außerdem SDL2, SDL2_ttf und SDL2_image in einem
Ordner, den `JUL_NATIVE_LIBRARIES` nennt. Beides beschreibt das [Handbuch](jul-homepage/docs/docs/documentation/handbook.md).

Blockiert PowerShell den Aufruf von `npm` (Fehler zu `npm.ps1`), hilft einmalig
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## Loslegen

Nach dem Setup den Compiler bauen und ein Beispiel starten:

```bash
cd jul-compiler
npm run build
cd ../jul-examples/fizz-buzz
node ../../jul-compiler/out/cli/cli.js
node out/bundle.js
```

## Dokumentation

- [Sprache lernen und nachschlagen](jul-homepage/docs/docs)
- [Architektur des Compilers](jul-compiler/docs/architektur.md)
- [Designprinzipien der Sprache](jul-compiler/docs/design-principles.md)
