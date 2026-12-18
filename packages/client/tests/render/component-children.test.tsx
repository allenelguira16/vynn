// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { onDestroy, $state } from "@vynn/reactivity";
import { $cmpnt, $if, $insert } from "@vynn/render";
import type { JSX } from "@vynn/render";

describe("component children slots", () => {
  it("keeps children as rendered JSX while dynamic child values update independently", () => {
    const container = document.createElement("div");
    const value = $state("First");
    let capturedChildren!: JSX.Element;
    let childCreated = 0;
    let childDestroyed = 0;

    const StableChild = $cmpnt(() => {
      childCreated++;
      onDestroy(() => childDestroyed++);
      return document.createElement("strong");
    });

    const Card = $cmpnt((props: { children?: JSX.Element }) => {
      capturedChildren = props.children!;
      const section = document.createElement("section");
      $insert(section, () => props.children);
      return section;
    });

    const unmount = renderToDOM(() => {
      const dynamicChild = $if(
        () => true,
        () => (() => value.value) as unknown as JSX.Element,
      );
      const stableChild = StableChild();
      return Card({ children: [dynamicChild, stableChild] });
    }, container);

    const children = capturedChildren as JSX.Element[];
    expect(Array.isArray(children)).toBe(true);
    expect(Array.isArray(children[0])).toBe(true);
    expect(typeof children[0]).not.toBe("function");
    expect(container.textContent).toBe("First");
    expect(childCreated).toBe(1);
    expect(childDestroyed).toBe(0);

    value.value = "Second";

    expect(container.textContent).toBe("Second");
    expect(childCreated).toBe(1);
    expect(childDestroyed).toBe(0);

    unmount();

    expect(container.childNodes).toHaveLength(0);
    expect(childDestroyed).toBe(1);
  });
});
