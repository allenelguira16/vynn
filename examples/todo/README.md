# Todo

A small task list that introduces Vynn's reactive programming model through a familiar interface.

## Features

- Add, complete, and remove tasks.
- Filter between all, active, and completed tasks.
- Show derived remaining and completed counts.
- Clear completed tasks.

## Vynn concepts

- `$store` for the mutable task list and active filter.
- `$computed` for the visible list and derived counts.
- Keyed list rendering to preserve row identity.
- JSX event handlers and `SubmitEventHandler` for form submission.
- Conditional rendering for empty states and completed-task styling.

## Run

From the repository root:

```sh
pnpm --filter @vynn-examples/todo dev
```

The development server runs on [http://localhost:3000](http://localhost:3000).

Build and preview:

```sh
pnpm --filter @vynn-examples/todo build
pnpm --filter @vynn-examples/todo preview
```

## Notes

The task list is held in client-side memory. It is intentionally not persisted to a database or
browser storage, keeping the example focused on reactivity rather than backend setup. The Vite
configuration enables streaming SSR and the integrated plugin handles browser hydration.
