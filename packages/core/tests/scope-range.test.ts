/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { getOwner, type Owner } from "../src/life-cycle/owner";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { $cmpnt } from "../src/render/component";
import { $insert } from "../src/render/insert";
import { $scope } from "../src/render/scope";
import {
  getRenderedRangeEnd,
  moveRenderedRangeBefore,
  registerRenderedRange,
  unregisterRenderedRange
} from "../src/render/range";
import { renderToServer } from "../src/server/render-to-server";

afterEach(() => vi.unstubAllEnvs());

describe("scope and managed range behavior", () => {
  it("returns the rendered value when no owner scope exists", () => {
    vi.stubEnv("SSR", false);
    const node = document.createElement("span");
    expect(getOwner()).toBeNull();
    expect($scope(() => node)).toBe(node);
  });

  it("binds deferred accessors to the scope owner and disposes the full range", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    let scopeOwner: Owner | null = null;
    let accessorOwner: Owner | null = null;
    const destroyed: string[] = [];

    const App = $cmpnt(() => {
      const section = document.createElement("section");
      $insert(section, () => $scope(() => {
        scopeOwner = getOwner();
        const startContent = document.createElement("strong");
        startContent.textContent = "inside";
        onDestroy(() => destroyed.push("scope"));
        return [
          startContent,
          () => {
            accessorOwner = getOwner();
            onDestroy(() => destroyed.push("accessor"));
            return document.createTextNode(" deferred");
          }
        ] as unknown as import("../src/types/jsx").JSX.Element;
      }));
      return section;
    });

    const dispose = renderToDOM(App, target);
    expect(target.textContent).toBe("inside deferred");
    expect(accessorOwner).toBe(scopeOwner);
    dispose();
    expect(destroyed).toEqual(["accessor", "scope"]);
    expect(target.childNodes).toHaveLength(0);
  });

  it("disposes a scope when its initial render throws", () => {
    vi.stubEnv("SSR", false);
    const target = document.createElement("main");
    let cleaned = false;
    const App = $cmpnt(() => $scope(() => {
      onDestroy(() => { cleaned = true; });
      throw new Error("scope render failed");
    }));

    expect(() => renderToDOM(App, target)).toThrow("scope render failed");
    expect(cleaned).toBe(true);
    expect(target.childNodes).toHaveLength(0);
  });

  it("returns its content directly during SSR", async () => {
    vi.stubEnv("SSR", true);
    await expect(renderToServer(() => $scope(() => "server scope")))
      .resolves.toMatchObject({ body: "server scope" });
  });

  it("registers, reads, and unregisters managed range endpoints", () => {
    const start = document.createTextNode("");
    const end = document.createTextNode("");
    expect(getRenderedRangeEnd(start)).toBeUndefined();

    registerRenderedRange(start, end);
    expect(getRenderedRangeEnd(start)).toBe(end);

    unregisterRenderedRange(start);
    expect(getRenderedRangeEnd(start)).toBeUndefined();
  });

  it("moves a live range and avoids work when it is already before the anchor", () => {
    const source = document.createElement("main");
    const target = document.createElement("aside");
    const start = document.createTextNode("start");
    const middle = document.createElement("b");
    const end = document.createTextNode("end");
    const anchor = document.createElement("i");
    source.append(start, middle, end);
    target.append(anchor);

    moveRenderedRangeBefore(target, start, end, anchor, [start, middle, end]);
    expect(Array.from(target.childNodes)).toEqual([start, middle, end, anchor]);
    expect(source.childNodes).toHaveLength(0);

    moveRenderedRangeBefore(target, start, end, anchor, [start, middle, end]);
    expect(Array.from(target.childNodes)).toEqual([start, middle, end, anchor]);
  });

  it("moves a same-parent range to the end and uses fallback nodes when endpoints split", () => {
    const parent = document.createElement("main");
    const before = document.createElement("i");
    const start = document.createTextNode("start");
    const middle = document.createElement("b");
    const end = document.createTextNode("end");
    parent.append(before, start, middle, end);

    moveRenderedRangeBefore(parent, start, end, null, [start, middle, end]);
    expect(Array.from(parent.childNodes)).toEqual([before, start, middle, end]);

    const fallbackParent = document.createElement("section");
    const fallbackStart = document.createTextNode("start");
    const fallbackMiddle = document.createElement("b");
    const fallbackEnd = document.createTextNode("end");
    const splitParent = document.createElement("aside");
    splitParent.append(fallbackStart, fallbackMiddle);
    fallbackEnd.remove();

    moveRenderedRangeBefore(
      fallbackParent,
      fallbackStart,
      fallbackEnd,
      null,
      [fallbackStart, fallbackMiddle, fallbackEnd]
    );
    expect(Array.from(fallbackParent.childNodes)).toEqual([
      fallbackStart,
      fallbackMiddle,
      fallbackEnd
    ]);
  });

  it("reconstructs a reversed live range from its fallback snapshot", () => {
    const source = document.createElement("main");
    const target = document.createElement("aside");
    const end = document.createTextNode("end");
    const middle = document.createElement("b");
    const start = document.createTextNode("start");
    source.append(end, middle, start);

    moveRenderedRangeBefore(target, start, end, null, [start, middle, end]);

    expect(Array.from(target.childNodes)).toEqual([start, middle, end]);
    expect(source.childNodes).toHaveLength(0);
  });

  it("throws when neither range parent nor start node has an owner document", () => {
    const parent = { ownerDocument: null } as unknown as Node;
    const start = { ownerDocument: null, parentNode: null } as unknown as Node;
    const end = {} as Node;

    expect(() => moveRenderedRangeBefore(parent, start, end, null, []))
      .toThrow(/owner document/);
  });

  it("uses the fallback node snapshot when the start and end are in different parents", () => {
    const parent = document.createElement("main");
    const other = document.createElement("aside");
    const start = document.createTextNode("start");
    const middle = document.createTextNode("middle");
    const end = document.createTextNode("end");
    parent.appendChild(start);
    other.append(end);

    moveRenderedRangeBefore(parent, start, end, null, [start, middle, end]);
    expect(Array.from(parent.childNodes)).toEqual([start, middle, end]);
    expect(other.childNodes).toHaveLength(0);
  });
});
