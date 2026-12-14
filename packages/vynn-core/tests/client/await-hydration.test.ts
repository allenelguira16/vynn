// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { Await } from "../../src/components/await";
import { createContext } from "../../src/components/provider-context";
import { hydrateToDOM } from "../../src/client/hydrate-to-dom";
import { $cmpnt } from "../../src/render/$cmpnt";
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
  it("reuses successful probe nodes instead of claiming the same SSR text twice", async () => {
    const container = document.createElement("main");
    // Components are transparent in the unified Owner graph, so Await's
    // private scope consumes the first identity slot under the root.
    const scopeID = appendOwnerIdentityID("0", 0);
    container.innerHTML =
      `<!--vynn:scope:start:${scopeID}-->Ready<!--vynn:scope:end:${scopeID}-->`;

    const value = $state("Ready");
    const props: { children: JSX.Element } = {
      get children() {
        return $children(
          this,
          () => [(() => value.value) as unknown as JSX.Element],
        ) as unknown as JSX.Element;
      },
    };

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unmount = hydrateToDOM(() => Await(props), container);

    expect(container.textContent).toBe("Ready");
    expect(warn).not.toHaveBeenCalled();

    value.value = "Updated";
    await flushUpdates();

    expect(container.textContent).toBe("Updated");
    expect(warn).not.toHaveBeenCalled();

    unmount();
    expect(container.textContent).toBe("");
    warn.mockRestore();
  });

  it("hydrates Provider descendants inside the Await hydration scope", () => {
    const container = document.createElement("main");
    // Components are transparent in the unified Owner graph, so Await's
    // private scope consumes the first identity slot under the root.
    const scopeID = appendOwnerIdentityID("0", 0);
    container.innerHTML =
      `<!--vynn:scope:start:${scopeID}-->Provided<!--vynn:scope:end:${scopeID}-->`;

    const [Provider, useContext] = createContext<string>();
    const Consumer = $cmpnt(() => $text(useContext()));
    const props: { children: JSX.Element } = {
      children: (() => Provider({
        value: "Provided",
        get children() {
          return Consumer();
        },
      })) as unknown as JSX.Element,
    };

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unmount = hydrateToDOM(() => Await(props), container);

    expect(container.textContent).toBe("Provided");
    expect(warn).not.toHaveBeenCalled();

    unmount();
    expect(container.textContent).toBe("");
    warn.mockRestore();
  });

});
