# Production browser verification

These tests drive the built Todo, Notes, and Pokédex applications in Chromium through their real
Vite production-preview servers. They do not use the development server or a separate test-only
application.

The suite checks browser hydration and runtime errors, reactive form/list interactions, Notes
context and client-side routing, dynamic routes, browser back/forward history, async resource
loading and recovery, lazy component loading, and Portal mounting.

PokéAPI responses are deterministic local fixtures. The Pokédex preview process receives a small
Node preload that stubs server-side API requests, while browser requests are intercepted by
Playwright. The tests do not depend on the public API or external sprite hosting.

From the repository root, build the applications and install Chromium once:

```sh
pnpm build
pnpm exec playwright install chromium
```

Run the suite with:

```sh
pnpm test:e2e
```

CI runs the same tests after building all three applications and installs Chromium with its
required system dependencies. Failure traces and the HTML report are uploaded as workflow
artifacts.
