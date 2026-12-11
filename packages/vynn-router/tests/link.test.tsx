import { afterEach, describe, expect, it } from "vitest";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { isActiveRoute, Link } from "../src/link";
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

describe("isActiveRoute", () => {
  it("matches the route pathname while ignoring query strings and hashes", () => {
    const location = { pathname: "/users", search: "?tab=profile", hash: "" };

    expect(isActiveRoute("/users?tab=settings", location)).toBe(true);
    expect(isActiveRoute("/users#details", location)).toBe(true);
    expect(isActiveRoute("?tab=activity", location)).toBe(true);
    expect(isActiveRoute("/teams", location)).toBe(false);
  });

  it("supports opt-in partial matches without treating the root as every route", () => {
    const nestedLocation = { pathname: "/users/42/settings", search: "", hash: "" };

    expect(isActiveRoute("/users", nestedLocation)).toBe(false);
    expect(isActiveRoute("/users", nestedLocation, false)).toBe(true);
    expect(isActiveRoute("/user", nestedLocation, false)).toBe(false);
    expect(isActiveRoute("/", nestedLocation, false)).toBe(false);
    expect(isActiveRoute("/", { pathname: "/", search: "", hash: "" }, false)).toBe(true);
  });

  it("resolves relative targets and rejects external or malformed URLs", () => {
    const location = { pathname: "/users/42", search: "?tab=posts", hash: "" };

    expect(isActiveRoute("../settings", location)).toBe(false);
    expect(isActiveRoute("/users/:id", location)).toBe(true);
    expect(isActiveRoute("https://example.com/users", location)).toBe(false);
    expect(isActiveRoute("//example.com/users", location)).toBe(false);
    expect(isActiveRoute("http://[invalid", location)).toBe(false);
  });
});

