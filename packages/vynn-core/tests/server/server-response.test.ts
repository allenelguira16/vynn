import { describe, expect, it } from "vitest";

import { setServerResponseStatus } from "../../src/runtime/server-response";

describe("runtime/server-response.ts", () => {
  it.each([199, 600, 200.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid response status %s",
    status => {
      expect(() => setServerResponseStatus(status)).toThrow(RangeError);
    },
  );
});
