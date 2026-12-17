import { describe, expect, it, vi } from "vitest";
import { $state, createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { withRenderHost, type RenderHost, type RenderElement } from "../src/host";
import { $attr, hasRawHTMLContent } from "../src/$attr";
import { $spread } from "../src/$spread";

type MockElement = {
  tag: string;
  namespace: string;
  attributes: Map<string, string>;
  properties: Map<string, unknown>;
};

function makeElement(tag = "div", namespace = "html"): MockElement {
  return {
    tag,
    namespace,
    attributes: new Map(),
    properties: new Map(),
  };
}

function createHost(
  platform: "client" | "server" = "client",
): {
  host: RenderHost;
  dispatch(element: MockElement, name: string, event?: unknown): void;
  listenerCount(element: MockElement, name: string): number;
} {
  const listeners = new Map<MockElement, Map<string, Set<(event: unknown) => void>>>();
  const rawHTML = new WeakSet<object>();

  const host: RenderHost = {
    platform,
    nodes: {
      isNode: (value): value is object => typeof value === "object" && value !== null,
      kind: () => "element",
      createElement: tag => makeElement(tag),
      createText: value => ({ text: value }),
      createComment: value => ({ comment: value }),
      createFragment: () => ({ fragment: true }),
      parent: () => null,
      firstChild: () => null,
      nextSibling: () => null,
      insertBefore() {},
      remove() {},
      text: () => "",
      setText() {},
      elementName: element => (element as MockElement).tag,
      namespace: element => (element as MockElement).namespace,
    },
    templates: {
      createStatic: markup => () => ({ markup }),
      createDynamic: markup => () => ({ markup }),
      child: () => ({}),
      sibling: () => ({}),
      claimAnchor: () => ({}),
      finish() {},
    },
    attributes: {
      hasRawHTMLContent: element => rawHTML.has(element),
      setAttribute(element, name, value) {
        (element as MockElement).attributes.set(name, value);
      },
      removeAttribute(element, name) {
        (element as MockElement).attributes.delete(name);
      },
      setProperty(element, name, value) {
        const target = element as MockElement;
        target.properties.set(name, value);
        if (name === "innerHTML") rawHTML.add(element);
      },
    },
    events: {
      listen(element, name, handler) {
        const target = element as MockElement;
        let byName = listeners.get(target);
        if (!byName) {
          byName = new Map();
          listeners.set(target, byName);
        }
        let entries = byName.get(name);
        if (!entries) {
          entries = new Set();
          byName.set(name, entries);
        }
        entries.add(handler);
        return () => entries!.delete(handler);
      },
    },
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
    resolveChildren: callback => {
      const nodes: object[] = [];
      const visit = (value: unknown): void => {
        if (value == null || typeof value === "boolean") return;
        if (typeof value === "function") {
          visit((value as () => unknown)());
        } else if (Array.isArray(value)) {
          value.forEach(visit);
        } else if (typeof value === "string" || typeof value === "number") {
          nodes.push({ text: String(value) });
        } else if (typeof value === "object") {
          nodes.push(value);
        }
      };
      visit(callback());
      return nodes as RenderElement[];
    },
  };

  return {
    host,
    dispatch(element, name, event = {}) {
      const entries = listeners.get(element)?.get(name);
      for (const handler of entries ?? []) handler(event);
    },
    listenerCount(element, name) {
      return listeners.get(element)?.get(name)?.size ?? 0;
    },
  };
}

describe("@vynn/render attributes", () => {
  it("normalizes class arrays/objects and style objects", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const element = makeElement();

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $attr(element, "className", ["root", { active: true, hidden: false }, ["root", "wide"]]);
      $attr(element, "style", {
        backgroundColor: "red",
        marginTop: "2px",
        "--accent": "blue",
        cssFloat: "left",
      });
    }));

    expect(element.attributes.get("class")).toBe("root active wide");
    expect(element.attributes.get("style")).toBe(
      "background-color:red;margin-top:2px;--accent:blue;float:left",
    );
    disposeOwner(owner);
  });

  it("synchronizes form-control properties and boolean attributes reactively", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const input = makeElement("input");
    const checked = $state(true);
    const required = $state(true);
    const value = $state("first");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $attr(input, "checked", () => checked.value);
      $attr(input, "required", () => required.value);
      $attr(input, "value", () => value.value);
    }));

    expect(input.properties.get("checked")).toBe(true);
    expect(input.attributes.get("checked")).toBe("");
    expect(input.attributes.get("required")).toBe("");
    expect(input.properties.get("value")).toBe("first");

    checked.value = false;
    required.value = false;
    value.value = "second";

    expect(input.properties.get("checked")).toBe(false);
    expect(input.attributes.has("checked")).toBe(false);
    expect(input.attributes.has("required")).toBe(false);
    expect(input.properties.get("value")).toBe("second");
    expect(input.attributes.get("value")).toBe("second");
    disposeOwner(owner);
  });

  it("rejects inline handlers and unsafe URL schemes", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const anchor = makeElement("a");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      expect(() => $attr(anchor, "onclick", "alert(1)")).toThrow(/Inline event-handler/);
      expect(() => $attr(anchor, "href", "javascript:alert(1)")).toThrow(/Unsafe URL scheme/);
      expect(() => $attr(anchor, "href", "java\nscript:alert(1)")).toThrow(/Unsafe URL scheme/);
      $attr(anchor, "href", "https://example.com");
    }));

    expect(anchor.attributes.get("href")).toBe("https://example.com");
    disposeOwner(owner);
  });

  it("keeps indeterminate as a property without serializing an attribute", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const input = makeElement("input");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $attr(input, "indeterminate", true);
    }));

    expect(input.properties.get("indeterminate")).toBe(true);
    expect(input.attributes.has("indeterminate")).toBe(false);
    disposeOwner(owner);
  });

  it("sets raw HTML through the host property operation", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const element = makeElement();

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $attr(element, "html", "<strong>content</strong>");
    }));

    expect(element.properties.get("innerHTML")).toBe("<strong>content</strong>");
    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      expect(hasRawHTMLContent(element)).toBe(true);
    }));
    disposeOwner(owner);
  });

  it("applies server attributes once without creating reactive effects", () => {
    const owner = createOwner(null);
    const { host } = createHost("server");
    const element = makeElement("button");
    const read = vi.fn(() => "server value");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $attr(element, "title", read);
    }));

    expect(read).toHaveBeenCalledOnce();
    expect(element.attributes.get("title")).toBe("server value");
    disposeOwner(owner);
  });
});

