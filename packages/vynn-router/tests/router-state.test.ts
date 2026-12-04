import { describe, expect, it, vi } from "vitest";

import {
  finishRouterNavigation,
  getRouterMatchState,
  publishRouterMatchState,
  setRouterMatchState,
  setRouterNavigationState,
  subscribeRouterMatchState,
} from "../src/router-state";
import type { RouterNavigationState } from "../src/types";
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


describe("router navigation state", () => {
  it("throws when navigation state is attached before match state initialization", () => {
    expect(() =>
      setRouterNavigationState({}, { status: "idle", location: null }),
    ).toThrow("Router state is not initialized");
  });

  it("does not let a stale route view settle a newer navigation", () => {
    const router = {};
    const activeNode = {};
    const staleNode = {};
    const navigation: RouterNavigationState = {
      status: "pending",
      location: {
        pathname: "/new-route",
        search: "?from=old",
        hash: "",
      },
    };

    setRouterMatchState(router, {
      value: [{ node: activeNode } as unknown as MatchedRoute],
    });
    setRouterNavigationState(router, navigation);

    finishRouterNavigation(router, staleNode, 0);

    expect(navigation).toEqual({
      status: "pending",
      location: {
        pathname: "/new-route",
        search: "?from=old",
        hash: "",
      },
    });
  });
});
