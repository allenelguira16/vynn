# Production preview fixture

This is a minimal application owned by the Vite-plugin integration tests.

`tests/production-preview-smoke.mjs` builds this application with the real Vynn
Vite plugin, starts Vite's production preview server, and verifies the SSR
document, generated browser assets, and server-function endpoint.

Keep this fixture deterministic and self-contained. It must not depend on the
demo sandbox, external APIs, or development-only server behavior.
