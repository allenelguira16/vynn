// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { $append, $insert, $insertBatch } from "../../src/render/$insert";
import { $template, $finishTemplate } from "../../src/render/$template";
import { setDOMAttributeValue } from "../../src/render/$attr";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import {
  disposeNodeOwners,
  hasRegisteredNodeCleanup,
  hasRegisteredOwnerNode,
  removeManagedNode,
} from "../../src/render/$cmpnt.util";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $state } from "../../src/reactivity/state";
import { getOwner } from "../../src/life-cycle/owner";
import type { JSX } from "../../src/types/jsx";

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

  it("uses the scalar fast path and falls back when the value becomes a Node", () => {
    const container = document.createElement("div");
    const value = $state<JSX.Element>("first");
    let element!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      $insert(element, () => value.value, undefined, false);
      return element;
    }, container);

    const originalText = element.firstChild;
    expect(originalText).toBeInstanceOf(Text);
    expect(element.textContent).toBe("first");

    const child = document.createElement("span");
    child.textContent = "node";
    value.value = child;

    expect(element.firstElementChild).toBe(child);
    expect(element.textContent).toBe("node");

    value.value = "second";
    expect(element.textContent).toBe("second");
    expect(element.firstChild).not.toBe(originalText);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("appends an intrinsic child directly without moving an already-hydrated node", () => {
    const parent = document.createElement("div");
    const first = document.createElement("span");
    const second = document.createElement("strong");
    first.textContent = "first";
    second.textContent = "second";

    parent.append(first, second);
    $append(parent, first);

    expect(Array.from(parent.childNodes)).toEqual([first, second]);
    expect(parent.textContent).toBe("firstsecond");

    const third = document.createElement("em");
    third.textContent = "third";
    $append(parent, third);
    expect(Array.from(parent.childNodes)).toEqual([first, second, third]);
  });

  it("batches scalar slots while preserving independent updates and fallback nodes", () => {
    const container = document.createElement("div");
    const first = $state<JSX.Element>("first");
    const second = $state<JSX.Element>("second");
    let element!: HTMLDivElement;
    let anchors!: Node[];
    let graphChildrenAdded = 0;

    const unmount = renderToDOM(() => {
      const owner = getOwner()!;
      const before = owner.children?.length ?? 0;
      element = $template("<div><!--$v0--><!--$v1--></div>")() as HTMLDivElement;
      anchors = $insertBatch([
        [element, "0", () => first.value],
        [element, "1", () => second.value],
      ]);
      graphChildrenAdded = (owner.children?.length ?? 0) - before;
      $finishTemplate(element);
      return element;
    }, container);

    expect(graphChildrenAdded).toBe(1);
    expect(element.textContent).toBe("firstsecond");
    expect(element.childNodes[1]).toBe(anchors[0]);
    expect(element.childNodes[3]).toBe(anchors[1]);

    first.value = "updated";
    second.value = "two";
    expect(element.textContent).toBe("updatedtwo");

    const node = document.createElement("span");
    node.textContent = "node";
    first.value = node;
    expect(element.firstElementChild).toBe(node);
    expect(element.textContent).toBe("nodetwo");

    first.value = "after-node";
    expect(element.textContent).toBe("after-nodetwo");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("uses one Owner cleanup for compiler-managed scalar batches", () => {
    const container = document.createElement("div");
    const first = $state<JSX.Element>("first");
    const second = $state<JSX.Element>("second");
    let element!: HTMLDivElement;
    let cleanupCount = 0;
    let graphChildrenAdded = 0;
    let batchResult: Node[] | void = [];

    const unmount = renderToDOM(() => {
      const owner = getOwner()!;
      const beforeChildren = owner.children?.length ?? 0;
      const beforeCleanups = owner.cleanups?.length ?? 0;
      element = $template("<div><!--$v0--><!--$v1--></div>")() as HTMLDivElement;
      batchResult = $insertBatch([
        element, "0", () => first.value, false,
        element, "1", () => second.value, false,
      ], true);
      graphChildrenAdded = (owner.children?.length ?? 0) - beforeChildren;
      cleanupCount = (owner.cleanups?.length ?? 0) - beforeCleanups;
      $finishTemplate(element);
      return element;
    }, container);

    expect(graphChildrenAdded).toBe(1);
    expect(cleanupCount).toBe(1);
    expect(batchResult).toBeUndefined();
    expect(element.textContent).toBe("firstsecond");
    expect(element.childNodes).toHaveLength(2);
    expect(element.childNodes[0]).toBeInstanceOf(Text);
    expect(element.childNodes[1]).toBeInstanceOf(Text);
    const firstText = element.childNodes[0] as Text;
    const secondText = element.childNodes[1] as Text;

    first.value = "updated";
    second.value = "two";
    expect(element.textContent).toBe("updatedtwo");
    expect(element.childNodes[0]).toBe(firstText);
    expect(element.childNodes[1]).toBe(secondText);
    expect(firstText.data).toBe("updated");
    expect(secondText.data).toBe("two");

    const node = document.createElement("span");
    node.textContent = "node";
    first.value = node;
    expect(element.firstElementChild).toBe(node);
    expect(element.textContent).toBe("nodetwo");

    first.value = "after-node";
    expect(element.textContent).toBe("after-nodetwo");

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
      $insert(element, () => value.value, undefined);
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

  it("runs compiler-marked scalar slots in the parent Owner without a detached branch", () => {
    const container = document.createElement("div");
    const value = $state("first");
    let element!: HTMLDivElement;
    let parentOwner!: NonNullable<ReturnType<typeof getOwner>>;
    let childOwner!: NonNullable<ReturnType<typeof getOwner>>;

    const unmount = renderToDOM(() => {
      parentOwner = getOwner()!;
      element = document.createElement("div");
      $insert(
        element,
        () => {
          childOwner = getOwner()!;
          return value.value;
        },
        undefined,
        false,
      );
      return element;
    }, container);

    expect(childOwner).toBe(parentOwner);
    expect(element.textContent).toBe("first");

    value.value = "second";
    expect(element.textContent).toBe("second");

    unmount();
    expect(container.childNodes).toHaveLength(0);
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
      element.append(document.createTextNode("Hi "), anchor);
      $insert(element, () => label.value, anchor, false);
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(3);
    expect(element.firstChild?.textContent).toBe("Hi ");
    expect(element.childNodes[1]?.textContent).toBe("first");
    expect(element.lastChild).toBe(anchor);

    label.value = "second";
    expect(element.textContent).toBe("Hi second");
    expect(element.childNodes[1]?.textContent).toBe("second");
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


  it("inserts static primitive children without render effects or cleanup registrations", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let ownerChildrenBefore = 0;
    let ownerChildrenAfter = 0;

    const unmount = renderToDOM(() => {
      const owner = getOwner()!;
      ownerChildrenBefore = owner.children?.length ?? 0;
      element = document.createElement("div");
      $insert(element, "static text", undefined, false);
      $insert(element, 42, undefined, false);
      $insert(element, false, undefined, false);
      ownerChildrenAfter = owner.children?.length ?? 0;
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(3);
    expect([...element.childNodes].every(node => node instanceof Text)).toBe(true);
    expect(element.textContent).toBe("static text42");
    expect(ownerChildrenAfter).toBe(ownerChildrenBefore);
    expect(hasRegisteredNodeCleanup(element)).toBe(false);
    expect(hasRegisteredOwnerNode(element.firstChild!)).toBe(false);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("inserts static text before an existing slot anchor", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let anchor!: Comment;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      anchor = document.createComment("slot");
      element.append(anchor);
      $insert(element, "static before", anchor);
      return element;
    }, container);

    expect(element.childNodes).toHaveLength(2);
    expect(element.firstChild).toBeInstanceOf(Text);
    expect(element.firstChild?.textContent).toBe("static before");
    expect(element.lastChild).toBe(anchor);
    expect(hasRegisteredNodeCleanup(anchor)).toBe(true);

    unmount();
  });


  it("keeps explicit $insert cleanup semantics unless the compiler opts into static insertion", () => {
    const container = document.createElement("div");
    let element!: HTMLDivElement;
    let cleanup!: () => void;

    const unmount = renderToDOM(() => {
      element = document.createElement("div");
      cleanup = $insert(element, "manual static text") as () => void;
      return element;
    }, container);

    expect(element.textContent).toBe("manual static text");
    expect(hasRegisteredNodeCleanup(element)).toBe(true);

    cleanup();
    expect(element.childNodes).toHaveLength(0);
    expect(hasRegisteredNodeCleanup(element)).toBe(false);

    unmount();
  });

});
