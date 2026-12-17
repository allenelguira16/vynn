import { describe, expect, it } from "vitest";
import * as server from "../src";
import * as node from "../src/server/node";

describe("@vynn/server package surface", () => {
  it("exports SSR, middleware, and request-context APIs", () => {
    expect(server.renderToServer).toBeTypeOf("function");
    expect(server.createMiddlewareHandler).toBeTypeOf("function");
    expect(server.getRequestContext).toBeTypeOf("function");
  });

  it("exports the Node adapter from its separate entrypoint", () => {
    expect(node.createListener).toBeTypeOf("function");
    expect(node.toWebRequest).toBeTypeOf("function");
  });
});
