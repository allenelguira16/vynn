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

  it("scrolls to an element addressed by a decoded hash", () => {
    const element = document.createElement("div");
    element.id = "account details";
    element.scrollIntoView = vi.fn();
    document.body.append(element);

    const history = createBrowserHistory();
    history.push("/profile#account%20details");

    expect(element.scrollIntoView).toHaveBeenCalledOnce();
    history.dispose?.();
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
