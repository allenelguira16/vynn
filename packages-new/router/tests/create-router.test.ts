import { afterEach, describe, expect, it, vi } from "vitest";
import type { Route } from "../src/types.js";
import { createMemoryHistory } from "../src/history.js";
import { createRouter } from "../src/create-router.js";
import { getRouterRuntime } from "../src/runtime.js";

const component = () => null;
const route = (path: string, Component = component): Route => ({ path, component: Component });

describe("VRE2 createRouter", () => {
  it("keeps location and branch state in sync with history", () => {
    const history = createMemoryHistory({ initialEntries: ["/users/1?tab=profile#section"] });
    const router = createRouter({ routes: [route("/"), route("/users/:id")], history });

    expect(router.state.location).toEqual({ pathname: "/users/1", search: "?tab=profile", hash: "#section" });
    expect(getRouterRuntime(router).branch.value[0]?.route.path).toBe("/users/:id");

    router.navigate("/users/2?tab=activity");
    expect(router.state.location.pathname).toBe("/users/2");
    expect(getRouterRuntime(router).branch.value[0]?.route.path).toBe("/users/:id");
    router.dispose();
  });

  it("preloads a newly selected branch before publishing it", async () => {
    let resolve!: () => void;
    const preload = vi.fn(() => new Promise<void>(done => { resolve = done; }));
    const Lazy = Object.assign(() => null, { preload });
    const routes = [route("/", component), route("/lazy", Lazy)];
    const history = createMemoryHistory();
    const router = createRouter({ routes, history });

    router.navigate("/lazy");
    expect(router.state.navigation.status).toBe("pending");
    expect(getRouterRuntime(router).branch.value[0]?.route.path).toBe("/");
    resolve();
    await vi.waitFor(() => expect(getRouterRuntime(router).branch.value[0]?.route.path).toBe("/lazy"));
    expect(router.state.navigation.status).toBe("idle");
    router.dispose();
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });
});
