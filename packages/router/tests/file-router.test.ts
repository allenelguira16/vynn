import { describe, expect, it, vi } from "vitest";

import type { FileRouteModuleMap, FileRouteModuleMetadata } from "../src/file-router";
import type { Route } from "../src/types";

import { toFileRouter } from "../src/file-router";
import { findMatch } from "../src/matcher";
import {
  PATHLESS_ROUTE,
  REQUIRE_CHILD_MATCH,
  ROUTE_SEARCH_LOADER,
  type InternalRoute,
} from "../src/route-meta";

type Context = { tenant: string };

const metadata = (
  path: string,
  kind: FileRouteModuleMetadata["kind"] = "page",
  beforeLoad = false,
  search = false,
): FileRouteModuleMetadata => ({ path, kind, beforeLoad, search });

const modulesFor = (files: FileRouteModuleMetadata[]): FileRouteModuleMap =>
  Object.fromEntries(files.map((file) => [file.path, async () => ({ default: (() => null) as Route["component"] })]));

const guardContext = (): Parameters<NonNullable<Route<Context>["beforeLoad"]>>[0] => ({
  context: { tenant: "north" },
  location: { pathname: "/users/42", search: "?tab=profile", hash: "" },
  params: { id: "42" },
  search: new URLSearchParams("tab=profile"),
  signal: new AbortController().signal,
});

describe("toFileRouter input validation", () => {
  it("requires the generated module map and file metadata", () => {
    expect(() => toFileRouter("/src/app")).toThrow("must be transformed by the Vynn Vite plugin");
    expect(() => toFileRouter("/src/app", {} as FileRouteModuleMap, undefined as never)).toThrow();
  });

  it("accepts a directory without a leading or trailing slash", () => {
    const file = metadata("/src/app/page.tsx");
    const routes = toFileRouter("src/app/", modulesFor([file]), [file]);

    expect(routes[0]?.children?.[0]?.path).toBe("/");
  });

  it("normalizes Windows path separators", () => {
    const file = metadata("\\src\\app\\users\\page.tsx");
    const modules: FileRouteModuleMap = {
      [file.path]: async () => ({ default: () => null }),
    };

    const routes = toFileRouter("\\src\\app\\", modules, [file]);

    expect(routes[0]?.children?.[0]?.path).toBe("users");
  });

  it("rejects files outside the configured app directory", () => {
    const file = metadata("/src/pages/about/page.tsx");

    expect(() => toFileRouter("/src/app", modulesFor([file]), [file])).toThrow(
      "is outside the configured app directory",
    );
  });

  it("rejects unsupported route module filenames", () => {
    const file = metadata("/src/app/users/index.tsx");

    expect(() => toFileRouter("/src/app", modulesFor([file]), [file])).toThrow(
      "Expected a page, layout, or not-found module",
    );
  });

  it("excludes private folders", () => {
    const file = metadata("/src/app/_components/page.tsx");

    expect(() => toFileRouter("/src/app", modulesFor([file]), [file])).toThrow(
      "Private folders are excluded from routing",
    );
  });

  it("rejects duplicate page or layout modules in the same folder", () => {
    const files = [
      metadata("/src/app/users/page.tsx"),
      metadata("/src/app/users/page.jsx"),
    ];

    expect(() => toFileRouter("/src/app", modulesFor(files), files)).toThrow(
      "Multiple page.tsx modules resolve to the same route folder",
    );
  });

  it("rejects duplicate public URLs across route groups", () => {
    const files = [
      metadata("/src/app/(marketing)/about/page.tsx"),
      metadata("/src/app/(dashboard)/about/page.tsx"),
    ];

    expect(() => toFileRouter("/src/app", modulesFor(files), files)).toThrow(
      "Multiple page files resolve to the same URL path",
    );
  });

  it("requires a catch-all folder to be the final URL segment", () => {
    const file = metadata("/src/app/files/[...rest]/details/page.tsx");

    expect(() => toFileRouter("/src/app", modulesFor([file]), [file])).toThrow(
      "A catch-all folder must be the final URL segment",
    );
  });
});

