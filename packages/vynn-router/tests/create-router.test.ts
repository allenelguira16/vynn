import { afterEach, describe, expect, it, vi } from "vitest";

import type { Route, RouterInstance, RouterOptions } from "../src/types";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { getRouterMatchState } from "../src/router-state";

const route = (path: string, component: Route["component"] = (() => null) as Route["component"]): Route => ({
  path,
  component,
});

const activeRouters = new Set<{ dispose(): void }>();

function createTestRouter<TContext = undefined>(
  options: RouterOptions<TContext>,
): RouterInstance<TContext> {
  const router = createRouter(options);
  activeRouters.add(router);
  return router;
}

afterEach(() => {
  try {
    for (const router of activeRouters) {
      router.dispose();
    }
  } finally {
    activeRouters.clear();
    window.history.replaceState(null, "", "/");
  }
});

describe("createRouter", () => {
  it("creates an independent router with reactive location and navigation methods", () => {
    const history = createMemoryHistory({ initialEntries: ["/users/1?tab=profile#profile"] });
    const routes = [route("/users/:id")];
    const router = createTestRouter({ routes, history, context: { tenant: "north" } });

    expect(router.routes).toBe(routes);
    expect(router.context).toEqual({ tenant: "north" });
    expect(router.state.location).toEqual({
      pathname: "/users/1",
      search: "?tab=profile",
      hash: "#profile",
    });
    expect(router.state.navigation).toEqual({
      status: "idle",
      location: null,
    });

    router.navigate("/users/2?tab=activity#activity");
    expect(router.state.location).toEqual({
      pathname: "/users/2",
      search: "?tab=activity",
      hash: "#activity",
    });

    router.replace("/users/3?tab=settings");
    expect(router.state.location).toEqual({
      pathname: "/users/3",
      search: "?tab=settings",
      hash: "",
    });

    router.dispose();
  });

  it("uses browser history and enables scroll restoration by default in the browser", () => {
    const previousRestoration = window.history.scrollRestoration ?? "auto";
    const router = createTestRouter({ routes: [route("/")], url: "/starting-point" });

    expect(router.history.location).toBe("/starting-point");
    expect(window.location.pathname).toBe("/starting-point");
    expect(window.history.scrollRestoration).toBe("manual");

    router.dispose();
    expect(window.history.scrollRestoration).toBe(previousRestoration);
  });

  it("disables built-in browser scroll restoration when configured", () => {
    const previousRestoration = window.history.scrollRestoration;
    const router = createTestRouter({
      routes: [route("/")],
      scrollRestoration: false,
    });

    expect(window.history.scrollRestoration).toBe(previousRestoration);
    expect(window.history.state).toBeNull();

    router.navigate("/next");
    expect(window.history.state).toBeNull();

    router.dispose();
  });

  it("does not dispose a history instance supplied by the caller", () => {
    const unsubscribe = vi.fn();
    const history = {
      location: "/",
      push: vi.fn(),
      replace: vi.fn(),
      listen: vi.fn(() => unsubscribe),
      dispose: vi.fn(),
    };
    const router = createTestRouter({ routes: [], history });

    router.dispose();
    router.dispose();

    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(history.dispose).not.toHaveBeenCalled();
  });

  it("preloads a changed destination branch before publishing it", async () => {
    let finishLoading!: () => void;
    const preload = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishLoading = resolve;
        }),
    );
    const lazyComponent = (() => null) as Route["component"] & {
      preload?: () => Promise<void>;
    };
    lazyComponent.preload = preload;

    const home = route("/", (() => null) as Route["component"]);
    const destination = route("/lazy", lazyComponent);
    const history = createMemoryHistory();
    const router = createTestRouter({ routes: [home, destination], history });

    router.navigate("/lazy");

    expect(preload).toHaveBeenCalledOnce();
    expect(getRouterMatchState(router).value[0]?.route).toBe(home);
    expect(router.state.navigation.status).toBe("pending");
    expect(router.state.navigation.location).toEqual({
      pathname: "/lazy",
      search: "",
      hash: "",
    });

    finishLoading();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(getRouterMatchState(router).value[0]?.route).toBe(destination);
    expect(router.state.navigation.status).toBe("idle");
    expect(router.state.navigation.location).toBeNull();
    router.dispose();
  });

  it("commits a destination even when lazy preload rejects", async () => {
    const preload = vi.fn(() => Promise.reject(new Error("chunk failed")));
    const lazyComponent = (() => null) as Route["component"] & {
      preload?: () => Promise<unknown>;
    };
    lazyComponent.preload = preload;

    const destination = route("/lazy", lazyComponent);
    const router = createTestRouter({
      routes: [route("/"), destination],
      history: createMemoryHistory(),
    });

    router.navigate("/lazy");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(getRouterMatchState(router).value[0]?.route).toBe(destination);
    router.dispose();
  });

  it("does not preload again when navigation stays in the same route branch", () => {
    const preload = vi.fn();
    const component = (() => null) as Route["component"] & { preload?: () => void };
    component.preload = preload;
    const dynamicRoute = route("/users/:id", component);
    const router = createTestRouter({
      routes: [dynamicRoute],
      history: createMemoryHistory({ initialEntries: ["/users/1"] }),
    });

    router.navigate("/users/2?tab=activity");

    expect(preload).not.toHaveBeenCalled();
    expect(router.state.location).toEqual({
      pathname: "/users/2",
      search: "?tab=activity",
      hash: "",
    });
    router.dispose();
  });

  it("does not commit a superseded destination after a newer navigation resolves", async () => {
    let finishFirst!: () => void;
    let finishSecond!: () => void;

    const firstComponent = (() => null) as Route["component"] & {
      preload?: () => Promise<void>;
    };
    firstComponent.preload = () =>
      new Promise<void>((resolve) => {
        finishFirst = resolve;
      });

    const secondComponent = (() => null) as Route["component"] & {
      preload?: () => Promise<void>;
    };
    secondComponent.preload = () =>
      new Promise<void>((resolve) => {
        finishSecond = resolve;
      });

    const home = route("/");
    const first = route("/first", firstComponent);
    const second = route("/second", secondComponent);
    const history = createMemoryHistory();
    const router = createTestRouter({ routes: [home, first, second], history });

    router.navigate("/first");
    router.navigate("/second");

    expect(getRouterMatchState(router).value[0]?.route).toBe(home);
    expect(router.state.navigation.status).toBe("pending");
    expect(router.state.navigation.location?.pathname).toBe("/second");

    finishSecond();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(getRouterMatchState(router).value[0]?.route).toBe(second);
    expect(history.location).toBe("/second");
    expect(router.state.navigation.status).toBe("idle");

    finishFirst();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(getRouterMatchState(router).value[0]?.route).toBe(second);
    expect(history.location).toBe("/second");
    router.dispose();
  });

  it("ignores a pending preload after the router is disposed", async () => {
    let finishLoading!: () => void;
    const lazyComponent = (() => null) as Route["component"] & {
      preload?: () => Promise<void>;
    };
    lazyComponent.preload = () =>
      new Promise<void>((resolve) => {
        finishLoading = resolve;
      });

    const home = route("/");
    const destination = route("/lazy", lazyComponent);
    const router = createTestRouter({
      routes: [home, destination],
      history: createMemoryHistory(),
    });

    router.navigate("/lazy");
    router.dispose();
    finishLoading();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(getRouterMatchState(router).value[0]?.route).toBe(home);
  });
});
