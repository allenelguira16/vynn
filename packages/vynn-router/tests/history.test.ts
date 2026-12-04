import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createBrowserHistory, createMemoryHistory } from "../src/history";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  document.body.replaceChildren();
});

describe("memory history", () => {
  it("starts with the default entry and exposes a defensive entries copy", () => {
    const history = createMemoryHistory();

    expect(history.location).toBe("/");
    expect(history.entries).toEqual(["/"]);

    const entries = history.entries as string[];
    entries.push("/mutated");

    expect(history.entries).toEqual(["/"]);
  });

  it("resolves relative entries and clamps the initial index", () => {
    const history = createMemoryHistory({
      initialEntries: ["/users", "42?tab=profile"],
      initialIndex: 20,
    });

    expect(history.entries).toEqual(["/users", "/42?tab=profile"]);
    expect(history.location).toBe("/42?tab=profile");
    expect(history.index).toBe(1);
  });

  it("pushes a new entry and drops entries after the current index", () => {
    const history = createMemoryHistory({
      initialEntries: ["/first", "/second", "/third"],
      initialIndex: 0,
    });

    history.push("/replacement");

    expect(history.entries).toEqual(["/first", "/replacement"]);
    expect(history.location).toBe("/replacement");
    expect(history.index).toBe(1);
  });

  it("replaces the current entry without changing the history length", () => {
    const history = createMemoryHistory({ initialEntries: ["/first", "/second"] });

    history.replace("../settings?mode=edit");

    expect(history.entries).toEqual(["/first", "/settings?mode=edit"]);
    expect(history.index).toBe(1);
  });

  it("notifies listeners for changes and supports back, forward, and go", () => {
    const history = createMemoryHistory({ initialEntries: ["/one", "/two"] });
    const listener = vi.fn();
    const unsubscribe = history.listen(listener);

    history.back();
    expect(listener).toHaveBeenLastCalledWith("/one");

    history.forward();
    expect(listener).toHaveBeenLastCalledWith("/two");

    history.go(-1);
    expect(history.location).toBe("/one");

    unsubscribe();
    history.forward();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("ignores invalid, clamped, and same-location history operations", () => {
    const history = createMemoryHistory();
    const listener = vi.fn();
    history.listen(listener);

    history.go(Number.NaN);
    history.go(1);
    history.push("/");
    history.replace("/");

    expect(listener).not.toHaveBeenCalled();
    expect(history.location).toBe("/");
  });
});

describe("browser history", () => {
  it("applies a same-origin initial URL and reports its location", () => {
    const history = createBrowserHistory("/users/42?tab=activity#top");

    expect(history.location).toBe("/users/42?tab=activity#top");
    expect(window.location.pathname).toBe("/users/42");
    expect(window.location.search).toBe("?tab=activity");
    expect(window.location.hash).toBe("#top");

    history.dispose?.();
  });

  it("preserves application history state and restores the browser setting on disposal", () => {
    const appState = { selectedTab: "activity", nested: { page: 2 } };
    window.history.replaceState(appState, "", "/");
    const previousRestoration = window.history.scrollRestoration ?? "auto";

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    expect(window.history.scrollRestoration).toBe("manual");
    expect(window.history.state).toMatchObject(appState);
    expect(window.history.state.__vynn_router_scroll_v1__).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number),
    });
    expect(window.history.state.__vynn_router_scroll_v1__).not.toHaveProperty("containers");

    history.replace("/settings");
    expect(window.history.state).toMatchObject(appState);

    unsubscribe();
    expect(window.history.scrollRestoration).toBe(previousRestoration);
    history.dispose?.();
  });

  it("pushes, replaces, and notifies listeners", () => {
    const history = createBrowserHistory();
    const listener = vi.fn();
    const unsubscribe = history.listen(listener);

    history.push("/users?sort=name");
    expect(window.location.pathname).toBe("/users");
    expect(listener).toHaveBeenLastCalledWith("/users?sort=name");

    history.replace("/settings");
    expect(window.location.pathname).toBe("/settings");
    expect(listener).toHaveBeenLastCalledWith("/settings");

    unsubscribe();
    history.push("/after-unsubscribe");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("responds to popstate and removes the browser listener after disposal", () => {
    const history = createBrowserHistory();
    const listener = vi.fn();
    history.listen(listener);

    window.history.pushState(null, "", "/back");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(listener).toHaveBeenCalledWith("/back");

    history.dispose?.();
    window.history.pushState(null, "", "/after-dispose");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("notifies listeners when the browser changes only the hash", () => {
    const history = createBrowserHistory();
    const listener = vi.fn();
    history.listen(listener);
    window.history.pushState(null, "", "/profile#bio");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith("/profile#bio");
    history.dispose?.();
    window.history.pushState(null, "", "/profile#next");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(listener).toHaveBeenCalledOnce();
  });

  it("scrolls to a decoded hash after the route reports that it rendered", async () => {
    const element = document.createElement("div");
    element.id = "account details";
    element.scrollIntoView = vi.fn();
    document.body.append(element);

    const history = createBrowserHistory();
    history.push("/profile#account%20details");

    expect(element.scrollIntoView).not.toHaveBeenCalled();

    history.onNavigationCommit?.("/", history.location, true);
    expect(element.scrollIntoView).not.toHaveBeenCalled();

    history.onRouteRendered?.();
    await vi.waitFor(() => expect(element.scrollIntoView).toHaveBeenCalledOnce());

    history.dispose?.();
  });

  it("restores the saved scroll position when popstate returns to an entry", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 345,
    });

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    history.push("/first");
    history.onNavigationCommit?.("/", "/first", false);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    window.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(345),
    );
    const firstEntryState = window.history.state;

    history.push("/second");
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 80,
    });
    window.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(80),
    );

    window.history.replaceState(firstEntryState, "", "/first");
    window.dispatchEvent(new PopStateEvent("popstate"));
    history.onNavigationCommit?.("/second", "/first", false);

    await vi.waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 345));

    unsubscribe();
    history.dispose?.();
    scrollTo.mockRestore();

    if (originalScrollY) {
      Object.defineProperty(window, "scrollY", originalScrollY);
    } else {
      Reflect.deleteProperty(window, "scrollY");
    }
  });

  it("restores the window scroll position after a browser reload", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");

    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 420,
    });

    const firstHistory = createBrowserHistory();
    const unsubscribeFirst = firstHistory.listen(() => {});

    window.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(420),
    );

    unsubscribeFirst();
    firstHistory.dispose?.();

    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 0,
    });

    const reloadedHistory = createBrowserHistory();
    const unsubscribeReloaded = reloadedHistory.listen(() => {});

    // The router calls this after its initial route has rendered.
    reloadedHistory.onRouteRendered?.();

    await vi.waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 420));

    unsubscribeReloaded();
    reloadedHistory.dispose?.();
    scrollTo.mockRestore();

    if (originalScrollY) {
      Object.defineProperty(window, "scrollY", originalScrollY);
    } else {
      Reflect.deleteProperty(window, "scrollY");
    }
  });

  it("leaves native browser scroll restoration untouched when disabled", async () => {
    const previousRestoration = window.history.scrollRestoration;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const history = createBrowserHistory(undefined, { scrollRestoration: false });
    const unsubscribe = history.listen(() => {});

    expect(window.history.scrollRestoration).toBe(previousRestoration);
    expect(window.history.state).toBeNull();

    history.push("/next");
    history.onNavigationCommit?.("/", "/next", true);
    history.onRouteRendered?.();

    history.replace("/replaced");
    expect(window.location.pathname).toBe("/replaced");
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    expect(scrollTo).not.toHaveBeenCalled();
    expect(window.history.state).toBeNull();

    unsubscribe();
    history.dispose?.();
    scrollTo.mockRestore();
  });

  it("does not notify or create entries for the current URL", () => {
    const history = createBrowserHistory();
    const listener = vi.fn();
    history.listen(listener);

    history.push(window.location.pathname + window.location.search + window.location.hash);
    history.replace(window.location.pathname + window.location.search + window.location.hash);

    expect(listener).not.toHaveBeenCalled();
    history.dispose?.();
  });
});


