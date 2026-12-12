// @vitest-environment node

import { describe, expect, it } from "vitest";

import { Await } from "../../src/components/await";
import { lazy } from "../../src/components/lazy";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "../../src/types/jsx";

describe("components/lazy nested SSR", () => {
  it("keeps nested lazy boundaries under their parent identity", async () => {
    const Test2 = lazy(() => Promise.resolve({
      default: () => "Test2 me sheet",
    }));

    const LazyImport = lazy(() => Promise.resolve({
      default: () => Await({
        children: (() => Test2()) as unknown as JSX.Element,
      }),
    }));

    const LazyTest = lazy(() => Promise.resolve({
      default: () => "Test me sheet",
    }));

    const App = () => [
      Await({
        fallback: "Loading LazyImport",
        children: (() => LazyImport()) as unknown as JSX.Element,
      }),
      Await({
        fallback: "Loading LazyTest",
        children: (() => LazyTest()) as unknown as JSX.Element,
      }),
    ] as JSX.Element;

    const { body } = await renderToServer(App, "string");
    expect(body).toContain("Test2 me sheet");
    expect(body).toContain("Test me sheet");

    const starts = [...body.matchAll(/<!--l:([^>]+)-->/g)].map((match) => match[1]);
    expect(starts).toHaveLength(3);
    expect(starts[1]!.startsWith(starts[0]!)).toBe(true);
    expect(starts[2]!.startsWith(starts[0]!)).toBe(false);
  });
});
