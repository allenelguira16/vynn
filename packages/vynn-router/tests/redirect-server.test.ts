// @vitest-environment node
import { describe, expect, it } from "vitest";

import { redirect } from "../src/redirect";

describe("server redirects", () => {
  it.each([301, 302, 303, 307, 308] as const)(
    "throws a Response with status %i and the Location header",
    (status) => {
      let response: unknown;

      try {
        redirect("/login?from=private", { status });
      } catch (error) {
        response = error;
      }

      expect(response).toBeInstanceOf(Response);
      expect((response as Response).status).toBe(status);
      expect((response as Response).headers.get("Location")).toBe("/login?from=private");
    },
  );

  it("uses 302 as the default redirect status", () => {
    try {
      redirect("/login");
    } catch (error) {
      expect(error).toBeInstanceOf(Response);
      expect((error as Response).status).toBe(302);
    }
  });

  it("rejects unsupported redirect statuses", () => {
    expect(() => redirect("/login", { status: 200 as never })).toThrow(RangeError);
    expect(() => redirect("/login", { status: 200 as never })).toThrow(
      "Redirect status must be 301, 302, 303, 307, or 308",
    );
  });
});
