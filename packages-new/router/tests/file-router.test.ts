import { describe, expect, it, vi } from "vitest";
import type { FileRouteModuleMap, FileRouteModuleMetadata } from "../src/file-router.js";
import type { Route, RouteComponent } from "../src/types.js";
import { toFileRouter } from "../src/file-router.js";
import { findRouteBranch, compileRoutes } from "../src/matcher.js";
import { parseLocation } from "../src/path.js";
import {
  NOT_FOUND_ROUTE,
  PATHLESS_ROUTE,
  REQUIRE_CHILD_MATCH,
  ROUTE_SEARCH_LOADER,
  type InternalRoute
} from "../src/route-meta.js";

type Context = { tenant: string };

const metadata = (
  path: string,
  kind: FileRouteModuleMetadata["kind"] = "page",
  beforeLoad = false,
  search = false
): FileRouteModuleMetadata => ({ path, kind, beforeLoad, search });

const component: RouteComponent = () => null;

const modulesFor = (files: FileRouteModuleMetadata[]): FileRouteModuleMap =>
  Object.fromEntries(files.map(file => [
    file.path,
    async () => ({ default: component })
  ]));

function routeAt<TContext>(
  routes: Route<TContext>[],
  paths: string[]
): Route<TContext> | undefined {
  // toFileRouter always returns a synthetic root route. Directory lookup
  // starts at its children, while matcher tests still include the root node.
  let level = routes[0]?.path === "/" && routes[0].children
    ? routes[0].children
    : routes;
  let current: Route<TContext> | undefined;
  for (const path of paths) {
    current = level.find(route => route.path === path);
    if (!current) return undefined;
    level = current.children ?? [];
  }
  return current;
}

