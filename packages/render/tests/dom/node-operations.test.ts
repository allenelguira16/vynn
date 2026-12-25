// @vitest-environment jsdom

import { createOwner, disposeOwner } from "@vynn/reactivity";
import { describe, expect, it, vi } from "vitest";

import type { RenderHost, RenderNode, RenderNodeKind } from "../../src/host";
import { withRenderHost } from "../../src/host";
import {
  appendRenderNode,
  createRenderComment,
  createRenderFragment,
  createRenderText,
  getRenderElementName,
  getRenderElementNamespace,
  getRenderNodeFirstChild,
  getRenderNodeKind,
  getRenderNodeNextSibling,
  getRenderNodeParent,
  getRenderNodePreviousSibling,
  getRenderNodeText,
  insertRenderNodeBefore,
  isRenderNode,
  isRenderTextNode,
  removeRenderNode,
  setRenderText,
} from "../../src/dom/node-operations";

type FakeNode = {
  kind: RenderNodeKind;
  parent: FakeNode | null;
  children: FakeNode[];
  value: string;
  name: string;
  namespace: string | null;
};

function createFakeHost(): { host: RenderHost; createNode(kind: RenderNodeKind, name?: string): FakeNode } {
  const known = new WeakSet<object>();
  const createNode = (kind: RenderNodeKind, name = ""): FakeNode => {
    const node: FakeNode = {
      kind,
      parent: null,
      children: [],
      value: "",
      name,
      namespace: kind === "element" ? "urn:test" : null,
    };
    known.add(node);
    return node;
  };

  const detach = (node: FakeNode) => {
    const parent = node.parent;
    if (!parent) return;
    const index = parent.children.indexOf(node);
    if (index >= 0) parent.children.splice(index, 1);
    node.parent = null;
  };

  const host: RenderHost = {
    platform: "client",
    nodes: {
      isNode: (value): value is RenderNode =>
        value !== null && typeof value === "object" && known.has(value),
      kind: (node) => (node as FakeNode).kind,
      createElement: (name) => createNode("element", name),
      createText: (value) => {
        const node = createNode("text");
        node.value = value;
        return node;
      },
      createComment: (value) => {
        const node = createNode("comment");
        node.value = value;
        return node;
      },
      createFragment: () => createNode("fragment"),
      parent: (node) => (node as FakeNode).parent,
      firstChild: (node) => (node as FakeNode).children[0] ?? null,
      nextSibling: (node) => {
        const current = node as FakeNode;
        const siblings = current.parent?.children ?? [];
        return siblings[siblings.indexOf(current) + 1] ?? null;
      },
      previousSibling: (node) => {
        const current = node as FakeNode;
        const siblings = current.parent?.children ?? [];
        return siblings[siblings.indexOf(current) - 1] ?? null;
      },
      insertBefore: (parent, child, before) => {
        const target = parent as FakeNode;
        const moving = child as FakeNode;
        detach(moving);
        const index = before ? target.children.indexOf(before as FakeNode) : -1;
        if (index < 0) target.children.push(moving);
        else target.children.splice(index, 0, moving);
        moving.parent = target;
      },
      remove: (node) => detach(node as FakeNode),
      text: (node) => (node as FakeNode).value,
      setText: (node, value) => { (node as FakeNode).value = value; },
      elementName: (node) => (node as FakeNode).name,
      namespace: (node) => (node as FakeNode).namespace,
    },
  };

  return { host, createNode };
}

describe("dom/node-operations.ts", () => {
  it("uses native DOM operations when no RenderHost is installed", () => {
    const parent = document.createElement("div");
    const first = document.createTextNode("first");
    const second = document.createElementNS("urn:test", "item");
    const third = document.createTextNode("third");

    appendRenderNode(parent, first);
    insertRenderNodeBefore(parent, third, null);
    insertRenderNodeBefore(parent, second, third);

    expect(getRenderNodeParent(second)).toBe(parent);
    expect(getRenderNodeFirstChild(parent)).toBe(first);
    expect(getRenderNodeNextSibling(first)).toBe(second);
    expect(getRenderNodePreviousSibling(third)).toBe(second);
    expect(getRenderNodeKind(second)).toBe("element");
    expect(isRenderNode(second)).toBe(true);
    expect(getRenderElementName(second)).toBe("item");
    expect(getRenderElementNamespace(second)).toBe("urn:test");

    setRenderText(first, "updated");
    expect(getRenderNodeText(first)).toBe("updated");
    expect(isRenderTextNode(first)).toBe(true);

    removeRenderNode(second);
    expect([...parent.childNodes]).toEqual([first, third]);

    const text = createRenderText("new");
    const comment = createRenderComment("anchor");
    const fragment = createRenderFragment();
    expect(text.data).toBe("new");
    expect(comment.data).toBe("anchor");
    expect(fragment.nodeType).toBe(Node.DOCUMENT_FRAGMENT_NODE);
  });

  it("classifies unknown server-side values without requiring a browser Node global", () => {
    const value = Object.create(null) as Node;
    vi.stubGlobal("Node", undefined);

    try {
      expect(getRenderNodeKind(value)).toBe("other");
      expect(isRenderNode(value)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("routes operations through an opaque RenderHost", () => {
    const owner = createOwner(null);
    const { host, createNode } = createFakeHost();
    const parent = createNode("element", "list");
    const first = createNode("text");
    const second = createNode("text");

    withRenderHost(owner, host, () => {
      appendRenderNode(parent as unknown as Node, first as unknown as Node);
      insertRenderNodeBefore(
        parent as unknown as Node,
        second as unknown as Node,
        first as unknown as Node,
      );

      expect(getRenderNodeParent(first as unknown as Node)).toBe(parent);
      expect(getRenderNodeFirstChild(parent as unknown as Node)).toBe(second);
      expect(getRenderNodeNextSibling(second as unknown as Node)).toBe(first);
      expect(getRenderNodePreviousSibling(first as unknown as Node)).toBe(second);
      expect(getRenderNodeKind(first as unknown as Node)).toBe("text");
      expect(isRenderNode(first)).toBe(true);
      expect(isRenderTextNode(first as unknown as Node)).toBe(true);

      setRenderText(first as unknown as Text, "host text");
      expect(getRenderNodeText(first as unknown as Node)).toBe("host text");

      const createdText = createRenderText("created") as unknown as FakeNode;
      expect(createdText.kind).toBe("text");
      expect(createdText.value).toBe("created");

      const createdComment = createRenderComment("anchor") as unknown as FakeNode;
      expect(createdComment.kind).toBe("comment");
      expect(createdComment.value).toBe("anchor");

      const fragment = createRenderFragment() as unknown as FakeNode;
      expect(fragment.kind).toBe("fragment");

      removeRenderNode(second as unknown as Node);
      expect(parent.children).toEqual([first]);
      expect(getRenderElementName(parent as unknown as Node)).toBe("list");
      expect(getRenderElementNamespace(parent as unknown as Node)).toBe("urn:test");
    });

    disposeOwner(owner);
  });
});
