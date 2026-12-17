import { describe, expect, it } from "vitest";
import { $state, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { withRenderHost, type RenderHost, type RenderNode } from "../src/host";
import { $insert } from "../src/$insert";

type Node = {
  kind: "element" | "text" | "comment";
  value?: string;
  parent: Node | null;
  children: Node[];
  attributes?: Map<string, string>;
  properties?: Map<string, unknown>;
};

function makeNode(kind: Node["kind"], value?: string): Node {
  return { kind, value, parent: null, children: [], attributes: new Map(), properties: new Map() };
}

function createHost(platform: "client" | "server" = "client"): RenderHost {
  const host: RenderHost = {
    platform,
    nodes: {
      isNode: (value): value is object => typeof value === "object" && value !== null,
      kind: value => (value as Node).kind,
      createElement: tag => makeNode("element", tag),
      createText: value => makeNode("text", value),
      createComment: value => makeNode("comment", value),
      createFragment: () => makeNode("element", "fragment"),
      parent: value => (value as Node).parent,
      firstChild: value => (value as Node).children[0] ?? null,
      nextSibling(value) {
        const current = value as Node;
        if (!current.parent) return null;
        const index = current.parent.children.indexOf(current);
        return current.parent.children[index + 1] ?? null;
      },
      insertBefore(parent, child, before) {
        const target = parent as Node;
        const moving = child as Node;
        if (moving.parent) {
          const siblings = moving.parent.children;
          const oldIndex = siblings.indexOf(moving);
          if (oldIndex !== -1) siblings.splice(oldIndex, 1);
        }
        const index = before ? target.children.indexOf(before as Node) : -1;
        if (index === -1) target.children.push(moving);
        else target.children.splice(index, 0, moving);
        moving.parent = target;
      },
      remove(value) {
        const current = value as Node;
        if (!current.parent) return;
        const siblings = current.parent.children;
        const index = siblings.indexOf(current);
        if (index !== -1) siblings.splice(index, 1);
        current.parent = null;
      },
      text: value => (value as Node).value ?? "",
      setText(value, next) { (value as Node).value = next; },
      elementName: value => (value as Node).value ?? "",
      namespace: () => "html",
    },
    templates: {
      createStatic: markup => () => makeNode("element", markup),
      createDynamic: markup => () => makeNode("element", markup),
      child: parent => (parent as Node).children[0] ?? makeNode("comment"),
      sibling: value => {
        const current = value as Node;
        return current.parent?.children[current.parent.children.indexOf(current) + 1] ?? makeNode("comment");
      },
      claimAnchor(parent, id) {
        const anchor = makeNode("comment", id);
        host.nodes.insertBefore(parent, anchor, null);
        return anchor;
      },
      finish() {},
    },
    attributes: {
      hasRawHTMLContent: element => !!(element as Node).properties?.has("innerHTML"),
      setAttribute(element, name, value) {
        (element as Node).attributes!.set(name, value);
      },
      removeAttribute(element, name) {
        (element as Node).attributes!.delete(name);
      },
      setProperty(element, name, value) {
        (element as Node).properties!.set(name, value);
      },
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
          value.forEach(visit);
        } else if (typeof value === "string" || typeof value === "number") {
          result.push(host.nodes.createText(String(value)));
        } else {
          result.push(value as RenderNode);
        }
      };
      visit(callback());
      return result;
    },
  };
  return host;
}

function textContent(parent: Node): string {
  return parent.children.map(child =>
    child.kind === "text" ? child.value ?? "" : textContent(child),
  ).join("");
}

