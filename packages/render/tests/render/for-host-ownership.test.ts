import { createOwner, createStateValue, disposeOwner } from "@vynn/reactivity";
import { describe, expect, it } from "vitest";

import type { RenderHost, RenderNode, RenderNodeKind } from "../../src/host";
import { withRenderHost } from "../../src/host";
import { $for } from "../../src/render/$for";
import { hasRegisteredOwnerNode } from "../../src/render/$cmpnt.util";

type FakeNode = {
  kind: RenderNodeKind;
  parent: FakeNode | null;
  children: FakeNode[];
  value: string;
  name: string;
  namespace: string | null;
};

function createOpaqueHost(): { host: RenderHost; createNode(kind: RenderNodeKind, name?: string): FakeNode } {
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
    if (index !== -1) parent.children.splice(index, 1);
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
        if (index === -1) target.children.push(moving);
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

describe("render/$for.ts host ownership", () => {
  it("associates opaque rendered row nodes with their row Owner", () => {
    const root = createOwner(null);
    const items = createStateValue([1]);
    const { host, createNode } = createOpaqueHost();
    const rowNode = createNode("element", "row");

    withRenderHost(root, host, () => {
      $for(() => items.value, () => rowNode as unknown as Node);
      expect(hasRegisteredOwnerNode(rowNode as unknown as Node)).toBe(true);
    });

    disposeOwner(root);
    expect(hasRegisteredOwnerNode(rowNode as unknown as Node)).toBe(false);
  });
});
