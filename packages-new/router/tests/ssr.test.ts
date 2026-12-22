import { describe, expect, it, vi } from "vitest";
import {
  createOwner,
  disposeOwner,
  getSSRResponseMetadata,
  initializeSSRRequestContext,
  runWithOwner
} from "@vynn-new/reactivity";
import { createMemoryHistory } from "../src/history.js";
import { createRouter } from "../src/create-router.js";
import { prepareRouterForSSR } from "../src/ssr.js";
import { NOT_FOUND_ROUTE, type InternalRoute } from "../src/route-meta.js";
import { RouterRedirectSignal } from "../src/redirect.js";
import type { Route, StandardSchemaV1 } from "../src/types.js";

const component = () => null;
const route = (path: string, extra: Partial<Route> = {}): Route => ({
  path,
  component,
  ...extra
});

function createSSRRouter(routes: Route[], url: string) {
  const owner = createOwner(null);
  runWithOwner(owner, () => initializeSSRRequestContext(owner));
  const router = createRouter({
    routes,
    history: createMemoryHistory({ initialEntries: [url] })
  });
  const preparation = runWithOwner(owner, () => prepareRouterForSSR(router, owner));
  return { owner, router, preparation };
}

describe("VRE2 SSR route preparation", () => {
  it("runs nested guards outer-to-inner before resolving the branch", async () => {
    const order: string[] = [];
    const parent = vi.fn(async () => { order.push("parent"); });
    const child = vi.fn(async () => { order.push("child"); });
    const { owner, router, preparation } = createSSRRouter([{
      path: "/",
      component: ({ children }) => children ?? null,
      beforeLoad: parent,
      children: [{
        path: "private",
        component,
        beforeLoad: child
      }]
    }], "/private");

    await expect(preparation).resolves.toMatchObject({ redirected: false });
    expect(order).toEqual(["parent", "child"]);
    expect(parent).toHaveBeenCalledOnce();
    expect(child).toHaveBeenCalledOnce();
    router.dispose();
    disposeOwner(owner);
  });

  it("passes a request abort signal to guards", async () => {
    const request = new AbortController();
    let seen: AbortSignal | undefined;
    const owner = createOwner(null);
    runWithOwner(owner, () => initializeSSRRequestContext(owner, request.signal));
    const router = createRouter({
      routes: [route("/", {
        beforeLoad: ({ signal }: { signal: AbortSignal }) => { seen = signal; }
      })],
      history: createMemoryHistory()
    });

    await runWithOwner(owner, () => prepareRouterForSSR(router, owner));
    expect(seen).toBe(request.signal);
    router.dispose();
    disposeOwner(owner);
  });

  it("sets HTTP 302 and Location when a guard redirects", async () => {
    const { owner, router, preparation } = createSSRRouter([
      route("/private", {
        beforeLoad: () => {
          throw new Response(null, { status: 302, headers: { Location: "/login" } });
        }
      })
    ], "/private");

    await expect(preparation).resolves.toMatchObject({ redirected: true });
    expect(getSSRResponseMetadata(owner)).toEqual({
      status: 302,
      headers: [["location", "/login"]]
    });
    router.dispose();
    disposeOwner(owner);
  });

  it("sets the HTTP status and Location for a RouterRedirectSignal", async () => {
    const { owner, router, preparation } = createSSRRouter([
      route("/private", {
        beforeLoad: () => {
          throw new RouterRedirectSignal("/login", 303);
        }
      })
    ], "/private");

    await expect(preparation).resolves.toMatchObject({ redirected: true });
    expect(getSSRResponseMetadata(owner)).toEqual({
      status: 303,
      headers: [["location", "/login"]]
    });
    router.dispose();
    disposeOwner(owner);
  });

  it("recognizes a redirect response across an SSR module boundary", async () => {
    const { owner, router, preparation } = createSSRRouter([
      route("/private", {
        beforeLoad: () => {
          throw {
            status: 307,
            headers: new Headers({ location: "/login" })
          };
        }
      })
    ], "/private");

    await expect(preparation).resolves.toMatchObject({ redirected: true });
    expect(getSSRResponseMetadata(owner)).toEqual({
      status: 307,
      headers: [["location", "/login"]]
    });
    router.dispose();
    disposeOwner(owner);
  });

  it("sets HTTP 400 for an invalid Standard Schema search result", async () => {
    const search: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "ssr-router-test",
        validate: () => ({
          issues: [{ message: "page must be a positive integer" }]
        })
      }
    };
    const { owner, router, preparation } = createSSRRouter([
      route("/search", { search })
    ], "/search?page=0");

    const result = await preparation;
    expect(result.routes.size).toBe(1);
    expect(getSSRResponseMetadata(owner).status).toBe(400);
    expect(result.routes.values().next().value?.error).toBeInstanceOf(Error);
    router.dispose();
    disposeOwner(owner);
  });

  it("sets HTTP 404 for unmatched and explicit not-found routes", async () => {
    const unmatched = createSSRRouter([route("/")], "/missing");
    await unmatched.preparation;
    expect(getSSRResponseMetadata(unmatched.owner).status).toBe(404);
    unmatched.router.dispose();
    disposeOwner(unmatched.owner);

    const notFoundRoute = route("*", {}) as InternalRoute;
    notFoundRoute[NOT_FOUND_ROUTE] = true;
    const explicit = createSSRRouter([route("/", { children: [notFoundRoute] })], "/missing");
    await explicit.preparation;
    expect(getSSRResponseMetadata(explicit.owner).status).toBe(404);
    explicit.router.dispose();
    disposeOwner(explicit.owner);
  });
});
