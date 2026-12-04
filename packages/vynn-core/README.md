# Vynn

The core runtime package for Vynn applications.

Vynn is a TypeScript UI framework built around JSX, fine-grained reactivity,
and direct DOM operations. This package exposes the reactive primitives,
components, context and lifecycle APIs, browser renderer, server renderer, and
JSX runtime.

## Installation

Vynn is currently in pre-release development. The package uses the placeholder
version `0.0.0`; the first public release has not been published yet. Do not
treat registry installation instructions as available until a versioned release
is announced.

For standard Vite applications, the recommended integration is
[`vite-plugin-vynn`](../vite-plugin/README.md). The plugin includes the Vynn
compiler and application integration.

## Entry points

- `vynn`: reactive primitives, components, context, lifecycle APIs, and types.
- `vynn/client`: browser rendering and hydration helpers.
- `vynn/server`: server rendering and server-side request helpers.
- `vynn/server/node`: Node HTTP server adapters.
- `vynn/jsx-runtime`: JSX runtime entry.
- `vynn/render`: low-level helpers used by compiler-generated output.

Use the Vite plugin's standard application integration unless you are building
a custom integration or working directly with the lower-level runtime APIs.
