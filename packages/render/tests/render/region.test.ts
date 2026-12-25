// @vitest-environment jsdom

import { createOwner, createStateValue, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { describe, expect, it, vi } from "vitest";

import { $region } from "../../src/render/$region";
import { hasRegisteredOwnerNode } from "../../src/render/$cmpnt.util";

describe("render/$region.ts", () => {
  it("retains one Text node and updates it directly for scalar values", async () => {
    const owner = createOwner(null);
    const value = createStateValue<string | number>(1);
    const rendered = runWithOwner(owner, () => $region(() => value.value));
    const parent = document.createElement("div");

    parent.append(...(rendered as unknown as Node[]));

    const text = parent.childNodes[1] as Text;
    expect(text.data).toBe("1");
    expect(parent.childNodes).toHaveLength(3);

    value.value = 2;
    await vi.waitFor(() => expect(text.data).toBe("2"));
    expect(parent.childNodes[1]).toBe(text);
    expect(parent.childNodes).toHaveLength(3);

    value.value = 3;
    await vi.waitFor(() => expect(text.data).toBe("3"));
    expect(parent.childNodes[1]).toBe(text);
    expect(parent.childNodes).toHaveLength(3);

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });

  it("retains a stable host node when unrelated dependencies trigger rerenders", async () => {
    const owner = createOwner(null);
    const revision = createStateValue(0);
    const element = document.createElement("strong");
    element.textContent = "stable";
    let evaluations = 0;

    const rendered = runWithOwner(owner, () => $region(() => {
      revision.value;
      evaluations++;
      return element;
    }));
    const parent = document.createElement("div");
    parent.append(...(rendered as unknown as Node[]));

    expect(hasRegisteredOwnerNode(element)).toBe(true);
    expect(parent.childNodes[1]).toBe(element);
    expect(evaluations).toBe(1);

    revision.value++;
    await vi.waitFor(() => expect(evaluations).toBeGreaterThan(1));

    expect(parent.childNodes[1]).toBe(element);
    expect(parent.childNodes).toHaveLength(3);

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
    expect(hasRegisteredOwnerNode(element)).toBe(false);
  });

  it("transitions between scalar text and structural nodes without stale content", async () => {
    const owner = createOwner(null);
    const value = createStateValue<string | Node>("before");
    const rendered = runWithOwner(owner, () => $region(() => value.value));
    const parent = document.createElement("div");

    parent.append(...(rendered as unknown as Node[]));
    const originalText = parent.childNodes[1];

    const element = document.createElement("strong");
    element.textContent = "middle";
    value.value = element;

    await vi.waitFor(() => expect(parent.querySelector("strong")).toBe(element));
    expect(originalText.parentNode).toBeNull();
    expect(parent.childNodes).toHaveLength(3);

    value.value = "after";
    await vi.waitFor(() => expect(parent.textContent).toBe("after"));
    expect(parent.querySelector("strong")).toBeNull();
    expect(parent.childNodes).toHaveLength(3);

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });

  it("renders null, undefined, and false as an empty retained Text node", async () => {
    const owner = createOwner(null);
    const value = createStateValue<string | null | undefined | false>("initial");
    let evaluations = 0;
    const rendered = runWithOwner(owner, () => $region(() => {
      evaluations++;
      return value.value;
    }));
    const parent = document.createElement("div");

    parent.append(...(rendered as unknown as Node[]));

    const text = parent.childNodes[1] as Text;
    expect(evaluations).toBe(1);
    expect(text).toBeInstanceOf(Text);
    expect(text.data).toBe("initial");

    value.value = null;
    await vi.waitFor(() => {
      expect(evaluations).toBeGreaterThan(1);
      expect(text.data).toBe("");
    });
    expect(parent.childNodes[1]).toBe(text);

    const afterNull = evaluations;
    value.value = undefined;
    await vi.waitFor(() => expect(evaluations).toBeGreaterThan(afterNull));
    expect(text.data).toBe("");
    expect(parent.childNodes[1]).toBe(text);

    const afterUndefined = evaluations;
    value.value = false;
    await vi.waitFor(() => expect(evaluations).toBeGreaterThan(afterUndefined));
    expect(text.data).toBe("");
    expect(parent.childNodes[1]).toBe(text);
    expect(parent.childNodes).toHaveLength(3);

    disposeOwner(owner);
    expect(parent.childNodes).toHaveLength(0);
  });
});
