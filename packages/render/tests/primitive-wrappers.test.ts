import { describe, expect, it, vi } from "vitest";
import {
  createOwner,
  disposeOwner,
  getOwner,
  onMount,
  runWithOwner,
} from "@vynn/reactivity";
import { withRenderHost, type RenderHost } from "../src/host";
import { allocateResourceID, type ResourceRuntimeAdapter } from "@vynn/reactivity/internal";
import { $cmpnt } from "../src/$cmpnt";
import { $text } from "../src/$text";
import { $nodes } from "../src/$nodes";
import { $staticTemplate, $template, $child, $sibling, $claimTemplateAnchor, $finishTemplate } from "../src/$template";
import { $on } from "../src/$on";
import { $cache } from "../src/$cache";

function createHost(
  platform: "client" | "server" = "client",
  resources?: ResourceRuntimeAdapter,
): {
  host: RenderHost;
  scheduled: Array<() => void>;
  listenerDisposals: ReturnType<typeof vi.fn>;
} {
  const scheduled: Array<() => void> = [];
  const listenerDisposals = vi.fn();
  const textNodes: string[] = [];
  const templateCalls: string[] = [];
  const node = {};

  const host: RenderHost = {
    platform,
    resources,
    nodes: {
      isNode: (value): value is object => typeof value === "object" && value !== null,
      kind: () => "other",
      createElement: () => ({}),
      createText(value) {
        textNodes.push(value);
        return { value };
      },
      createComment: () => ({}),
      createFragment: () => ({}),
      parent: () => null,
      firstChild: () => node,
      nextSibling: () => node,
      insertBefore() {},
      remove() {},
      text: () => "",
      setText() {},
      elementName: () => "div",
      namespace: () => null,
    },
    templates: {
      createStatic(markup, namespace) {
        templateCalls.push(`static:${namespace}:${markup}`);
        return () => ({ markup });
      },
      createDynamic(markup, namespace) {
        templateCalls.push(`dynamic:${namespace}:${markup}`);
        return () => ({ markup });
      },
      child: () => node,
      sibling: () => node,
      claimAnchor: () => node,
      finish: () => { templateCalls.push("finish"); },
    },
    attributes: {
      hasRawHTMLContent: () => false,
      setAttribute() {},
      removeAttribute() {},
      setProperty() {},
    },
    events: {
      listen: () => listenerDisposals,
    },
    namespace: {
      current: () => "svg",
      element: () => "svg",
      child: () => "svg",
      with: (_namespace, callback) => callback(),
    },
    lifecycle: {
      isHydrating: () => false,
      afterHydration(callback) {
        scheduled.push(callback);
      },
    },
    resolveChildren(callback) { callback(); return []; },
  };

  return { host, scheduled, listenerDisposals };
}

describe("@vynn/render primitive wrappers", () => {
  it("keeps compiled components transparent to the Owner tree", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    let seenOwner: ReturnType<typeof getOwner> = null;
    const component = $cmpnt((props: { value: number }) => {
      seenOwner = getOwner();
      return props.value * 2;
    });

    withRenderHost(owner, host, () => {
      expect(runWithOwner(owner, () => component({ value: 21 }))).toBe(42);
    });

    expect(seenOwner).toBe(owner);
    expect(owner.children).toBeUndefined();
    disposeOwner(owner);
  });

  it("schedules only the mount callbacks registered by that component invocation", () => {
    const owner = createOwner(null);
    const { host, scheduled } = createHost();
    const mounted: string[] = [];

    const child = $cmpnt(() => {
      onMount(() => { mounted.push("child"); });
      return "child";
    });
    const parent = $cmpnt(() => {
      onMount(() => { mounted.push("parent"); });
      child({});
      return "parent";
    });

    withRenderHost(owner, host, () => {
      runWithOwner(owner, () => parent({}));
    });

    expect(scheduled).toHaveLength(2);
    expect(mounted).toEqual([]);
    scheduled[0]!();
    scheduled[1]!();
    expect(mounted).toEqual(["child", "parent"]);
    disposeOwner(owner);
  });

  it("drops mount callbacks for server components", () => {
    const owner = createOwner(null);
    const { host, scheduled } = createHost("server");
    const mounted: string[] = [];
    const component = $cmpnt(() => {
      onMount(() => { mounted.push("mounted"); });
      return null;
    });

    withRenderHost(owner, host, () => {
      runWithOwner(owner, () => component({}));
    });

    expect(scheduled).toHaveLength(0);
    expect(owner.mounts).toHaveLength(0);
    expect(mounted).toEqual([]);
    disposeOwner(owner);
  });

  it("discards mount callbacks when a component throws", () => {
    const owner = createOwner(null);
    const { host, scheduled } = createHost();
    const component = $cmpnt(() => {
      onMount(() => {});
      throw new Error("component failed");
    });

    withRenderHost(owner, host, () => {
      expect(() => runWithOwner(owner, () => component({}))).toThrow("component failed");
    });

    expect(scheduled).toHaveLength(0);
    expect(owner.mounts).toHaveLength(0);
    disposeOwner(owner);
  });

  it("creates text and template factories through the active host", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const root = {};
    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      expect($text("hello")).toEqual({ value: "hello" });
      expect($staticTemplate("<p>static</p>")()).toEqual({ markup: "<p>static</p>" });
      expect($template("<p>dynamic</p>")()).toEqual({ markup: "<p>dynamic</p>" });
      expect($child(root)).toBeDefined();
      expect($sibling(root)).toBeDefined();
      expect($claimTemplateAnchor(root, "slot-0")).toBeDefined();
      $finishTemplate(root);
    }));
    disposeOwner(owner);
  });

  it("ties event listener disposal to the active Owner", () => {
    const owner = createOwner(null);
    const { host, listenerDisposals } = createHost();
    const element = {};
    let captured: (() => void) | undefined;

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      captured = $on(element, "click", () => {});
    }));

    expect(captured).toBeTypeOf("function");
    expect(listenerDisposals).not.toHaveBeenCalled();
    disposeOwner(owner);
    expect(listenerDisposals).toHaveBeenCalledOnce();
  });

  it("enters nested request-local resource scopes for components and ranges", () => {
    const owner = createOwner(null);
    const ids: string[] = [];
    const resources: ResourceRuntimeAdapter = {
      mode: "client",
      read: () => ({ found: false, value: undefined }),
    };
    const { host } = createHost("client", resources);
    const component = $cmpnt(() => {
      ids.push(allocateResourceID()!);
      return null;
    });

    withRenderHost(owner, host, () => {
      runWithOwner(owner, () => {
        component({});
        $nodes(() => {
          ids.push(allocateResourceID()!);
          return null;
        });
      });
    });

    expect(ids).toEqual(["0.0.0", "0.1.0"]);
    disposeOwner(owner);
  });

  it("backs $cache with reactive computed values", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      const getter = $cache(() => 42);
      expect(getter()).toBe(42);
    }));
    disposeOwner(owner);
  });
});
