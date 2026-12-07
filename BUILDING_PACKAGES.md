# Building Vynn packages

Each package owns its complete Rolldown configuration, dependency
externalization, JavaScript output layout, and declaration entry points. There
is no shared build configuration directory or separate declaration-build
tsconfig.

## Build commands

Build all workspace packages in dependency order:

```sh
pnpm build
```

Build one package:

```sh
pnpm --filter vynn build
pnpm --filter vynn-router build
pnpm --filter vynn-compiler build
pnpm --filter vite-plugin-vynn build
```

Each build runs the package-local `rolldown.config.ts`. The same config
produces JavaScript with Rolldown and declaration bundles with
`rolldown-plugin-dts`. The declaration build uses TypeScript 7.1 beta's
TypeScript Go API (`generator: "tsgo"`) and the package's regular
`tsconfig.json`. TypeScript checking remains a separate `pnpm check` step.

`rolldown-plugin-dts` requires Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`;
the repository CI uses Node 26. Rolldown and `rolldown-plugin-dts` are
development dependencies of each package that owns a build config.

## Output layout

| Package | JavaScript entry points | Declaration entry points |
| --- | --- | --- |
| `vynn` | Client and server entries under `dist/client/` and `dist/server/` | `dist/types/` mirrors the public type subpaths |
| `vynn-router` | `dist/index.js` | `dist/types/index.d.ts` |
| `vynn-compiler` | `dist/index.js`, `dist/server-functions/index.js` | `dist/types/index.d.ts`, `dist/types/server-functions/index.d.ts` |
| `vite-plugin-vynn` | `dist/index.js` | `dist/types/index.d.ts` |

The existing package `exports` maps remain the source of truth for public
entry points, including the browser/server split in `vynn`. Internal type
imports are bundled into the declaration entry that exposes them; declaration
generation does not publish every source file as a package subpath.

## Core module layout

The core runtime has separate client and server JavaScript configurations.
They share the `dist/` directory but use `client/` and `server/` filename
prefixes. The client config cleans `dist/` first, and the server config leaves
`cleanDir` off so it cannot delete the client output.

The declaration config writes to `dist/types/` after the client config has
cleaned the parent `dist/` directory. It therefore leaves `cleanDir` disabled
and does not repeat that cleanup. It declares every public type entry
explicitly, including the `render`, `client`, `server`, `server/node`, and
server-function subpaths. Declaration output cannot remove either JavaScript
tree.

The core JavaScript builds use `output.preserveModules` with
`output.preserveModulesRoot: "src"`. This preserves source-relative module
paths without allowing client/server output collisions. Rolldown still
tree-shakes unused modules and exports in `preserveModules` mode. Consumers
should use the declared `exports` map, and the core package keeps
`sideEffects: false`.

## Client and server compilation

Vynn's runtime uses `import.meta.env.SSR` to select browser and server
behavior. The core package explicitly replaces this value:

- Client output replaces `import.meta.env.SSR` with `false`.
- Server output replaces `import.meta.env.SSR` with `true`.
- Distribution builds replace `import.meta.env.DEV` with `false`.

The router build reuses the existing build-tool-independent Vynn Oxc JSX
transform through the Vite plugin adapter. The router declares
`vynn-compiler` as a development dependency because the compiler is needed
while evaluating its build configuration, not as a runtime dependency of the
published router package.

## Package-local configuration

Each `rolldown.config.ts` owns its entry points, external dependencies,
target, output paths, JavaScript plugins, and declaration entries. Package
runtime dependencies remain external so consumers resolve their own compatible
copies. JavaScript output is ESM targeting ES2022 with source maps and stable
entry filenames.
