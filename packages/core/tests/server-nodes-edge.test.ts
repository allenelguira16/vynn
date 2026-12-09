import { describe, expect, it } from "vitest";
import { createOwner, runWithOwner } from "../src/life-cycle/owner";
import { NotReadyError } from "../src/reactivity/async/not-ready-error";
import {
  createSSRAsync,
  createSSRComment,
  createSSRNode,
  createSSRText,
  isSSRNode,
  resolveSSRChild,
  resolveSSRNodes,
  SSR_ASYNC,
  SSR_ELEMENT,
  SSR_TEXT
} from "../src/server/nodes";

describe("SSR node model edge cases", () => {
  it("exposes sibling and edge accessors and rejects invalid references", () => {
    const parent = createSSRNode("main");
    const first = createSSRText("first");
    const second = createSSRComment("second");
    parent.appendChild(first);
    parent.appendChild(second);

    expect(parent.firstChild).toBe(first);
    expect(parent.lastChild).toBe(second);
    expect(first.previousSibling).toBeNull();
    expect(first.nextSibling).toBe(second);
    expect(second.previousSibling).toBe(first);
    expect(second.nextSibling).toBeNull();

    const unrelated = createSSRText("unrelated");
    expect(() => parent.insertBefore(createSSRText("new"), unrelated)).toThrow(/reference node/);
    expect(() => parent.removeChild(unrelated)).toThrow(/not a child/);
    expect(() => parent.replaceChild(unrelated, unrelated)).toThrow(/not a child/);
  });

  it("rejects child insertion after raw content has been assigned", () => {
    const rawHTML = createSSRNode("div");
    rawHTML.innerHTML = "<b>raw</b>";
    expect(() => rawHTML.appendChild(createSSRText("child"))).toThrow(/raw content/);

    const rawText = createSSRNode("script");
    rawText.rawTextContent = "script text";
    expect(() => rawText.appendChild(createSSRText("child"))).toThrow(/raw content/);
  });

  it("distinguishes SSR node instances and resolves nested JSX-like values", () => {
    const element = createSSRNode("div");
    const text = createSSRText("text");

    expect(isSSRNode(element)).toBe(true);
    expect(isSSRNode({})).toBe(false);

    const nodes = resolveSSRNodes([
      null,
      undefined,
      true,
      false,
      "text",
      12,
      15n,
      () => [element, text]
    ]);

    expect(nodes[0]).toBeInstanceOf(SSR_TEXT);
    expect(nodes[3]).toBe(element);
    expect(nodes).toHaveLength(5);
    expect(() => resolveSSRNodes({})).toThrow(/not a JSX node/);
  });

  it("captures the active owner for deferred async server nodes", async () => {
    const owner = createOwner(null);
    let ready = false;
    let finish!: () => void;
    const pending = new Promise<void>(resolvePromise => { finish = resolvePromise; });

    const asyncNode = runWithOwner(owner, () => resolveSSRChild(() => {
      if (!ready) throw new NotReadyError(pending);
      return "resolved";
    }, () => [createSSRText("pending")]))[0];

    expect(asyncNode).toBeInstanceOf(SSR_ASYNC);
    const deferred = asyncNode as SSR_ASYNC;

    expect(runWithOwner(owner, () => deferred.fallback()[0])).toBeInstanceOf(SSR_TEXT);
    ready = true;
    finish();
    await expect(Promise.resolve().then(() => deferred.children())).resolves.toHaveLength(1);
  });

  it("creates async nodes that retain the fallback and pending promise list", () => {
    const promise = Promise.resolve();
    const node = createSSRAsync(
      () => [createSSRText("loading")],
      () => [createSSRText("ready")],
      [promise]
    );

    expect(node.promises).toEqual([promise]);
    expect(node.fallback()[0]).toBeInstanceOf(SSR_TEXT);
    expect(node.children()[0]).toBeInstanceOf(SSR_TEXT);
  });
});
