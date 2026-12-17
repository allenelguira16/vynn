import { afterEach, describe, expect, it } from "vitest";
import { renderToDom } from "@vynn/client";

import { useRoutePath, useRouterLocation } from "../src/context";
import { Router } from "../src/router";
import type { Route } from "../src/types";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

describe("router context", () => {
  it("provides the active router location to route descendants", () => {
    const routes: Route[] = [
      {
        path: "/users/:id",
        component: () => {
          const location = useRouterLocation();
          return <p>{location.pathname + location.search + location.hash}</p>;
        },
      },
    ];
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDom(() => <Router url="/users/42?tab=posts#profile" routes={routes} />, host);

    expect(host.textContent).toBe("/users/42?tab=posts#profile");
  });

  it("provides the matched full path to the active route component", () => {
    const routes: Route[] = [
      {
        path: "/users",
        component: (props) => <>{props.children}</>,
        children: [
          {
            path: ":id",
            component: () => <p>{useRoutePath()}</p>,
          },
        ],
      },
    ];
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDom(() => <Router url="/users/42" routes={routes} />, host);

    expect(host.textContent).toBe("/users/:id");
  });

  it("throws when router context is read outside a router", () => {
    expect(() => useRouterLocation()).toThrow();
    expect(() => useRoutePath()).toThrow();
  });
});
