// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { createOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $text } from "../../src/render/$text";
import { isCreatingHeadElement, withHeadElementCreation } from "../../src/render/head-element-context";

describe("render/$text.ts", () => {
  it("creates a text node for ordinary client text", () => {
    const node = $text("Hello Vynn");

    expect(node).toBeInstanceOf(Text);
    expect((node as Text).data).toBe("Hello Vynn");
  });

  it("creates title text inside the head-element scope", () => {
    const owner = createOwner(null);

    const node = runWithOwner(owner, () =>
      withHeadElementCreation(() => {
        expect(isCreatingHeadElement()).toBe(true);
        return $text("Vynn title");
      }),
    );

    expect(node).toBeInstanceOf(Text);
    expect((node as Text).data).toBe("Vynn title");
    expect(isCreatingHeadElement()).toBe(false);
  });

  it("evaluates head-element text normally when there is no owner", () => {
    expect(withHeadElementCreation(() => isCreatingHeadElement())).toBe(false);
  });
});
