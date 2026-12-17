import { describe, expect, it } from "vitest";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
  $state,
} from "@vynn/reactivity";
import type {
  RenderElement,
  RenderHost,
  RenderNode,
  RenderNodeKind,
} from "@vynn/render";
import { withRenderHost } from "@vynn/render/internal";
import { Portal } from "../src/portal";

type TestNode = {
  kind: RenderNodeKind;
  value: string;
  parent: TestNode | null;
  children: TestNode[];
};

function makeNode(kind: RenderNodeKind, value = ""): TestNode {
  return { kind, value, parent: null, children: [] };
}

function createHost(platform: "client" | "server"): RenderHost {
  const nodes: RenderHost["nodes"] = {
    isNode(value: unknown): value is RenderNode {
      return typeof value === "object" && value !== null && "kind" in value;
    },
    kind(node) {
      return (node as TestNode).kind;
    },
    createElement(tagName, _namespace) {
      return makeNode("element", tagName);
    },
    createText(value) {
      return makeNode("text", value);
    },
    createComment(value) {
      return makeNode("comment", value);
    },
    createFragment() {
      return makeNode("fragment");
    },
    parent(node) {
      return (node as TestNode).parent;
    },
    firstChild(node) {
      return (node as TestNode).children[0] ?? null;
    },
    nextSibling(node) {
      const current = node as TestNode;
      if (!current.parent) return null;
      const siblings = current.parent.children;
      return siblings[siblings.indexOf(current) + 1] ?? null;
    },
    insertBefore(parent, child, before) {
      const target = parent as TestNode;
      const moving = child as TestNode;
      if (moving.parent) {
        const siblings = moving.parent.children;
        const previousIndex = siblings.indexOf(moving);
        if (previousIndex !== -1) siblings.splice(previousIndex, 1);
      }
      const index = before ? target.children.indexOf(before as TestNode) : -1;
      if (index === -1) target.children.push(moving);
      else target.children.splice(index, 0, moving);
      moving.parent = target;
    },
    remove(node) {
      const current = node as TestNode;
      if (!current.parent) return;
      const siblings = current.parent.children;
      const index = siblings.indexOf(current);
      if (index !== -1) siblings.splice(index, 1);
      current.parent = null;
    },
    text(node) {
      const current = node as TestNode;
      if (current.kind === "text") return current.value;
      if (current.kind === "element" || current.kind === "fragment") {
        return current.children
          .filter(child => child.kind === "text" || child.kind === "element" || child.kind === "fragment")
          .map(child => nodes.text(child))
          .join("");
      }
      return "";
    },
    commentData(node) {
      const current = node as TestNode;
      return current.kind === "comment" ? current.value : null;
    },
    setText(node, value) {
      const current = node as TestNode;
      current.value = value;
      if (current.kind === "element" || current.kind === "fragment") {
        for (const child of current.children) child.parent = null;
        current.children.length = 0;
      }
    },
    elementName(element) {
      return (element as TestNode).value;
    },
    namespace() {
      return "html";
    },
  };

  return {
    platform,
    nodes,
    templates: {
      createStatic(markup) {
        return () => makeNode("element", markup);
      },
      createDynamic(markup) {
        return () => makeNode("element", markup);
      },
      child(parent) {
        return nodes.firstChild(parent) ?? nodes.createComment("");
      },
      sibling(node, count) {
        let current: RenderNode | null = node;
        for (let index = 0; index < count && current; index++) {
          current = nodes.nextSibling(current);
        }
        return current ?? nodes.createComment("");
      },
      claimAnchor(parent, id) {
        const anchor = nodes.createComment(id);
        nodes.insertBefore(parent, anchor, null);
        return anchor;
      },
      finish() {},
    },
    attributes: {
      hasRawHTMLContent: () => false,
      setAttribute() {},
      removeAttribute() {},
      setProperty() {},
    },
    events: { listen: () => () => {} },
    namespace: {
      current: () => "html",
      element: () => "html",
      child: () => "html",
      with: (_namespace, callback) => callback(),
    },
    lifecycle: {
      isHydrating: () => false,
      afterHydration: callback => callback(),
    },
    resolveChildren(callback) {
      const result: RenderNode[] = [];
      const visit = (value: unknown): void => {
        if (value == null || typeof value === "boolean") return;
        if (typeof value === "function") {
          visit((value as () => unknown)());
        } else if (Array.isArray(value)) {
          for (const child of value) visit(child);
        } else if (typeof value === "string" || typeof value === "number") {
          result.push(nodes.createText(String(value)));
        } else if (nodes.isNode(value)) {
          result.push(value);
        } else {
          throw new TypeError("Unsupported test renderable.");
        }
      };
      visit(callback());
      return result;
    },
  };
}

describe("vynn Portal", () => {
  it("inserts server children between stable portal markers", () => {
    const owner = createOwner(null);
    const host = createHost("server");
    const mount = host.nodes.createElement("aside", "html") as TestNode;

    const result = withRenderHost(owner, host, () =>
      Portal({ mount: mount as RenderElement, children: () => "Server portal" }),
    );

    expect(result).toBeNull();
    expect(mount.children.map(node => node.kind)).toEqual(["comment", "text", "comment"]);
    expect(mount.children[0]?.value).toMatch(/^vynn:portal:start:/);
    expect(mount.children[1]?.value).toBe("Server portal");
    expect(mount.children[2]?.value).toMatch(/^vynn:portal:end:/);
    expect(host.nodes.text(mount)).toBe("Server portal");

    disposeOwner(owner);
  });

  it("reuses an SSR portal range, replaces its content, and cleans it on disposal", () => {
    const owner = createOwner(null);
    const host = createHost("client");
    const mount = host.nodes.createElement("aside", "html") as TestNode;
    const start = host.nodes.createComment("vynn:portal:start:0.0");
    const oldContent = host.nodes.createText("SSR content");
    const end = host.nodes.createComment("vynn:portal:end:0.0");
    host.nodes.insertBefore(mount, start, null);
    host.nodes.insertBefore(mount, oldContent, null);
    host.nodes.insertBefore(mount, end, null);

    const result = withRenderHost(owner, host, () =>
      Portal({ mount: mount as RenderElement, children: () => "Client content" }),
    );

    expect(result).toBeNull();
    expect(mount.children[0]).toBe(start);
    expect(mount.children[mount.children.length - 1]).toBe(end);
    expect(host.nodes.text(mount)).toBe("Client content");
    expect(mount.children.filter(node => node.kind === "comment")).toHaveLength(4);

    disposeOwner(owner);

    expect(mount.children).toHaveLength(0);
  });

  it("updates reactive portal children and leaves the mount element intact", () => {
    const owner = createOwner(null);
    const host = createHost("client");
    const mount = host.nodes.createElement("aside", "html") as TestNode;

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      const label = $state("first");
      Portal({
        mount: mount as RenderElement,
        children: () => label.value,
      });

      expect(host.nodes.text(mount)).toBe("first");
      label.value = "updated";
      expect(host.nodes.text(mount)).toBe("updated");
    }));

    disposeOwner(owner);

    expect(mount.children).toHaveLength(0);
    expect(mount.kind).toBe("element");
    expect(mount.value).toBe("aside");
  });

  it("rejects a mount node that does not belong to the active host", () => {
    const owner = createOwner(null);
    const host = createHost("client");

    expect(() => withRenderHost(owner, host, () =>
      Portal({ mount: {} as RenderElement, children: "invalid" }),
    )).toThrow(/mount must be a render element/);

    disposeOwner(owner);
  });
});
