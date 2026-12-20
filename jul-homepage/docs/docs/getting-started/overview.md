# Übersicht

JUL ist eine universelle Programmiersprache, die zu JavaScript kompiliert.  
Kompiliert, graduelles? Typsystem.

## Features
* Kompiliert zu JavaScript
* Typsicher zur Entwickler - und Laufzeit
* Programmierbare Typen
* Importierte Sprachen
  * TypeScript
  * JavaScript
  * YAML
  * JSON
* Eingebettete Sprachen
  * HTML
  * JavaScript
* Immutable by default
* Minimale Syntax

## Ausprobieren

Der Code läuft direkt im Browser. Änderungen werden sofort geprüft und ausgeführt.

```jul live
double = (x: Integer) => x.multiply(2)
log(double(21))
```

Mehrere Dateien importieren sich gegenseitig:

```jul live title="main.jul"
(greeting) = import(§./data.yaml§)
(double) = import(§./math.jul§)
log(greeting)
log(double(4))
```

```jul live title="math.jul"
double = (x: Integer) => x.multiply(2)
```

```yaml live title="data.yaml" readonly
greeting: Hallo aus YAML
```
