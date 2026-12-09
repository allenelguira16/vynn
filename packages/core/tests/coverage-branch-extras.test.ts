/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { hydrateToDOM } from "../src/client/hydrate-to-dom";
import { renderToDOM } from "../src/client/render-to-dom";
import { withHydration } from "../src/client/hydration-runtime";
import { createSSRAsync, createSSRErrorBoundary, createSSRNode, createSSRText, resolveSSRChild, resolveSSRNodes } from "../src/server/nodes";
import { createSSRComment } from "../src/server/nodes";
import { $state, type State } from "../src/reactivity/state";
import { $attr, setDOMAttributeValue } from "../src/render/attr";
import { $for, $if } from "../src/render/flow";
import { $insert } from "../src/render/insert";
import { $staticTemplate, $template, setStaticTemplateHydrator } from "../src/render/template";
import { SVG_NAMESPACE } from "../src/render/namespace";
import { renderToServer } from "../src/server/render-to-server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setStaticTemplateHydrator(root => root);
  document.head.innerHTML = "";
});

describe("additional hydration slot edge cases", () => {
  it("maps slot IDs beginning with s to the escaped marker form", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>server row</p><!--$v~slot-0--><footer>After</footer></section>";
    const section = host.firstElementChild!;
    const serverRow = section.querySelector("p")!;

    const App = () => {
      const root = $template<HTMLElement>(
        "<section><!--$vsslot-0--><!--$v~slot-0--><footer>After</footer></section>"
      )();
      $insert(root, () => $staticTemplate<HTMLParagraphElement>("<p>client row</p>")(), "slot-0");
      return root;
    };

    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(section.querySelector("p")).toBe(serverRow);
    expect(serverRow.textContent).toBe("client row");
    expect(section.querySelector("footer")?.textContent).toBe("After");

    dispose();
  });

  it("hydrates a start marker when the expected template omits a paired end marker", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>server row</p><!--$v0--><footer>After</footer></section>";
    const section = host.firstElementChild!;
    const serverRow = section.querySelector("p")!;

    const App = () => {
      const root = $template<HTMLElement>(
        "<section><!--$vsstart-0--><footer>After</footer></section>"
      )();
      $insert(root, () => $staticTemplate<HTMLParagraphElement>("<p>client row</p>")(), "0");
      return root;
    };

    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(section.querySelector("p")).toBe(serverRow);
    expect(serverRow.textContent).toBe("client row");
    expect(section.querySelector("footer")?.textContent).toBe("After");

    dispose();
  });
});

describe("additional template parser and client fallback cases", () => {
  it("parses empty text markers and empty RCDATA elements", () => {
    vi.stubEnv("SSR", true);

    const root = $template<HTMLElement>(
      "<main><!--$0--><title></title><textarea></textarea></main>"
    )() as unknown as ReturnType<typeof createSSRNode>;

    expect(root.children[0]).toBeInstanceOf(Object);
    expect((root.children[0] as { value?: string }).value).toBe("");
    expect((root.children[1] as { children?: unknown[] }).children).toEqual([]);
    expect((root.children[2] as { children?: unknown[] }).children).toEqual([]);
  });

  it("uses the hydration cursor when no static template hydrator is registered", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const claimed = document.createElement("section");
    host.appendChild(claimed);
    setStaticTemplateHydrator(undefined as never);

    const create = $template<HTMLElement>("<section>client</section>");
    const result = withHydration(host, () => create());

    expect(result).toBe(claimed);
  });

  it("rejects a client template without a root element", () => {
    vi.stubEnv("SSR", false);
    const create = $template<HTMLElement>("   ");
    expect(() => create()).toThrow(/template must contain a root element/);
  });
});

describe("additional attribute serialization cases", () => {
  it("normalizes non-aliased SVG attributes and falls back for readonly DOM properties", () => {
    const svg = document.createElementNS(SVG_NAMESPACE, "svg");
    setDOMAttributeValue(svg, "strokeWidth", 2);
    setDOMAttributeValue(svg, "xlinkHref", "/icon.svg");

    expect(svg.getAttribute("stroke-width")).toBe("2");
    expect(svg.getAttribute("xlink:href")).toBe("/icon.svg");

    const element = document.createElement("div");
    Object.defineProperty(element, "title", {
      configurable: true,
      get: () => "readonly"
    });
    setDOMAttributeValue(element, "title", "attribute fallback");
    expect(element.getAttribute("title")).toBe("attribute fallback");

    setDOMAttributeValue(element, "ref", null);
    setDOMAttributeValue(element, "async", true);
    setDOMAttributeValue(element, "data-active", true);
    expect(element.hasAttribute("async")).toBe(true);
    expect(element.getAttribute("data-active")).toBe("true");
  });

  it("covers static client attributes and server-side attribute removal", () => {
    const client = document.createElement("div");
    const stop = $attr(client, "title", "static title");
    expect(client.getAttribute("title")).toBe("static title");
    stop();

    vi.stubEnv("SSR", true);
    const server = createSSRNode("div");
    setDOMAttributeValue(server, "title", "present");
    setDOMAttributeValue(server, "title", null);
    setDOMAttributeValue(server, "hidden", false);
    expect(server.attributes.title).toBeUndefined();
    expect(server.attributes.hidden).toBeUndefined();

    const stopServer = $attr(server, "aria-label", "server label");
    expect(server.attributes["aria-label"]).toBe("server label");
    stopServer();
  });
});

