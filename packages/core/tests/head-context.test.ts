/** @vitest-environment jsdom */

import { afterEach, describe, expect, it } from "vitest";
import { createOwner, disposeOwner, getOwnerContextMap } from "../src/life-cycle/owner";
import {
  createHeadGroup,
  disposeHeadContext,
  getHeadContext,
  getHeadGroup,
  getHeadWinners,
  HEAD_GROUP_CONTEXT,
  headElementIdentity,
  nextHeadOrder,
  prepareHeadElement,
  restoreOrRemove,
  type HeadEntry
} from "../src/context/head-context";

afterEach(() => {
  document.head.innerHTML = "";
});

describe("head context bookkeeping", () => {
  it("requires an owner and shares one context across the owner tree", () => {
    expect(() => getHeadContext()).toThrow(/active owner/);

    const root = createOwner(null);
    const child = createOwner(root);
    const rootContext = getHeadContext(root);

    expect(getHeadContext(child)).toBe(rootContext);
    expect(root.cleanups).toHaveLength(1);

    disposeOwner(root);
    expect(rootContext.disposed).toBe(true);
    expect(rootContext.entries).toEqual([]);
    expect(rootContext.groups).toEqual([]);
  });

  it("finds the nearest head group and allocates stable order values", () => {
    const root = createOwner(null);
    const parent = createOwner(root);
    const child = createOwner(parent);
    const group = createHeadGroup(7);

    expect(group).toEqual({ order: 7, entries: [], initializing: true });
    expect(getHeadGroup(child)).toBeUndefined();
    getOwnerContextMap(parent).set(HEAD_GROUP_CONTEXT, group);
    expect(getHeadGroup(child)).toBe(group);
    expect(nextHeadOrder(getHeadContext(root))).toBe(0);
    expect(nextHeadOrder(getHeadContext(root))).toBe(1);

    disposeOwner(root);
  });

  it("keeps the last winner for each identity and sorts winners by order", () => {
    const first: HeadEntry = {
      tag: "meta", attributes: { name: "description" }, children: "first",
      identity: "meta:name:description", order: 1
    };
    const replacement: HeadEntry = {
      tag: "meta", attributes: { name: "description" }, children: "last",
      identity: "meta:name:description", order: 3
    };
    const title: HeadEntry = {
      tag: "title", attributes: {}, children: "title",
      identity: "title", order: 2
    };
    const context = {
      entries: [first, title, replacement],
      groups: [],
      activeElements: new Map(),
      initialNodes: [],
      snapshots: new WeakMap(),
      nextOrder: 4,
      disposed: false
    };

    expect(getHeadWinners(context as never)).toEqual([title, replacement]);
  });

  it("identifies title, meta variants, and links", () => {
    expect(headElementIdentity(document.createElement("title"), "title")).toBe("title");

    const charset = document.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    expect(headElementIdentity(charset, "meta")).toBe("meta:charset");

    const named = document.createElement("meta");
    named.setAttribute("name", "Description");
    expect(headElementIdentity(named, "meta")).toBe("meta:name:description");

    const property = document.createElement("meta");
    property.setAttribute("property", "og:title");
    expect(headElementIdentity(property, "meta")).toBe("meta:property:og:title");

    const httpEquiv = document.createElement("meta");
    httpEquiv.setAttribute("http-equiv", "refresh");
    expect(headElementIdentity(httpEquiv, "meta")).toBe("meta:http-equiv:refresh");

    expect(headElementIdentity(document.createElement("meta"), "meta")).toBe("meta:anonymous");

    const link = document.createElement("link");
    link.setAttribute("rel", "stylesheet");
    link.setAttribute("href", "/style.css");
    expect(headElementIdentity(link, "link")).toBe("link:stylesheet:/style.css");
  });

  it("reuses matching initial head elements and creates missing elements", () => {
    const title = document.createElement("title");
    title.textContent = "Shell";
    document.head.appendChild(title);
    const meta = document.createElement("meta");
    meta.setAttribute("name", "description");
    document.head.appendChild(meta);
    const link = document.createElement("link");
    link.setAttribute("rel", "icon");
    link.setAttribute("href", "/icon.svg");
    document.head.appendChild(link);

    const owner = createOwner(null);
    const context = getHeadContext(owner);

    expect(prepareHeadElement(context, "title", "title")).toBe(title);
    expect(prepareHeadElement(context, "meta:name:description", "meta")).toBe(meta);
    expect(prepareHeadElement(context, "link:icon:/icon.svg", "link")).toBe(link);
    expect(prepareHeadElement(context, "meta:name:robots", "meta").localName).toBe("meta");

    context.activeElements.set("title", title);
    expect(prepareHeadElement(context, "title", "title")).toBe(title);
    expect(prepareHeadElement(context, "title:other", "title")).not.toBe(title);

    disposeOwner(owner);
  });

  it("restores snapshotted elements and removes elements without snapshots", () => {
    const title = document.createElement("title");
    title.textContent = "Original";
    title.setAttribute("data-original", "yes");
    document.head.appendChild(title);

    const owner = createOwner(null);
    const context = getHeadContext(owner);
    expect(prepareHeadElement(context, "title", "title")).toBe(title);

    title.textContent = "Changed";
    title.setAttribute("data-current", "yes");
    restoreOrRemove(context, "title", title);

    expect(title.textContent).toBe("Original");
    expect(title.getAttribute("data-original")).toBe("yes");
    expect(title.hasAttribute("data-current")).toBe(false);

    const generated = document.createElement("meta");
    document.head.appendChild(generated);
    restoreOrRemove(context, "generated", generated);
    expect(generated.parentNode).toBeNull();

    disposeOwner(owner);
  });

  it("disposes a context once and restores or removes active elements", () => {
    const title = document.createElement("title");
    title.textContent = "Original";
    document.head.appendChild(title);

    const owner = createOwner(null);
    const context = getHeadContext(owner);
    prepareHeadElement(context, "title", "title");
    title.textContent = "Changed";

    const generated = document.createElement("meta");
    document.head.appendChild(generated);

    context.activeElements.set("title", title);
    context.activeElements.set("generated", generated);

    disposeHeadContext(context);
    disposeHeadContext(context);

    expect(title.textContent).toBe("Original");
    expect(generated.parentNode).toBeNull();
    expect(context.disposed).toBe(true);
    disposeOwner(owner);
  });
});
