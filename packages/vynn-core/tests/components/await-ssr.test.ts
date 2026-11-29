import { describe, expect, it } from "vitest";

import { Await } from "../../src/components/await";
import { renderToServer } from "../../src/server/render-to-server";

describe("components/Await server rendering", () => {
  it("renders children immediately when they do not suspend", () => {
    const result = renderToServer(
      () => Await({
        fallback: "Loading",
        children: "Ready",
      }),
      "sync",
    );

    expect(result.body).toBe("Ready");
  });
});
