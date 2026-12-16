import { describe, expect, it } from "vitest";

import {
  getRouteParam,
  getRouteParams,
  isCatchAllPath,
  joinPaths,
  matchRoute,
  normalizePath,
  toSegments,
} from "../src/path";

const location = (pathname: string) => ({ pathname, search: "", hash: "" });

describe("path utilities", () => {
  it("normalizes repeated slashes, trailing slashes, and empty paths", () => {
    expect(normalizePath("//users///allen/")).toBe("/users/allen");
    expect(normalizePath("")).toBe("/");
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("users")).toBe("users");
  });

  it("splits normalized paths into non-empty segments", () => {
    expect(toSegments("//users/allen/")).toEqual(["users", "allen"]);
    expect(toSegments("/")).toEqual([]);
  });

  it("joins parent and child paths without duplicate separators", () => {
    expect(joinPaths("/users/", "/:id/")).toBe("/users/:id");
    expect(joinPaths("/", "about")).toBe("/about");
    expect(joinPaths("/users", "")).toBe("/users");
    expect(joinPaths("/users", "/")).toBe("/users");
  });

  it("detects only terminal required and optional catch-all segments", () => {
    expect(isCatchAllPath("/files/*")).toBe(true);
    expect(isCatchAllPath("/files/*?")).toBe(true);
    expect(isCatchAllPath("/files/:name")).toBe(false);
    expect(isCatchAllPath("/files/*/details")).toBe(false);
  });

  it("matches static, dynamic, nested, and catch-all paths", () => {
    expect(matchRoute("/users/:id", true, location("/users/42"))).toBe(true);
    expect(matchRoute("/users/:id", true, location("/users/42/edit"))).toBe(false);
    expect(matchRoute("/users/*", true, location("/users/42/edit"))).toBe(true);
    expect(matchRoute("/users", false, location("/users/42"))).toBe(true);
    expect(matchRoute("/users", true, location("/users/42"))).toBe(false);
    expect(matchRoute("/", true, location("/"))).toBe(true);
    expect(matchRoute("/", false, location("/anything"))).toBe(true);
  });

  it("decodes dynamic and catch-all parameters", () => {
    const current = location("/users/Allen%20Elguira/files/a%2Fb/c");

    expect(getRouteParam("/users/:id", "id", current)).toBe("Allen Elguira");
    expect(getRouteParam("/users/:id/files/*", "*", current)).toBe("a/b/c");
    expect(getRouteParams("/users/:id/files/*", current)).toEqual({
      id: "Allen Elguira",
      "*": "a/b/c",
    });
  });

  it("matches percent-encoded static segments consistently", () => {
    const current = location("/caf%C3%A9/hello%20world/42");

    expect(matchRoute("/café/hello world/:id", true, current)).toBe(true);
    expect(getRouteParam("/café/hello world/:id", "id", current)).toBe("42");
    expect(getRouteParams("/café/hello world/:id", current)).toEqual({ id: "42" });
  });

  it("preserves malformed percent escapes instead of throwing", () => {
    const current = location("/users/%E0%A4%A");

    expect(getRouteParam("/users/:id", "id", current)).toBe("%E0%A4%A");
    expect(getRouteParams("/users/:id", current)).toEqual({ id: "%E0%A4%A" });
  });

  it("distinguishes required and optional catch-all segments", () => {
    expect(matchRoute("/files/*", true, location("/files"))).toBe(false);
    expect(matchRoute("/files/*", true, location("/files/a"))).toBe(true);
    expect(matchRoute("/files/*?", true, location("/files"))).toBe(true);
    expect(getRouteParams("/files/*?", location("/files"))).toEqual({ "*": "" });
    expect(getRouteParams("/files/*", location("/files"))).toEqual({});
  });

  it("does not expose partial params when a static route segment fails", () => {
    expect(
      getRouteParams("/users/:id/posts", location("/users/42/comments")),
    ).toEqual({});
    expect(
      getRouteParam("/users/:id", "id", location("/posts/42")),
    ).toBeUndefined();
  });

  it("does not match a required wildcard without at least one remaining segment", () => {
    expect(matchRoute("/files/*", true, location("/files"))).toBe(false);
    expect(matchRoute("/files/*", false, location("/files"))).toBe(false);
    expect(matchRoute("/files/*", true, location("/files/a"))).toBe(true);
  });
});