describe("@vynn/render spreads", () => {
  it("diffs attributes, updates stable event handlers, and replaces refs", () => {
    const owner = createOwner(null);
    const { host, dispatch, listenerCount } = createHost();
    const element = makeElement("button");
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();
    const firstRef = { current: null as RenderElement | null };
    const secondRef = { current: null as RenderElement | null };
    const props = $state<Record<string, unknown>>({
      title: "first",
      onClick: firstHandler,
      ref: firstRef,
    });

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $spread(element, () => props.value);
    }));

    expect(element.attributes.get("title")).toBe("first");
    expect(firstRef.current).toBe(element);
    expect(listenerCount(element, "click")).toBe(1);

    dispatch(element, "click");
    expect(firstHandler).toHaveBeenCalledOnce();

    props.value = {
      title: "second",
      onClick: secondHandler,
      ref: secondRef,
    };

    expect(element.attributes.get("title")).toBe("second");
    expect(firstRef.current).toBeNull();
    expect(secondRef.current).toBe(element);
    expect(listenerCount(element, "click")).toBe(1);

    dispatch(element, "click");
    expect(secondHandler).toHaveBeenCalledOnce();

    props.value = { title: "final" };
    expect(element.attributes.get("title")).toBe("final");
    expect(secondRef.current).toBeNull();
    expect(listenerCount(element, "click")).toBe(0);
    disposeOwner(owner);
  });

  it("evaluates function-valued props as tracked accessors", () => {
    const owner = createOwner(null);
    const { host } = createHost();
    const element = makeElement("button");
    const title = $state("first");

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $spread(element, () => ({ title: () => title.value }));
    }));

    expect(element.attributes.get("title")).toBe("first");
    title.value = "second";
    expect(element.attributes.get("title")).toBe("second");
    disposeOwner(owner);
  });

  it("clears event handlers and refs when the Owner is disposed", () => {
    const owner = createOwner(null);
    const { host, dispatch, listenerCount } = createHost();
    const element = makeElement("button");
    const handler = vi.fn();
    const ref = vi.fn();

    withRenderHost(owner, host, () => runWithOwner(owner, () => {
      $spread(element, () => ({ onClick: handler, ref }));
    }));

    expect(ref).toHaveBeenCalledWith(element);
    disposeOwner(owner);
    expect(ref).toHaveBeenLastCalledWith(null);
    expect(listenerCount(element, "click")).toBe(0);
    dispatch(element, "click");
    expect(handler).not.toHaveBeenCalled();
  });
});
