import { describe, expect, it } from "vitest";

import { setServerResponseStatus } from "../../src/client/internal/server-response";

describe("client server-response entry", () => {
  it("does not attempt to mutate a server response in the browser", () => {
    expect(setServerResponseStatus(404)).toBe(false);
  });

  it("preserves server response status validation", () => {
    expect(() => setServerResponseStatus(199)).toThrow(RangeError);
    expect(() => setServerResponseStatus(600)).toThrow(RangeError);
    expect(() => setServerResponseStatus(404.5)).toThrow(RangeError);
  });
});
