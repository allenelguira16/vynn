# Browser integration tests

These tests use a deliberately small Vynn application fixture. The fixture is built with Vite's
production client and SSR environments, then served through `vite preview` and exercised in
Chromium.

This suite is intentionally not an end-to-end suite for the public examples. Its purpose is to
cover a few behaviors where a real browser adds confidence beyond the existing Vitest and jsdom
coverage:

- Production SSR output hydrates and attaches working event handlers.
- Native browser focus behavior works after a user interaction.
- A Portal hydrates into its target, remains interactive, and cleans up when conditionally
  unmounted and mounted again.

Keep this suite small and browser-specific. Routine reactivity, rendering, lifecycle, component,
and error-state behavior belongs in the package-level Vitest suites. SSR request/response behavior
belongs in Node integration tests. The public examples continue to be verified by their build and
SSR smoke tests.

From the repository root, install Chromium once:

```sh
pnpm exec playwright install chromium
```

Run the production browser integration suite:

```sh
pnpm test:browser
```

The command builds the fixture before starting Playwright. CI uses the same command and retains
the Playwright report and traces when the suite fails.