describe("browser history restoration fallbacks", () => {
  it("preserves malformed reserved history state under the user-state key", () => {
    const invalidState = {
      custom: "preserved",
      __vynn_router_scroll_v1__: {
        key: 42,
        x: "not-a-number",
        y: Number.NaN,
      },
    };
    window.history.replaceState(invalidState, "", "/legacy");

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    expect(window.history.state.__vynn_router_user_state_v1__).toEqual(invalidState);
    expect(window.history.state.__vynn_router_scroll_v1__).toMatchObject({
      key: expect.any(String),
      x: 0,
      y: 0,
    });

    unsubscribe();
    history.dispose?.();
  });

  it("uses the timeout fallback when requestAnimationFrame is unavailable", async () => {
    const originalFrame = Object.getOwnPropertyDescriptor(window, "requestAnimationFrame");
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const clearTimeout = vi.spyOn(window, "clearTimeout");
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      value: undefined,
    });

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    try {
      history.push("/next");
      history.onNavigationCommit?.("/", "/next", true);
      history.onRouteRendered?.();

      await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));

      window.dispatchEvent(new Event("scroll"));
      unsubscribe();
      expect(clearTimeout).toHaveBeenCalled();
    } finally {
      unsubscribe();
      history.dispose?.();
      scrollTo.mockRestore();
      clearTimeout.mockRestore();
      if (originalFrame) {
        Object.defineProperty(window, "requestAnimationFrame", originalFrame);
      } else {
        Reflect.deleteProperty(window, "requestAnimationFrame");
      }
    }
  });
});
