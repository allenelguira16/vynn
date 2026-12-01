import { describe, expect, it } from "vitest";

import type { Route } from "../src/types";

import { compileRoutes, findCompiledMatch, findMatch, findRouteBranch } from "../src/matcher";
import { PATHLESS_ROUTE, REQUIRE_CHILD_MATCH, type InternalRoute } from "../src/route-meta";

const location = (pathname: string) => ({ pathname, search: "", hash: "" });

function route(path: string): Route {
  return { path, component: (() => null) as Route["component"] };
}

describe("route matcher", () => {
  it("compiles a route tree once for the same route array", () => {
    const routes = [route("/users/:id")];

    expect(compileRoutes(routes)).toBe(compileRoutes(routes));
    expect(compileRoutes([route("/users/:id")])).not.toBe(compileRoutes([route("/users/:id")]));
  });

  it("keeps the normalized full path and segment metadata on compiled nodes", () => {
    const compiled = compileRoutes([{ ...route("/users/:id"), children: [route("posts/*")] }]);
    const child = compiled[0]?.children[0];

    expect(child?.fullPath).toBe("/users/:id/posts/*");
    expect(child?.pathSegments).toEqual(["users", ":id", "posts", "*"]);
    expect(child?.segmentKinds).toEqual(["static", "parameter", "static", "required-wildcard"]);
    expect(child?.isPathless).toBe(false);
  });

  it("prefers static routes over dynamic routes regardless of declaration order", () => {
    const dynamic = route("/:id");
    const staticRoute = route("/about");

    expect(findMatch([dynamic, staticRoute], location("/about"))?.route).toBe(staticRoute);
    expect(findMatch([staticRoute, dynamic], location("/about"))?.route).toBe(staticRoute);
  });

  it("prefers more specific static and dynamic patterns", () => {
    const broad = route("/:section/:id");
    const specific = route("/users/:id");
    const staticChild = route("/users/settings");

    expect(findMatch([broad, specific], location("/users/42"))?.route).toBe(specific);
    expect(findMatch([broad, specific, staticChild], location("/users/settings"))?.route).toBe(
      staticChild,
    );
  });

  it("does not allow a required-child route to match without a matching descendant", () => {
    const parent: InternalRoute = {
      path: "/dashboard",
      component: (() => null) as Route["component"],
      [REQUIRE_CHILD_MATCH]: true,
      children: [route("settings")],
    };

    expect(findMatch([parent], location("/dashboard"))).toBeUndefined();
    expect(findMatch([parent], location("/dashboard/settings"))?.route).toBe(parent);
  });

  it("matches descendants of pathless route groups without adding a URL segment", () => {
    const group: InternalRoute = {
      path: "/",
      component: (() => null) as Route["component"],
      [PATHLESS_ROUTE]: true,
      children: [route("/about")],
    };

    const compiled = compileRoutes([group]);
    const match = findCompiledMatch(compiled, location("/about"));

    expect(match?.route).toBe(group);
    expect(match?.fullPath).toBe("/");
    expect(compiled[0]?.children[0]?.fullPath).toBe("/about");
  });

  it("prefers concrete routes over empty optional catch-all matches", () => {
    const home = route("/");
    const optionalWildcard = route("/*?");

    expect(findMatch([optionalWildcard, home], location("/"))?.route).toBe(home);
    expect(findMatch([home, optionalWildcard], location("/"))?.route).toBe(home);
    expect(findMatch([route("/*")], location("/"))).toBeUndefined();
  });

  it("uses catch-all routes when no more specific route matches", () => {
    const wildcard = route("/*");
    const dynamic = route("/:id");
    const staticRoute = route("/about");

    expect(findMatch([wildcard, dynamic], location("/about"))?.route).toBe(dynamic);
    expect(findMatch([wildcard, staticRoute], location("/about"))?.route).toBe(staticRoute);
    expect(findMatch([wildcard], location("/anything/here"))?.route).toBe(wildcard);
  });

  it("resolves a complete nested branch from the same compiled tree", () => {
    const user = route(":id");
    const users = { ...route("users"), children: [user] };
    const root = { ...route("/"), children: [users] };
    const compiled = compileRoutes([root]);

    const branch = findRouteBranch(compiled, location("/users/42"));

    expect(branch.map((match) => match.route)).toEqual([root, users, user]);
    expect(branch.map((match) => match.fullPath)).toEqual(["/", "/users", "/users/:id"]);
  });

  it("uses the most specific matching descendant when ranking route branches", () => {
    const nestedSettings = route("settings");
    const nestedUsers = { ...route("/users"), children: [nestedSettings] };
    const dynamicUser = route("/users/:id");
    const current = location("/users/settings");

    for (const routes of [
      [dynamicUser, nestedUsers],
      [nestedUsers, dynamicUser],
    ]) {
      const branch = findRouteBranch(compileRoutes(routes), current);

      expect(branch.map((match) => match.route)).toEqual([nestedUsers, nestedSettings]);
    }
  });

  it("matches percent-encoded static route segments", () => {
    const localizedRoute = route("/café/:id");

    expect(findMatch([localizedRoute], location("/caf%C3%A9/42"))?.route).toBe(localizedRoute);
  });

  it("prefers a full nested pattern over its shorter parent route", () => {
    const parent = { ...route("/users"), children: [route(":id")] };
    const standalone = route("/users/:id");

    expect(findMatch([parent, standalone], location("/users/42"))?.route).toBe(standalone);
    expect(findMatch([standalone, parent], location("/users/42"))?.route).toBe(standalone);
  });

  it("returns no match for an unrelated path", () => {
    expect(findMatch([route("/users")], location("/about"))).toBeUndefined();
    expect(findRouteBranch(compileRoutes([route("/users")]), location("/about"))).toEqual([]);
  });

  it("supports matching beneath a supplied parent path", () => {
    const child = route(":id");
    const match = findMatch([child], location("/users/42"), "/users");

    expect(match?.fullPath).toBe("/users/:id");
  });
});
