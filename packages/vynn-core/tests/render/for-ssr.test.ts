import { describe, expect, it, vi } from "vitest";

import { $for } from "../../src/render/$for";
import { renderToServer } from "../../src/server/render-to-server";
import type { State } from "../../src/reactivity/state";

describe("render/$for.ts server rendering", () => {
  it("renders unkeyed items with their reactive index cells", async () => {
    const result = await renderToServer(
      () => $for(
        () => ["first", "second"],
        (item, index) => `${item}:${index.value}`,
      ),
      "string",
    );

    expect(result.body).toBe("first:0<!--/-->second:1");
  });

  it("renders keyed items through reactive item and index cells", async () => {
    const result = await renderToServer(
      () => $for(
        () => [
          { id: "a", label: "Alpha" },
          { id: "b", label: "Beta" },
        ],
        (item, index) => `${item.value.label}:${index.value}`,
        item => item.id,
      ),
      "string",
    );

    expect(result.body).toBe("Alpha:0<!--/-->Beta:1");
  });

  it("omits index state when trackIndex is disabled during SSR", async () => {
    const result = await renderToServer(
      () => $for(
        () => ["one", "two"],
        (item: string, index: State<number>) => `${item}:${index === undefined ? "no-index" : index.value}`,
        undefined,
        false,
        false,
        false,
      ),
      "string",
    );

    expect(result.body).toBe("one:no-index<!--/-->two:no-index");
  });

  it("warns about missing keys only for non-empty unkeyed SSR lists", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      const nonEmpty = await renderToServer(
        () => $for(() => ["one", "two"], item => item, undefined, true),
        "string",
      );
      const empty = await renderToServer(
        () => $for(() => [], item => String(item), undefined, true),
        "string",
      );

      expect(nonEmpty.body).toBe("one<!--/-->two");
      expect(empty.body).toBe("");
      expect(warning).toHaveBeenCalledOnce();
      expect(warning).toHaveBeenCalledWith(
        expect.stringContaining("Each child in a list should have a unique `key` prop"),
      );
    } finally {
      warning.mockRestore();
    }
  });
});
