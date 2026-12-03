# Notes

A small notes application with list, search, editing, pinning, and trash workflows. It demonstrates
how Vynn's state and router fit together in a multi-view application.

## Features

- Create and edit notes.
- Search notes by title or description.
- Pin and unpin notes.
- Move notes to the trash, restore them, or permanently delete them.
- Empty the trash.

## Vynn concepts

- `$store` for mutable note data and `$computed` for derived views.
- `createContext` for sharing the notes state through the application layout.
- A request-scoped store created by the layout, avoiding module-global mutable state during SSR.
- File-based routing, `Link`, `navigate`, and `replace`.
- Reactive `$params` and `$search` values for the selected note and list filters.
- `$effect` for synchronizing the browser tab title with the selected note, with cleanup.
- Native form and dialog elements.

## Run

From the repository root:

```sh
pnpm --filter @vynn-examples/notes dev
```

The development server runs on [http://localhost:3000](http://localhost:3000).

Build and preview:

```sh
pnpm --filter @vynn-examples/notes build
pnpm --filter @vynn-examples/notes preview
```

## Notes

The notes store is intentionally in memory. Refreshing the app resets the sample data. The store is
created inside the layout rather than at module scope so separate SSR requests do not share the
same mutable notes collection. The Vite configuration enables streaming SSR and automatic client
hydration.
