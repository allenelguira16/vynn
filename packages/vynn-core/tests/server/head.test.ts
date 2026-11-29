import { describe, expect, it } from "vitest";

import {
  notifyHeadContext,
  type HeadContext,
  type HeadEntry,
  type HeadGroup,
  type HeadTag,
} from "../../src/context/head-context";
import {
  createSsrHeadManager,
  renderHeadPatch,
  renderSsrHead,
} from "../../src/server/head";

function createHeadContext(
  entries: HeadEntry[] = [],
  groups: HeadGroup[] = [],
): HeadContext {
  return {
    entries,
    groups,
    activeElements: new Map(),
    preserveInitialDocument: false,
    candidates: new Map<HeadTag, HTMLElement[]>(),
    fallbackTemplate: null,
    initialNodes: [],
    nextOrder: entries.length,
    listeners: new Set(),
  };
}

function createEntry(
  tag: HeadTag,
  attributes: Record<string, string>,
  children: string,
  identity: string,
  order: number,
  group?: HeadGroup,
): HeadEntry {
  return {
    tag,
    attributes,
    children,
    identity,
    order,
    ...(group ? { group } : {}),
  };
}

describe("server/head.ts", () => {
  it("serializes title, meta, and link entries with escaped values", () => {
    const context = createHeadContext([
      createEntry("title", { lang: "en" }, "Vynn & <Framework>", "title", 0),
      createEntry(
        "meta",
        { name: "description", content: 'A "safe" & useful framework' },
        "",
        "meta:name:description",
        1,
      ),
      createEntry(
        "link",
        { rel: "canonical", href: "https://example.test/?a=1&b=2" },
        "",
        "link:canonical",
        2,
      ),
    ]);

    expect(renderSsrHead(context)).toBe(
      '<title lang="en" key="title">Vynn &amp; &lt;Framework&gt;</title>' +
        '<meta name="description" content="A &quot;safe&quot; &amp; useful framework" key="meta:name:description">' +
        '<link rel="canonical" href="https://example.test/?a=1&amp;b=2" key="link:canonical">',
    );
  });

  it("uses declarations from the latest nested head group", () => {
    const group: HeadGroup = {
      order: 1,
      entries: [],
      initializing: false,
    };
    const groupedTitle = createEntry("title", {}, "Route title", "title", 2, group);
    group.entries.push(groupedTitle);

    const context = createHeadContext(
      [
        createEntry("title", {}, "Shell title", "title", 0),
        groupedTitle,
        createEntry(
          "meta",
          { name: "description", content: "Route description" },
          "",
          "meta:name:description",
          3,
        ),
      ],
      [group],
    );

    expect(renderSsrHead(context)).toBe(
      '<title key="title">Route title</title>' +
        '<meta name="description" content="Route description" key="meta:name:description">',
    );
  });

  it("notifies head subscribers with the latest snapshot and supports unsubscribe", () => {
    const context = createHeadContext([
      createEntry("title", {}, "Initial", "title", 0),
    ]);
    const manager = createSsrHeadManager(context);
    const updates: string[] = [];
    const unsubscribe = manager.subscribe((html) => updates.push(html));

    const description = createEntry(
      "meta",
      { name: "description", content: "Added later" },
      "",
      "meta:name:description",
      1,
    );
    context.entries.push(description);
    notifyHeadContext(context);

    expect(manager.render()).toBe(
      '<title key="title">Initial</title>' +
        '<meta name="description" content="Added later" key="meta:name:description">',
    );
    expect(updates).toEqual([manager.render()]);

    unsubscribe();
    context.entries.push(createEntry("title", {}, "Ignored", "title", 2));
    notifyHeadContext(context);

    expect(updates).toHaveLength(1);
  });

  it("escapes script-closing content in head patches", () => {
    const patch = renderHeadPatch("</script><script>malicious()</script>");

    expect(patch).toContain("\\u003c/script>");
    expect(patch).not.toContain('"</script><script>');
    expect(patch).toContain("document.currentScript.remove();</script>");
  });
});
