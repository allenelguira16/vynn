import { describe, expect, it } from "vitest";

import { Await } from "../../src/components/await";
import { renderToServer } from "../../src/server/render-to-server";
import { $state } from "../../src/reactivity/state";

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
  it("collects suspended child resources and renders them after resolution", async () => {
    const result = await renderToServer(() => {
      const value = $state(() => Promise.resolve("Server value"));
      return Await({
        fallback: "Loading",
        get children() {
          return `Resolved: ${value.value}`;
        },
      });
    }, "string");

    expect(result.body).toContain("Resolved: Server value");
    expect(result.body).not.toContain("Loading");
  });
});
