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
myResult = someExpression ?
	[Text] => §it is a Text§
	[4] => §it is the Integer 4§
	(x: Any) =>
		systemLog/write(§hi§ x)
		§it is something else§
```
The `?` ends the row, the branches follow indented below. A single value needs no brackets, several
values go in round brackets like an argument list: `(a b) ?`. Square brackets are one value, a list:
`[a b] ?`.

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

TS `bigint` becomes `Integer`. The compiler converts at the boundary: the TS function receives
`bigint`, Jul gets integers back in its runtime representation (see [At runtime](#at-runtime)),
also inside lists, records and callbacks. This costs on every call. For frequently called
functions there is the TS type `CanonicalInteger`, which you define in TS yourself. It is not
converted, so the function must return whole numbers in the safe range as `number`:
```ts
type CanonicalInteger = number | bigint;
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
export function next(value: CanonicalInteger): CanonicalInteger {
	if (typeof value === 'number' && value < Number.MAX_SAFE_INTEGER) {
		return value + 1;
	}
	const result = BigInt(value) + 1n;
	return result <= maxSafe && result >= -maxSafe ? Number(result) : result;
}
```

## Primitives

### Empty

### Boolean

### Integer

#### At runtime
`Integer` is unbounded. In JavaScript an integer is a `number` as long as it is in the safe range
(±2^53 − 1), beyond that a `bigint`. The compiler picks the representation by value, Jul code does
not change. If the type says a calculation stays within the safe range (for example with
`GreaterInteger` and `LessInteger` bounds), the overflow check is dropped.

`2` and `2f` are the same value, so whole numbers within ±(2^53 − 1) are both Integer and Float. A
branching over `Or(Integer Float)` sends a whole-number Float into the Integer branch.

### Float64

### String

## Complex values

### Error

### Date

## Container

### List

### Dictionary

### Stream