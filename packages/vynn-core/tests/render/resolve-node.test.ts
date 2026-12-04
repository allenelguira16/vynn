// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { withHydration } from "../../src/client/hydration";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "../../src/life-cycle/owner";
import { getCurrentDOMNamespace, SVG_NAMESPACE, withDOMNamespace } from "../../src/render/namespace";
import {
  createSSRComment,
  createSSRDeferred,
  createSSRNode,
  createSSRText,
  resolveElement,
  resolveElementString,
  resolveSSRChild,
  SSR_COMMENT,
  SSR_DEFERRED,
  SSR_TEXT,
} from "../../src/render/resolve-node";
import { NotReadyError } from "../../src/reactivity/async/not-ready-error";
import type { JSX } from "../../src/types/jsx";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("render/resolve-node.ts", () => {
  it("maintains SSR parent, sibling, and child relationships while moving nodes", () => {
    const parent = createSSRNode("div");
    const otherParent = createSSRNode("aside");
    const first = createSSRText("first");
    const second = createSSRComment("second");

    expect(parent.firstChild).toBeNull();
    expect(parent.lastChild).toBeNull();
    expect(first.nextSibling).toBeNull();
    expect(first.previousSibling).toBeNull();

    parent.appendChild(first);
    parent.appendChild(second);

    expect(parent.firstChild).toBe(first);
    expect(parent.lastChild).toBe(second);
    expect(first.nextSibling).toBe(second);
    expect(second.previousSibling).toBe(first);
    expect(first.previousSibling).toBeNull();
    expect(second.nextSibling).toBeNull();

    parent.insertBefore(first, first);
    expect(parent.children).toEqual([first, second]);

    otherParent.appendChild(second);
    expect(parent.children).toEqual([first]);
    expect(second.parent).toBe(otherParent);
    expect(otherParent.firstChild).toBe(second);

    otherParent.removeChild(first);
    expect(otherParent.children).toEqual([second]);

    otherParent.removeChild(second);
    expect(second.parent).toBeNull();
    expect(otherParent.lastChild).toBeNull();
  });

  it("returns null siblings when a node is detached from its parent's child list", () => {
    const parent = createSSRNode("div");
    const child = createSSRText("detached");

    child.parent = parent;
    expect(child.nextSibling).toBeNull();
    expect(child.previousSibling).toBeNull();
  });

  it("rejects inserting before a node that is not a child", () => {
    const parent = createSSRNode("div");
    const reference = createSSRText("elsewhere");

    expect(() => parent.insertBefore(createSSRText("new"), reference)).toThrow(
      "The reference node is not a child of this node.",
    );
  });

  it("resolves client primitives, nodes, arrays, and nested function children", () => {
    const existing = document.createElement("span");
    const result = resolveElement([
      "before",
      () => [2, existing],
      false,
      null,
    ] as unknown as JSX.Element);

    expect(result).toHaveLength(5);
    expect(result[0]).toBeInstanceOf(Text);
    expect(result[0]?.textContent).toBe("before");
    expect(result[1]).toBeInstanceOf(Text);
    expect(result[1]?.textContent).toBe("2");
    expect(result[2]).toBe(existing);
    expect(result[3]).toBeInstanceOf(Text);
    expect(result[3]?.textContent).toBe("");
    expect(result[4]).toBeInstanceOf(Text);
    expect(result[4]?.textContent).toBe("");
    expect(resolveElement(undefined)[0]?.textContent).toBe("");
  });

  it("resolves SSR primitives, functions, arrays, and existing server nodes", () => {
    const element = createSSRNode("span");
    const result = resolveElementString(
      (() => [1, () => "two", false, element]) as unknown as JSX.Element,
    );

    expect(result).toHaveLength(3);
    expect(result[0]).toBeInstanceOf(SSR_TEXT);
    expect((result[0] as SSR_TEXT).value).toBe("1");
    expect((result[1] as SSR_TEXT).value).toBe("two");
    expect(result[2]).toBe(element);
    expect(resolveElementString(null)).toEqual([]);
    expect(resolveElementString(false)).toEqual([]);
  });

  it("reuses and synchronizes claimed server text during hydration", () => {
    const root = document.createElement("main");
    const serverText = document.createTextNode("server");
    root.appendChild(serverText);

    withHydration(() => {
      const [resolved] = resolveElement("client");
      expect(resolved).toBe(serverText);
      expect(serverText.data).toBe("client");
    }, root);
  });

  it("turns a suspended SSR child into deferred work that retains its promise", () => {
    vi.stubEnv("SSR", true);

    let pending = true;
    const promise = Promise.resolve();
    const child = () => {
      if (pending) throw new NotReadyError(promise);
      return createSSRText("ready") as unknown as JSX.Element;
    };

    const [resolved] = resolveSSRChild(child as unknown as () => JSX.Element);

    expect(resolved).toBeInstanceOf(SSR_DEFERRED);
    expect((resolved as SSR_DEFERRED).promises).toEqual([promise]);

    pending = false;
    expect((resolved as SSR_DEFERRED).children()[0]).toBeInstanceOf(SSR_TEXT);
    expect(((resolved as SSR_DEFERRED).children()[0] as SSR_TEXT).value).toBe("ready");
  });

  it("rethrows non-suspension errors from SSR children", () => {
    vi.stubEnv("SSR", true);
    const failure = new Error("render failed");

    expect(() => resolveSSRChild(() => {
      throw failure;
    })).toThrow(failure);
  });

  it("captures owner and namespace for deferred SSR rendering", () => {
    vi.stubEnv("SSR", true);
    const owner = createOwner(null);
    let renderedOwner: ReturnType<typeof getOwner> = null;
    let renderedNamespace = "";

    const deferred = runWithOwner(owner, () =>
      withDOMNamespace(SVG_NAMESPACE, () =>
        createSSRDeferred(() => {
          renderedOwner = getOwner();
          renderedNamespace = getCurrentDOMNamespace();
          return [];
        }, []),
      ),
    );

    deferred.children();

    expect(renderedOwner).toBe(owner);
    expect(renderedNamespace).toBe(SVG_NAMESPACE);
    disposeOwner(owner);
  });

  it("preserves comment node identity and value", () => {
    const comment = createSSRComment("slot");

    expect(comment).toBeInstanceOf(SSR_COMMENT);
    expect(comment.value).toBe("slot");
  });
});
