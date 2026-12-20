// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import { $insert } from "@vynn/render";
import { setDOMAttributeValue } from "@vynn/render";
import { onDestroy } from "@vynn/reactivity";
import {
  disposeNodeOwners,
  hasRegisteredNodeCleanup,
  hasRegisteredOwnerNode,
  removeManagedNode,
} from "@vynn/render";
import { $cmpnt } from "@vynn/render";
import { $state } from "@vynn/reactivity";
import { getOwner } from "@vynn/reactivity";
import type { JSX } from "@vynn/render";

describe("render/$insert.ts", () => {
  it("updates scalar text in place and retains the same Text node", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>("first");
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    const text = element.firstChild;
    expect(text).toBeInstanceOf(Text);
    expect(text?.textContent).toBe("first");

    value.value = "second";

    expect(element.firstChild).toBe(text);
    expect(text?.textContent).toBe("second");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("uses a graph node without allocating a render Owner for scalar slots", () => {
    const container = document.createElement("div");
    const value = $state("first");
    let element!: HTMLDivElement;
    let ownerChildrenBefore = 0;
    let ownerChildrenAfter = 0;
    let hasDirectGraphChild = false;

    const unmount = renderToDOM(() => {
      const owner = getOwner();
      ownerChildrenBefore = owner?.children?.length ?? 0;
      element = document.createElement("div");
      $insert(element, () => value.value, undefined, false);
      ownerChildrenAfter = owner?.children?.length ?? 0;
      hasDirectGraphChild = !!owner?.children?.some(child => !!child.disposeGraph);
      return element;
    }, container);

    expect(ownerChildrenAfter).toBe(ownerChildrenBefore + 1);
    expect(hasDirectGraphChild).toBe(true);
    expect(element.textContent).toBe("first");

    value.value = "second";
    expect(element.textContent).toBe("second");

    unmount();
  });

  it("reorders reused node arrays without dropping nodes or crossing slot boundaries", () => {
    const container = document.createElement("div");
    const first = document.createElement("span");
    const second = document.createElement("span");
    const third = document.createElement("span");
    const adjacentFirst = document.createElement("i");
    const adjacentSecond = document.createElement("i");
    first.textContent = "first";
    second.textContent = "second";
    third.textContent = "third";

    const firstChildren = $state<Node[]>([first, second, third]);
    const adjacentChildren = $state<Node[]>([adjacentFirst, adjacentSecond]);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => firstChildren.value);
      $insert(element, () => adjacentChildren.value);
      return element;
    }, container);

    firstChildren.value = [third, first, second];
    expect([...element.childNodes]).toEqual([
      third,
      first,
      second,
      adjacentFirst,
      adjacentSecond,
    ]);

    firstChildren.value = [third, second];
    expect([...element.childNodes]).toEqual([
      third,
      second,
      adjacentFirst,
      adjacentSecond,
    ]);

    adjacentChildren.value = [adjacentSecond, adjacentFirst];
    expect([...element.childNodes]).toEqual([
      third,
      second,
      adjacentSecond,
      adjacentFirst,
    ]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(element.childNodes).toHaveLength(0);
  });

  it("reconciles rotations, reversals, and mixed node replacements", () => {
    const container = document.createElement("div");
    const a = document.createElement("span");
    const b = document.createElement("span");
    const c = document.createElement("span");
    const d = document.createElement("span");
    const replacement = document.createElement("strong");
    const value = $state<Node[]>([a, b, c, d]);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    value.value = [b, c, d, a];
    expect([...element.childNodes]).toEqual([b, c, d, a]);

    value.value = [a, b, c, d];
    expect([...element.childNodes]).toEqual([a, b, c, d]);

    value.value = [d, c, b, a];
    expect([...element.childNodes]).toEqual([d, c, b, a]);

    value.value = [b, replacement, a, c];
    expect([...element.childNodes]).toEqual([b, replacement, a, c]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(element.childNodes).toHaveLength(0);
  });

  it("reduces DOM moves for a single-node rotation", () => {
    const container = document.createElement("div");
    const first = document.createElement("span");
    const second = document.createElement("span");
    const third = document.createElement("span");
    const fourth = document.createElement("span");
    const value = $state<Node[]>([first, second, third, fourth]);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    const nativeInsertBefore = element.insertBefore.bind(element);
    let insertCount = 0;
    element.insertBefore = ((node: Node, before: Node | null) => {
      insertCount++;
      return nativeInsertBefore(node, before);
    }) as typeof element.insertBefore;

    value.value = [fourth, first, second, third];

    expect([...element.childNodes]).toEqual([fourth, first, second, third]);
    expect(insertCount).toBe(1);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("preserves every permutation of a five-node range", () => {
    const container = document.createElement("div");
    const nodes = Array.from({ length: 5 }, () => document.createElement("span"));
    const value = $state<Node[]>(nodes.slice());
    const permutations: Node[][] = [];

    const generate = (remaining: Node[], prefix: Node[]): void => {
      if (remaining.length === 0) {
        permutations.push(prefix);
        return;
      }

      for (let index = 0; index < remaining.length; index++) {
        generate(
          [...remaining.slice(0, index), ...remaining.slice(index + 1)],
          [...prefix, remaining[index]!],
        );
      }
    };
    generate(nodes, []);

    let element!: HTMLDivElement;
    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    expect(permutations).toHaveLength(120);
    for (const permutation of permutations) {
      value.value = permutation;
      expect([...element.childNodes]).toEqual(permutation);
    }

    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(element.childNodes).toHaveLength(0);
  });

  it("restores reused nodes that user code moved within the host element", () => {
    const container = document.createElement("div");
    const first = document.createElement("span");
    const second = document.createElement("span");
    const third = document.createElement("span");
    const value = $state<Node[]>([first, second, third]);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    element.insertBefore(third, first);
    expect([...element.childNodes]).toEqual([third, first, second]);

    value.value = [first, second, third];
    expect([...element.childNodes]).toEqual([first, second, third]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("switches between text and node content without leaving stale nodes", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>("before");
    let element!: HTMLDivElement;
    const child = document.createElement("span");
    child.textContent = "inside";

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    const firstText = element.firstChild;

    value.value = child;
    expect(element.firstChild).toBe(child);
    expect(firstText?.parentNode).toBeNull();

    value.value = "after";
    expect(element.childNodes).toHaveLength(1);
    expect(element.firstChild).toBeInstanceOf(Text);
    expect(element.textContent).toBe("after");
    expect(child.parentNode).toBeNull();

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("inserts multiple dynamic children before the supplied anchor", () => {
    const container = document.createElement("div");
    const label = $state("first");
    let element!: HTMLDivElement;
    let anchor!: Comment;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("slot");
      element.append(anchor);
      $insert(element, () => label.value, anchor);
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(2);
    expect(element.firstChild?.textContent).toBe("first");
    expect(element.lastChild).toBe(anchor);

    label.value = "second";
    expect(element.firstChild?.textContent).toBe("second");
    expect(element.lastChild).toBe(anchor);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("uses the slot anchor instead of registering each produced node", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let anchor!: Comment;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("slot");
      element.append(anchor);
      $insert(element, () => "anchored text", anchor);
      return element;
    }, container);

    const text = element.firstChild;
    expect(text).toBeInstanceOf(Text);
    expect(hasRegisteredNodeCleanup(anchor)).toBe(true);
    expect(hasRegisteredOwnerNode(anchor)).toBe(false);
    expect(hasRegisteredOwnerNode(text!)).toBe(false);

    unmount();
  });

  it("moves terminal slot cleanup from its anchor to the host", () => {
    const container = document.createElement("div");
    const value = $state("before");
    let element!: HTMLDivElement;
    let anchor!: Comment;
    let following!: HTMLSpanElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("$v~slot");
      following = document.createElement("span");
      following.textContent = "static";
      element.append(anchor, following);
      $insert(element, () => value.value, "slot", false);
      return element;
    }, container);

    expect(element.textContent).toBe("beforestatic");
    expect(hasRegisteredNodeCleanup(anchor)).toBe(true);
    expect(hasRegisteredNodeCleanup(element)).toBe(false);

    element.removeChild(following);
    value.value = "after";

    expect(element.textContent).toBe("after");
    expect(anchor.parentNode).toBeNull();
    expect(hasRegisteredNodeCleanup(anchor)).toBe(false);
    expect(hasRegisteredNodeCleanup(element)).toBe(true);

    value.value = "updated";
    expect(element.textContent).toBe("updated");

    unmount();
    expect(hasRegisteredNodeCleanup(element)).toBe(false);
    expect(container.childNodes).toHaveLength(0);
  });

  it("disposes anchored slot owners without per-node output registrations", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let anchor!: Comment;
    let childNode!: HTMLSpanElement;
    let destroyCount = 0;

    const Child = $cmpnt(() => {
      onDestroy(() => destroyCount++);
      childNode = document.createElement("span");
      return childNode;
    });

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("slot");
      element.append(anchor);
      $insert(element, () => Child(), anchor);
      return element;
    }, container);

    expect(hasRegisteredNodeCleanup(anchor)).toBe(true);
    expect(hasRegisteredOwnerNode(anchor)).toBe(false);
    expect(hasRegisteredOwnerNode(childNode)).toBe(false);

    disposeNodeOwners(element);
    expect(destroyCount).toBe(1);

    unmount();
  });

  it("keeps multiple unanchored slot cleanups on the same host", () => {
    const container = document.createElement("div");
    const first = $state("one");
    const second = $state("two");
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => first.value);
      $insert(element, () => second.value);
      return element;
    }, container);

    expect(element.textContent).toBe("onetwo");
    expect(hasRegisteredNodeCleanup(element)).toBe(true);

    setDOMAttributeValue(element, "html", "<b>replacement</b>");
    expect(element.innerHTML).toBe("<b>replacement</b>");
    expect(hasRegisteredNodeCleanup(element)).toBe(false);

    first.value = "changed one";
    second.value = "changed two";
    expect(element.innerHTML).toBe("<b>replacement</b>");

    unmount();
  });

  it("stops only the anchored slot effect when its anchor is removed", () => {
    const container = document.createElement("div");
    const firstValue = $state("first");
    const secondValue = $state("second");
    let element!: HTMLDivElement;
    let firstAnchor!: Comment;
    let secondAnchor!: Comment;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      firstAnchor = document.createComment("first");
      secondAnchor = document.createComment("second");
      element.append(firstAnchor, secondAnchor);
      $insert(element, () => firstValue.value, firstAnchor);
      $insert(element, () => secondValue.value, secondAnchor);
      return element;
    }, container);

    expect(element.textContent).toBe("firstsecond");
    expect(hasRegisteredNodeCleanup(firstAnchor)).toBe(true);
    expect(hasRegisteredNodeCleanup(secondAnchor)).toBe(true);

    removeManagedNode(firstAnchor);
    expect(element.textContent).toBe("second");
    expect(hasRegisteredNodeCleanup(firstAnchor)).toBe(false);

    firstValue.value = "first updated";
    secondValue.value = "second updated";
    expect(element.textContent).toBe("second updated");

    unmount();
  });

  it("stops anchored slot effects when raw HTML replaces their host content", () => {
    const container = document.createElement("div");
    const value = $state("before");
    let element!: HTMLDivElement;
    let anchor!: Comment;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("slot");
      element.append(anchor);
      $insert(element, () => value.value, anchor);
      return element;
    }, container);

    setDOMAttributeValue(element, "html", "<strong>raw</strong>");
    expect(element.innerHTML).toBe("<strong>raw</strong>");
    expect(hasRegisteredNodeCleanup(anchor)).toBe(false);

    value.value = "after";
    expect(element.innerHTML).toBe("<strong>raw</strong>");

    unmount();
  });

  it("keeps a title as one reusable text node and removes it when empty", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>(["Vynn", " title"]);
    let title!: HTMLTitleElement;

    const unmount = renderToDOM(() => {
      const root = document.createElement("head");
      title = document.createElement("title");
      $insert(title, () => value.value);
      root.append(title);
      return root;
    }, container);

    expect(title.childNodes).toHaveLength(1);
    expect(title.textContent).toBe("Vynn title");

    const initialText = title.firstChild;
    value.value = ["Updated", " title"];

    expect(title.childNodes).toHaveLength(1);
    expect(title.firstChild).toBe(initialText);
    expect(title.textContent).toBe("Updated title");

    value.value = [];
    expect(title.childNodes).toHaveLength(0);

    value.value = "Back";
    expect(title.textContent).toBe("Back");
    expect(title.firstChild).not.toBe(initialText);

    unmount();
  });

  it("reconciles dynamic node lists when they grow and shrink", () => {
    const container = document.createElement("div");
    const first = document.createElement("i");
    const second = document.createElement("b");
    const third = document.createElement("strong");
    const fourth = document.createElement("em");
    const value = $state<JSX.Element>([first, second]);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    expect([...element.childNodes]).toEqual([first, second]);

    const nextFirst = document.createElement("b");
    value.value = [nextFirst, third, fourth];
    expect([...element.childNodes]).toEqual([nextFirst, third, fourth]);

    const last = document.createElement("em");
    value.value = [last];
    expect([...element.childNodes]).toEqual([last]);

    value.value = [];
    expect(element.childNodes).toHaveLength(0);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("treats nullish and false children as empty text content", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>(null);
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value);
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(1);
    expect(element.textContent).toBe("");

    value.value = false;
    expect(element.childNodes).toHaveLength(1);
    expect(element.textContent).toBe("");

    value.value = 0;
    expect(element.textContent).toBe("0");

    value.value = undefined;
    expect(element.textContent).toBe("");

    unmount();
  });

  it("rejects children when raw HTML is already assigned", () => {
    const element = document.createElement("div");
    setDOMAttributeValue(element, "html", "<strong>raw</strong>");

    expect(() => $insert(element, "child")).toThrow(
      "[vynn]: An element cannot have both the `html` prop and children.",
    );
  });

  it("returns an idempotent cleanup that removes its rendered nodes", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let cleanup!: () => void;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      cleanup = $insert(element, document.createElement("span")) as () => void;
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(1);

    cleanup();
    cleanup();

    expect(element.childNodes).toHaveLength(0);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

});
