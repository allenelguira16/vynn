# Changelog

All notable changes to Vynn will be documented here.

This project is currently pre-release. The `Unreleased` section records work
on the development branch; it is not a published version or a promise of API
stability.

## Unreleased

### Added

- Distributable ESM builds and TypeScript declarations for the core runtime,
  router, compiler, and Vite plugin.
- Conditional browser and Node entry points for the core runtime.
- An isolated package smoke test that packs all four packages, installs the
  tarballs into a temporary consumer, checks runtime imports, exercises server
  rendering, builds a browser consumer, and type-checks a TypeScript consumer.
- A small root command surface for building, checking, linting, testing,
  formatting, and running all benchmarks.

### Changed

- Package manifests now expose built distribution files rather than source
  TypeScript entry points.
- Vite SSR resolution explicitly prioritizes Node conditional exports for the
  non-externalized framework runtime.
- Router jsdom tests use the client dependency optimizer and browser export
  conditions, while Node-marked SSR tests retain Node resolution.
- Package metadata now includes descriptions, keywords, repository, homepage,
  issue tracker, and packed-file declarations.

### Fixed

- Server distribution builds now use Vite's SSR build mode so
  `import.meta.env.SSR` is set by Vite for server output.
- Router tests no longer mix browser and server runtime entry points.

### Validation

- CI runs `pnpm check`, `pnpm lint`, and `pnpm test`.
- `pnpm check` builds framework packages, runs package-owned TypeScript checks,
  verifies packed package tarballs, and builds the documentation site.
- Core, router, compiler, and Vite plugin test suites.
- The Vite plugin production deployment fixture, including SSR output, generated assets, and the Node adapter.
- Example build and SSR smoke commands remain available for local verification, but are not required CI gates.
- Runtime, SSR, and compiler benchmarks are available through `pnpm bench` and are not required CI gates.
