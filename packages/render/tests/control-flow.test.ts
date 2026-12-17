import { describe, expect, it } from "vitest";
import { $state, $store, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { withRenderHost, type RenderHost, type RenderNode } from "../src/host";
import { $for, $forItemProps } from "../src/$for";
import { $if } from "../src/$if";

type Node = { kind: string; value?: string; parent: Node | null; children: Node[] };
const node = (kind: string, value?: string): Node => ({ kind, value, parent: null, children: [] });

function makeHost(): RenderHost {
  const host: RenderHost = {
    platform: "client",
    nodes: {
      isNode: (value): value is object => typeof value === "object" && value !== null,
      kind: value => (value as Node).kind as "element" | "text" | "comment" | "fragment",
      createElement: tag => node("element", tag),
      createText: value => node("text", value),
      createComment: value => node("comment", value),
      createFragment: () => node("fragment"),
      parent: value => (value as Node).parent,
      firstChild: value => (value as Node).children[0] ?? null,
      nextSibling(value) {
        const current = value as Node;
        if (!current.parent) return null;
        return current.parent.children[current.parent.children.indexOf(current) + 1] ?? null;
      },
      insertBefore(parent, child, before) {
        const target = parent as Node;
        const moving = child as Node;
        if (moving.parent) {
          const siblings = moving.parent.children;
          siblings.splice(siblings.indexOf(moving), 1);
        }
        const index = before ? target.children.indexOf(before as Node) : -1;
        if (index < 0) target.children.push(moving);
        else target.children.splice(index, 0, moving);
        moving.parent = target;
      },
      remove(value) {
        const current = value as Node;
        if (!current.parent) return;
        const siblings = current.parent.children;
        siblings.splice(siblings.indexOf(current), 1);
        current.parent = null;
      },
      text: value => (value as Node).value ?? "",
      setText(value, next) { (value as Node).value = next; },
      elementName: value => (value as Node).value ?? "",
      namespace: () => "html",
    },
    templates: {
      createStatic: markup => () => node("element", markup),
      createDynamic: markup => () => node("element", markup),
      child: parent => (parent as Node).children[0] ?? node("comment"),
      sibling: value => (value as Node).parent?.children[0] ?? node("comment"),
      claimAnchor: (parent, id) => {
        const anchor = node("comment", id);
        host.nodes.insertBefore(parent, anchor, null);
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
    lifecycle: { isHydrating: () => false, afterHydration: callback => callback() },
    resolveChildren(callback) {
      const result: RenderNode[] = [];
      const visit = (value: unknown) => {
        if (value === null || value === undefined || typeof value === "boolean") return;
        if (typeof value === "function") {
          visit((value as () => unknown)());
        } else if (typeof value === "string" || typeof value === "number") {
          result.push(host.nodes.createText(String(value)));
        } else if (Array.isArray(value)) {
          value.forEach(visit);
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

function flattenText(parent: Node): string[] {
  return parent.children.flatMap(child =>
    child.kind === "text" ? [child.value ?? ""] :
    child.kind === "comment" ? [] :
    flattenText(child),
  );
}

describe("@vynn/render compiler control flow", () => {
  it("updates an if-range without changing its surrounding anchors", () => {
    const owner = createOwner(null);
    const host = makeHost();
    const container = node("element", "main");
    const condition = $state(true);
    let range: RenderNode[] = [];

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      range = $if(() => condition.value, () => "yes", () => "no");
    }));
    range.forEach(item => host.nodes.insertBefore(container, item, null));
    expect(flattenText(container)).toEqual(["yes"]);

    condition.value = false;
    expect(flattenText(container)).toEqual(["no"]);
    disposeOwner(owner);
    expect(container.children).toHaveLength(0);
  });

  it("preserves keyed row Owners and moves their ranges on reorder", () => {
    const owner = createOwner(null);
    const host = makeHost();
    const container = node("element", "main");
    const items = $state<Array<{ id: number; label: string }>>([
      { id: 1, label: "one" },
      { id: 2, label: "two" },
    ]);
    const renderCounts = new Map<number, number>();
    let range: RenderNode[] = [];

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      range = $for(
        () => items.value,
        item => {
          renderCounts.set(item.value.id, (renderCounts.get(item.value.id) ?? 0) + 1);
          return () => item.value.label;
        },
        item => item.id,
      );
    }));
    range.forEach(item => host.nodes.insertBefore(container, item, null));
    expect(flattenText(container)).toEqual(["one", "two"]);

    items.value = [
      { id: 2, label: "TWO" },
      { id: 1, label: "ONE" },
    ];
    expect(flattenText(container)).toEqual(["TWO", "ONE"]);
    expect(renderCounts.get(1)).toBe(1);
    expect(renderCounts.get(2)).toBe(1);
    disposeOwner(owner);
    expect(container.children).toHaveLength(0);
  });

  it("keeps mounted $for rows while an async store refresh is pending", async () => {
    type Page = { results: Array<{ name: string }> };
    const owner = createOwner(null);
    const host = makeHost();
    const container = node("element", "main");
    const url = $state("/pokemon?page=1");
    const requests: Array<{
      url: string;
      resolve: (page: Page) => void;
    }> = [];
    let range: RenderNode[] = [];

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      const pokeDex = $store(() => {
        const requestedUrl = url.value;
        return new Promise<Page>(resolve => {
          requests.push({ url: requestedUrl, resolve });
        });
      });

      range = $for(
        () => pokeDex.results,
        item => () => item.value.name,
      );
    }));

    range.forEach(item => host.nodes.insertBefore(container, item, null));
    expect(requests.map(request => request.url)).toEqual(["/pokemon?page=1"]);
    expect(flattenText(container)).toEqual([]);

    requests[0]!.resolve({
      results: [{ name: "bulbasaur" }, { name: "ivysaur" }],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(flattenText(container)).toEqual(["bulbasaur", "ivysaur"]);

    // Starting the next request makes the async store temporarily unreadable.
    // $for must keep its committed rows until the replacement value is ready.
    url.value = "/pokemon?page=2";
    expect(requests.map(request => request.url)).toEqual([
      "/pokemon?page=1",
      "/pokemon?page=2",
    ]);
    expect(flattenText(container)).toEqual(["bulbasaur", "ivysaur"]);

    requests[1]!.resolve({
      results: [{ name: "charmander" }, { name: "charmeleon" }],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(flattenText(container)).toEqual(["charmander", "charmeleon"]);

    disposeOwner(owner);
    expect(container.children).toHaveLength(0);
  });

  it("exposes live item properties through the compiler proxy", () => {
    const item = $state({ label: "before" });
    const props = $forItemProps(item);
    expect(props.label).toBe("before");

    item.value = { label: "after" };
    expect(props.label).toBe("after");
  });

  it("keeps inactive conditional branches alive when requested", () => {
    const owner = createOwner(null);
    const host = makeHost();
    const container = node("element", "main");
    const condition = $state(true);
    const first = node("element", "first");
    const second = node("element", "second");
    let range: RenderNode[] = [];

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      range = $if(
        () => condition.value,
        () => first,
        () => second,
        { keepAlive: true },
      );
    }));

    range.forEach(item => host.nodes.insertBefore(container, item, null));
    expect(flattenText(container)).toEqual([]);
    expect(container.children).toContain(first);

    condition.value = false;
    expect(container.children).toContain(second);
    expect(container.children).not.toContain(first);

    condition.value = true;
    expect(container.children).toContain(first);
    expect(container.children).not.toContain(second);

    disposeOwner(owner);
    expect(container.children).toHaveLength(0);
  });
});
