# Member List

A small Vynn app that demonstrates an imported component rendered from an inline
`.map()` callback with `key={index}`.

The row displays its current index through a reactive `rowIndex` prop. The
compiler should extract `key={index}` into the third `$for` argument while
lowering `rowIndex={index}` to a reactive read. The key itself must not be
passed to `MemberCard`.

This example intentionally uses index keys so the compiler path is visible.
For application data that can be reordered, a stable key such as `member.id`
is generally the better identity.

## Run

From the repository root:

```sh
pnpm --filter ./examples/member-list dev
```

The development server runs on [http://localhost:3001](http://localhost:3001).

Build:

```sh
pnpm --filter ./examples/member-list build
```
