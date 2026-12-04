import { afterEach, describe, expect, it, vi } from "vitest";

import { createBrowserHistory } from "../src/history";

afterEach(() => {
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

describe("browser history hash scrolling edge cases", () => {
  it("waits for a hash target inserted after the route has rendered", async () => {
    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    history.push("/profile#late-target");
    history.onNavigationCommit?.("/", history.location, true);
    history.onRouteRendered?.();

    // Allow the first lookup to fail and the mutation observer to attach.
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    const target = document.createElement("div");
    target.id = "late-target";
    target.scrollIntoView = () => {
      target.setAttribute("data-scrolled", "true");
    };
    document.body.append(target);

    await expect.poll(() => target.getAttribute("data-scrolled")).toBe("true");

    unsubscribe();
    history.dispose?.();
  });

  it("falls back to a named element when a hash contains malformed escapes", async () => {
    const target = document.createElement("a");
    target.setAttribute("name", "%ZZ");
    target.scrollIntoView = () => {
      target.setAttribute("data-scrolled", "true");
    };
    document.body.append(target);

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    history.push("/profile#%ZZ");
    history.onNavigationCommit?.("/", history.location, true);
    history.onRouteRendered?.();

    await expect.poll(() => target.getAttribute("data-scrolled")).toBe("true");

    unsubscribe();
    history.dispose?.();
  });
});


it("cancels a pending hash scroll when the URL loses its fragment", async () => {
  const target = document.createElement("div");
  target.id = "cancelled-target";
  target.scrollIntoView = () => {
    target.setAttribute("data-scrolled", "true");
  };
  document.body.append(target);

  const history = createBrowserHistory();
  const unsubscribe = history.listen(() => {});

  history.push("/profile#cancelled-target");
  history.onNavigationCommit?.("/", history.location, true);

  window.history.pushState(window.history.state, "", "/profile");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  history.onRouteRendered?.();

  await new Promise<void>((resolve) => setTimeout(resolve, 20));

  expect(target.getAttribute("data-scrolled")).toBeNull();

  unsubscribe();
  history.dispose?.();
});

it("persists the current scroll position when the page is hidden", () => {
  const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");

  Object.defineProperty(window, "scrollY", {
    configurable: true,
    value: 85,
  });

  const history = createBrowserHistory();
  const unsubscribe = history.listen(() => {});

  Object.defineProperty(window, "scrollY", {
    configurable: true,
    value: 345,
  });
  window.dispatchEvent(new PageTransitionEvent("pagehide"));

  expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(345);

  unsubscribe();
  history.dispose?.();

  if (originalScrollY) {
    Object.defineProperty(window, "scrollY", originalScrollY);
  } else {
    Reflect.deleteProperty(window, "scrollY");
  }
});


it("does not scroll to a hash target after a newer navigation supersedes it", async () => {
  const history = createBrowserHistory();
  const unsubscribe = history.listen(() => {});
  const target = document.createElement("div");
  target.id = "stale-hash-target";
  target.scrollIntoView = vi.fn();

  history.push("/profile#stale-hash-target");
  history.onNavigationCommit?.("/", history.location, true);
  history.onRouteRendered?.();

  // Let the initial lookup fail and its mutation observer start watching.
  await new Promise<void>((resolve) => setTimeout(resolve, 20));

  history.push("/other");
  history.onNavigationCommit?.("/profile#stale-hash-target", history.location, true);
  history.onRouteRendered?.();

  document.body.append(target);
  await new Promise<void>((resolve) => setTimeout(resolve, 20));

  expect(target.scrollIntoView).not.toHaveBeenCalled();

  unsubscribe();
  history.dispose?.();
});

it("carries a pending hash scroll across a query-only navigation", async () => {
  const target = document.createElement("div");
  target.id = "query-hash-target";
  target.scrollIntoView = vi.fn(() => target.setAttribute("data-scrolled", "true"));
  document.body.append(target);

  const history = createBrowserHistory();
  const unsubscribe = history.listen(() => {});

  history.push("/profile#query-hash-target");
  history.onNavigationCommit?.("/", history.location, true);

  history.push("/profile?tab=activity#query-hash-target");
  history.onNavigationCommit?.("/profile#query-hash-target", history.location, true);
  history.onRouteRendered?.();

  await expect.poll(() => target.getAttribute("data-scrolled")).toBe("true");

  unsubscribe();
  history.dispose?.();
});

  
it("ignores duplicate hashchange events for the current location", () => {
  const history = createBrowserHistory();
  const listener = vi.fn();
  const unsubscribe = history.listen(listener);

  window.dispatchEvent(new HashChangeEvent("hashchange"));

  expect(listener).not.toHaveBeenCalled();

  unsubscribe();
  history.dispose?.();
});

it("notifies hash changes when native scroll restoration is disabled", () => {
  const history = createBrowserHistory(undefined, { scrollRestoration: false });
  const listener = vi.fn();
  const unsubscribe = history.listen(listener);

  window.history.pushState(null, "", "/profile#bio");
  window.dispatchEvent(new HashChangeEvent("hashchange"));

  expect(listener).toHaveBeenCalledOnce();
  expect(listener).toHaveBeenCalledWith("/profile#bio");

  unsubscribe();
  history.dispose?.();
});
