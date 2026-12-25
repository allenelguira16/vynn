import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue } from "@vynn/reactivity";

import { FragmentList, type FragmentListItem } from "./fragment-list.fixture";

describe("compiled fragment-root lists during SSR", () => {
  it("serializes each fragment row as adjacent roots without an extra wrapper", async () => {
    const result = await renderToServer(
      () => (
        <FragmentList
          items={createStateValue<FragmentListItem[]>([
            { id: "a", label: "A" },
            { id: "b", label: "B" },
          ])}
          onRowDestroy={() => undefined}
        />
      ),
      "string",
    );

    const html = result.body.replace(/<!--[\s\S]*?-->/g, "");

    expect(html).toContain(
      '<ul><li data-part="first" data-row="a">A:first:0</li><li data-part="second" data-row="a">A:second:0</li>',
    );
    expect(html).toContain(
      '<li data-part="first" data-row="b">B:first:1</li><li data-part="second" data-row="b">B:second:1</li></ul>',
    );
    expect(html).not.toContain("<div");
    expect(html).not.toContain("key=");
  });
});
