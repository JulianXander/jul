# Handbook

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
) = [
	name1 = §value1§
	name2 = §value2§
]
```

### types

### functions
#### Calling functions
#### Creating functions

### branching
```
myResult = ?(someExpression)
	[Text] => §it is a Text§
	[4] => §it is the Integer 4§
	(x: Any) =>
		log(§hi§ x)
		§it is something else§
```

### import
```
myImportedThing = import(§./some-file.jul§)
```
A file exports its top-level definitions (`x = …`). Top-level destructuring is not exported, not
even when it destructures an import:
```
(a) = import(§./a.jul§)    # a is only visible in this file
b = import(§./b.jul§)      # b is exported
```
To pass an imported value on, bind it with a definition.

Functions from `.ts` and `.js` files are impure (`~>`). With `@pure` in their JSDoc they are pure
(`->`); this is not checked. If the function has a parameter that can hold a function (a callback,
`any` or a parameter without annotation), the argument rule applies as for `map`: the call is pure
if the functions passed are pure. Callback types in the signature stay `:>`.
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