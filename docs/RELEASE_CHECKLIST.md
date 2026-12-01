# Release checklist

This document records the release gates for publishing Vynn packages. It is a
checklist, not a publishing script or a declaration that the packages are ready
to ship.

**Current posture: pre-release.** The repository audit on 2026-12-02 found
placeholder package versions, source-file package entry points, no root
`LICENSE` file, no root changelog, no GitHub Releases, and only a CI workflow.
The package/build/publishing implementation is intentionally tracked separately
from the production-readiness documentation phase.

## Current blockers

- Package manifests for `vynn`, `vynn-router`, `vynn-compiler`, and
  `vite-plugin-vynn` currently declare version `0.0.0`.
- Package entry points currently reference source TypeScript files. The
  distributable build and final package export map still need to be established
  and verified.
- The core, router, and Vite plugin manifests have placeholder descriptions,
  empty keyword lists, and empty author fields. The compiler also has an empty
  author field.
- Package manifests declare the `ISC` license, but the repository has no root
  `LICENSE` file. Confirm the intended license and include the corresponding
  license text before publishing. Do not infer or generate legal terms from the
  manifest value alone.
- There is no root `CHANGELOG.md`, and no GitHub Release has been published.
- The only workflow currently present under `.github/workflows` is CI; a
  controlled package release workflow has not been added.

## Required before publishing

### Package identity and licensing

- [ ] Confirm package names, maintainers, author/contributor attribution, and descriptions.
- [ ] Confirm the intended license, add the matching root license file, and make package metadata consistent.
- [ ] Finalize package keywords and repository, homepage, and issue-tracker metadata.

### Build artifacts and package contents

- [ ] Complete the separately tracked package build/publishing work.
- [ ] Build distributable JavaScript and declaration files for every package.
- [ ] Point each package's `exports`, `types`, and other entry fields at the actual published artifacts.
- [ ] Confirm workspace dependencies are rewritten to valid published dependency ranges.
- [ ] Verify package contents, included files, side-effect metadata, and peer-dependency ranges.

### Compatibility and documentation

- [ ] State the supported Node.js, browser, TypeScript, and Vite versions for each relevant package.
- [ ] Verify installation instructions against the packages that will actually be published.
- [ ] Check public API references and examples against the final package exports.
- [ ] Document breaking changes, migration steps, and any known limitations.
- [ ] Add a versioned changelog entry with the release scope and compatibility notes.

### Validation and publishing

- [ ] Run the repository CI and all required package tests against the release commit.
- [ ] Run package tarball dry-runs and inspect the resulting archives.
- [ ] Install the tarballs into clean projects outside the workspace and verify imports, types, and runtime behavior.
- [ ] Exercise the documented Vite, SSR, router, and server-function workflows from those clean projects.
- [ ] Add a protected release workflow with an explicit approval and credential strategy.
- [ ] Rehearse the package publication and rollback process before the first public release.
- [ ] Publish the agreed package versions, create matching Git tags and GitHub Releases, and verify the registry metadata and tarballs.
- [ ] Update the documentation site's installation guidance and release notes for the published versions.

## Scope boundary

This checklist does not implement the package build, export-map, versioning, or
publishing pipeline. Those changes belong to the separate package/build
workstream. A green production-readiness CI run does not by itself make a
package safe to publish.
