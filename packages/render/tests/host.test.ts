import {
  createOwner,
  disposeOwner,
  runWithOwner,
  runWithOwnerContext,
} from "@vynn/reactivity";
import type { RenderHost, RenderNode } from "../src/host";
import { getRenderHost, withRenderHost } from "../src/host";
import { describe, expect, it } from "vitest";

function createTestHost(platform: "client" | "server"): RenderHost {
  const node = (): RenderNode => ({});
  return {
    platform,
    nodes: {
      isNode: (value): value is RenderNode => value !== null && typeof value === "object",
      kind: () => "other",
      createElement: node,
      createText: node,
      createComment: node,
      createFragment: node,
      parent: () => null,
      firstChild: () => null,
      nextSibling: () => null,
      previousSibling: () => null,
      insertBefore: () => {},
      remove: () => {},
      text: () => "",
      setText: () => {},
      elementName: () => "",
      namespace: () => null,
    },
  };
}

describe("@vynn/render RenderHost context", () => {
  it("inherits the root host through nested Owner scopes", () => {
    const root = createOwner(null);
    const child = createOwner(root);
    const host = createTestHost("client");

    withRenderHost(root, host, () => {
      runWithOwner(child, () => expect(getRenderHost()).toBe(host));
    });

    disposeOwner(root);
  });

  it("isolates independent render roots without overwriting the parent host", () => {
    const outerOwner = createOwner(null);
    const innerOwner = createOwner(null);
    const outerHost = createTestHost("client");
    const innerHost = createTestHost("server");

    withRenderHost(outerOwner, outerHost, () => {
      expect(getRenderHost()).toBe(outerHost);
      withRenderHost(innerOwner, innerHost, () => {
        expect(getRenderHost()).toBe(innerHost);
      });
      expect(getRenderHost()).toBe(outerHost);
    });

    disposeOwner(innerOwner);
    disposeOwner(outerOwner);
  });

  it("keeps the host available after initial root setup returns", () => {
    const owner = createOwner(null);
    const host = createTestHost("server");

    withRenderHost(owner, host, () => expect(getRenderHost()).toBe(host));
    runWithOwner(owner, () => expect(getRenderHost()).toBe(host));

    disposeOwner(owner);
  });

  it("rejects rebinding one root Owner to a different host", () => {
    const owner = createOwner(null);
    const first = createTestHost("client");
    const second = createTestHost("server");

    withRenderHost(owner, first, () => {});
    expect(() => withRenderHost(owner, second, () => {})).toThrow(/cannot be rebound/);

    disposeOwner(owner);
  });

  it("fails clearly outside an installed render root", () => {
    const owner = createOwner(null);
    expect(() => runWithOwner(owner, getRenderHost)).toThrow(/No RenderHost/);
    disposeOwner(owner);
  });


  it("invalidates inherited host caches when a nested render root is installed", () => {
    const root = createOwner(null);
    const child = createOwner(root);
    const descendant = createOwner(child);
    const outerHost = createTestHost("client");
    const innerHost = createTestHost("server");

    withRenderHost(root, outerHost, () => {
      runWithOwner(descendant, () => expect(getRenderHost()).toBe(outerHost));
    });

    withRenderHost(child, innerHost, () => {
      runWithOwner(descendant, () => expect(getRenderHost()).toBe(innerHost));
    });

    disposeOwner(root);
  });

  it("keeps context-only host lookup working without an active lifecycle Owner", () => {
    const owner = createOwner(null);
    const host = createTestHost("server");

    withRenderHost(owner, host, () => {
      runWithOwnerContext(owner, () => expect(getRenderHost()).toBe(host));
    });

    disposeOwner(owner);
  });
});
