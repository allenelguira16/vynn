// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { hydrate, mount } from "../src/mount.js";
import { template } from "../src/dom/template.js";
import { lazy } from "../src/lazy.js";

type Props = { label: string };
type Module = { default: (props: Props) => DocumentFragment | Text };

function preload(component: unknown): () => Promise<unknown> | undefined {
  return (component as { preload: () => Promise<unknown> | undefined }).preload;
}

describe("VRE2 lazy()", () => {
  it("shares one module load across instances and renders synchronously after preload", async () => {
    let loads = 0;
    const Lazy = lazy<Module>(() => {
      loads++;
      return Promise.resolve({
        default: ({ label }) => document.createTextNode(label)
      });
    });

    await preload(Lazy)();
    expect(loads).toBe(1);

    const container = document.createElement("div");
    const root = mount(() => [
      Lazy({ label: "First" }),
      Lazy({ label: "Second" })
    ], container);

    expect(container.textContent).toBe("FirstSecond");
    expect(loads).toBe(1);
    root.dispose();
  });

  it("renders when a cold module load resolves", async () => {
    let resolveModule!: (module: Module) => void;
    const pending = new Promise<Module>(resolve => { resolveModule = resolve; });
    const Lazy = lazy<Module>(() => pending);
    const container = document.createElement("div");
    const root = mount(() => Lazy({ label: "Loaded" }), container);

    expect(container.textContent).toBe("");
    resolveModule({
      default: ({ label }) => document.createTextNode(label)
    });

    await vi.waitFor(() => expect(container.textContent).toBe("Loaded"));
    root.dispose();
  });

  it("retries after a failed preload", async () => {
    const failure = new Error("chunk request failed");
    let attempts = 0;
    const Lazy = lazy<Module>(() => {
      attempts++;
      return attempts === 1
        ? Promise.reject(failure)
        : Promise.resolve({
            default: ({ label }) => document.createTextNode(label)
          });
    });

    await expect(preload(Lazy)()).rejects.toBe(failure);
    await expect(preload(Lazy)()).resolves.toBeTypeOf("function");
    expect(attempts).toBe(2);
    expect(preload(Lazy)()).toBeUndefined();
  });

  it("hydrates the server range after a cold module resolves", async () => {
    const container = document.createElement("div");
    container.innerHTML =
      '<!--vynn-root--><!--vynn:lazy:r.0--><span>From server</span>' +
      '<!--/vynn:lazy:r.0--><!--/vynn-root-->';

    let resolveModule!: (module: Module) => void;
    const pending = new Promise<Module>(resolve => { resolveModule = resolve; });
    const Lazy = lazy<Module>(() => pending);

    const root = hydrate(() => Lazy({ label: "unused" }), container);
    expect(container.querySelector("span")?.textContent).toBe("From server");

    resolveModule({
      default: () => template("<span>From server</span>").clone()
    });
    await vi.waitFor(() => expect(container.querySelector("span")?.textContent).toBe("From server"));
    expect(container.querySelectorAll("span")).toHaveLength(1);
    root.dispose();
  });
});
