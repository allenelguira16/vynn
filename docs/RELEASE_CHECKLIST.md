# Release checklist

Vynn remains a pre-release project. This checklist separates engineering work
already implemented in the readiness branch from decisions and release
operations that must be completed before publishing.

## Completed engineering work

The readiness branch now includes:

- [x] The package set has package-local ESM distribution builds.
- [x] TypeScript declaration builds for the package set.
- [x] Package export maps that point to built JavaScript and declarations.
- [x] Separate client and Node SSR runtime artifacts for the core package.
- [x] Package metadata, repository links, keywords, and packed-file allowlists.
- [x] A clean temporary-consumer test that packs and installs all four tarballs.
- [x] Runtime import checks for public package entry points.
- [x] A real server-rendering check without browser globals.
- [x] A browser consumer build and a TypeScript consumer type check.
- [x] CI runs the root `pnpm check`, `pnpm lint`, and `pnpm test` commands.
- [x] CI exercises the Vite plugin's production deployment fixture, including SSR output, generated assets, and the Node adapter.
- [x] Example build and SSR smoke scripts remain available for local verification without being required CI gates.
- [x] Package-scoped CI workflows cover reactivity, render, client, server, router, compiler, Vite, and the consumer framework.
- [x] Runtime, SSR, and compiler benchmark commands are available for manual runs and are not required CI gates.
- [x] Package-owned `check` scripts type-check framework and benchmark packages; `pnpm check` also builds the documentation site.
- [x] An unreleased changelog is maintained in the repository root.

The root scripts follow a small, package-owned workspace model: `pnpm build`,
`pnpm check`, `pnpm lint`, `pnpm test`, `pnpm format`, and `pnpm bench`.
These checks validate the current repository and locally packed tarballs. They
do not constitute a public package release or validate installation from the
npm registry.

## Remaining decisions and release blockers

### Package identity and ownership

- [ ] Confirm all eight package names are available and controlled by the intended npm publisher.
- [ ] Confirm maintainer and contributor attribution for the packages and repository.
- [ ] Choose the coordinated package versions and the initial release versioning policy.
- [ ] Confirm the intended license. The manifests currently declare ISC, but no root `LICENSE` file exists.
- [ ] Add the exact license text and correct copyright holder once ownership and wording are confirmed.
- [ ] Confirm package descriptions, keywords, homepage, repository, and issue-tracker metadata.

### Compatibility contract

- [ ] Publish an explicit Node.js support range for the runtime and tooling packages.
- [ ] Define the supported browser baseline and validate it in real browsers.
- [ ] Define the supported TypeScript and Vite ranges.
- [ ] Add CI coverage for the supported Node.js range, not only the current Node.js 26 CI environment.
- [ ] Verify peer-dependency ranges against the supported compatibility matrix.

The current CI validates Node.js 26, TypeScript 7, and Vite 8.3.6. The Vite
plugin's Node.js requirement follows the Vite 8 requirement; browser support
has not yet been established by a real-browser matrix.

### Documentation and API contract

- [ ] Verify all public API references against the final published exports.
- [ ] Keep pre-release installation warnings until packages are published.
- [ ] Document the supported compatibility matrix and known limitations.
- [ ] Add the versioned release notes and migration guidance for the first public version.
- [ ] Review each package README and the final package tarball contents.

### Publishing and operations

- [ ] Add a protected release workflow with explicit approval, least-privilege credentials, and provenance strategy.
- [ ] Rehearse publishing to a non-production registry or an equivalent dry-run process.
- [ ] Verify installation and execution from the actual npm registry after publication.
- [ ] Publish the coordinated package versions and verify dependency ranges.
- [ ] Create matching Git tags and GitHub Releases.
- [ ] Verify registry metadata, package contents, provenance, and install instructions.
- [ ] Document the rollback and deprecation procedure.

## Validation boundaries

The current package checks cover the workspace package boundaries and consumer imports. They do not verify registry publication, registry permissions, or npm provenance. It does not verify registry publication, registry permissions, or
npm provenance.

The router and core suites include DOM tests in jsdom. The repository does not
yet have a real-browser hydration and interaction suite across supported
browsers.

Internal benchmarks validate that benchmark suites execute and provide
machine-specific comparisons. They are not cross-framework performance
certification.

A passing CI run is necessary, but it does not replace the ownership, licensing,
compatibility, registry, or publishing decisions above.
