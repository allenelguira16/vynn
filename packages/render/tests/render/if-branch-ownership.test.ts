// @vitest-environment jsdom

import { createOwner, createStateValue, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { describe, expect, it, vi } from "vitest";

import { $if } from "../../src/render/$if";
import { hasRegisteredOwnerNode } from "../../src/render/$cmpnt.util";

describe("render/$if.ts branch ownership", () => {
  it("registers text nodes created by a short-circuit branch update", async () => {
    const owner = createOwner(null);
    const value = createStateValue<unknown>(null);
    const rendered = runWithOwner(owner, () =>
      $if(() => value.value, () => document.createElement("strong")),
    );
    const parent = document.createElement("div");

    parent.append(...(rendered as unknown as Node[]));
    expect(parent.textContent).toBe("");

    value.value = 0;

    let text: Text | undefined;
    await vi.waitFor(() => {
      text = Array.from(parent.childNodes).find(
        (node): node is Text => node.nodeType === Node.TEXT_NODE && node.textContent === "0",
      );
      expect(text).toBeDefined();
    });

    expect(hasRegisteredOwnerNode(text!)).toBe(true);

    value.value = null;
    await vi.waitFor(() => expect(parent.textContent).toBe(""));
    expect(text!.parentNode).toBeNull();
    expect(hasRegisteredOwnerNode(text!)).toBe(false);

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });
});