describe("toFileRouter route generation", () => {
  it("builds nested pages, layouts, dynamic segments, and catch-all routes", () => {
    const files = [
      metadata("/src/app/layout.tsx", "layout"),
      metadata("/src/app/page.tsx"),
      metadata("/src/app/about/page.tsx"),
      metadata("/src/app/users/[id]/page.tsx", "page", true),
      metadata("/src/app/files/[...rest]/page.tsx"),
      metadata("/src/app/optional/[[...rest]]/page.tsx"),
    ];
    const routes = toFileRouter<Context>("/src/app", modulesFor(files), files);
    const root = routes[0];
    const about = root?.children?.find((route) => route.path === "about");
    const users = root?.children?.find((route) => route.path === "users");
    const dynamicUser = users?.children?.find((route) => route.path === ":id");
    const filesRoute = root?.children?.find((route) => route.path === "files");
    const optional = root?.children?.find((route) => route.path === "optional");

    expect(root?.path).toBe("/");
    expect(root?.children?.some((route) => route.path === "/")).toBe(true);
    expect(about?.children?.[0]?.path).toBe("/");
    expect(dynamicUser?.children?.[0]?.path).toBe("/");
    expect(filesRoute?.children?.[0]?.path).toBe("*");
    expect(optional?.children?.[0]?.path).toBe("*?");
    expect((root as InternalRoute<Context>)[REQUIRE_CHILD_MATCH]).toBeUndefined();
  });

  it("creates pathless layouts for route groups without adding URL segments", () => {
    const files = [
      metadata("/src/app/(marketing)/layout.tsx", "layout"),
      metadata("/src/app/(marketing)/blog/[slug]/page.tsx"),
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);
    const group = routes[0]?.children?.[0] as InternalRoute | undefined;

    expect(group?.[PATHLESS_ROUTE]).toBe(true);
    expect(group?.path).toBe("/");
    expect(findMatch(routes, { pathname: "/blog/hello", search: "" })?.route).toBe(routes[0]);
  });

  it("does not expose a layout-only folder without a matching child page", () => {
    const files = [
      metadata("/src/app/dashboard/layout.tsx", "layout"),
      metadata("/src/app/dashboard/settings/page.tsx"),
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);

    expect(findMatch(routes, { pathname: "/dashboard", search: "" })).toBeUndefined();
    expect(findMatch(routes, { pathname: "/dashboard/settings", search: "" })).toBeDefined();
  });

  it("adds root and nested not-found files after explicit route children", () => {
    const files = [
      metadata("/src/app/not-found.tsx", "not-found"),
      metadata("/src/app/blog/not-found.tsx", "not-found"),
      metadata("/src/app/blog/page.tsx"),
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);
    const root = routes[0];
    const rootFallback = root?.children?.find((route) => route.path === "*");
    const blog = root?.children?.find((route) => route.path === "blog");
    const blogFallback = blog?.children?.find((route) => route.path === "*");

    expect(rootFallback).toBeDefined();
    expect(blogFallback).toBeDefined();
    expect(findMatch(root?.children ?? [], { pathname: "/outside", search: "" })?.route).toBe(
      rootFallback,
    );
    expect(findMatch(blog?.children ?? [], { pathname: "/blog/missing/deep", search: "" }, "/blog")?.route).toBe(
      blogFallback,
    );
  });

  it("keeps explicit catch-all pages ahead of the root not-found fallback", () => {
    const files = [
      metadata("/src/app/not-found.tsx", "not-found"),
      metadata("/src/app/[...slug]/page.tsx"),
    ];
    const routes = toFileRouter("/src/app", modulesFor(files), files);
    const match = findMatch(routes[0]?.children ?? [], { pathname: "/a/path", search: "" });

    expect(match?.route?.path).toBe("*");
    expect(match?.route?.children?.[0]?.path).toBe("/");
  });
});

