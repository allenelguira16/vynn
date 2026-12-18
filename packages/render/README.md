# @vynn/render

Shared rendering runtime for Vynn.

This package owns compiler-emitted render helpers, template creation,
DOM/SSR node resolution, hydration coordination, namespaces, and managed
render ranges. It depends on `@vynn/reactivity`, not on the framework package
or the client/server platform packages.

The client package installs browser hydration services; the framework host
installs error-boundary lookup through the optional runtime integration.
