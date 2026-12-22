import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserHistory, createMemoryHistory } from "../src/history.js";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  document.body.replaceChildren();
});

describe("VRE2 memory history", () => {
  it("resolves relative locations, push, replace, back and forward", () => {
    const history = createMemoryHistory({
      initialEntries: ["/users", "42?tab=activity"],
      initialIndex: 0
    });
    expect(history.location).toBe("/users");

    history.push("42?tab=activity");
    expect(history.location).toBe("/42?tab=activity");
    history.replace("/users/42?tab=profile");
    expect(history.location).toBe("/users/42?tab=profile");
    history.back();
    expect(history.location).toBe("/users");
    history.forward();
    expect(history.location).toBe("/users/42?tab=profile");
  });

  it("truncates forward entries after a new push", () => {
    const history = createMemoryHistory({
      initialEntries: ["/", "/one", "/two"],
      initialIndex: 1
    });
    history.push("/new");
    expect(history.entries).toEqual(["/", "/one", "/new"]);
    expect(history.index).toBe(2);
  });

  it("notifies subscribers and cleans them up on dispose", () => {
    const history = createMemoryHistory();
    const values: string[] = [];
    const unsubscribe = history.listen(value => values.push(value));
    history.push("/next");
    unsubscribe();
    history.push("/last");
    expect(values).toEqual(["/next"]);
    history.dispose?.();
  });
});

describe("VRE2 browser history", () => {
  it("applies a same-origin initial URL and reports its location", () => {
    const history = createBrowserHistory("/users/42?tab=activity#top");

    expect(history.location).toBe("/users/42?tab=activity#top");
    expect(window.location.pathname).toBe("/users/42");
    expect(window.location.search).toBe("?tab=activity");
    expect(window.location.hash).toBe("#top");

    history.dispose?.();
  });

  it("preserves application history state and restores the browser setting", () => {
    const appState = { selectedTab: "activity", nested: { page: 2 } };
    window.history.replaceState(appState, "", "/");
    const previousRestoration = window.history.scrollRestoration ?? "auto";

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});

    expect(window.history.scrollRestoration).toBe("manual");
    expect(window.history.state).toMatchObject(appState);
    expect(window.history.state.__vynn_router_scroll_v1__).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number)
    });

    history.replace("/settings");
    expect(window.history.state).toMatchObject(appState);

    unsubscribe();
    expect(window.history.scrollRestoration).toBe(previousRestoration);
    history.dispose?.();
  });

  it("pushes, replaces and notifies listeners", () => {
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
    history.dispose?.();
  });

  it("notifies on browser back/forward and removes event listeners on disposal", () => {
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

  it("waits for the destination route before scrolling to a decoded hash", async () => {
    const element = document.createElement("div");
    element.id = "account details";
    element.scrollIntoView = vi.fn();
    document.body.append(element);

    const history = createBrowserHistory();
    history.listen(() => {});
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
    Object.defineProperty(window, "scrollY", { configurable: true, value: 345 });

    const history = createBrowserHistory();
    const unsubscribe = history.listen(() => {});
    history.push("/first");
    history.onNavigationCommit?.("/", "/first", false);
    await new Promise<void>(resolve => setTimeout(resolve, 20));

    window.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(345)
    );
    const firstEntryState = window.history.state;

    history.push("/second");
    Object.defineProperty(window, "scrollY", { configurable: true, value: 80 });
    window.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(80)
    );

    window.history.replaceState(firstEntryState, "", "/first");
    window.dispatchEvent(new PopStateEvent("popstate"));
    history.onNavigationCommit?.("/second", "/first", false);

    await vi.waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 345));

    unsubscribe();
    history.dispose?.();
    scrollTo.mockRestore();
    if (originalScrollY) Object.defineProperty(window, "scrollY", originalScrollY);
    else Reflect.deleteProperty(window, "scrollY");
  });

  it("restores the saved window position after a reload", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", { configurable: true, value: 420 });

    const firstHistory = createBrowserHistory();
    const unsubscribeFirst = firstHistory.listen(() => {});
    window.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(window.history.state.__vynn_router_scroll_v1__.y).toBe(420)
    );
    unsubscribeFirst();
    firstHistory.dispose?.();

    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    const reloadedHistory = createBrowserHistory();
    const unsubscribeReloaded = reloadedHistory.listen(() => {});
    reloadedHistory.onRouteRendered?.();

    await vi.waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 420));

    unsubscribeReloaded();
    reloadedHistory.dispose?.();
    scrollTo.mockRestore();
    if (originalScrollY) Object.defineProperty(window, "scrollY", originalScrollY);
    else Reflect.deleteProperty(window, "scrollY");
  });

  it("leaves native scroll restoration untouched when disabled", async () => {
    const previousRestoration = window.history.scrollRestoration;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const history = createBrowserHistory(undefined, { scrollRestoration: false });
    const unsubscribe = history.listen(() => {});

    expect(window.history.scrollRestoration).toBe(previousRestoration);
    expect(window.history.state).toBeNull();

    history.push("/next");
    history.onNavigationCommit?.("/", "/next", false);
    history.onRouteRendered?.();
    await new Promise<void>(resolve => setTimeout(resolve, 20));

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
