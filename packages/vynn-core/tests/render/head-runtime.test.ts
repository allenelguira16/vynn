// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import { $state } from "../../src/reactivity/state";
import { getHeadContext } from "../../src/context/head-context";
import { $registerHead, $registerHeadGroup, synchronizeHeadContext } from "../../src/render/head-runtime";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
  type Owner,
} from "../../src/life-cycle/owner";

afterEach(() => {
  document.head.replaceChildren();
});

describe("render/head-runtime.ts", () => {
  it("updates document metadata reactively and removes it with its owner", () => {
    const owner = createOwner();
    const pageTitle = $state("Initial title");

    runWithOwner(owner, () => {
      $registerHead("title", () => ({ children: pageTitle.value }));
      $registerHead("meta", () => ({
        name: "description",
        content: pageTitle.value,
      }));
    });

    expect(document.head.querySelector("title")?.textContent).toBe("Initial title");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("Initial title");

    pageTitle.value = "Updated title";

    expect(document.head.querySelector("title")?.textContent).toBe("Updated title");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("Updated title");

    disposeOwner(owner);

    expect(document.head.querySelector("title")).toBeNull();
    expect(document.head.querySelector('meta[name="description"]')).toBeNull();
  });

  it("restores parent metadata when a nested head group is disposed", () => {
    const root = createOwner();
    let routeOwner!: Owner;

    runWithOwner(root, () => {
      $registerHead("title", { children: "Shell title" });

      routeOwner = createOwner();
      runWithOwner(routeOwner, () => {
        $registerHeadGroup(() => {
          $registerHead("title", { children: "Route title" });
          $registerHead("meta", {
            name: "description",
            content: "Route description",
          });
        });
      });
    });

    expect(document.head.querySelector("title")?.textContent).toBe("Route title");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content"))
      .toBe("Route description");

    disposeOwner(routeOwner);

    expect(document.head.querySelector("title")?.textContent).toBe("Shell title");
    expect(document.head.querySelector('meta[name="description"]')).toBeNull();

    disposeOwner(root);
    expect(document.head.querySelector("title")).toBeNull();
  });

  it("normalizes head attributes, styles, boolean values, and nested text", () => {
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      $registerHead("title", {
        children: [
          "Vynn",
          2,
          3n,
          false,
          null,
          () => " framework",
          { textContent: "!" },
          { value: "?" },
          { children: [" nested", 9] },
        ],
      });

      $registerHead("meta", () => ({
        name: "description",
        content: () => "Framework metadata",
        className: "site-description",
        htmlFor: "description-label",
        disabled: true,
        hidden: false,
        style: {
          marginTop: " 2px ",
          cssFloat: "left",
          "--brand": " blue ",
          empty: "",
          ignored: null,
        },
        ref: { current: null },
        onClick: () => undefined,
      }));
    });

    const title = document.head.querySelector("title");
    const meta = document.head.querySelector('meta[name="description"]');

    expect(title?.textContent).toBe("Vynn23 framework!? nested9");
    expect(meta?.getAttribute("content")).toBe("Framework metadata");
    expect(meta?.getAttribute("class")).toBe("site-description");
    expect(meta?.getAttribute("for")).toBe("description-label");
    expect(meta?.hasAttribute("disabled")).toBe(true);
    expect(meta?.hasAttribute("hidden")).toBe(false);
    expect(meta?.getAttribute("style")).toBe("margin-top:2px;float:left;--brand:blue");
    expect(meta?.hasAttribute("ref")).toBe(false);
    expect(meta?.hasAttribute("onclick")).toBe(false);

    disposeOwner(owner);
  });

  it("uses explicit keys for non-title metadata and rejects unsafe attributes", () => {
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      $registerHead("meta", { key: "custom", name: "robots", content: "index" });
    });

    const meta = document.head.querySelector('meta[name="robots"]');
    expect(meta?.getAttribute("key")).toBe("meta:key:custom");

    expect(() =>
      runWithOwner(owner, () => $registerHead("meta", { "bad name": "invalid" })),
    ).toThrow();

    disposeOwner(owner);
  });

  it("does not leave partial declarations when a nested head group throws", () => {
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      $registerHead("title", { children: "Shell title" });

      expect(() =>
        $registerHeadGroup(() => {
          $registerHead("title", { children: "Temporary route title" });
          $registerHead("meta", { name: "description", content: "Temporary" });
          throw new Error("route setup failed");
        }),
      ).toThrow("route setup failed");
    });

    expect(document.head.querySelector("title")?.textContent).toBe("Shell title");
    expect(document.head.querySelector('meta[name="description"]')).toBeNull();

    disposeOwner(owner);
  });

  it("preserves the initial document while head synchronization is paused", () => {
    const owner = createOwner(null);
    let context!: ReturnType<typeof getHeadContext>;

    runWithOwner(owner, () => {
      $registerHead("title", { children: "Managed title" });
      context = getHeadContext();
    });

    const original = document.createElement("title");
    original.textContent = "External title";
    document.head.replaceChildren(original);

    context.preserveInitialDocument = true;
    synchronizeHeadContext(context);

    expect(document.head.firstElementChild).toBe(original);
    disposeOwner(owner);
    expect(document.head.firstElementChild).toBe(original);
  });

});
