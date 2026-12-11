import { describe, expect, it } from "vitest";

import { Await } from "../../src/components/await";
import { renderToServer } from "../../src/server/render-to-server";

describe("components/Await server rendering", () => {
  it("renders children immediately when they do not suspend", async () => {
    const result = await renderToServer(
      () => Await({
        fallback: "Loading",
        children: "Ready",
      }),
      "string",
    );

    expect(result.body).toContain("Ready");
    expect(result.body).toMatch(
      /<!--vynn:scope:start:[^>]+-->Ready<!--vynn:scope:end:[^>]+-->/,
    );
  });
});
