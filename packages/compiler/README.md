# Vynn Compiler

The Vynn compiler transforms Vynn JSX and TypeScript/JavaScript modules into
calls to the Vynn runtime. It is independent of Vite and can be integrated
into any build tool that supports source transforms.

## Programmatic usage

```ts
import { transformVynnOxc, transformVynnOxcWithMap } from "@vynn/compiler";

const code = transformVynnOxc(source, "App.tsx");
const result = transformVynnOxcWithMap(source, "App.tsx");
```

Both functions accept optional compiler settings:

- `lang`: `"js"`, `"jsx"`, `"ts"`, or `"tsx"`. Defaults to the inferred
  language from the filename.
- `sourceType`: `"module"`, `"script"`, or `"unambiguous"`. Defaults to
  `"module"`.
- `useFor`: set `false` to preserve JSX-producing `.map()` calls as native
  JavaScript `.map()` inside a reactive region instead of lowering them to
  `$for`. Defaults to `true`.

The output imports generated helpers from `@vynn/render`, so transformed
applications must include `@vynn/render` for generated helpers and `vynn` for framework APIs. Generated local aliases keep
the helper's `$` prefix while adding a leading underscore, for example
`$mount as _$mount`. The underscore marks a compiler-generated binding without
hiding which Vynn runtime helper it refers to. Numeric suffixes are added only
when needed to avoid a name collision.

The transform also visits JSX nested inside otherwise ordinary JavaScript
expressions, including constructor arguments, tagged-template substitutions,
and class field initializers.

Run this transform before any other JSX transform; do not run a second JSX
lowering pass on the same source.
