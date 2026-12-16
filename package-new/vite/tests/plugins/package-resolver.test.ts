import { describe, expect, it } from "vitest";

import { vynnPackageResolverPlugin } from "../../src/plugins/package-resolver.ts";

describe("Vynn package resolver", () => {
  it("maps the public framework import to the rewrite workspace package", async () => {
    const plugin = vynnPackageResolverPlugin();
    const resolveId = plugin.resolveId;
    if (typeof resolveId !== "function") throw new Error("Expected a resolveId hook.");

    const resolved = await resolveId.call({
      resolve: async (source: string) => ({ id: source }),
    } as never, "vynn", undefined, {});

    expect(resolved).toEqual({ id: "vynn-rewrite" });
  });

  it("maps runtime subpaths to their standalone packages", async () => {
    const plugin = vynnPackageResolverPlugin();
    const resolveId = plugin.resolveId;
    if (typeof resolveId !== "function") throw new Error("Expected a resolveId hook.");

    const resolved = await resolveId.call({
      resolve: async (source: string) => ({ id: source }),
    } as never, "vynn/server", undefined, {});

    expect(resolved).toEqual({ id: "@vynn/server" });
  });

  it("leaves unknown imports untouched", async () => {
    const plugin = vynnPackageResolverPlugin();
    const resolveId = plugin.resolveId;
    if (typeof resolveId !== "function") throw new Error("Expected a resolveId hook.");

    const resolved = await resolveId.call({} as never, "other-package", undefined, {});
    expect(resolved).toBeNull();
  });
});
