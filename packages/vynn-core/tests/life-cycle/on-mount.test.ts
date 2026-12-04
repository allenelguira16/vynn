// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { onMount } from "../../src/life-cycle/on-mount";
import { disposeOwner } from "../../src/life-cycle/owner";
import { $cmpnt, rootNodes } from "../../src/render/$cmpnt";

describe("life-cycle/on-mount.ts", () => {
  it("runs after component evaluation and disposes its returned cleanup", () => {
    const calls: string[] = [];
    const component = $cmpnt(() => {
      calls.push("render");

      onMount(() => {
        calls.push("mount");
        return () => calls.push("cleanup");
      });

      return document.createTextNode("component");
    });

    const rendered = component();
    expect(Array.isArray(rendered)).toBe(true);

    const nodes = rendered as Node[];
    const marker = nodes[nodes.length - 1];
    const owner = rootNodes.get(marker);

    expect(calls).toEqual(["render", "mount"]);
    expect(owner).toBeDefined();

    disposeOwner(owner!);

    expect(calls).toEqual(["render", "mount", "cleanup"]);
  });

  it("does not register mount callbacks during SSR", () => {
    const originalSSR = import.meta.env.SSR;
    const callback = vi.fn();
    vi.stubEnv("SSR", true);

    try {
      expect(() => onMount(callback)).not.toThrow();
      expect(callback).not.toHaveBeenCalled();
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("requires an active component owner", () => {
    expect(() => onMount(vi.fn())).toThrow(
      "onMount must be called within a component",
    );
  });
});
