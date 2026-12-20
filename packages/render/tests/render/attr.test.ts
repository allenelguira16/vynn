// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { $state, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { $attr } from "@vynn/render";

describe("$attr", () => {
  it("applies literal attributes without creating a reactive computation", () => {
    const owner = createOwner(null, { identity: false });
    const element = document.createElement("td");

    runWithOwner(owner, () => {
      $attr(element, "class", "font-mono");
    });

    expect(element.getAttribute("class")).toBe("font-mono");
    expect(owner.children).toBeUndefined();

    disposeOwner(owner);
  });

  it("keeps accessor attributes reactive", () => {
    const owner = createOwner(null, { identity: false });
    const element = document.createElement("div");
    const title = $state("before");

    runWithOwner(owner, () => {
      $attr(element, "title", () => title.value);
    });

    expect(element.getAttribute("title")).toBe("before");
    expect(owner.children).toHaveLength(1);

    title.value = "after";

    expect(element.getAttribute("title")).toBe("after");

    disposeOwner(owner);
  });
});
