/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { withHydration, registerHydrationSlot, getHydrationSlotNodes } from "../src/client/hydration-runtime";
import { $state } from "../src/reactivity/state";
import { $insert } from "../src/render/insert";
import { beginDOMCommit, endDOMCommit } from "../src/render/commit";
import {
  createOwner,
  disposeOwner,
  registerOwnerMount,
  runWithOwner
} from "../src/life-cycle/owner";
import { createSSRComment, createSSRNode, createSSRText, SSR_TEXT } from "../src/server/nodes";
import { renderNodes } from "../src/server/serialize";

afterEach(() => vi.unstubAllEnvs());

describe("$insert reconciliation and server branches", () => {
  it("reuses text nodes, removes stale elements, and disposes committed nodes", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const value = $state("first");
    const span = document.createElement("span");
    span.textContent = "child";
    const visible = $state(true);

    const dispose = $insert(host, () => [value.value, visible.value ? span : false]);
    const originalText = host.firstChild;

    expect(host.textContent).toBe("firstchild");
    expect(originalText?.nodeType).toBe(Node.TEXT_NODE);

    value.value = "updated";
    expect(host.firstChild).toBe(originalText);
    expect(host.textContent).toBe("updatedchild");

    visible.value = false;
    expect(host.textContent).toBe("updated");
    expect(span.parentNode).toBeNull();

    dispose();
    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("updates a single dynamic text slot directly and restores an externally detached node", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const value = $state<string | null>("first");

    const dispose = $insert(host, () => value.value);
    const originalText = host.firstChild as Text;
    const insertBefore = vi.spyOn(host, "insertBefore");

    value.value = "second";
    expect(host.firstChild).toBe(originalText);
    expect(originalText.data).toBe("second");
    expect(insertBefore).not.toHaveBeenCalled();

    value.value = "";
    expect(host.firstChild).toBe(originalText);
    expect(originalText.data).toBe("");

    value.value = null;
    expect(host.childNodes).toHaveLength(0);

    value.value = "restored";
    expect(host.firstChild).not.toBe(originalText);
    expect(host.textContent).toBe("restored");

    const restoredText = host.firstChild as Text;
    host.removeChild(restoredText);
    value.value = "reinserted";

    expect(host.firstChild).toBe(restoredText);
    expect(restoredText.data).toBe("reinserted");
    expect(insertBefore).toHaveBeenCalledTimes(2);

    dispose();
    insertBefore.mockRestore();
    expect(host.childNodes).toHaveLength(0);
  });

  it("restores a text slot to the end when an external sibling is appended after it", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const value = $state("first");

    const dispose = $insert(host, () => value.value);
    const text = host.firstChild as Text;
    const external = document.createElement("span");
    host.appendChild(external);

    expect(Array.from(host.childNodes)).toEqual([text, external]);

    const insertBefore = vi.spyOn(host, "insertBefore");
    value.value = "second";

    expect(Array.from(host.childNodes)).toEqual([external, text]);
    expect(host.lastChild).toBe(text);
    expect(text.data).toBe("second");
    expect(insertBefore).toHaveBeenCalledTimes(1);

    dispose();
    expect(Array.from(host.childNodes)).toEqual([external]);
    insertBefore.mockRestore();
  });

  it("keeps the cached text reference aligned across child-shape transitions", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const value = $state<unknown>("first");
    const span = document.createElement("span");
    span.textContent = "element";
    const tail = document.createElement("i");
    tail.textContent = "tail";

    const dispose = $insert(host, () => value.value);
    const firstText = host.firstChild as Text;

    value.value = span;
    expect(host.firstChild).toBe(span);
    expect(host.textContent).toBe("element");

    value.value = "second";
    const secondText = host.firstChild as Text;
    expect(secondText).not.toBe(firstText);
    expect(secondText.data).toBe("second");

    value.value = [span, tail];
    expect(Array.from(host.childNodes)).toEqual([span, tail]);

    value.value = "third";
    const thirdText = host.firstChild as Text;
    expect(thirdText).not.toBe(secondText);
    expect(host.textContent).toBe("third");

    value.value = "fourth";
    expect(host.firstChild).toBe(thirdText);
    expect(thirdText.data).toBe("fourth");

    host.removeChild(thirdText);
    value.value = "restored";
    expect(host.firstChild).toBe(thirdText);
    expect(thirdText.data).toBe("restored");

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("keeps nested mount flushing deferred when a stable text accessor throws", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const root = createOwner(null);
    const value = $state("first");
    let shouldThrow = false;
    let mounted = 0;

    const dispose = runWithOwner(root, () => $insert(host, () => {
      if (shouldThrow) {
        const child = createOwner();
        registerOwnerMount(child, () => {
          mounted++;
        });
        throw new Error("render failed");
      }

      return value.value;
    }));

    expect(host.textContent).toBe("first");

    beginDOMCommit(root);
    shouldThrow = true;

    try {
      expect(() => {
        value.value = "second";
      }).toThrow("render failed");
    } finally {
      endDOMCommit(true);
    }

    expect(mounted).toBe(0);

    dispose();
    disposeOwner(root);
  });

  it("flushes mounts for child owners created by a primitive text accessor", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const root = createOwner(null);
    const value = $state("first");
    const calls: string[] = [];
    let childOwner: ReturnType<typeof createOwner> | undefined;

    const dispose = runWithOwner(root, () => $insert(host, () => {
      if (value.value === "second") {
        childOwner = createOwner();
        registerOwnerMount(childOwner, () => {
          calls.push("mounted");
        });
      }

      return value.value;
    }));

    expect(calls).toEqual([]);

    value.value = "second";

    expect(host.textContent).toBe("second");
    expect(calls).toEqual(["mounted"]);
    expect(childOwner?.mounted).toBe(true);

    dispose();
    disposeOwner(root);
  });

  it("skips DOM placement when a reactive update preserves node identity and order", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const value = $state("before");
    const first = document.createElement("span");
    const last = document.createElement("i");
    last.textContent = "last";

    const dispose = $insert(host, () => [first, value.value, last]);
    const originalNodes = Array.from(host.childNodes);
    const insertBefore = vi.spyOn(host, "insertBefore");
    const replaceChild = vi.spyOn(host, "replaceChild");
    const removeChild = vi.spyOn(host, "removeChild");

    value.value = "after";

    expect(host.textContent).toBe("afterlast");
    expect(Array.from(host.childNodes)).toEqual(originalNodes);
    expect(insertBefore).not.toHaveBeenCalled();
    expect(replaceChild).not.toHaveBeenCalled();
    expect(removeChild).not.toHaveBeenCalled();

    // An externally detached node must bypass the identity-only fast path.
    host.removeChild(first);
    value.value = "restored";
    expect(Array.from(host.childNodes)).toEqual(originalNodes);
    expect(host.textContent).toBe("restoredlast");
    expect(insertBefore).toHaveBeenCalledTimes(1);

    dispose();
    insertBefore.mockRestore();
    replaceChild.mockRestore();
    removeChild.mockRestore();
  });

  it("flattens nested arrays and DocumentFragments into their child nodes", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const fragment = document.createDocumentFragment();
    const first = document.createElement("b");
    const second = document.createElement("i");
    fragment.append(first, second);
    const last = document.createElement("span");

    const dispose = $insert(host, () => [null, [fragment, false, [last]]]);

    expect(Array.from(host.childNodes)).toEqual([first, second, last]);
    expect(fragment.childNodes).toHaveLength(0);
    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("inserts before node and comment anchors and treats missing anchors as append", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const before = document.createElement("span");
    const marker = document.createComment("slot:one");
    host.append(before, marker);

    const firstDispose = $insert(host, "first", before);
    const secondDispose = $insert(host, "second", "slot:one");
    const thirdDispose = $insert(host, "third", "missing");

    expect(host.textContent).toBe("firstsecondthird");
    expect(Array.from(host.childNodes).indexOf(before)).toBe(1);
    expect(Array.from(host.childNodes).indexOf(marker)).toBe(3);

    firstDispose();
    secondDispose();
    thirdDispose();
    expect(Array.from(host.childNodes)).toEqual([before, marker]);
  });

  it("claims and reuses a hydration text node and consumes registered slot nodes", () => {
    vi.stubEnv("SSR", false);
    const host = document.createElement("main");
    const text = document.createTextNode("server text");
    host.appendChild(text);

    withHydration(host, () => {
      const dispose = $insert(host, () => "client text");
      expect(host.firstChild).toBe(text);
      expect(text.data).toBe("client text");
      dispose();
    });

    host.innerHTML = "<span>server row</span><!--$v0-->";
    const span = host.firstElementChild!;
    const marker = host.childNodes[1] as Comment;

    withHydration(host, () => {
      registerHydrationSlot(marker, [span]);
      expect(getHydrationSlotNodes(marker)).toEqual([span]);
      const dispose = $insert(host, () => [span], "0");
      expect(host.firstChild).toBe(span);
      expect(host.textContent).toBe("server row");
      expect(getHydrationSlotNodes(marker)).toBeUndefined();
      dispose();
    });
  });

  it("rejects raw-content parents in SSR and collapses title text into one node", async () => {
    vi.stubEnv("SSR", true);
    const raw = createSSRNode("div");
    raw.innerHTML = "<b>raw</b>";
    expect(() => $insert(raw, "child")).toThrow(/raw content and children/);

    const title = createSSRNode("title");
    const noop = $insert(title, () => ["Page ", [42, " title"]]);
    expect(title.children).toHaveLength(1);
    expect(title.children[0]).toBeInstanceOf(SSR_TEXT);
    expect((title.children[0] as SSR_TEXT).value).toBe("Page 42 title");
    expect(typeof noop).toBe("function");
    await expect(renderNodes([title])).resolves.toBe("<title>Page 42 title</title>");
  });

  it("inserts SSR children before an element or template anchor", async () => {
    vi.stubEnv("SSR", true);
    const parent = createSSRNode("main");
    const first = createSSRNode("span");
    const marker = createSSRNode("unused");
    const before = createSSRText("before");
    parent.appendChild(first);
    parent.appendChild(marker);

    $insert(parent, () => before, marker);
    expect(parent.children).toEqual([first, before, marker]);

    const root = createSSRNode("section");
    const anchor = createSSRComment("$v1");
    root.appendChild(anchor);
    const result = $insert(root, () => ["inserted", 2], "1");

    expect(result).toBe(anchor);
    expect(root.children[0]).toBeInstanceOf(SSR_TEXT);
    await expect(renderNodes([root])).resolves.toBe("<section>inserted<!--/-->2<!--$v1--></section>");
  });
});
