// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { $insert } from "../../src/render/$insert";
import { $template } from "../../src/render/$template";
import { $text } from "../../src/render/$text";

describe("client/hydration.ts", () => {
  it("reuses and synchronizes a server-rendered text node", () => {
    const root = document.createElement("div");
    const serverText = document.createTextNode("server text");
    root.appendChild(serverText);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unmount = hydrateToDOM(() => $text("client text"), root);

    expect(root.firstChild).toBe(serverText);
    expect(serverText.data).toBe("client text");
    expect(warn).toHaveBeenCalled();

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("hydrates template children from template.content and cleans them up", () => {
    const root = document.createElement("div");
    const serverTemplate = document.createElement("template");
    serverTemplate.innerHTML = "<span>server content</span>";
    const serverSpan = serverTemplate.content.firstElementChild;
    root.append(serverTemplate);

    let template!: HTMLTemplateElement;
    const unmount = hydrateToDOM(() => {
      template = $template<HTMLTemplateElement>("<template>", { dynamic: true })();
      $insert(
        template,
        () => $template<HTMLSpanElement>("<span>server content</span>", { dynamic: true })(),
      );
      return template;
    }, root);

    expect(template).toBe(serverTemplate);
    expect(template.childNodes).toHaveLength(0);
    expect(template.content.firstElementChild).toBe(serverSpan);

    unmount();
    expect(root.childNodes).toHaveLength(0);
    expect(template.content.childNodes).toHaveLength(0);
  });

  it("statically hydrates and synchronizes nodes inside template.content", () => {
    const root = document.createElement("div");
    root.innerHTML = "<template><span>server text</span></template>";
    const serverTemplate = root.firstElementChild as HTMLTemplateElement;
    const serverSpan = serverTemplate.content.firstElementChild;

    const unmount = hydrateToDOM(
      () => $template<HTMLTemplateElement>(
        "<template><span>client text</span></template>",
      )(),
      root,
    );

    expect(root.firstElementChild).toBe(serverTemplate);
    expect(serverTemplate.content.firstElementChild).toBe(serverSpan);
    expect(serverSpan?.textContent).toBe("client text");

    unmount();
    expect(root.childNodes).toHaveLength(0);
  });

  it("does not claim children inside streamed patch template envelopes", () => {
    const root = document.createElement("div");
    const patch = document.createElement("template");
    patch.setAttribute("data-patch", "0");
    patch.innerHTML = "<aside>unclaimed patch</aside>";

    const serverSpan = document.createElement("span");
    serverSpan.textContent = "hydrated app node";
    root.append(patch, serverSpan);

    const unmount = hydrateToDOM(
      () => $template<HTMLSpanElement>("<span>hydrated app node</span>")(),
      root,
    );

    expect(root.children).toHaveLength(2);
    expect(root.children[0]).toBe(patch);
    expect(root.children[1]).toBe(serverSpan);

    unmount();
    expect(root.children).toHaveLength(1);
    expect(root.firstElementChild).toBe(patch);
  });

  it("disposes the partial owner when initial hydration throws", () => {
    const root = document.createElement("div");
    root.innerHTML = "<span>Server-rendered content</span>";
    const cleanup = vi.fn();
    const failure = new Error("component initialization failed");

    expect(() =>
      hydrateToDOM(() => {
        onDestroy(cleanup);
        throw failure;
      }, root),
    ).toThrow(failure);

    expect(cleanup).toHaveBeenCalledOnce();
    expect(root.innerHTML).toBe("<span>Server-rendered content</span>");
  });

});