describe("Link", () => {
  it("renders anchor attributes and applies the active class", () => {
    const routes: Route[] = [
      {
        path: "/users",
        component: () => (
          <Link href="/users?tab=settings" class="nav-link" activeClass="selected">
            Users
          </Link>
        ),
      },
    ];
    const router = createTestRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/users?tab=profile"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    const link = host.querySelector("a");

    expect(link?.textContent).toBe("Users");
    expect(link?.getAttribute("href")).toBe("/users?tab=settings");
    expect(link?.className).toBe("nav-link selected");
    expect(link?.getAttribute("aria-current")).toBe("page");

    router.dispose();
  });

  it("updates exact and partial active states as a nested route changes", () => {
    const routes: Route[] = [
      {
        path: "/users",
        component: (props) => (
          <nav>
            <Link href="/users" class="exact-link" activeClass="selected">
              Users
            </Link>
            <Link href="/users" exact={false} class="section-link" activeClass="selected">
              User section
            </Link>
            {props.children}
          </nav>
        ),
        children: [{ path: ":id", component: () => <p>User detail</p> }],
      },
    ];
    const router = createTestRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/users"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    const exactLink = host.querySelector(".exact-link")!;
    const sectionLink = host.querySelector(".section-link")!;

    expect(exactLink.className).toBe("exact-link selected");
    expect(exactLink.getAttribute("aria-current")).toBe("page");
    expect(sectionLink.className).toBe("section-link selected");
    expect(sectionLink.getAttribute("aria-current")).toBe("page");

    router.navigate("/users/42");

    expect(host.textContent).toContain("User detail");
    expect(exactLink.className).toBe("exact-link");
    expect(exactLink.hasAttribute("aria-current")).toBe(false);
    expect(sectionLink.className).toBe("section-link selected");
    expect(sectionLink.getAttribute("aria-current")).toBe("location");

    router.dispose();
  });

  it("resolves relative links against the concrete active route path", () => {
    const history = createMemoryHistory({
      initialEntries: ["/users/profile"],
    });
    const router = createTestRouter({
      routes: [{
        path: "/users/:id",
        component: () => <Link href="settings">Settings</Link>,
      }],
      history,
    });
    const host = document.createElement("div");
    document.body.append(host);

    // The memory router is deliberately independent of the browser URL.
    window.history.replaceState(null, "", "/browser/location");

    unmount = renderToDOM(() => <Router router={router} />, host);
    const link = host.querySelector("a")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });

    expect(link.getAttribute("href")).toBe("/users/profile/settings");
    link.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(router.state.location).toEqual({
      pathname: "/users/profile/settings",
      search: "",
      hash: "",
    });
    expect(history.location).toBe("/users/profile/settings");

    router.dispose();
  });

  it("resolves links from nested route contexts and keeps root paths absolute", () => {
    const router = createTestRouter({
      routes: [{
        path: "/users",
        component: (props) => (
          <>
            <Link href="settings" class="parent-link">Parent settings</Link>
            {props.children}
          </>
        ),
        children: [
          {
            path: "settings",
            component: () => <p>Parent settings page</p>,
          },
          {
            path: ":id",
            component: (props) => (
              <>
                <Link href="settings" class="child-link">Profile settings</Link>
                <Link href="/settings" class="root-link">App settings</Link>
                {props.children}
              </>
            ),
            children: [{
              path: "settings",
              component: () => <p>Profile settings page</p>,
            }],
          },
        ],
      }],
      history: createMemoryHistory({ initialEntries: ["/users/42"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    const parentLink = host.querySelector<HTMLAnchorElement>(".parent-link")!;
    const childLink = host.querySelector<HTMLAnchorElement>(".child-link")!;
    const rootLink = host.querySelector<HTMLAnchorElement>(".root-link")!;

    expect(parentLink.getAttribute("href")).toBe("/users/settings");
    expect(childLink.getAttribute("href")).toBe("/users/42/settings");
    expect(rootLink.getAttribute("href")).toBe("/settings");

    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    childLink.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(router.state.location.pathname).toBe("/users/42/settings");
    expect(host.textContent).toContain("Profile settings page");

    router.dispose();
  });

  it("leaves malformed hrefs to native browser behavior", () => {
    const router = createTestRouter({
      routes: [{ path: "/", component: () => <Link href="http://[invalid">Invalid</Link> }],
      history: createMemoryHistory(),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    const link = host.querySelector("a")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });

    expect(() => link.dispatchEvent(event)).not.toThrow();
    expect(event.defaultPrevented).toBe(false);
    expect(router.state.location.pathname).toBe("/");

    router.dispose();
  });

  it("intercepts an ordinary same-origin primary click", () => {
    const routes: Route[] = [
      {
        path: "/",
        component: () => <Link href="/users?sort=name">Users</Link>,
      },
      { path: "/users", component: () => <p>Users page</p> },
    ];
    const router = createTestRouter({ routes, history: createMemoryHistory() });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    const link = host.querySelector("a")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });

    link.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(host.textContent).toBe("Users page");
    expect(router.state.location).toEqual({ pathname: "/users", search: "?sort=name", hash: "" });

    router.dispose();
  });

  it.each([
    ["middle click", { button: 1 }],
    ["control click", { button: 0, ctrlKey: true }],
    ["meta click", { button: 0, metaKey: true }],
    ["shift click", { button: 0, shiftKey: true }],
    ["alt click", { button: 0, altKey: true }],
  ])("preserves native behavior for %s", (_label, init) => {
    const routes: Route[] = [
      { path: "/", component: () => <Link href="/users">Users</Link> },
    ];
    const router = createTestRouter({ routes, history: createMemoryHistory() });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    host.querySelector("a")!.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(router.state.location.pathname).toBe("/");
    router.dispose();
  });

  it("preserves native behavior for downloads, other targets, and prevented events", () => {
    const routes: Route[] = [
      {
        path: "/",
        component: () => (
          <>
            <Link href="/download" download>
              Download
            </Link>
            <Link href="/new-tab" target="_blank">
              New tab
            </Link>
            <Link href="/prevented">Prevented</Link>
          </>
        ),
      },
    ];
    const router = createTestRouter({ routes, history: createMemoryHistory() });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    const links = Array.from(host.querySelectorAll("a"));
    const events = links.map(() => new MouseEvent("click", { bubbles: true, cancelable: true }));
    events[2]?.preventDefault();

    links.forEach((link, index) => link.dispatchEvent(events[index]!));

    expect(events[0]?.defaultPrevented).toBe(false);
    expect(events[1]?.defaultPrevented).toBe(false);
    expect(events[2]?.defaultPrevented).toBe(true);
    expect(router.state.location.pathname).toBe("/");
    router.dispose();
  });
});
