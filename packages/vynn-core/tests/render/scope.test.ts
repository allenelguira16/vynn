// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $scope } from "../../src/render/$scope";
import { HYDRATION_SCOPE_END_SSR_MARKER, HYDRATION_SCOPE_START_SSR_MARKER } from "../../src/const";
import { SSR_COMMENT } from "../../src/render/resolve-node";

describe("render/$scope.ts", () => {
  it("disposes scoped descendants when the scope's DOM range is unmounted", () => {
    const container = document.createElement("main");
    const onDispose = vi.fn();

    const unmount = renderToDOM(
      () =>
        $scope(() => {
          onDestroy(onDispose);
          return document.createTextNode("Scoped content");
        }),
      container,
    );

    expect(container.textContent).toBe("Scoped content");

    unmount();

    expect(onDispose).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);
  });


  it("renders an SSR marker range around scoped content", () => {
    const originalSSR = import.meta.env.SSR;
    const owner = createOwner(null);
    vi.stubEnv("SSR", true);

    try {
      const result = runWithOwner(owner, () => $scope(() => "Scoped SSR")) as unknown as [
        InstanceType<typeof SSR_COMMENT>,
        string,
        InstanceType<typeof SSR_COMMENT>,
      ];

      expect(result[0].value).toBe(HYDRATION_SCOPE_START_SSR_MARKER + ":0.");
      expect(result[1]).toBe("Scoped SSR");
      expect(result[2].value).toBe(HYDRATION_SCOPE_END_SSR_MARKER + ":0.");
    } finally {
      disposeOwner(owner);
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("renders transparently under an owner without an identity scope", () => {
    const owner = createOwner(null, { identity: false });
    const content = document.createTextNode("Unidentified scope");

    try {
      const result = runWithOwner(owner, () => $scope(() => content));
      expect(result).toBe(content);
    } finally {
      disposeOwner(owner);
    }
  });

  it("renders transparently when no owner is active", () => {
    const node = document.createTextNode("Unowned content");

    expect($scope(() => node)).toBe(node);
  });
});
