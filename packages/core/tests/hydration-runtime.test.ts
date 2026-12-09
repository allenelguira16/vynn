/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import {
  claimHydrationElement,
  claimHydrationText,
  clearHydrationSlot,
  disableHydrationClaims,
  getHydrationSlotNodes,
  isHydrationClaimActive,
  isHydrationElementCompatible,
  isHydrating,
  registerHydrationSlot,
  skipHydrationToMarker,
  synchronizeHydrationText,
  withHydration,
  withHydrationNodes
} from "../src/client/hydration-runtime";

describe("hydration runtime queues", () => {
  it("collects elements and text, consumes empty markers, and skips ordinary comments", () => {
    const root = document.createElement("main");
    root.innerHTML = '<section><span>before</span><!--$0--><!--ordinary--><div data-vynn-raw-html=""><b>raw child</b></div><p>after</p></section>';
    const section = root.firstElementChild!;
    const raw = section.querySelector("div")!;
    const emptyMarker = section.childNodes[1] as Comment;
    const ordinaryComment = section.childNodes[2] as Comment;

    withHydration(root, () => {
      expect(isHydrating()).toBe(true);
      expect(isHydrationClaimActive()).toBe(true);
      expect(claimHydrationElement()).toBe(section);
      expect(claimHydrationElement()).toBe(section.firstElementChild);
      expect(claimHydrationElement()).toBe(raw);
      expect(claimHydrationElement()).toBe(section.querySelector("p"));
      expect(claimHydrationElement()).toBeUndefined();

      expect(claimHydrationText()?.data).toBe("before");
      expect(claimHydrationText()?.data).toBe("");
      expect(claimHydrationText()?.data).toBe("after");
      expect(claimHydrationText()).toBeUndefined();
    });

    expect(isHydrating()).toBe(false);
    expect(isHydrationClaimActive()).toBe(false);
    expect(section.querySelector("[data-vynn-raw-html]")).toBeNull();
    expect(section.querySelector("div")?.textContent).toBe("raw child");
    expect(emptyMarker.parentNode).toBeNull();
    expect(ordinaryComment.parentNode).toBe(section);
  });

  it("skips the hydration cursor to a slot marker and tracks its nodes", () => {
    const root = document.createElement("main");
    root.innerHTML = "<section><span>before</span><!--$v0--><p>after</p></section>";
    const section = root.firstElementChild!;
    const marker = section.childNodes[1] as Comment;
    const after = section.querySelector("p")!;

    withHydration(root, () => {
      expect(claimHydrationElement()).toBe(section);
      expect(claimHydrationElement()).toBe(section.firstElementChild);
      expect(claimHydrationText()?.data).toBe("before");

      expect(skipHydrationToMarker(marker)).toBe(true);
      expect(claimHydrationElement()).toBe(after);
      expect(claimHydrationText()?.data).toBe("after");

      const slotNodes = [after];
      registerHydrationSlot(marker, slotNodes);
      expect(getHydrationSlotNodes(marker)).toBe(slotNodes);
      clearHydrationSlot(marker);
      expect(getHydrationSlotNodes(marker)).toBeUndefined();
    });
  });

  it("skips metadata under head and treats raw-HTML descendants as opaque", () => {
    const root = document.createElement("main");
    const head = document.createElement("head");
    head.innerHTML = "<title>Title</title><meta name='description'><link rel='icon' href='/favicon.ico'><div>body</div>";
    root.appendChild(head);

    withHydration(root, () => {
      expect(claimHydrationElement()).toBe(head);
      expect(claimHydrationElement()).toBe(head.querySelector("div"));
      expect(claimHydrationElement()).toBeUndefined();
    });
  });

  it("disables claims and handles operations outside a hydration scope", () => {
    const root = document.createElement("main");
    root.innerHTML = "<p>text</p>";
    const marker = document.createComment("$v0");

    expect(claimHydrationElement()).toBeUndefined();
    expect(claimHydrationText()).toBeUndefined();
    expect(skipHydrationToMarker(marker)).toBe(false);
    expect(getHydrationSlotNodes(marker)).toBeUndefined();

    registerHydrationSlot(marker, []);
    clearHydrationSlot(marker);

    withHydration(root, () => {
      disableHydrationClaims();
      expect(isHydrating()).toBe(false);
      expect(isHydrationClaimActive()).toBe(false);
      expect(claimHydrationElement()).toBeUndefined();
      expect(claimHydrationText()).toBeUndefined();
      expect(skipHydrationToMarker(marker)).toBe(false);
      expect(getHydrationSlotNodes(marker)).toBeUndefined();
    });
  });

  it("restores the outer queue after a nested hydration scope throws", () => {
    const outer = document.createElement("main");
    outer.innerHTML = "<p>outer</p>";
    const inner = document.createElement("aside");
    inner.innerHTML = "<strong>inner</strong>";

    withHydration(outer, () => {
      const outerElement = claimHydrationElement();
      expect(outerElement?.localName).toBe("p");

      expect(() => withHydrationNodes(Array.from(inner.childNodes), () => {
        expect(claimHydrationElement()?.localName).toBe("strong");
        throw new Error("nested hydration failed");
      })).toThrow("nested hydration failed");

      expect(isHydrating()).toBe(true);
      expect(claimHydrationElement()).toBeUndefined();
      expect(claimHydrationText()?.data).toBe("outer");
    });
  });

  it("checks element compatibility and synchronizes claimed text", () => {
    const section = document.createElement("section");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const text = document.createTextNode("server");

    expect(isHydrationElementCompatible(section, "section", "http://www.w3.org/1999/xhtml")).toBe(true);
    expect(isHydrationElementCompatible(section, "div", "http://www.w3.org/1999/xhtml")).toBe(false);
    expect(isHydrationElementCompatible(undefined, "section", "http://www.w3.org/1999/xhtml")).toBe(false);
    expect(isHydrationElementCompatible(svg, "svg", "http://www.w3.org/1999/xhtml")).toBe(false);

    expect(synchronizeHydrationText(undefined, "client")).toBe(false);
    expect(synchronizeHydrationText(text, "client")).toBe(true);
    expect(text.data).toBe("client");
  });
});
