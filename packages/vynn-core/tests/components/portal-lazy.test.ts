// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { lazy } from "../../src/components/lazy";
import { Portal } from "../../src/components/portal";
import { renderToDOM } from "../../src/client/render-to-dom";
import type { JSX } from "../../src/types/jsx";

type LazyProps = {
  label: string;
};

type LazyModule = {
  default: (props: LazyProps) => JSX.Element;
};

async function flushUpdates(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("components/portal and lazy", () => {
  it("renders portal content in its mount node and cleans it up", () => {
    const appRoot = document.createElement("div");
    const mount = document.createElement("aside");
    mount.appendChild(document.createTextNode("Outside"));

    const unmount = renderToDOM(
      () => Portal({
        mount,
        children: document.createTextNode("Portal content"),
      }),
      appRoot,
    );

    expect(appRoot.textContent).toBe("");
    expect(mount.textContent).toBe("OutsidePortal content");

    unmount();

    expect(mount.textContent).toBe("Outside");
    expect(mount.childNodes).toHaveLength(1);
  });

  it("shares one module load across lazy component instances", async () => {
    const container = document.createElement("div");
    let resolveModule!: (module: LazyModule) => void;
    let loadCount = 0;

    const modulePromise = new Promise<LazyModule>((resolve) => {
      resolveModule = resolve;
    });

    const Lazy = lazy(() => {
      loadCount++;
      return modulePromise;
    });

    const unmount = renderToDOM(
      () => [
        Lazy({ label: "First" }),
        Lazy({ label: "Second" }),
      ] as JSX.Element,
      container,
    );

    expect(loadCount).toBe(1);
    expect(container.textContent).toBe("");

    resolveModule({
      default: ({ label }) => document.createTextNode(label),
    });
    await modulePromise;
    await flushUpdates();

    expect(container.textContent).toBe("FirstSecond");

    unmount();
  });
});
