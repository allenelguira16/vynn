import { createOwner, disposeOwner, getOwner, onMount, runWithOwner } from "@vynn/reactivity";
import { describe, expect, it, vi } from "vitest";

import { $mount } from "../../src/render/$mount";

describe("render/$mount.ts", () => {
  it("invokes components in the current Owner and isolates nested mount registrations", () => {
    vi.stubEnv("SSR", false);

    try {
      const owner = createOwner(null);
      const mounted: string[] = [];
      const disposed: string[] = [];
      let componentOwner: ReturnType<typeof getOwner> = null;

      const result = runWithOwner(owner, () =>
        $mount(() => {
          componentOwner = getOwner();
          onMount(() => {
            mounted.push("parent");
            return () => disposed.push("parent");
          });

          return $mount(() => {
            onMount(() => {
              mounted.push("child");
              return () => disposed.push("child");
            });
            return "child" as never;
          });
        }),
      );

      expect(componentOwner).toBe(owner);
      expect(result).toBe("child");
      expect(mounted).toEqual(["child", "parent"]);

      disposeOwner(owner);
      expect(disposed).toEqual(["child", "parent"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("discards mount registrations when component invocation throws", () => {
    const owner = createOwner(null);
    const mounted = vi.fn();
    const failure = new Error("component failed");

    expect(() =>
      runWithOwner(owner, () =>
        $mount(() => {
          onMount(mounted);
          throw failure;
        }),
      ),
    ).toThrow(failure);

    expect(mounted).not.toHaveBeenCalled();
    expect(owner.mount).toHaveLength(0);
    disposeOwner(owner);
  });
});
