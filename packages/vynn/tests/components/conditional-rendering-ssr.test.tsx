import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue } from "@vynn/reactivity";

import { ConditionalPage } from "./conditional-rendering.fixture";

describe("compiled conditional JSX branches during SSR", () => {
  it("renders only the selected branch and emits its dynamic slot anchor", async () => {
    const result = await renderToServer(
      () => (
        <ConditionalPage
          visible={createStateValue(false)}
          label={createStateValue("Open")}
          onOpenDestroy={() => undefined}
          onClosedDestroy={() => undefined}
        />
      ),
      "string",
    );

    expect(result.body).toContain('<section><em data-branch="closed">Closed</em>');
    expect(result.body).not.toContain('data-branch="open"');
    expect(result.body).toContain("<!--$v0-->");
  });
});
