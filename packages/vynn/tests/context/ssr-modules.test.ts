import { describe, expect, it } from "vitest";

import {
  getSsrModuleContext,
  initializeSsrModuleContext,
  registerSsrModule,
} from "@vynn/render/internal/context/ssr-modules";
import { createOwner, runWithOwner } from "@vynn/reactivity/internal/life-cycle/owner";

describe("context/ssr-modules.ts", () => {
  it("collects module IDs across descendant owners", () => {
    const root = createOwner();

    runWithOwner(root, () => {
      initializeSsrModuleContext();
      registerSsrModule("src/App.tsx");

      const child = createOwner();
      runWithOwner(child, () => {
        registerSsrModule("src/routes/home.tsx");
        registerSsrModule(undefined);
      });

      expect([...getSsrModuleContext()]).toEqual([
        "src/App.tsx",
        "src/routes/home.tsx",
      ]);
    });
  });

  it("keeps module registries isolated between render roots", () => {
    const firstRoot = createOwner();
    const secondRoot = createOwner();

    runWithOwner(firstRoot, () => {
      initializeSsrModuleContext();
      registerSsrModule("first.tsx");
    });

    runWithOwner(secondRoot, () => {
      initializeSsrModuleContext();
      registerSsrModule("second.tsx");
      expect([...getSsrModuleContext()]).toEqual(["second.tsx"]);
    });

    runWithOwner(firstRoot, () => {
      expect([...getSsrModuleContext()]).toEqual(["first.tsx"]);
    });
  });

  it("does not replace a registry that has already been initialized", () => {
    const root = createOwner();
    const existing = new Set(["existing.tsx"]);

    runWithOwner(root, () => {
      initializeSsrModuleContext(existing);
      initializeSsrModuleContext(new Set(["replacement.tsx"]));

      expect(getSsrModuleContext()).toBe(existing);
      expect([...getSsrModuleContext()]).toEqual(["existing.tsx"]);
    });
  });

  it("requires an active owner when reading the registry", () => {
    expect(() => getSsrModuleContext()).toThrow(
      "getSsrModuleIds must be called within an active SSR owner",
    );
  });
});
