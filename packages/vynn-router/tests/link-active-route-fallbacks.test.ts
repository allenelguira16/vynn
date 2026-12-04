import { expect, it } from "vitest";

import { isActiveRoute } from "../src/link";
import type { Location } from "../src/types";

const location: Location = {
  pathname: "/users/42",
  search: "?tab=posts",
  hash: "#activity",
};

it("rejects explicit external schemes and protocol-relative URLs", () => {
  expect(isActiveRoute("https://example.com/users", location)).toBe(false);
  expect(isActiveRoute("//example.com/users", location)).toBe(false);
  expect(isActiveRoute("mailto:support@example.com", location)).toBe(false);
});

it("rejects backslash network paths after URL normalization", () => {
  expect(isActiveRoute("\\\\example.com\\path", location)).toBe(false);
});

it("returns false for malformed backslash network paths instead of throwing", () => {
  expect(() => isActiveRoute("\\\\[invalid", location)).not.toThrow();
  expect(isActiveRoute("\\\\[invalid", location)).toBe(false);
});

it("uses the matched route and preserves the current URL for an empty destination", () => {
  expect(isActiveRoute("", location, true, "/users/:id")).toBe(true);
  expect(isActiveRoute("", location, false, "/users/:id")).toBe(true);
});


it("matches root links without activating them on nested routes", () => {
  expect(isActiveRoute("/", location, false, "/users/:id")).toBe(false);
  expect(
    isActiveRoute("/", { pathname: "/", search: "", hash: "" }, false, "/"),
  ).toBe(true);
});
