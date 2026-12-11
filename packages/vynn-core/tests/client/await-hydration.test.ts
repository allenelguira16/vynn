// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { Await } from "../../src/components/await";
import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { appendOwnerIdentityID } from "../../src/life-cycle/owner";
import { $state } from "../../src/reactivity/state";
import { $children } from "../../src/render/render-slot";
import { $text } from "../../src/render/$text";
import type { JSX } from "../../src/types/jsx";

async function flushUpdates(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("client Await hydration", () => {
  it("does not let a suspended child probe consume the server fallback text", async () => {
    const container = document.createElement("main");
    container.innerHTML = "<!--f:0-->Loading<!--/f:0-->";

    let resolveValue!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      resolveValue = resolve;
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(() => {
      const value = $state(() => pending);
      const props: { fallback: string; children: JSX.Element } = {
        fallback: "Loading",
        get children() {
          return $children(this, () => [
            $text("Child prefix"),
            (() => value.value) as unknown as JSX.Element,
          ]) as unknown as JSX.Element;
        },
      };

      return Await(props);
    }, container);

    expect(container.textContent).toBe("Loading");
    expect(warn).not.toHaveBeenCalled();

    resolveValue("Loaded");
    await pending;
    await flushUpdates();

    expect(container.textContent).toBe("Child prefixLoaded");

    unmount();
    expect(container.textContent).toBe("");
    warn.mockRestore();
  });
});
