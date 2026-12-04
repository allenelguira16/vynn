// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { $insert } from "../../src/render/$insert";
import { $template } from "../../src/render/$template";
import type { JSX } from "../../src/types/jsx";

describe("dynamic template anchor resolution", () => {
  it("falls back to the DOM marker when the parent has no template descriptor", () => {
    const container = document.createElement("main");
    container.innerHTML = "<div>Static<!--$v~slot--></div>";
    const root = container.firstElementChild as HTMLDivElement;
    const inserted = document.createElement("strong");
    inserted.textContent = "Dynamic";

    const unmount = hydrateToDOM(() => {
      $insert(root, () => inserted as unknown as JSX.Element, "slot");
      return root;
    }, container);

    expect(root.textContent).toBe("StaticDynamic");
    expect(root.firstElementChild).toBe(inserted);
    expect(root.lastChild).toBeInstanceOf(Comment);
    expect((root.lastChild as Comment).data).toBe("$v~slot");

    unmount();
  });

  it("throws when a requested dynamic slot is absent from the compiled blueprint", () => {
    const container = document.createElement("main");
    container.innerHTML = "<div><!--$vknown--></div>";
    const createLayout = $template<HTMLDivElement>("<div><!--$vknown--></div>");

    expect(() =>
      hydrateToDOM(() => {
        const root = createLayout();
        $insert(root, () => "Dynamic", "missing");
        return root;
      }, container),
    ).toThrow('Missing compiled dynamic child slot "missing".');
  });
});
