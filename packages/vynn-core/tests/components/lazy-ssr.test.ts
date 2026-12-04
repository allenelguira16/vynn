import { describe, expect, it } from "vitest";

import { LAZY_END_SSR_MARKER, LAZY_START_SSR_MARKER } from "../../src/const";
import { lazy } from "../../src/components/lazy";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "../../src/types/jsx";

type LazyProps = {
  label: string;
};

type LazyModule = {
  default: (props: LazyProps) => JSX.Element;
};

describe("components/lazy.ts SSR", () => {
  it("loads and renders the lazy component inside its server marker range", async () => {
    let loadCount = 0;
    const Lazy = lazy<LazyModule>(
      () => {
        loadCount++;
        return Promise.resolve({
          default: ({ label }) => label,
        });
      },
      undefined,
      "/project/LazyPanel.tsx",
    );

    const result = await renderToServer(
      () => Lazy({ label: "Lazy content" }),
      "string",
    );

    expect(loadCount).toBe(1);
    expect(result.body).toContain("Lazy content");
    expect(result.body).toContain("<!--" + LAZY_START_SSR_MARKER + ":0.-->");
    expect(result.body).toContain("<!--" + LAZY_END_SSR_MARKER + ":0.-->");
  });
});
