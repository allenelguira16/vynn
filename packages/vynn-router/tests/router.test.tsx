import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";
import type { Route, RouterInstance, RouterOptions } from "../src/types";

let unmount: (() => void) | undefined;
const activeRouters = new Set<{ dispose(): void }>();

function createTestRouter<TContext = undefined>(
  options: RouterOptions<TContext>,
): RouterInstance<TContext> {
  const router = createRouter(options);
  activeRouters.add(router);
  return router;
}

afterEach(() => {
  const cleanup = unmount;
  unmount = undefined;

  try {
    cleanup?.();
  } finally {
    try {
      for (const router of activeRouters) {
        router.dispose();
      }
    } finally {
      activeRouters.clear();
      document.body.replaceChildren();
      window.history.replaceState(null, "", "/");
    }
  }
});

describe("Router component", () => {
  it("renders the route selected by the initial URL", () => {
    const routes: Route[] = [
      { path: "/", component: () => <p>Home</p> },
      { path: "/about", component: () => <p>About</p> },
    ];
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router url="/about" routes={routes} />, host);

    expect(host.textContent).toBe("About");
  });

  it("does not dispose a router instance supplied by the caller on unmount", () => {
    const router = createTestRouter({
      routes: [{ path: "/", component: () => <p>Home</p> }],
      history: createMemoryHistory(),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    unmount();
    unmount = undefined;

    router.navigate("/still-alive");
    expect(router.state.location.pathname).toBe("/still-alive");
    router.dispose();
  });

  it("disposes the internally created router when the component unmounts", () => {
    const stopListening = vi.fn();
    const history = {
      location: "/",
      push: vi.fn(),
      replace: vi.fn(),
      listen: vi.fn(() => stopListening),
    };
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(
      () => <Router routes={[{ path: "/", component: () => <p>Home</p> }]} history={history} />,
      host,
    );

    expect(history.listen).toHaveBeenCalledOnce();
    unmount();
    unmount = undefined;

    expect(stopListening).toHaveBeenCalledOnce();
  });
});
