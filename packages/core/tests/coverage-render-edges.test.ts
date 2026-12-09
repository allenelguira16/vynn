/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { hydrateToDOM } from "../src/client/hydrate-to-dom";
import { renderToDOM } from "../src/client/render-to-dom";
import { createOwner, disposeOwner, runWithOwner } from "../src/life-cycle/owner";
import { $state } from "../src/reactivity/state";
import { $nodes } from "../src/render/nodes";
import { $template } from "../src/render/template";
import { SSR_TEXT } from "../src/server/nodes";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("dynamic node range edge coverage", () => {
  it("flattens nested accessors, fragments, primitives, and ignores unsupported values", () => {
    const target = document.createElement("main");
    const fragment = document.createDocumentFragment();
    const strong = document.createElement("strong");
    const emphasis = document.createElement("em");
    strong.textContent = "node";
    emphasis.textContent = "fragment";
    fragment.append(strong, emphasis);

    const content = $state<unknown>([
      "first",
      null,
      true,
      [false, () => [2, 3n, { ignored: true }]],
      fragment
    ]);

    const dispose = renderToDOM(() => $nodes(() => content.value), target);
    const firstText = target.childNodes[1];

    expect(target.textContent).toBe("first23nodefragment");
    expect(fragment.childNodes).toHaveLength(0);

    content.value = [
      "updated",
      undefined,
      false,
      [() => ["next"]],
      strong
    ];

    expect(target.textContent).toBe("updatednextnode");
    expect(target.childNodes[1]).toBe(firstText);
    expect(target.contains(emphasis)).toBe(false);

    dispose();
    expect(target.childNodes).toHaveLength(0);
  });

  it("reconciles a supplied range and disposes its mounted contents", () => {
    const parent = document.createElement("main");
    const start = document.createTextNode("");
    const current = document.createTextNode("old");
    const end = document.createTextNode("");
    parent.append(start, current, end);

    const owner = createOwner(null);
    runWithOwner(owner, () => {
      $nodes(
        () => "updated",
        { start, end, nodes: [current] },
        owner
      );
    });

    expect(current.data).toBe("updated");
    expect(Array.from(parent.childNodes)).toEqual([start, current, end]);

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });

  it("cleans up partially detached ranges without assuming both anchors share a parent", () => {
    const start = document.createTextNode("");
    const end = document.createTextNode("");
    const fragment = document.createDocumentFragment();
    fragment.appendChild(end);

    const owner = createOwner(null);
    runWithOwner(owner, () => {
      $nodes(
        () => [],
        { start, end, nodes: [] },
        owner
      );
    });

    disposeOwner(owner);
    expect(end.parentNode).toBeNull();
    expect(start.parentNode).toBeNull();
  });

  it("uses the server-node resolver when SSR mode is enabled", () => {
    vi.stubEnv("SSR", true);

    const nodes = $nodes(() => ["server", 42]) as unknown as SSR_TEXT[];
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toBeInstanceOf(SSR_TEXT);
    expect(nodes[0]!.value).toBe("server");
    expect(nodes[1]!.value).toBe("42");
  });

  it("throws a clear error when no DOM document is available", () => {
    vi.stubEnv("SSR", false);
    vi.stubGlobal("document", undefined);

    expect(() => $nodes(() => "missing document"))
      .toThrow(/requires a DOM document/);
  });
});

describe("hydration fallback edge coverage", () => {
  it("falls back when the server is missing an expected text node", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p></p></section>";

    const App = () => $template<HTMLElement>(
      "<section><p>client text</p></section>"
    )();

    const dispose = hydrateToDOM(App, host);

    expect(host.textContent).toBe("client text");
    expect(host.querySelector("p")?.firstChild?.nodeType).toBe(Node.TEXT_NODE);

    dispose();
  });
});
