import { describe, expect, it } from "vitest";
import * as client from "../src";

describe("@vynn/client package surface", () => {
  it("exports browser rendering and hydration entrypoints", () => {
    expect(client.renderToDOM).toBeTypeOf("function");
    expect(client.hydrateToDOM).toBeTypeOf("function");
  });

  it("exports the client server-function runtime", () => {
    expect(client.createServerReference).toBeTypeOf("function");
  });
});