describe("VRE2 toFileRouter()", () => {
  it("requires metadata injected by the Vite plugin", () => {
    expect(() => toFileRouter("/src/app")).toThrow("must be transformed by the Vynn Vite plugin");
  });

  it("generates nested pages, layouts, dynamic and catch-all routes", () => {
    const files = [
      metadata("/src/app/layout.tsx", "layout"),
      metadata("/src/app/page.tsx"),
      metadata("/src/app/about/page.tsx"),
      metadata("/src/app/users/[id]/page.tsx", "page", true),
      metadata("/src/app/files/[...slug]/page.tsx"),
      metadata("/src/app/optional/[[...slug]]/page.tsx")
    ];
    const routes = toFileRouter<Context>("/src/app", modulesFor(files), files);
    const root = routes[0] as InternalRoute<Context>;
    expect(root.path).toBe("/");
    expect(routeAt(routes, ["/"])?.path).toBe("/");
    expect(routeAt(routes, ["about", "/"])?.path).toBe("/");
    expect(routeAt(routes, ["users", ":id", "/"])?.path).toBe("/");
    expect(routeAt(routes, ["files", "*"])?.path).toBe("*");
    expect(routeAt(routes, ["optional", "*?"])?.path).toBe("*?");
    expect(root.children?.some(route => route.path === "about")).toBe(true);
  });

  it("creates pathless route-group layouts without adding a URL segment", () => {
    const files = [
      metadata("/src/app/(marketing)/layout.tsx", "layout"),
      metadata("/src/app/(marketing)/blog/[slug]/page.tsx")
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);
    const group = routes[0]?.children?.[0] as InternalRoute<Context>;

    expect(group[PATHLESS_ROUTE]).toBe(true);
    expect(group.path).toBe("/");
    const branch = findRouteBranch(
      compileRoutes(routes),
      parseLocation("/blog/hello")
    );
    expect(branch.map(match => match.route.path)).toEqual(["/", "/", "blog", ":slug", "/"]);
  });

  it("does not match layout-only folders without a child page", () => {
    const files = [
      metadata("/src/app/dashboard/layout.tsx", "layout"),
      metadata("/src/app/dashboard/settings/page.tsx")
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);
    const dashboard = routeAt(routes, ["dashboard"]) as InternalRoute<Context>;
    expect(dashboard[REQUIRE_CHILD_MATCH]).toBe(true);
    expect(findRouteBranch(compileRoutes(routes), parseLocation("/dashboard"))).toHaveLength(0);
    expect(findRouteBranch(compileRoutes(routes), parseLocation("/dashboard/settings"))).toHaveLength(4);
  });

  it("appends not-found routes as empty-capable catch-alls", () => {
    const files = [
      metadata("/src/app/not-found.tsx", "not-found"),
      metadata("/src/app/blog/not-found.tsx", "not-found"),
      metadata("/src/app/blog/page.tsx")
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);
    const rootFallback = routes[0]?.children?.find(route => route.path === "*") as InternalRoute<Context>;
    const blogFallback = routeAt(routes, ["blog", "*"]) as InternalRoute<Context>;

    expect(rootFallback[NOT_FOUND_ROUTE]).toBe(true);
    expect(blogFallback[NOT_FOUND_ROUTE]).toBe(true);

    const rootBranch = findRouteBranch(compileRoutes(routes), parseLocation("/outside"));
    const blogBranch = findRouteBranch(compileRoutes(routes), parseLocation("/blog/missing/deep"));
    expect(rootBranch.length).toBeGreaterThan(0);
    expect(blogBranch.length).toBeGreaterThan(0);
    const rootFallbackRoute = rootBranch[rootBranch.length - 1]!.route as InternalRoute<Context>;
    const blogFallbackRoute = blogBranch[blogBranch.length - 1]!.route as InternalRoute<Context>;
    expect(rootFallbackRoute[NOT_FOUND_ROUTE]).toBe(true);
    expect(blogFallbackRoute[NOT_FOUND_ROUTE]).toBe(true);
  });

  it("rejects duplicate pages resolving to the same public URL", () => {
    const files = [
      metadata("/src/app/(marketing)/about/page.tsx"),
      metadata("/src/app/(dashboard)/about/page.tsx")
    ];
    expect(() => toFileRouter("/src/app", modulesFor(files), files)).toThrow(
      "Multiple page files resolve to the same URL path"
    );
  });

  it("rejects private folders and non-final catch-all folders", () => {
    const privateFile = metadata("/src/app/_components/page.tsx");
    expect(() => toFileRouter("/src/app", modulesFor([privateFile]), [privateFile]))
      .toThrow("Private folders are excluded");

    const invalidCatchAll = metadata("/src/app/files/[...slug]/details/page.tsx");
    expect(() => toFileRouter("/src/app", modulesFor([invalidCatchAll]), [invalidCatchAll]))
      .toThrow("catch-all folder must be the final URL segment");
  });

  it("loads named route guards and caches a module promise", async () => {
    const path = "/src/app/users/[id]/page.tsx";
    const beforeLoad = vi.fn(({ context, params }: {
      context: Context;
      params: { id?: string };
    }) => ({ tenant: context.tenant, id: params.id }));
    const loader = vi.fn(async () => ({ default: component, beforeLoad }));
    const files = [metadata(path, "page", true)];
    const routes = toFileRouter<Context>("/src/app", { [path]: loader }, files);
    const userPage = routeAt(routes, ["users", ":id", "/"])!;
    const context = {
      context: { tenant: "north" },
      location: { pathname: "/users/42", search: "", hash: "" },
      params: { id: "42" },
      search: new URLSearchParams(),
      signal: new AbortController().signal
    };

    const routeGuard = userPage.beforeLoad;
    if (!routeGuard) throw new Error("Expected a generated beforeLoad wrapper.");
    await expect(routeGuard(context)).resolves.toEqual({ tenant: "north", id: "42" });
    await expect(routeGuard(context)).resolves.toEqual({ tenant: "north", id: "42" });
    expect(loader).toHaveBeenCalledOnce();
    expect(beforeLoad).toHaveBeenCalledTimes(2);
  });

  it("loads a Standard Schema search export only when requested", async () => {
    const path = "/src/app/search/page.tsx";
    const schema = {
      "~standard": {
        version: 1,
        vendor: "file-router-test",
        validate(value: unknown) { return { value }; }
      }
    };
    const loader = vi.fn(async () => ({ default: component, search: schema }));
    const files = [metadata(path, "page", false, true)];
    const routes = toFileRouter("/src/app", { [path]: loader }, files);
    const searchPage = routeAt(routes, ["search", "/"]) as InternalRoute;

    expect(loader).not.toHaveBeenCalled();
    const loadSearch = searchPage[ROUTE_SEARCH_LOADER];
    if (!loadSearch) throw new Error("Expected a generated search loader.");
    await expect(loadSearch()).resolves.toBe(schema);
    expect(loader).toHaveBeenCalledOnce();
  });

  it("clears failed module loads so they can be retried", async () => {
    const path = "/src/app/retry/page.tsx";
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ default: component });
    const routes = toFileRouter("/src/app", { [path]: loader }, [metadata(path)]);
    const retryPage = routeAt(routes, ["retry", "/"])!;
    const preload = (retryPage.component as RouteComponent & {
      preload: () => Promise<unknown> | undefined;
    }).preload;

    await expect(preload()).rejects.toThrow("temporary failure");
    await expect(preload()).resolves.toBeTypeOf("function");
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
