// @vitest-environment jsdom

import { createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { describe, expect, it } from "vitest";

import type { JSX } from "../../src/types/jsx";
import { $scope } from "../../src/render/$scope";

describe("render/$scope.ts", () => {
  it("removes nested scope ranges and their surrounding siblings on owner disposal", () => {
    const owner = createOwner(null);
    const host = document.createElement("div");

    const rendered = runWithOwner(owner, () =>
      $scope(() => {
        const before = document.createElement("strong");
        before.textContent = "before";

        const nested = $scope(() => {
          const content = document.createElement("span");
          content.textContent = "nested";
          return content;
        });

        const after = document.createElement("em");
        after.textContent = "after";

        return [before, nested, after] as unknown as JSX.Element;
      }),
    );

    const flattenNodes = (value: JSX.Element): Node[] => {
      if (Array.isArray(value)) {
        return value.flatMap((child) => flattenNodes(child as JSX.Element));
      }

      return [value as unknown as Node];
    };

    host.append(...flattenNodes(rendered));

    expect(host.textContent).toBe("beforenestedafter");
    expect(host.querySelector("strong")).not.toBeNull();
    expect(host.querySelector("span")).not.toBeNull();
    expect(host.querySelector("em")).not.toBeNull();

    disposeOwner(owner);

    expect(host.childNodes).toHaveLength(0);
  });
});
