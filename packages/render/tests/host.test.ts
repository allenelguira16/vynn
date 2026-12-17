import { describe, expect, it } from "vitest";
import { createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import {
  getRenderHost,
  getRenderInvocationID,
  withRenderAttempt,
  withRenderHost,
  type RenderHost,
} from "../src/host";
import { $staticTemplate, $template } from "../src/$template";

function createHost(platform: "client" | "server" = "client"): RenderHost {
  const node = {};
  return {
    platform,
    nodes: {
      isNode: (value): value is object => typeof value === "object" && value !== null,
      kind: () => "other",
      createElement: () => ({}),
      createText: () => ({}),
      createComment: () => ({}),
      createFragment: () => ({}),
      parent: () => null,
      firstChild: () => null,
      nextSibling: () => null,
      insertBefore() {},
      remove() {},
      text: () => "",
      setText() {},
      elementName: () => "div",
      namespace: () => null,
    },
    templates: {
      createStatic: () => () => ({}),
      createDynamic: () => () => ({}),
      child: () => node,
      sibling: () => node,
      claimAnchor: () => node,
      finish() {},
    },
    attributes: {
      hasRawHTMLContent: () => false,
      setAttribute() {},
      removeAttribute() {},
      setProperty() {},
    },
    events: { listen: () => () => {} },
    namespace: {
      current: () => "html",
      element: () => "html",
      child: () => "html",
      with: (_namespace, callback) => callback(),
    },
    lifecycle: {
      isHydrating: () => false,
      afterHydration: callback => callback(),
    },
    resolveChildren: () => [],
  };
}

describe("@vynn/render host context", () => {
  it("resolves the host through nested Owner scopes", () => {
    const root = createOwner(null);
    const child = createOwner(root);
    const host = createHost();
    withRenderHost(root, host, () => {
      runWithOwner(child, () => expect(getRenderHost()).toBe(host));
    });
    disposeOwner(root);
  });

  it("isolates nested render roots with different hosts", () => {
    const outerOwner = createOwner(null);
    const innerOwner = createOwner(null);
    const outerHost = createHost("client");
    const innerHost = createHost("server");
    withRenderHost(outerOwner, outerHost, () => {
      expect(getRenderHost()).toBe(outerHost);
      withRenderHost(innerOwner, innerHost, () => expect(getRenderHost()).toBe(innerHost));
      runWithOwner(outerOwner, () => expect(getRenderHost()).toBe(outerHost));
    });
    disposeOwner(innerOwner);
    disposeOwner(outerOwner);
  });

  it("retains the host on the render root after initial setup returns", () => {
    const owner = createOwner(null);
    const host = createHost();
    withRenderHost(owner, host, () => {
      expect(getRenderHost()).toBe(host);
    });

    runWithOwner(owner, () => {
      expect(getRenderHost()).toBe(host);
    });
    disposeOwner(owner);
  });

  it("rejects rebinding an existing render root to a different host", () => {
    const owner = createOwner(null);
    const firstHost = createHost();
    const secondHost = createHost("server");
    withRenderHost(owner, firstHost, () => {});
    expect(() => withRenderHost(owner, secondHost, () => {})).toThrow(/cannot be rebound/);
    disposeOwner(owner);
  });

  it("throws clearly when no render root host is active", () => {
    const owner = createOwner(null);
    expect(() => runWithOwner(owner, getRenderHost)).toThrow(/No RenderHost/);
    disposeOwner(owner);
  });

  it("resets lazy invocation ordinals for nested Owners on each render attempt", () => {
    const root = createOwner(null);
    const nested = createOwner(root);
    const host = createHost();
    const token = {};
    let firstPass!: string[];
    let secondPass!: string[];

    withRenderHost(root, host, () => {
      firstPass = withRenderAttempt(root, () =>
        runWithOwner(nested, () => [
          getRenderInvocationID(token, "module:src/page.tsx"),
          getRenderInvocationID(token, "module:src/page.tsx"),
        ]),
      );
      secondPass = withRenderAttempt(root, () =>
        runWithOwner(nested, () => [
          getRenderInvocationID(token, "module:src/page.tsx"),
          getRenderInvocationID(token, "module:src/page.tsx"),
        ]),
      );
    });

    expect(firstPass).toEqual([
      "module:src/page.tsx:0",
      "module:src/page.tsx:1",
    ]);
    expect(secondPass).toEqual(firstPass);
    disposeOwner(root);
  });
});

describe("@vynn/render compiled template factories", () => {
  it("can be declared before a render host exists", () => {
    expect(() => {
      const staticTemplate = $staticTemplate("<div>static</div>");
      const dynamicTemplate = $template("<div><!--$v0--></div>");
      expect(typeof staticTemplate).toBe("function");
      expect(typeof dynamicTemplate).toBe("function");
    }).not.toThrow();
  });

  it("creates each static template lazily and caches it per host", () => {
    const owner = createOwner(null);
    const host = createHost();
    let creations = 0;
    const firstNode = {};
    host.templates.createStatic = () => {
      creations++;
      return () => firstNode;
    };
    const template = $staticTemplate("<div>static</div>");

    expect(creations).toBe(0);
    withRenderHost(owner, host, () => {
      expect(template()).toBe(firstNode);
      expect(template()).toBe(firstNode);
    });
    expect(creations).toBe(1);
    disposeOwner(owner);
  });

  it("creates dynamic template factories for the active host", () => {
    const owner = createOwner(null);
    const host = createHost();
    let creations = 0;
    const firstNode = {};
    host.templates.createDynamic = () => {
      creations++;
      return () => firstNode;
    };
    const template = $template("<div><!--$v0--></div>");

    expect(creations).toBe(0);
    withRenderHost(owner, host, () => {
      expect(template()).toBe(firstNode);
      expect(template()).toBe(firstNode);
    });
    expect(creations).toBe(1);
    disposeOwner(owner);
  });

  it("does not reuse a host template factory across render hosts", () => {
    const firstOwner = createOwner(null);
    const secondOwner = createOwner(null);
    const firstHost = createHost();
    const secondHost = createHost("server");
    let firstCreations = 0;
    let secondCreations = 0;
    firstHost.templates.createStatic = () => {
      firstCreations++;
      return () => ({});
    };
    secondHost.templates.createStatic = () => {
      secondCreations++;
      return () => ({});
    };
    const template = $staticTemplate("<div>host-specific</div>");

    withRenderHost(firstOwner, firstHost, () => template());
    withRenderHost(secondOwner, secondHost, () => template());

    expect(firstCreations).toBe(1);
    expect(secondCreations).toBe(1);
    disposeOwner(secondOwner);
    disposeOwner(firstOwner);
  });
});
