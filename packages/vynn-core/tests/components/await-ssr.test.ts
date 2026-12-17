import { describe, expect, it } from "vitest";

import { Await } from "../../src/components/await";
import { renderToServer } from "@vynn/server";

describe("components/Await server rendering", () => {
  it("renders children immediately when they do not suspend", async () => {
    const result = await renderToServer(
      () => Await({
        fallback: "Loading",
        children: "Ready",
      }),
      "string",
    );

    expect(result.body).toBe("Ready");
  });
});
