/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "../src/life-cycle/owner";
import { $state } from "../src/reactivity/state";
import { $spread } from "../src/render/spread";
import { createSSRNode } from "../src/server/nodes";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("DOM spreads", () => {
  it("applies initial attributes and event handlers", () => {
    const button = document.createElement("button");
    let calls = 0;

    const stop = $spread(button, {
      id: "save",
      title: "Save",
      "aria-label": "Save changes",
      onClick: () => { calls++; },
      key: "save-key",
      children: "ignored"
    });

    expect(button.id).toBe("save");
    expect(button.title).toBe("Save");
    expect(button.getAttribute("aria-label")).toBe("Save changes");
    expect(button.hasAttribute("key")).toBe(false);
    expect(button.hasAttribute("children")).toBe(false);

    button.click();
    expect(calls).toBe(1);
    stop();
  });

  it("updates attributes and swaps reactive event listeners", () => {
    const button = document.createElement("button");
    let firstCalls = 0;
    let secondCalls = 0;
    const props = $state({
      id: "first",
      title: "initial",
      onClick: () => { firstCalls++; }
    });

    const dispose = createRoot(disposeRoot => {
      $spread(button, () => props);
      return disposeRoot;
    });

    button.click();
    expect(firstCalls).toBe(1);
    expect(button.id).toBe("first");

    props.id = "second";
    props.title = "updated";
    props.onClick = () => { secondCalls++; };

    expect(button.id).toBe("second");
    expect(button.title).toBe("updated");

    button.click();
    expect(firstCalls).toBe(1);
    expect(secondCalls).toBe(1);

    delete (props as Partial<typeof props>).id;
    props.onClick = undefined as unknown as typeof props.onClick;

    expect(button.hasAttribute("id")).toBe(false);
    button.click();
    expect(secondCalls).toBe(1);

    dispose();
    expect(button.hasAttribute("title")).toBe(false);
  });

  it("disposes listeners and removes the last spread of attributes", () => {
    const element = document.createElement("button");
    let calls = 0;
    const dispose = createRoot(disposeRoot => {
      $spread(element, { title: "owned", onClick: () => { calls++; } });
      return disposeRoot;
    });

    dispose();
    element.click();

    expect(calls).toBe(0);
    expect(element.hasAttribute("title")).toBe(false);
  });

  it("evaluates server accessors and skips events and refs", () => {
    vi.stubEnv("SSR", true);
    const element = createSSRNode("button");
    let calls = 0;

    $spread(element as unknown as Element, () => ({
      title: () => {
        calls++;
        return "server";
      },
      id: "save",
      onClick: () => { throw new Error("must be skipped"); },
      ref: () => { throw new Error("must be skipped"); },
      key: "key",
      children: "child"
    }));

    expect(calls).toBe(1);
    expect(element.attributes.title).toBe("server");
    expect(element.attributes.id).toBe("save");
    expect(element.attributes.onClick).toBeUndefined();
    expect(element.attributes.ref).toBeUndefined();
    expect(element.attributes.key).toBeUndefined();
    expect(element.attributes.children).toBeUndefined();
  });
});
