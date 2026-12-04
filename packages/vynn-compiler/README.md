# Vynn Compiler

The Vynn compiler transforms Vynn JSX and TypeScript/JavaScript modules into
calls to the Vynn runtime. It is independent of Vite and can be integrated
into any build tool that supports source transforms.

## Programmatic usage

```ts
import { transformVynnOxc, transformVynnOxcWithMap } from "vynn-compiler";

const code = transformVynnOxc(source, "App.tsx");
const result = transformVynnOxcWithMap(source, "App.tsx");
```

Both functions accept optional compiler settings:

- `lang`: `"js"`, `"jsx"`, `"ts"`, or `"tsx"`. Defaults to the inferred
  language from the filename.
- `sourceType`: `"module"`, `"script"`, or `"unambiguous"`. Defaults to
  `"module"`.

The output imports generated helpers from `vynn/render`, so transformed
applications must include the `vynn` runtime package. Generated local aliases keep
the helper's `$` prefix while adding a leading underscore, for example
`$cmpnt as _$cmpnt`. The underscore marks a compiler-generated binding without
hiding which Vynn runtime helper it refers to. Numeric suffixes are added only
when needed to avoid a name collision.

The transform also visits JSX nested inside otherwise ordinary JavaScript
expressions, including constructor arguments, tagged-template substitutions,
and class field initializers.

Run this transform before any other JSX transform; do not run a second JSX
lowering pass on the same source.


## Experimental compiler-managed state

The compiler has an experimental module-local transform for simple state declarations:

```ts
let count = $state(0);

count++;
count += 2;

export function readCount() {
  return count;
}
```

The declaration is lowered to a state cell and references become reads or writes
of its `.value` accessor. This transform also runs for ordinary `.ts` and
`.js` modules without JSX.

The state binding remains lexical to its declaring module. Do not export the
reactive variable directly yet. Export functions or a facade object with
getters/setters instead; those accessors preserve dependency tracking when
consumed from another module. Destructured state declarations, multiple
declarations of the same state binding, direct state exports, and TypeScript
`typeof state` queries are rejected or unsupported in this prototype.