describe("toFileRouter module loading", () => {
  it("loads a named search schema export through the cached route module", async () => {
    const path = "/src/app/products/page.tsx";
    const schema = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value: unknown) => ({ value }),
      },
    };
    const files = [metadata(path, "page", false, true)];
    const routes = toFileRouter(
      "/src/app",
      { [path]: async () => ({ default: () => null, search: schema }) },
      files,
    );
    const products = routes[0]?.children?.[0]?.children?.[0] as InternalRoute | undefined;
    const loadSearch = products?.[ROUTE_SEARCH_LOADER];

    expect(loadSearch).toBeTypeOf("function");
    await expect(loadSearch?.()).resolves.toBe(schema);
  });

  it("rejects a detected search export that is not a Standard Schema v1 object", async () => {
    const path = "/src/app/products/page.tsx";
    const files = [metadata(path, "page", false, true)];
    const routes = toFileRouter(
      "/src/app",
      { [path]: async () => ({ default: () => null, search: {} }) },
      files,
    );
    const products = routes[0]?.children?.[0]?.children?.[0] as InternalRoute | undefined;

    await expect(products?.[ROUTE_SEARCH_LOADER]?.()).rejects.toThrow(
      "not a Standard Schema v1 object",
    );
  });

  it("loads a named beforeLoad export and passes the guard context", async () => {
    const path = "/src/app/users/[id]/page.tsx";
    const beforeLoad = vi.fn(({ context, params }: ReturnType<typeof guardContext>) => ({
      tenant: context.tenant,
      userId: params.id,
    }));
    const files = [metadata(path, "page", true)];
    const routes = toFileRouter<Context>(
      "/src/app",
      { [path]: async () => ({ default: () => null, beforeLoad }) },
      files,
    );
    const guard = routes[0]?.children?.[0]?.children?.[0]?.children?.[0]?.beforeLoad;

    await expect(guard?.(guardContext())).resolves.toEqual({
      tenant: "north",
      userId: "42",
    });
    expect(beforeLoad).toHaveBeenCalledOnce();
  });

  it("caches a module promise while the route is loading", async () => {
    const path = "/src/app/users/page.tsx";
    let finishLoading!: (value: unknown) => void;
    const loader = vi.fn(
      () =>
        new Promise((resolve) => {
          finishLoading = resolve;
        }),
    );
    const routes = toFileRouter("/src/app", { [path]: loader }, [metadata(path, "page", true)]);
    const guard = routes[0]?.children?.[0]?.children?.[0]?.beforeLoad;

    const first = guard?.(guardContext());
    const second = guard?.(guardContext());

    expect(loader).toHaveBeenCalledOnce();
    finishLoading({ default: () => null, beforeLoad: () => "ready" });

    await expect(first).resolves.toBe("ready");
    await expect(second).resolves.toBe("ready");
  });

  it("rejects and clears a failed module load so it can be retried", async () => {
    const path = "/src/app/users/page.tsx";
    const loader = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ default: () => null, beforeLoad: () => "recovered" });
    const routes = toFileRouter("/src/app", { [path]: loader }, [metadata(path, "page", true)]);
    const guard = routes[0]?.children?.[0]?.children?.[0]?.beforeLoad;

    await expect(guard?.(guardContext())).rejects.toThrow("temporary failure");
    await expect(guard?.(guardContext())).resolves.toBe("recovered");
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("reports a missing Vite module-map entry when a route is loaded", async () => {
    const path = "/src/app/users/page.tsx";
    const routes = toFileRouter("/src/app", {}, [metadata(path, "page", true)]);

    await expect(routes[0]?.children?.[0]?.children?.[0]?.beforeLoad?.(guardContext())).rejects.toThrow(
      "module glob is missing",
    );
  });

  it("rejects non-object module results", async () => {
    const path = "/src/app/users/page.tsx";
    const routes = toFileRouter(
      "/src/app",
      { [path]: async () => null },
      [metadata(path, "page", true)],
    );

    await expect(routes[0]?.children?.[0]?.children?.[0]?.beforeLoad?.(guardContext())).rejects.toThrow(
      "did not load an object",
    );
  });

  it("requires the detected beforeLoad export to actually be a function", async () => {
    const path = "/src/app/users/page.tsx";
    const routes = toFileRouter(
      "/src/app",
      { [path]: async () => ({ default: () => null, beforeLoad: "not a function" }) },
      [metadata(path, "page", true)],
    );

    await expect(routes[0]?.children?.[0]?.children?.[0]?.beforeLoad?.(guardContext())).rejects.toThrow(
      "but it is not a function",
    );
  });

  it("does not load the module for files without a beforeLoad export", () => {
    const path = "/src/app/page.tsx";
    const loader = vi.fn(async () => ({ default: () => null }));
    const routes = toFileRouter("/src/app", { [path]: loader }, [metadata(path)]);

    expect(routes[0]?.children?.[0]?.beforeLoad).toBeUndefined();
    expect(loader).not.toHaveBeenCalled();
  });
});
