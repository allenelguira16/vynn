// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { createOwner, runWithOwner } from "@vynn/reactivity/lifecycle";
import { $text } from "@vynn/render/internal/render/$text";
import { isCreatingTitleText, withTitleText } from "@vynn/render/internal/render/title-text-context";

describe("render/$text.ts", () => {
  it("creates a text node for ordinary client text", () => {
    const node = $text("Hello Vynn");

    expect(node).toBeInstanceOf(Text);
    expect((node as Text).data).toBe("Hello Vynn");
  });

  it("creates title text inside the title-text scope", () => {
    const owner = createOwner(null);

    const node = runWithOwner(owner, () =>
      withTitleText(() => {
        expect(isCreatingTitleText()).toBe(true);
        return $text("Vynn title");
      }),
    );

    expect(node).toBeInstanceOf(Text);
    expect((node as Text).data).toBe("Vynn title");
    expect(isCreatingTitleText()).toBe(false);
  });

  it("evaluates title-text callbacks normally when there is no owner", () => {
    expect(withTitleText(() => isCreatingTitleText())).toBe(false);
  });
});