describe("additional SSR node invariants", () => {
  it("handles detached siblings, no-op insertion, reparenting, and cycle prevention", () => {
    const detached = createSSRText("detached");
    expect(detached.nextSibling).toBeNull();
    expect(detached.previousSibling).toBeNull();

    const root = createSSRNode("main");
    const first = createSSRText("first");
    const second = createSSRText("second");
    root.appendChild(first);
    root.appendChild(second);

    expect(first.nextSibling).toBe(second);
    expect(second.previousSibling).toBe(first);
    expect(first.previousSibling).toBeNull();
    expect(second.nextSibling).toBeNull();
    expect(root.insertBefore(first, first)).toBe(first);

    const nested = createSSRNode("section");
    root.appendChild(nested);
    expect(() => nested.appendChild(root)).toThrow(/Cannot create a cycle/);

    const raw = createSSRNode("div");
    raw.rawTextContent = "";
    expect(() => raw.appendChild(createSSRText("not allowed")))
      .toThrow(/raw content cannot have children/);
  });

  it("resolves ownerless async and error boundaries and propagates ordinary errors", () => {
    const asyncNode = createSSRAsync(
      () => [createSSRText("fallback")],
      () => [createSSRText("resolved")],
      []
    );
    expect(asyncNode.fallback()[0]).toMatchObject({ value: "fallback" });
    expect(asyncNode.children()[0]).toMatchObject({ value: "resolved" });

    const boundary = createSSRErrorBoundary(
      () => [createSSRText("child")],
      error => [createSSRText(error.message)]
    );
    expect(boundary.children()[0]).toMatchObject({ value: "child" });
    expect(boundary.fallback(new Error("recovered"))[0]).toMatchObject({ value: "recovered" });

    const value = resolveSSRChild(() => createSSRText("plain"));
    expect(value[0]).toMatchObject({ value: "plain" });

    expect(() => resolveSSRChild(() => { throw new Error("ordinary failure"); }))
      .toThrow("ordinary failure");
    expect(() => resolveSSRNodes({ invalid: true }))
      .toThrow(/not a JSX node/);
  });
});

describe("additional insertion and flow cases", () => {
  it("ignores foreign anchors and leaves externally moved nodes in their new parent", () => {
    const parent = document.createElement("main");
    const foreignParent = document.createElement("aside");
    const foreignAnchor = document.createComment("foreign");
    foreignParent.appendChild(foreignAnchor);
    const inserted = document.createElement("span");

    const stop = $insert(parent, inserted, foreignAnchor);
    expect(parent.firstChild).toBe(inserted);
    stop();

    const host = document.createElement("main");
    const external = document.createElement("aside");
    const child = document.createElement("strong");
    const visible = $state(true);
    const dispose = renderToDOM(() => {
      const section = document.createElement("section");
      $insert(section, () => visible.value ? child : null);
      return section;
    }, host);

    external.appendChild(child);
    visible.value = false;

    expect(external.firstChild).toBe(child);
    dispose();
  });

  it("serializes non-empty nested title text and omits an empty title text node", () => {
    vi.stubEnv("SSR", true);

    const title = createSSRNode("title");
    const nested = createSSRNode("span");
    nested.appendChild(createSSRText("nested"));
    $insert(title, () => [
      createSSRText("Title "),
      createSSRComment("ignored"),
      nested
    ]);
    expect(title.children.map(node => (node as { value?: string }).value ?? "").join(""))
      .toBe("Title nested");

    const empty = createSSRNode("title");
    $insert(empty, () => "");
    expect(empty.children).toHaveLength(0);
  });

  it("updates a cached falsy conditional branch when its value changes", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const condition = $state<unknown>("visible");

    const App = () => $if(
      () => condition.value,
      () => document.createTextNode("shown"),
      undefined,
      { keepAlive: true }
    );

    const dispose = renderToDOM(App, host);
    expect(host.textContent).toBe("shown");

    condition.value = 0;
    expect(host.textContent).toBe("0");

    condition.value = null;
    expect(host.textContent).toBe("");

    condition.value = "again";
    expect(host.textContent).toBe("shown");

    condition.value = 0;
    expect(host.textContent).toBe("0");

    dispose();
  });

  it("warns once for non-empty unkeyed client lists and supports nullish item sources", () => {
    vi.stubEnv("SSR", false);
    vi.stubEnv("DEV", true);
    const host = document.createElement("main");
    const items = $state<unknown>([1]);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const App = () => {
      const list = document.createElement("ul");
      $insert(list, () => $for(
        () => items.value as number[],
        (item: number, _index: State<number>) => {
          const row = document.createElement("li");
          row.textContent = String(item);
          return row;
        },
        undefined,
        true
      ));
      return list;
    };

    const dispose = renderToDOM(App, host);
    expect(host.textContent).toBe("1");
    expect(warning).toHaveBeenCalledTimes(1);

    items.value = null;
    expect(host.textContent).toBe("");
    items.value = [2];
    expect(host.textContent).toBe("2");
    expect(warning).toHaveBeenCalledTimes(1);

    dispose();
    warning.mockRestore();
  });

  it("uses the untracked index state branch while rendering an SSR list", async () => {
    vi.stubEnv("SSR", true);

    const result = await renderToServer(() => $for(
      () => [1],
      (item: number, index: State<number>) => String(item) + ":" + index.value,
      undefined,
      false,
      false,
      false
    ));

    expect(result.body).toBe("1:0");
  });
});
