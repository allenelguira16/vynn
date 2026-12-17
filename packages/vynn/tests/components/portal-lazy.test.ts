// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { lazy } from "../../src/components/lazy";
import { Portal } from "../../src/components/portal";
import { getOwner } from "@vynn/reactivity/internal/life-cycle/owner";
import { onDestroy } from "@vynn/reactivity/lifecycle";
import { $cmpnt } from "@vynn/render/internal/render/$cmpnt";
import { renderToDOM } from "@vynn/client";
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

  it("keeps Portal Owners alive when their mount is detached externally", () => {
    const appRoot = document.createElement("div");
    const mount = document.createElement("aside");
    document.body.append(appRoot, mount);

    let cleanupCount = 0;
    const Child = $cmpnt(() => {
      onDestroy(() => cleanupCount++);
      return document.createTextNode("Portal child");
    });

    const unmount = renderToDOM(
      () => Portal({
        mount,
        children: Child(),
      }),
      appRoot,
    );

    expect(mount.textContent).toBe("Portal child");
    expect(cleanupCount).toBe(0);

    mount.remove();

    // External DOM edits do not implicitly dispose the Portal Owner.
    expect(cleanupCount).toBe(0);
    expect(mount.textContent).toBe("Portal child");

    unmount();

    expect(cleanupCount).toBe(1);
    expect(mount.childNodes).toHaveLength(0);
    appRoot.remove();
  });

  it("keeps nested lazy identity inside its parent range", async () => {
    const container = document.createElement("div");
    let outerOwnerID: string | undefined;
    let nestedOwnerID: string | undefined;
    let siblingOwnerID: string | undefined;

    const Nested = lazy<LazyModule>(() => Promise.resolve({
      default: () => {
        nestedOwnerID = getOwner()?.id;
        return document.createTextNode("Nested");
      },
    }));

    const Outer = lazy<LazyModule>(() => Promise.resolve({
      default: () => {
        outerOwnerID = getOwner()?.id;
        return Nested({ label: "Nested" });
      },
    }));

    const Sibling = lazy<LazyModule>(() => Promise.resolve({
      default: () => {
        siblingOwnerID = getOwner()?.id;
        return document.createTextNode("Sibling");
      },
    }));

    const preload = (component: typeof Outer) =>
      (component as typeof component & {
        preload: () => Promise<unknown> | undefined;
      }).preload;

    await Promise.all([
      preload(Outer)(),
      preload(Nested)(),
      preload(Sibling)(),
    ]);

    const unmount = renderToDOM(
      () => [
        Outer({ label: "Outer" }),
        Sibling({ label: "Sibling" }),
      ] as JSX.Element,
      container,
    );

    expect(container.textContent).toBe("NestedSibling");
    expect(outerOwnerID).toBeDefined();
    expect(nestedOwnerID).toBeDefined();
    expect(siblingOwnerID).toBeDefined();
    expect(nestedOwnerID!.startsWith(outerOwnerID!)).toBe(true);
    expect(siblingOwnerID!.startsWith(outerOwnerID!)).toBe(false);

    unmount();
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
