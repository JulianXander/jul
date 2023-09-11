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

### types

### functions
#### Calling functions
#### Creating functions

### branching
```
myResult = someExpression ?
	String => §it is a String§
	4 => §it is the Integer 4§
	(x: Any) =>
		log(§hi§ x)
		§it is something else§
```

### import
```
myImportedThing = import(§./some-file.jul§)
```

## Primitives

### Empty

### Boolean

### Integer

### Float64

### String

## Complex values

### Error

### Date

## Container

### List

### Dictionary

### Stream