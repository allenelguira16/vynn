import { afterEach, describe, expect, it } from "vitest";
import { onDestroy } from "vynn";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";
import type { Route } from "../src/types";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

describe("route outlet reconciliation", () => {
  it("keeps a parent layout mounted while switching between child routes", () => {
    let layoutRenders = 0;
    const layout: Route["component"] = (props) => {
      layoutRenders++;
      return <main><h1>Account</h1>{props.children}</main>;
    };
    const routes: Route[] = [
      {
        path: "/",
        component: (props) => <>{props.children}</>,
        children: [
          {
            path: "account",
            component: layout,
            children: [
              { path: "profile", component: () => <p>Profile</p> },
              { path: "settings", component: () => <p>Settings</p> },
            ],
          },
        ],
      },
    ];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/account/profile"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    const initialLayout = host.querySelector("main");

    expect(host.textContent).toContain("Profile");
    expect(layoutRenders).toBe(1);

    router.navigate("/account/settings");

    expect(host.querySelector("main")).toBe(initialLayout);
    expect(host.textContent).toContain("Settings");
    expect(host.textContent).not.toContain("Profile");
    expect(layoutRenders).toBe(1);

    router.dispose();
  });

  it("renders the configured not-found component when no route matches", () => {
    const routes: Route[] = [{ path: "/", component: () => <p>Home</p> }];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/missing"] }),
      notFound: () => <p>Not found</p>,
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.textContent).toBe("Not found");
    router.dispose();
  });

  it("disposes the outgoing route owner before replacing its DOM", () => {
    let disposed = 0;
    const routes: Route[] = [
      {
        path: "/first",
        component: () => {
          onDestroy(() => disposed++);
          return <p>First</p>;
        },
      },
      { path: "/second", component: () => <p>Second</p> },
    ];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/first"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    router.navigate("/second");

    expect(disposed).toBe(1);
    expect(host.textContent).toBe("Second");
    router.dispose();
  });
});
