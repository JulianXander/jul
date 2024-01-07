# Handbuch

## Core concepts

### definitions
```
name = §value§
```
#### destructuring
```
(
	name1
	name2
) = (
	name1 = §value1§
	name2 = §value2§
)
```

### Typen
Ein Typ ist eine Menge von möglichen Werten, die eine Variable annehmen kann.

#### Anwendungen von Typen
1. Funktionsparameter

	Insbesondere bei Verzweigung
2. Funktionsrückgabe
3. Definition

#### Die verschieden Arten von Typdefinitionen
1. Spezifischer Wert
2. Builtin Types
3. Predicate Function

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
#### Funktionen erzeugen
```
test1 = (arg1: Text) =>
	log(arg1)
```

### Verzweigung (branching)
```
myResult = someExpression ?
	Text => §it is a Text§
	4 => §it is the Integer 4§
	(x: Any) =>
		log(§hi§ x)
		§it is something else§
```

### import
```
myImportedThing = import(§./some-file.jul§)
```
TODO value, definitions import
TODO js, ts, json, yaml

### Kommentare
```
# hallo
```

#### Regions
```
#region someLabel
test1 = 1
test2 = 2
#endregion someLabel
```

## Primitives

### Empty
```
test1 = ()
```

### Boolean
```
test1 = true
test2 = false
```

### Integer
```
test1 = 4
```

### Float64
```
test1 = 4f
test2 = 0.5f
```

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

#### Interpolation
```
test1 = 4
test2 = §test1: §(test1)§
```

#### Eingebettete Sprachen
Unterstützte Sprachen: html, js
```
htmlText = §html
	<div>
		Hallo Welt
	</div>
§
```

## Complex values

### Error

### Date

## Container

### List
Inline
```
test1 = (1 2 3 4 §hallo§)
```

Multiline
```
test1 = (
	1
	2
	true
	(1 2 3)
	(
		4
		5
		6
	)
)
```

### Dictionary
Inline
```
test1 = (a = 1 b = 2)
```

Multiline
```
test1 = (
	key1 = 1
	key2 = 3
	blub = (
		sub1 = §hallo§
	)
)
```

### Stream