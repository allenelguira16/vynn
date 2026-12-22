import { describe, expect, it } from "vitest";
import type { Location } from "../src/types.js";
import { isActiveRoute, resolveLinkHref } from "../src/link.js";

const location: Location = { pathname: "/users/42/settings", search: "?tab=profile", hash: "#top" };

describe("VRE2 links", () => {
  it("resolves root-relative and route-relative destinations", () => {
    expect(resolveLinkHref("/about", location, "/users/:id/settings")).toBe("/about");
    expect(resolveLinkHref("", location, "/users/:id/settings")).toBe("/users/42/settings?tab=profile");
    expect(resolveLinkHref("../activity", location, "/users/:id/settings")).toBe("/users/42/activity");
    expect(resolveLinkHref("?tab=security", location, "/users/:id/settings")).toBe("/users/42/settings?tab=security");
  });

  it("matches exact and partial links without treating root as universally active", () => {
    expect(isActiveRoute("/users/42", location, false)).toBe(true);
    expect(isActiveRoute("/users/42", location, true)).toBe(false);
    expect(isActiveRoute("/", location, false)).toBe(false);
    expect(isActiveRoute("/", { pathname: "/", search: "", hash: "" }, false)).toBe(true);
  });
});
