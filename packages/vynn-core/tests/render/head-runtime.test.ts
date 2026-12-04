// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { $state } from "../../src/reactivity/state";
import { getHeadContext, initializeHeadContext } from "../../src/context/head-context";
import { $registerHead, $registerHeadGroup, synchronizeHeadContext } from "../../src/render/head-runtime";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
  type Owner,
} from "../../src/life-cycle/owner";

function createOwnerDisposer(owner: Owner): () => void {
  let disposed = false;

  return () => {
    if (disposed) return;
    disposed = true;
    disposeOwner(owner);
  };
}

function withClientRendering(callback: () => void): void {
  const originalSSR = import.meta.env.SSR;
  vi.stubEnv("SSR", false);

  try {
    callback();
  } finally {
    vi.stubEnv("SSR", originalSSR);
  }
}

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
          { unused: "ignored" },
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

  it("preserves the initial document while client head synchronization is paused", () => {
    const owner = createOwner(null);
    const dispose = createOwnerDisposer(owner);
    let context!: ReturnType<typeof getHeadContext>;

    withClientRendering(() => {
      try {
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
        dispose();
        expect(document.head.firstElementChild).toBe(original);
      } finally {
        dispose();
      }
    });
  });


  it("reconciles client metadata, adopts keyed nodes, and restores shell candidates", () => {
    const shellTitle = document.createElement("title");
    shellTitle.textContent = "Shell title";

    const keyedTitle = document.createElement("title");
    keyedTitle.setAttribute("key", "title");
    keyedTitle.textContent = "Server title";

    const duplicateTitle = document.createElement("title");
    duplicateTitle.setAttribute("key", "title");
    duplicateTitle.textContent = "Duplicate server title";

    const fallback = document.createElement("template");
    fallback.setAttribute("data-vynn-head-fallback", "");
    fallback.innerHTML = '<title>Fallback title</title><meta name="theme-color" content="blue">';

    document.head.replaceChildren(shellTitle, keyedTitle, duplicateTitle, fallback);

    const owner = createOwner(null);
    const dispose = createOwnerDisposer(owner);

    withClientRendering(() => {
      try {
        runWithOwner(owner, () => {
          $registerHead("title", { children: "Client title" });
        });

        expect(document.head.querySelectorAll("title")).toHaveLength(1);
        expect(document.head.querySelector("title")).toBe(keyedTitle);
        expect(keyedTitle.textContent).toBe("Client title");
        expect(duplicateTitle.parentNode).toBeNull();
        expect(shellTitle.parentNode).toBeNull();
        expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute("content"))
          .toBe("blue");
        expect(fallback.parentNode).not.toBeNull();
        expect(fallback.content.querySelector("title")?.textContent).toBe("Fallback title");

        dispose();

        expect(document.head.querySelector("title")).toBe(shellTitle);
        expect(document.head.querySelector('meta[name="theme-color"]')?.getAttribute("content"))
          .toBe("blue");
        expect(document.head.querySelector("template[data-vynn-head-fallback]")).toBeNull();
      } finally {
        dispose();
      }
    });
  });

  it("restores detached shell candidates before their original surviving siblings", () => {
    const author = document.createElement("meta");
    author.name = "author";
    author.content = "Vynn";

    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.href = "/favicon.ico";

    document.head.replaceChildren(author, icon);

    const owner = createOwner(null);
    const dispose = createOwnerDisposer(owner);

    withClientRendering(() => {
      try {
        runWithOwner(owner, () => initializeHeadContext());
        author.remove();

        runWithOwner(owner, () => {
          $registerHead("title", { children: "Application title" });
        });

        const children = [...document.head.children];
        expect(children.indexOf(author)).toBeLessThan(children.indexOf(icon));
        expect(document.head.querySelector("title")?.textContent).toBe("Application title");
      } finally {
        dispose();
      }
    });
  });

  it("replaces nested client head groups and restores parent declarations on disposal", () => {
    const shellTitle = document.createElement("title");
    shellTitle.textContent = "External shell title";
    document.head.replaceChildren(shellTitle);

    const root = createOwner(null);
    const disposeRoot = createOwnerDisposer(root);

    withClientRendering(() => {
      let routeOwner!: Owner;
      let disposeRoute: (() => void) | undefined;

      try {
        runWithOwner(root, () => {
          $registerHead("title", { children: "Shell title" });
          $registerHead("meta", {
            property: "og:image",
            content: "/shell.png",
          });
          $registerHead("meta", {
            property: "og:image:width",
            content: "1200",
          });
        });

        expect(document.head.querySelector("title")?.textContent).toBe("Shell title");
        expect(shellTitle.parentNode).toBeNull();

        routeOwner = createOwner(root);
        disposeRoute = createOwnerDisposer(routeOwner);
        runWithOwner(routeOwner, () => {
          $registerHeadGroup(() => {
            $registerHead("title", { children: "Route title" });
            $registerHead("meta", {
              property: "og:image",
              content: "/route.png",
            });
          });
        });

        expect(document.head.querySelector("title")?.textContent).toBe("Route title");
        expect(document.head.querySelectorAll('meta[property^="og:image"]')).toHaveLength(1);
        expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content"))
          .toBe("/route.png");

        disposeRoute();

        expect(document.head.querySelector("title")?.textContent).toBe("Shell title");
        expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content"))
          .toBe("/shell.png");
        expect(document.head.querySelector('meta[property="og:image:width"]')?.getAttribute("content"))
          .toBe("1200");

        disposeRoot();

        expect(document.head.querySelector("title")).toBe(shellTitle);
      } finally {
        disposeRoute?.();
        disposeRoot();
      }
    });
  });

  it("removes an overridden shell metadata candidate and restores it on disposal", () => {
    const shellDescription = document.createElement("meta");
    shellDescription.name = "description";
    shellDescription.content = "Shell description";
    document.head.replaceChildren(shellDescription);

    const owner = createOwner(null);
    const dispose = createOwnerDisposer(owner);

    withClientRendering(() => {
      try {
        runWithOwner(owner, () => {
          $registerHead("meta", {
            name: "description",
            content: "Application description",
          });
        });

        const managed = document.head.querySelector('meta[name="description"]');
        expect(managed).not.toBe(shellDescription);
        expect(managed?.getAttribute("content")).toBe("Application description");
        expect(shellDescription.parentNode).toBeNull();

        dispose();

        expect(document.head.querySelector('meta[name="description"]')).toBe(shellDescription);
        expect(shellDescription.content).toBe("Shell description");
      } finally {
        dispose();
      }
    });
  });

  it("rejects head declarations without an active owner", () => {
    expect(() => $registerHead("title", { children: "No owner" }))
      .toThrow("[vynn]: Head rendering requires an active owner.");
  });

});
