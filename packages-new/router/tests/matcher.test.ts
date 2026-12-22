import { describe, expect, it } from "vitest";
import type { Route } from "../src/types.js";
import { compileRoutes, findRouteBranch } from "../src/matcher.js";
import { parseLocation } from "../src/path.js";

const component = () => null;
const route = (path: string, children?: Route[]): Route => ({
  path,
  component,
  ...(children ? { children } : {})
});

describe("VRE2 route matching", () => {
  it("matches nested route branches and dynamic parameters", () => {
    const routes = [
      route("/", [
        route("users", [
          route(":id", [route("settings")])
        ])
      ])
    ];
    const branch = findRouteBranch(compileRoutes(routes), parseLocation("/users/42/settings"));
    expect(branch.map(match => match.route.path)).toEqual(["/", "users", ":id", "settings"]);
    expect(branch.at(-1)?.params).toEqual({ id: "42" });
  });

  it("prefers static segments over dynamic parameters", () => {
    const routes = [
      route("/", [route("users", [route(":id")])]),
      route("/users/new")
    ];
    const branch = findRouteBranch(compileRoutes(routes), parseLocation("/users/new"));
    expect(branch.map(match => match.route.path)).toEqual(["/users/new"]);
  });

  it("supports required and optional catch-all segments", () => {
    const routes = [route("/docs/*"), route("/optional/*?")];
    const required = findRouteBranch(compileRoutes(routes), parseLocation("/docs/api/v2"));
    const optionalEmpty = findRouteBranch(compileRoutes(routes), parseLocation("/optional"));
    expect(required[0]?.params["*"]).toBe("api/v2");
    expect(optionalEmpty[0]?.route.path).toBe("/optional/*?");
  });

  it("does not treat a prefix as an exact leaf route", () => {
    const branch = findRouteBranch(compileRoutes([route("/users")]), parseLocation("/users/2"));
    expect(branch).toHaveLength(0);
  });
});
