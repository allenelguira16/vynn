import { describe, expect, it } from "vitest";

import * as router from "../src/index";

describe("router package exports", () => {
  it("exposes the public router, navigation, history, and file-routing APIs", () => {
    expect(router.createRouter).toBeTypeOf("function");
    expect(router.createMemoryHistory).toBeTypeOf("function");
    expect(router.createBrowserHistory).toBeTypeOf("function");
    expect(router.toFileRouter).toBeTypeOf("function");
    expect(router.Router).toBeTypeOf("function");
    expect(router.Link).toBeTypeOf("function");
    expect(router.isActiveRoute).toBeTypeOf("function");
    expect(router.navigate).toBeTypeOf("function");
    expect(router.replace).toBeTypeOf("function");
    expect(router.redirect).toBeTypeOf("function");
    expect(router.$location).toBeDefined();
    expect(router.$params).toBeDefined();
    expect(router.$search).toBeDefined();
  });
});
