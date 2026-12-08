/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "../src/life-cycle/owner";
import { $on } from "../src/render/on";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("DOM event listeners", () => {
  it("invokes function handlers with the element as this and disposes idempotently", () => {
    const button = document.createElement("button");
    let calls = 0;
    let received: Event | undefined;

    const stop = $on(button, "click", (event: Event) => {
      calls++;
      received = event;
    });

    const event = new MouseEvent("click");
    button.dispatchEvent(event);
    expect(calls).toBe(1);
    expect(received).toBe(event);

    stop();
    stop();
    button.dispatchEvent(new MouseEvent("click"));
    expect(calls).toBe(1);
  });

  it("supports capture listeners", () => {
    const parent = document.createElement("div");
    const child = document.createElement("button");
    parent.appendChild(child);

    const order: string[] = [];
    $on(parent, "click", () => order.push("capture"), true);
    child.addEventListener("click", () => order.push("target"));

    child.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(order).toEqual(["capture", "target"]);
  });

  it("removes owner-scoped listeners when the owner is disposed", () => {
    const button = document.createElement("button");
    let calls = 0;

    const dispose = createRoot(disposeRoot => {
      $on(button, "click", () => { calls++; });
      return disposeRoot;
    });

    button.click();
    expect(calls).toBe(1);

    dispose();
    button.click();
    expect(calls).toBe(1);
  });

  it("returns a no-op disposer during SSR", () => {
    vi.stubEnv("SSR", true);
    const element = document.createElement("button");
    let calls = 0;

    const stop = $on(element, "click", () => { calls++; });
    stop();
    element.click();

    expect(calls).toBe(0);
  });
});
