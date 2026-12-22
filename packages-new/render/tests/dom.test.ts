import { applyAsyncPatches, Await, Catch } from "../src/index";
import { describe, expect, it, vi } from "vitest";
import {
  $computed, $state, createOwner, createStateValue, getOwner, onMount, runWithOwner
} from "@vynn-new/reactivity";
import { template } from "../src/dom/template";
import { createContentSlot, createContentSlotFromAnchor, setText } from "../src/dom/slots";
import { createDOMRangeFromAnchor, clearDOMRangeContents } from "../src/dom/range";
import { setAttribute } from "../src/dom/attributes";
import { eachBlock } from "../src/blocks/each";
import {
  dynamicContent, dynamicContentAtHost, eachBlockFromAnchor, fragmentFromValues, markChildrenUsed, shouldRecreateChildren
} from "../src/blocks/dynamic";
import { componentBlockFromAnchor } from "../src/blocks/component";
import { templateEffect } from "../src/effects";
import { createEventBinding, createRefBinding } from "../src/events";
import { hydrate, mount } from "../src/mount";
import { nodeAt } from "../src/dom/node-at";
import { appendValue, childAt, deferRenderValue } from "../src/dom/nodes";
import { conditionalBlockFromAnchor } from "../src/blocks/conditional";

describe("next DOM renderer primitives", () => {
  it("clones a static template without sharing instance nodes", () => {
    const blueprint = template("<article><h2>Title</h2></article>");
    const first = blueprint.clone();
    const second = blueprint.clone();

    expect(first.firstChild).not.toBe(second.firstChild);
    expect((first.firstChild as Element).querySelector("h2")?.textContent).toBe("Title");
    expect((second.firstChild as Element).querySelector("h2")?.textContent).toBe("Title");
  });

  it("reuses a single text node for primitive content updates", () => {
    const parent = document.createElement("div");
    const slot = createContentSlot(parent);
    slot.set("one");
    const text = slot.range.start.nextSibling as Text;

    slot.set(2);
    expect(slot.range.start.nextSibling).toBe(text);
    expect(text.data).toBe("2");
    slot.set(null);
    expect(slot.range.start.nextSibling).toBe(slot.range.end);
  });

  it("hydrates dynamic content ranges and preserves the server text node", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><!--vynn:27-->server value<!--/vynn:27--><!--/vynn-root-->';
    const start = host.childNodes[1] as Comment;
    const serverText = start.nextSibling as Text;
    const value = createStateValue("client value");

    const root = hydrate(() => dynamicContent(() => value.value), host);

    expect(host.textContent).toBe("client value");
    expect(start.nextSibling).toBe(serverText);
    expect(serverText.data).toBe("client value");

    value.value = "updated value";
    expect(host.textContent).toBe("updated value");
    expect(start.nextSibling).toBe(serverText);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("claims the router outlet nested inside the root component range", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><!--vynn:0--><!--vynn:router-outlet:0-->' +
      '<main><p>server route</p></main>' +
      '<!--/vynn:router-outlet:0--><!--/vynn:0--><!--/vynn-root-->';
    const originalMain = host.querySelector("main")!;
    const blueprint = template("<main><p>server route</p></main>");

    const root = hydrate(
      () => dynamicContent(() => blueprint.clone(), "vynn:router-outlet:0"),
      host
    );

    expect(host.querySelector("main")).toBe(originalMain);
    expect(host.textContent).toBe("server route");
    expect(host.innerHTML).toContain("vynn:router-outlet:0");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("claims the explicit router outlet range ahead of nested async markers", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><!--vynn:router-outlet:0-->' +
      '<main><div><!--vynn:async-1-->0<!--/vynn:async-1--></div></main>' +
      '<!--/vynn:router-outlet:0--><!--/vynn-root-->';
    const originalMain = host.querySelector("main")!;
    const originalAsyncStart = Array.from(host.childNodes)
      .flatMap(node => node.nodeType === 1 ? Array.from((node as Element).querySelectorAll("*")) : [])
      .flatMap(node => Array.from(node.childNodes))
      .find(node => node.nodeType === 8 && (node as Comment).data === "vynn:async-1");
    // An SSR async marker owns its entire content range; the text node is
    // inside that range, not a separate sibling in the template blueprint.
    const blueprint = template(
      '<main><div><!--vynn:async-1--></div></main>'
    );

    const root = hydrate(
      () => dynamicContent(() => blueprint.clone(), "vynn:router-outlet:0"),
      host
    );

    expect(host.querySelector("main")).toBe(originalMain);
    expect(originalAsyncStart).toBeTruthy();
    expect(host.textContent).toBe("0");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates component output when the component range has no inner marker", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><main><p>server route</p></main><!--/vynn-root-->';
    const originalMain = host.querySelector("main")!;
    const blueprint = template("<main><p>server route</p></main>");

    const root = hydrate(() => dynamicContent(() => blueprint.clone()), host);

    expect(host.querySelector("main")).toBe(originalMain);
    expect(host.textContent).toBe("server route");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("resolves deferred child content inside its claimed hydration range", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><!--vynn:31-->' +
      '<main><section><!--vynn:32--><span>server child</span><!--/vynn:32--></section></main>' +
      '<!--/vynn:31--><!--/vynn-root-->';
    const originalSpan = host.querySelector("span")!;
    const layout = template("<main><section><!--vynn:32--></section></main>");
    const child = template("<span>server child</span>");

    const root = hydrate(() => dynamicContent(() => {
      const fragment = layout.clone();
      const main = fragment.firstChild as Element;
      const section = main.firstChild as Element;
      const anchor = section.firstChild as Comment;
      const slot = createContentSlotFromAnchor(anchor);
      slot.set(() => deferRenderValue(() => dynamicContent(() => child.clone())));
      return fragment;
    }), host);

    expect(host.querySelector("main")).not.toBeNull();
    expect(host.querySelector("span")).toBe(originalSpan);
    expect(host.textContent).toBe("server child");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("updates a nested outlet without replacing its layout navigation", () => {
    const host = document.createElement("main");
    const nav = document.createElement("nav");
    const link = document.createElement("a");
    link.href = "/about";
    link.textContent = "About";
    nav.append(link);

    const outlet = document.createElement("section");
    outlet.innerHTML =
      '<!--vynn:router-outlet:1--><p>Home</p><!--/vynn:router-outlet:1-->';
    const originalPage = outlet.querySelector("p")!;
    const originalNav = nav;
    const originalLink = link;
    host.append(nav, outlet);

    const page = createStateValue("Home");
    const blueprint = template("<p>Home</p>");
    const content = dynamicContentAtHost(() => {
      const next = blueprint.clone();
      (next.firstChild as HTMLParagraphElement).textContent = page.value;
      return next;
    }, outlet, null, "vynn:router-outlet:1");
    outlet.append(content);

    expect(outlet.querySelector("p")).toBe(originalPage);
    expect(host.querySelector("nav")).toBe(originalNav);
    expect(host.querySelector("nav a")).toBe(originalLink);

    page.value = "About";
    expect(outlet.textContent).toBe("About");
    expect(outlet.querySelector("p")).not.toBe(originalPage);
    expect(host.querySelector("nav")).toBe(originalNav);
    expect(host.querySelector("nav a")).toBe(originalLink);
  });

  it("resolves deferred values against their actual insertion host", () => {
    const host = document.createElement("section");
    const before = document.createComment("outlet-end");
    host.appendChild(before);
    const child = document.createElement("strong");
    child.textContent = "nested outlet";

    appendValue(
      host,
      deferRenderValue((parent, insertionPoint) => {
        expect(parent).toBe(host);
        expect(insertionPoint).toBe(before);
        return child;
      }),
      before
    );

    expect(host.firstChild).toBe(child);
    expect(host.lastChild).toBe(before);
    expect(host.textContent).toBe("nested outlet");
  });

  it("keeps a text slot node stable", () => {
    const parent = document.createElement("p");
    const node = document.createTextNode("before");
    parent.appendChild(node);
    setText(node, "after");
    expect(parent.firstChild).toBe(node);
    expect(node.data).toBe("after");
  });

  it("uses DOM properties for form controls and removes false boolean attributes", () => {
    const input = document.createElement("input");
    setAttribute(input, "value", "hello");
    setAttribute(input, "disabled", true);
    expect(input.value).toBe("hello");
    expect(input.hasAttribute("disabled")).toBe(true);
    setAttribute(input, "disabled", false);
    expect(input.hasAttribute("disabled")).toBe(false);
  });

  it("rejects event-handler attributes and script URLs", () => {
    const anchor = document.createElement("a");
    expect(() => setAttribute(anchor, "onclick", "alert(1)")).toThrow();
    expect(() => setAttribute(anchor, "href", "javascript:alert(1)")).toThrow();
  });

  it("retains keyed row DOM ranges and reactive item updates across reordering", () => {
    const parent = document.createElement("ul");
    let rangeMoves = 0;
    const nativeInsertBefore = parent.insertBefore.bind(parent);
    Object.defineProperty(parent, "insertBefore", {
      configurable: true,
      value: (node: Node, before: Node | null) => {
        if (node.nodeType === 11) rangeMoves++;
        return nativeInsertBefore(node, before);
      }
    });
    const items = createStateValue([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
      { id: "c", label: "C" }
    ]);

    const block = eachBlock(
      parent,
      () => items.value,
      getItem => {
        const element = document.createElement("li");
        templateEffect(() => {
          element.textContent = getItem().label;
          element.setAttribute("data-id", getItem().id);
        });
        return element;
      },
      {
        key: item => item.id,
        trackItem: true,
        trackIndex: false
      }
    );

    const initial = Array.from(parent.querySelectorAll("li"));
    expect(initial.map(node => node.getAttribute("data-id"))).toEqual(["a", "b", "c"]);
    expect(rangeMoves).toBe(0);

    items.value = [
      { id: "c", label: "C updated" },
      { id: "a", label: "A updated" }
    ];

    const updated = Array.from(parent.querySelectorAll("li"));
    expect(updated).toEqual([initial[2], initial[0]]);
    expect(updated.map(node => node.textContent)).toEqual(["C updated", "A updated"]);
    expect(rangeMoves).toBe(1);

    block.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });

  it("reuses positional rows without allocating an index source", () => {
    const parent = document.createElement("div");
    const items = createStateValue(["one", "two"]);
    const block = eachBlock(
      parent,
      () => items.value,
      getItem => {
        const element = document.createElement("span");
        templateEffect(() => {
          element.textContent = getItem();
        });
        return element;
      },
      { trackItem: true, trackIndex: false }
    );

    const initial = Array.from(parent.querySelectorAll("span"));
    items.value = ["first", "second"];

    const updated = Array.from(parent.querySelectorAll("span"));
    expect(updated).toEqual(initial);
    expect(updated.map(node => node.textContent)).toEqual(["first", "second"]);

    block.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });


  it("keeps content slots live after a DocumentFragment is mounted", () => {
    const fragment = document.createDocumentFragment();
    const slot = createContentSlot(fragment);
    slot.set("before");
    const parent = document.createElement("div");
    parent.append(fragment);
    slot.set("after");
    expect(parent.textContent).toBe("after");
    slot.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });

  it("updates conditional blocks after their template fragment is mounted", () => {
    const visible = createStateValue(false);
    const fragment = document.createDocumentFragment();
    const anchor = document.createComment("");
    fragment.append(anchor);
    const block = conditionalBlockFromAnchor(
      anchor,
      () => visible.value,
      () => document.createTextNode("shown"),
      () => document.createTextNode("hidden")
    );
    const parent = document.createElement("div");
    parent.append(fragment);
    expect(parent.textContent).toBe("hidden");
    visible.value = true;
    expect(parent.textContent).toBe("shown");
    block.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });

  it("inserts new keyed rows into the live parent after template mount", () => {
    const values = createStateValue(["first"]);
    const fragment = document.createDocumentFragment();
    const anchor = document.createComment("");
    fragment.append(anchor);
    const block = eachBlockFromAnchor(
      anchor,
      () => values.value,
      getValue => {
        const element = document.createElement("span");
        templateEffect(() => { element.textContent = getValue(); });
        return element;
      },
      { trackItem: true, trackIndex: false }
    );
    const parent = document.createElement("div");
    parent.append(fragment);
    expect(parent.textContent).toBe("first");
    values.value = ["updated", "second"];
    expect(parent.textContent).toBe("updatedsecond");
    block.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });


  it("switches event handlers without adding extra listeners", () => {
    const button = document.createElement("button");
    const binding = createEventBinding(button, "onClick");
    let first = 0;
    let second = 0;

    binding(() => first++);
    button.click();
    binding(() => second++);
    button.click();

    expect(first).toBe(1);
    expect(second).toBe(1);
    binding.dispose();
    button.click();
    expect(second).toBe(1);
  });

  it("updates refs and clears only the active target on disposal", () => {
    const button = document.createElement("button");
    const first = { current: null as Element | null };
    const second = { current: null as Element | null };
    const binding = createRefBinding(button);

    binding(first);
    expect(first.current).toBe(button);
    binding(second);
    expect(first.current).toBeNull();
    expect(second.current).toBe(button);
    binding.dispose();
    expect(second.current).toBeNull();
  });

  it("mounts and disposes a render root as one owned range", () => {
    const host = document.createElement("div");
    const value = createStateValue("before");
    const root = mount(() => {
      const fragment = document.createDocumentFragment();
      const text = document.createTextNode("");
      fragment.append(text);
      templateEffect(() => { text.data = value.value; });
      return fragment;
    }, host);

    expect(host.textContent).toBe("before");
    value.value = "after";
    expect(host.textContent).toBe("after");
    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });


  it("runs root and nested Owner mounts after the render range is inserted", () => {
    const host = document.createElement("div");
    const lifecycle: string[] = [];

    const root = mount(() => {
      const child = createOwner();
      runWithOwner(child, () => onMount(() => {
        lifecycle.push(host.textContent === "ready" ? "child:mounted" : "child:detached");
        return () => lifecycle.push("child:cleanup");
      }));
      onMount(() => {
        lifecycle.push(host.textContent === "ready" ? "root:mounted" : "root:detached");
        return () => lifecycle.push("root:cleanup");
      });
      return document.createTextNode("ready");
    }, host);

    expect(lifecycle).toEqual(["root:mounted", "child:mounted"]);
    root.dispose();
    expect(lifecycle).toEqual([
      "root:mounted",
      "child:mounted",
      "child:cleanup",
      "root:cleanup"
    ]);
    expect(host.childNodes).toHaveLength(0);
  });

  it("adopts the matching SSR range end including nested same-id ranges", () => {
    const parent = document.createElement("div");
    const start = document.createComment("vynn:0");
    const textBefore = document.createTextNode("outer-before");
    const nestedStart = document.createComment("vynn:0");
    const nestedText = document.createTextNode("nested");
    const nestedEnd = document.createComment("/vynn:0");
    const textAfter = document.createTextNode("outer-after");
    const end = document.createComment("/vynn:0");
    const outside = document.createTextNode("outside");
    parent.append(start, textBefore, nestedStart, nestedText, nestedEnd, textAfter, end, outside);

    const range = createDOMRangeFromAnchor(start);
    expect(range.end).toBe(end);

    clearDOMRangeContents(range);
    expect(Array.from(parent.childNodes)).toEqual([start, end, outside]);
  });

  it("creates a local end anchor when no SSR closing marker exists", () => {
    const parent = document.createElement("div");
    const start = document.createComment("vynn:3");
    const next = document.createTextNode("static sibling");
    parent.append(start, next);

    const range = createDOMRangeFromAnchor(start);
    expect(range.end).not.toBe(next);
    expect(start.nextSibling).toBe(range.end);
    expect(range.end.nextSibling).toBe(next);
  });


  it("replaces existing SSR component content without leaving duplicates", () => {
    const parent = document.createElement("div");
    const start = document.createComment("vynn:4");
    const server = document.createTextNode("server component");
    const end = document.createComment("/vynn:4");
    parent.append(start, server, end);

    const block = componentBlockFromAnchor(
      start,
      () => document.createTextNode("client component")
    );
    expect(parent.textContent).toBe("client component");
    block.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });

  it("clears the existing SSR list range before creating positional rows", () => {
    const parent = document.createElement("ul");
    const start = document.createComment("vynn:5");
    const serverRow = document.createElement("li");
    serverRow.textContent = "server row";
    const end = document.createComment("/vynn:5");
    parent.append(start, serverRow, end);

    const block = eachBlockFromAnchor(
      start,
      () => ["client row"],
      item => {
        const element = document.createElement("li");
        element.textContent = item();
        return element;
      },
      { trackItem: false, trackIndex: false }
    );

    expect(parent.textContent).toBe("client row");
    expect(parent.querySelectorAll("li")).toHaveLength(1);
    block.dispose();
    expect(parent.childNodes).toHaveLength(0);
  });


  it("hydrates static templates and reuses the server dynamic text node", () => {
    const host = document.createElement("div");
    host.innerHTML = '<!--vynn-root--><p>Hello <!--vynn:0-->server value<!--/vynn:0--></p><!--/vynn-root-->';

    const serverParagraph = host.querySelector("p")!;
    const marker = Array.from(serverParagraph.childNodes).find(node =>
      node.nodeType === 8 && (node as Comment).data === "vynn:0"
    ) as Comment;
    const serverText = marker.nextSibling as Text;
    const value = createStateValue("client value");
    const blueprint = template("<p>Hello <!--vynn:0--></p>");

    const root = hydrate(() => {
      const fragment = blueprint.clone();
      const paragraph = nodeAt(fragment, [0]) as Element;
      const anchor = nodeAt(paragraph, [1]) as Comment;
      const slot = createContentSlotFromAnchor(anchor);
      templateEffect(() => slot.set(() => value.value));
      return fragment;
    }, host);

    expect(host.querySelector("p")).toBe(serverParagraph);
    expect(marker.nextSibling).toBe(serverText);
    expect(serverText.data).toBe("client value");

    value.value = "updated";
    expect(serverText.data).toBe("updated");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("applies nested streamed Await patches after their parent boundary is inserted", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root-->' +
      '<!--vynn:async-outer--><i>waiting</i><!--/vynn:async-outer-->' +
      '<!--/vynn-root-->' +
      '<template data-vynn-async-patch="async-outer">' +
      '<section><!--vynn:async-inner--><u>nested waiting</u><!--/vynn:async-inner--></section>' +
      '<template data-vynn-async-patch="async-inner"><b>nested resolved</b></template>' +
      '</template>';

    expect(applyAsyncPatches(host)).toBe(2);
    expect(host.querySelector("i")).toBeNull();
    expect(host.querySelector("u")).toBeNull();
    expect(host.querySelector("b")?.textContent).toBe("nested resolved");
    expect(host.querySelectorAll('template[data-vynn-async-patch]')).toHaveLength(0);
  });

  it("hydrates Await's server range before applying an already-arrived stream patch", async () => {
    let resolveClient!: (value: string) => void;
    const clientPromise = new Promise<string>(resolve => { resolveClient = resolve; });
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root-->' +
      '<!--vynn:async-31--><span>Loading...</span><!--/vynn:async-31-->' +
      '<!--/vynn-root-->' +
      '<template data-vynn-async-patch="async-31"><strong>server result</strong></template>';

    const serverFallback = host.querySelector("span")!;
    const root = hydrate(() => Await({
      value: clientPromise,
      fallback: () => template("<span>Loading...</span>").clone(),
      children: ({ result }) => {
        const strong = document.createElement("strong");
        strong.textContent = result;
        return strong;
      }
    }), host);

    expect(host.querySelector("span")).toBe(serverFallback);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")?.textContent).toBe("server result");

    resolveClient("client result");
    await clientPromise;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")?.textContent).toBe("client result");

    root.dispose();
    expect(host.querySelector("strong")).toBeNull();
  });


  it("does not evaluate lazy ordinary Await children before the ready boundary cursor exists", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root-->' +
      '<!--vynn:async-ready:ready-->' +
      '<template data-vynn-async-result="async-ready"></template>' +
      '<strong>server result</strong>' +
      '<!--/vynn:async-ready:ready-->' +
      '<!--/vynn-root-->';

    const blueprint = template("<strong>server result</strong>");
    let childrenReads = 0;
    const root = hydrate(() => Await({
      fallback: "Loading...",
      get children() {
        childrenReads++;
        return blueprint.clone();
      }
    }), host);

    expect(childrenReads).toBe(1);
    expect(host.querySelector("strong")?.textContent).toBe("server result");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("creates lazy ordinary Await children under their owner when adopting an SSR patch", async () => {
    let resolveClient!: () => void;
    const clientReady = new Promise<void>(resolve => { resolveClient = resolve; });
    const count = $state(async () => {
      await clientReady;
      return 0;
    });
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root-->' +
      '<!--vynn:async-44-->Count: -<!--/vynn:async-44-->' +
      '<!--/vynn-root-->' +
      '<template data-vynn-async-patch="async-44">' +
      'Count: <!--vynn:0-->0<!--/vynn:0-->' +
      '</template>';

    const childBlueprint = template("Count: <!--vynn:0-->");
    let cachedChildren: DocumentFragment | undefined;
    let childrenReads = 0;
    let childWasCreatedWithOwner = false;
    const root = hydrate(() => Await({
      fallback: () => template("Count: -").clone(),
      get children() {
        childrenReads++;
        childWasCreatedWithOwner = getOwner() !== null;
        if (!cachedChildren || shouldRecreateChildren(cachedChildren)) {
          cachedChildren = childBlueprint.clone();
          const anchor = nodeAt(cachedChildren, [1]) as Comment;
          const slot = createContentSlotFromAnchor(anchor);
          templateEffect(() => slot.set(() => count.value));
        }
        return cachedChildren;
      }
    }), host);

    expect(childrenReads).toBe(0);
    expect(host.textContent).toBe("Count: -");
    expect(applyAsyncPatches(host)).toBe(1);
    expect(childrenReads).toBe(1);
    expect(childWasCreatedWithOwner).toBe(true);
    expect(host.textContent).toBe("Count: 0");

    resolveClient();
    await clientReady;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.textContent).toBe("Count: 0");
    expect(childrenReads).toBe(1);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("counts a multi-node dynamic range as one logical child for compiled paths", () => {
    const parent = document.createElement("div");
    parent.innerHTML = '<!--vynn:2-->dynamic <em>inside</em><!--/vynn:2--><b>static sibling</b>';

    expect((childAt(parent, 0).nextSibling as Text).data).toBe("dynamic ");
    const logicalSibling = childAt(parent, 1);
    expect(logicalSibling).toBe(parent.querySelector("b"));
  });

  it("throws a hydration mismatch rather than silently replacing incompatible static DOM", () => {
    const host = document.createElement("div");
    host.innerHTML = '<!--vynn-root--><span>server</span><!--/vynn-root-->';
    const blueprint = template("<p>client</p>");
    expect(() => hydrate(() => blueprint.clone(), host)).toThrow(/Expected <p> but found <span>/);
  });


  it("hydrates keyed rows and reorders the original server DOM ranges", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><ul><!--vynn:0-->' +
      '<li><!--vynn:0-->server B<!--/vynn:0--></li>' +
      '<li><!--vynn:0-->server A<!--/vynn:0--></li>' +
      '<!--/vynn:0--></ul><!--/vynn-root-->';

    const originalRows = Array.from(host.querySelectorAll("li"));
    const items = createStateValue([
      { id: "b", name: "client B" },
      { id: "a", name: "client A" }
    ]);
    const listBlueprint = template("<ul><!--vynn:0--></ul>");
    const rowBlueprint = template("<li><!--vynn:0--></li>");

    const root = hydrate(() => {
      const fragment = listBlueprint.clone();
      const list = nodeAt(fragment, [0]) as HTMLUListElement;
      const anchor = nodeAt(list, [0]) as Comment;

      eachBlockFromAnchor(
        anchor,
        () => items.value,
        getItem => {
          const row = rowBlueprint.clone();
          const element = nodeAt(row, [0]) as HTMLLIElement;
          const textAnchor = nodeAt(element, [0]) as Comment;
          const slot = createContentSlotFromAnchor(textAnchor);
          templateEffect(() => slot.set(() => getItem().name));
          return row;
        },
        {
          key: item => item.id,
          trackItem: true,
          trackIndex: false
        }
      );

      return fragment;
    }, host);

    const list = host.querySelector("ul")!;
    expect(Array.from(list.querySelectorAll("li"))).toEqual(originalRows);
    expect(Array.from(list.querySelectorAll("li")).map(node => node.textContent))
      .toEqual(["client B", "client A"]);

    items.value = [
      { id: "a", name: "updated A" },
      { id: "b", name: "updated B" }
    ];

    const reordered = Array.from(list.querySelectorAll("li"));
    expect(reordered).toEqual([originalRows[1], originalRows[0]]);
    expect(reordered.map(node => node.textContent)).toEqual(["updated A", "updated B"]);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });


  it("hydrates nested component templates and preserves server node identity", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><section><!--vynn:8--><article>server component</article><!--/vynn:8--></section><!--/vynn-root-->';

    const original = host.querySelector("article")!;
    const outer = template("<section><!--vynn:8--></section>");
    const child = template("<article>server component</article>");

    const root = hydrate(() => {
      const fragment = outer.clone();
      const section = nodeAt(fragment, [0]) as Element;
      const anchor = nodeAt(section, [0]) as Comment;
      componentBlockFromAnchor(anchor, () => child.clone());
      return fragment;
    }, host);

    expect(host.querySelector("article")).toBe(original);
    expect(host.textContent).toContain("server component");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates the active conditional branch and disposes it on branch changes", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<!--vynn-root--><section><!--vynn:9--><strong>server branch</strong><!--/vynn:9--></section><!--/vynn-root-->';

    const original = host.querySelector("strong")!;
    const visible = createStateValue(true);
    const outer = template("<section><!--vynn:9--></section>");
    const active = template("<strong>server branch</strong>");
    const fallback = template("<em>fallback</em>");

    const root = hydrate(() => {
      const fragment = outer.clone();
      const section = nodeAt(fragment, [0]) as Element;
      const anchor = nodeAt(section, [0]) as Comment;
      conditionalBlockFromAnchor(
        anchor,
        () => visible.value,
        () => active.clone(),
        () => fallback.clone()
      );
      return fragment;
    }, host);

    expect(host.querySelector("strong")).toBe(original);
    expect(host.querySelector("em")).toBeNull();

    visible.value = false;
    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("em")?.textContent).toBe("fallback");

    visible.value = true;
    expect(host.querySelector("strong")).not.toBe(original);
    expect(host.querySelector("strong")?.textContent).toBe("server branch");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("updates Await render-prop children when a refreshed value resolves", async () => {
    let resolveInitial!: (value: string) => void;
    let resolveRefresh!: (value: string) => void;
    const initial = new Promise<string>(resolve => { resolveInitial = resolve; });
    const refresh = new Promise<string>(resolve => { resolveRefresh = resolve; });
    const source = createStateValue<PromiseLike<string>>(initial);
    const host = document.createElement("div");
    const root = mount(() => Await({
      get value() { return source.value; },
      fallback: () => document.createTextNode("Loading..."),
      children: ({ result }) => {
        const element = document.createElement("strong");
        element.textContent = result;
        return element;
      }
    }), host);

    resolveInitial("first result");
    await initial;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")?.textContent).toBe("first result");

    source.value = refresh;
    expect(host.querySelector("strong")?.textContent).toBe("first result");

    resolveRefresh("second result");
    await refresh;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")?.textContent).toBe("second result");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("routes a rejected refresh through Await.catch while retaining the original children", async () => {
    let resolveInitial!: (value: string) => void;
    let rejectRefresh!: (reason: Error) => void;
    let resolveRecovery!: (value: string) => void;
    const initial = new Promise<string>(resolve => { resolveInitial = resolve; });
    const refresh = new Promise<string>((_resolve, reject) => { rejectRefresh = reject; });
    const recovery = new Promise<string>(resolve => { resolveRecovery = resolve; });
    const source = createStateValue<PromiseLike<string>>(initial);
    const child = document.createElement("strong");
    child.textContent = "existing content";
    const host = document.createElement("div");
    const root = mount(() => Await({
      get value() { return source.value; },
      on: () => source.value,
      fallback: () => document.createTextNode("Loading..."),
      catch: error => {
        const fallback = document.createElement("em");
        fallback.textContent = "Failed: " + (error as Error).message;
        return fallback;
      },
      children: child
    }), host);

    resolveInitial("initial result");
    await initial;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);

    source.value = refresh;
    expect(host.textContent).toBe("Loading...");
    rejectRefresh(new Error("refresh failed"));
    await refresh.catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("em")?.textContent).toBe("Failed: refresh failed");

    source.value = recovery;
    resolveRecovery("recovered result");
    await recovery;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("keeps resolved Await children visible during a later refresh", async () => {
    let resolveInitial!: (value: string) => void;
    let resolveRefresh!: (value: string) => void;
    const initial = new Promise<string>(resolve => { resolveInitial = resolve; });
    const refresh = new Promise<string>(resolve => { resolveRefresh = resolve; });
    const source = createStateValue<PromiseLike<string>>(initial);
    const child = document.createElement("strong");
    child.textContent = "existing content";
    const host = document.createElement("div");
    const fragment = Await({
      get value() { return source.value; },
      fallback: () => document.createTextNode("Loading..."),
      children: child
    });
    host.append(fragment);

    expect(host.textContent).toBe("Loading...");
    resolveInitial("initial result");
    await initial;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);

    source.value = refresh;
    expect(host.querySelector("strong")).toBe(child);
    expect(host.textContent).toBe("existing content");

    resolveRefresh("refreshed result");
    await refresh;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);
  });

  it("disposes each Loading fallback after the content is revealed", async () => {
    let resolveInitial!: (value: string) => void;
    let resolveRefresh!: (value: string) => void;
    const initial = new Promise<string>(resolve => { resolveInitial = resolve; });
    const refresh = new Promise<string>(resolve => { resolveRefresh = resolve; });
    const source = createStateValue<PromiseLike<string>>(initial);
    const child = document.createElement("strong");
    child.textContent = "content";
    const host = document.createElement("div");
    let fallbackCount = 0;
    const root = mount(() => Await({
      get value() { return source.value; },
      on: () => source.value,
      fallback: () => {
        const fallback = document.createElement("em");
        fallback.textContent = "Loading " + ++fallbackCount;
        return fallback;
      },
      children: child
    }), host);

    const firstFallback = host.querySelector("em");
    expect(firstFallback?.textContent).toBe("Loading 1");

    resolveInitial("initial result");
    await initial;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);
    expect(firstFallback?.isConnected).toBe(false);

    source.value = refresh;
    const secondFallback = host.querySelector("em");
    expect(secondFallback?.textContent).toBe("Loading 2");
    expect(secondFallback).not.toBe(firstFallback);

    resolveRefresh("refreshed result");
    await refresh;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);
    expect(secondFallback?.isConnected).toBe(false);

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("restores the same Await child nodes after an explicit refresh fallback", async () => {
    let resolveInitial!: (value: string) => void;
    let resolveRefresh!: (value: string) => void;
    const initial = new Promise<string>(resolve => { resolveInitial = resolve; });
    const refresh = new Promise<string>(resolve => { resolveRefresh = resolve; });
    const source = createStateValue<PromiseLike<string>>(initial);
    const child = document.createElement("strong");
    child.textContent = "existing content";
    const host = document.createElement("div");
    const fragment = Await({
      get value() { return source.value; },
      on: () => source.value,
      fallback: () => document.createTextNode("Loading..."),
      children: child
    });
    host.append(fragment);

    expect(host.textContent).toBe("Loading...");
    resolveInitial("initial result");
    await initial;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);

    source.value = refresh;
    expect(host.textContent).toBe("Loading...");
    expect(child.isConnected).toBe(false);

    resolveRefresh("refreshed result");
    await refresh;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(host.querySelector("strong")).toBe(child);
  });

  it("recreates consumed compiled children through the cached getter", () => {
    let renders = 0;
    let children: DocumentFragment | undefined;
    const getChildren = (): DocumentFragment => {
      if (!children || shouldRecreateChildren(children)) {
        const element = document.createElement("span");
        element.textContent = String(++renders);
        children = fragmentFromValues([element]);
      }
      return children;
    };
    const host = document.createElement("div");

    const first = markChildrenUsed(getChildren()) as DocumentFragment;
    host.append(first);
    expect(host.textContent).toBe("1");

    const second = markChildrenUsed(getChildren()) as DocumentFragment;
    host.replaceChildren(second);
    expect(host.textContent).toBe("2");
    expect(renders).toBe(2);
  });

  it("resolves a direct Await value through its render-prop child", async () => {
    const host = document.createElement("div");
    const promise = Promise.resolve("resolved");
    const fragment = Await({
      value: promise,
      fallback: () => document.createTextNode("pending"),
      children: ({ result }) => document.createTextNode(result)
    });
    host.append(fragment);
    expect(host.textContent).toBe("pending");
    await promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(host.textContent).toBe("resolved");
  });

  it("routes a rejected held async computation through nested Await and Catch, then recovers", async () => {
    const refresh = $state(0);
    let rejectHeld!: (reason: Error) => void;
    const value = $computed(async () => {
      const version = refresh.value;
      if (version === 0) return "ready";
      if (version === 1) {
        return new Promise<string>((_resolve, reject) => { rejectHeld = reject; });
      }
      return "recovered";
    });

    await vi.waitFor(() => expect(value.value).toBe("ready"));

    const host = document.createElement("div");
    let resetBoundary!: () => void;
    const root = mount(() => Catch({
      fallback: ({ error, reset }) => {
        resetBoundary = reset;
        return document.createTextNode((error as Error).message);
      },
      children: () => Await({
        fallback: () => document.createTextNode("await loading"),
        children: () => {
          const text = document.createTextNode("");
          templateEffect(() => { text.data = value.value; });
          return text;
        }
      })
    }), host);

    expect(host.textContent).toBe("ready");

    refresh.value = 1;
    await vi.waitFor(() => expect(rejectHeld).toBeTypeOf("function"));
    expect(value.value).toBe("ready");
    expect(host.textContent).toBe("ready");

    rejectHeld(new Error("held computation failed"));
    await vi.waitFor(() => expect(host.textContent).toBe("held computation failed"));

    refresh.value = 2;
    await vi.waitFor(() => expect(value.value).toBe("recovered"));
    resetBoundary();
    expect(host.textContent).toBe("recovered");

    root.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("routes child errors through the nearest Catch boundary", () => {
    const host = document.createElement("div");
    const fragment = Catch({
      children: () => { throw new Error("child failed"); },
      fallback: ({ error }) => document.createTextNode((error as Error).message)
    });
    host.append(fragment);
    expect(host.textContent).toBe("child failed");
  });
});
