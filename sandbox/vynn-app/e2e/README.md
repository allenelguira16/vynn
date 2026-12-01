# Production E2E fixture

This fixture builds an isolated Vynn SSR application and drives it through real HTTP servers with Playwright. It does not use the interactive sandbox app or call external APIs.

From the repository root:

```sh
pnpm --filter app exec playwright install chromium
pnpm --filter app test:e2e
```

The script type-checks the fixture, builds it for the root path, then runs Chromium against:

- Vite's actual `vite preview` server.
- The emitted `dist/server/index.js` Fetch handler mounted through `vynn/server/node`.

It then rebuilds with `base: "/e2e/"` and checks that the browser loads prefixed assets and invokes the prefixed server-function endpoint.

The scenarios cover streamed SSR patching, CSP nonce propagation, browser hydration and state updates, dynamic route navigation and browser history, server-function calls, concurrent request-local state and response metadata isolation (status, headers, cookies, and nonces), 404 handling, and Node disconnect cancellation.

CI installs Chromium with system dependencies and uploads Playwright traces and HTML reports when the E2E step fails. Tests use only local fixture data and deterministic timers.
