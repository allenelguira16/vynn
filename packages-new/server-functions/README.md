# @vynn-new/server-functions

The isolated server-function stack for VRE2. This package intentionally has no dependency on
`@vynn/server-function`, `@vynn/compiler`, or `@vynn/vite`.

It owns four surfaces:

- `./client`: browser-side RPC references and invocation helpers.
- `./server`: implementation registration and a Fetch-compatible RPC handler.
- `./serialization`: the tagged value protocol shared by browser and server.
- `./compiler`: function-level `"use server"` transformation and capture analysis.

The implementation is initially ported from the existing Vynn server-function design so the
experimental stack can evolve independently. The original `@vynn/server-function` package
remains unchanged.

`@vynn-next/vite-plugin` currently integrates the new transform and development RPC endpoint.
The production server-function manifest, bundling, and deployment-adapter pipeline remain
separate integration work.
