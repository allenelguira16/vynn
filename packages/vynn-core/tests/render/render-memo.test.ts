// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $renderMemo } from "../../src/render/$render-memo";
import { $state } from "../../src/reactivity/state";

describe("render/$render-memo.ts", () => {
  it("updates root-level dynamic output without allocating a DOM range", () => {
    const container = document.createElement("div");
    const value = $state("first");

    const unmount = renderToDOM(
      () => $renderMemo(() => value.value),
      container,
    );

    expect(container.childNodes).toHaveLength(1);
    expect(container.textContent).toBe("first");

    const previous = container.firstChild;
    value.value = "second";

    expect(container.childNodes).toHaveLength(1);
    expect(container.textContent).toBe("second");
    expect(container.firstChild).not.toBe(previous);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reconciles multiple memo outputs around stable root siblings", () => {
    const container = document.createElement("div");
    const first = $state("left");
    const second = $state("right");
    const staticNode = document.createElement("i");

    const unmount = renderToDOM(
      () => [
        $renderMemo(() => first.value),
        staticNode,
        $renderMemo(() => second.value),
      ],
      container,
    );

    expect([...container.childNodes]).toHaveLength(3);
    expect(container.textContent).toBe("leftright");

    first.value = "updated-left";
    expect([...container.childNodes]).toHaveLength(3);
    expect(container.firstChild?.textContent).toBe("updated-left");
    expect(container.childNodes[1]).toBe(staticNode);

    second.value = "updated-right";
    expect([...container.childNodes]).toHaveLength(3);
    expect(container.lastChild?.textContent).toBe("updated-right");
    expect(container.childNodes[1]).toBe(staticNode);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });
});
