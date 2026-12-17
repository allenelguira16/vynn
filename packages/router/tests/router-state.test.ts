import { describe, expect, it, vi } from "vitest";

import { getRouterMatchState, publishRouterMatchState, setRouterMatchState, subscribeRouterMatchState } from "../src/router-state";
import type { MatchedRoute } from "../src/matcher";

const branch = (fullPath: string) => [{ fullPath }] as MatchedRoute[];

describe("router match state", () => {
  it("stores and returns a router's initial committed branch", () => {
    const router = {};
    const initial = branch("/users/:id");

    setRouterMatchState(router, { value: initial });

    expect(getRouterMatchState(router).value).toBe(initial);
  });

  it("throws when reading state for an unknown router", () => {
    expect(() => getRouterMatchState({})).toThrow("Router state is not initialized");
  });

  it("notifies a snapshot of listeners after replacing the branch", () => {
    const router = {};
    const initial = branch("/");
    const next = branch("/about");
    const listener = vi.fn();

    setRouterMatchState(router, { value: initial });
    subscribeRouterMatchState(router, listener);
    publishRouterMatchState(router, next);

    expect(getRouterMatchState(router).value).toBe(next);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(next);
  });

  it("returns an unsubscribe callback and does not notify removed listeners", () => {
    const router = {};
    const listener = vi.fn();

    setRouterMatchState(router, { value: [] });
    const unsubscribe = subscribeRouterMatchState(router, listener);
    unsubscribe();
    publishRouterMatchState(router, branch("/next"));

    expect(listener).not.toHaveBeenCalled();
  });

  it("throws when subscribing or publishing before initialization", () => {
    expect(() => subscribeRouterMatchState({}, vi.fn())).toThrow(
      "Router state is not initialized",
    );
    expect(() => publishRouterMatchState({}, [])).toThrow(
      "Router state is not initialized",
    );
  });
});