describe("@vynn/render $insert", () => {
  it("updates dynamic child values inside a stable managed range", () => {
    const owner = createOwner(null);
    const host = createHost();
    const parent = makeNode("element", "main");
    const value = $state("first");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $insert(parent, () => value.value);
    }));

    expect(textContent(parent)).toBe("first");
    expect(parent.children[0]?.kind).toBe("comment");
    expect(parent.children[parent.children.length - 1]?.kind).toBe("comment");

    value.value = "second";
    expect(textContent(parent)).toBe("second");

    disposeOwner(owner);
    expect(parent.children).toHaveLength(0);
  });

  it("reorders reused node arrays without crossing adjacent slot anchors", () => {
    const owner = createOwner(null);
    const host = createHost();
    const parent = makeNode("element", "main");
    const first = makeNode("element", "first");
    const second = makeNode("element", "second");
    const third = makeNode("element", "third");
    const adjacent = makeNode("element", "adjacent");
    const nodes = $state<Node[]>([first, second, third]);

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $insert(parent, () => nodes.value);
      $insert(parent, [adjacent]);
    }));

    nodes.value = [third, first, second];
    expect(parent.children.filter(item => item.kind === "element")).toEqual([
      third, first, second, adjacent,
    ]);

    nodes.value = [third, second];
    expect(parent.children.filter(item => item.kind === "element")).toEqual([
      third, second, adjacent,
    ]);

    disposeOwner(owner);
    expect(parent.children).toHaveLength(0);
  });

  it("returns a claimed compiler anchor for slot-id insertion", () => {
    const owner = createOwner(null);
    const host = createHost();
    const parent = makeNode("element", "main");
    let anchor!: RenderNode;

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      anchor = $insert(parent, "before", "slot-0") as RenderNode;
    }));

    expect((anchor as Node).kind).toBe("comment");
    expect((anchor as Node).value).toBe("slot-0");
    expect(textContent(parent)).toBe("before");
    disposeOwner(owner);
    expect(parent.children).toEqual([anchor as Node]);
    host.nodes.remove(anchor);
    expect(parent.children).toHaveLength(0);
  });

  it("returns a disposer for imperative anchored insertion", () => {
    const owner = createOwner(null);
    const host = createHost();
    const parent = makeNode("element", "main");
    const anchor = makeNode("comment", "portal-end");
    host.nodes.insertBefore(parent, anchor, null);
    let cleanup: (() => void) | undefined;

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      cleanup = $insert(parent, "portal content", anchor) as () => void;
    }));

    expect(textContent(parent)).toBe("portal content");
    expect(parent.children[parent.children.length - 1]).toBe(anchor);
    cleanup!();
    expect(textContent(parent)).toBe("");
    expect(parent.children).toEqual([anchor]);
    disposeOwner(owner);
    expect(parent.children).toEqual([anchor]);
    host.nodes.remove(anchor);
    expect(parent.children).toHaveLength(0);
  });

  it("does not create a range Owner when requiresRenderOwner is false", () => {
    const owner = createOwner(null);
    const host = createHost();
    const parent = makeNode("element", "main");
    let childrenBefore = 0;
    let childrenAfter = 0;
    let cleanup: (() => void) | undefined;

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      childrenBefore = owner.children?.length ?? 0;
      cleanup = $insert(parent, "scalar", null, false) as () => void;
      childrenAfter = owner.children?.length ?? 0;
    }));

    expect(childrenAfter).toBe(childrenBefore + 1);
    expect(textContent(parent)).toBe("scalar");
    cleanup!();
    expect(parent.children).toHaveLength(0);
    disposeOwner(owner);
  });

  it("resolves and inserts server children once", () => {
    const owner = createOwner(null);
    const host = createHost("server");
    const parent = makeNode("element", "main");
    const value = $state("server");
    const result = withRenderHost(owner, host, () => runWithOwner(owner, () =>
      $insert(parent, () => value.value),
    ));

    expect(result).toBeUndefined();
    expect(textContent(parent)).toBe("server");
    value.value = "client mutation should not rerender";
    expect(textContent(parent)).toBe("server");
    disposeOwner(owner);
  });

  it("rejects children when raw HTML already owns the element", () => {
    const owner = createOwner(null);
    const host = createHost();
    const parent = makeNode("element", "main");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      host.attributes.setProperty(parent, "innerHTML", "<b>raw</b>");
      expect(() => $insert(parent, "child")).toThrow(/both html content and children/);
    }));
    disposeOwner(owner);
  });
});
