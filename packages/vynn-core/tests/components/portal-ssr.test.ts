import { describe, expect, it } from "vitest";

import { PORTAL_END_SSR_MARKER, PORTAL_START_SSR_MARKER } from "@vynn/render/internal/const";
import { Portal } from "../../src/components/portal";
import { renderToServer } from "@vynn/server";
import { createSSRNode } from "@vynn/render/internal/render/resolve-node";
import type { JSX } from "../../src/types/jsx";

function createPortalApp(): () => JSX.Element {
  return () => {
    const root = createSSRNode("main");
    const mount = createSSRNode("aside");
    root.appendChild(mount);

    Portal({
      mount: mount as unknown as Element,
      children: "First portal",
    });
    Portal({
      mount: mount as unknown as Element,
      children: "Second portal",
    });

    return root as unknown as JSX.Element;
  };
}

describe("components/portal.ts SSR", () => {
  it("renders distinct marker ranges for portals sharing one mount element", async () => {
    const result = await renderToServer(createPortalApp(), "string");

    expect(result.body).toContain(
      "<!--" + PORTAL_START_SSR_MARKER + ":0.-->" +
      "First portal" +
      "<!--" + PORTAL_END_SSR_MARKER + ":0.-->"
    );
    expect(result.body).toContain(
      "<!--" + PORTAL_START_SSR_MARKER + ":01-->" +
      "Second portal" +
      "<!--" + PORTAL_END_SSR_MARKER + ":01-->"
    );

    expect(result.body.indexOf("First portal")).toBeLessThan(
      result.body.indexOf("Second portal"),
    );
  });

  it("rejects a non-SSR element as a portal mount", async () => {
    await expect(
      renderToServer(() => {
        Portal({
          mount: {} as Element,
          children: "Invalid portal",
        });

        return createSSRNode("main") as unknown as JSX.Element;
      }, "string"),
    ).rejects.toThrow("SSR Portal requires mount to reference an element rendered in the same app tree.");
  });
});
