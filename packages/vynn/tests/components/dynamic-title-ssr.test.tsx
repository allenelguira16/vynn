import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue } from "@vynn/reactivity";

import { DynamicTitleDocument } from "./dynamic-title.fixture";

describe("dynamic document title SSR", () => {
  it("serializes title descendants as one RCDATA text value without comment markers", async () => {
    const result = await renderToServer(
      () => <DynamicTitleDocument title={createStateValue("First")} />,
      "string",
    );

    expect(result.body).toContain(
      '<html lang="en"><head><title>Welcome First today</title><meta name="description" content="Vynn document"></head>',
    );
    expect(result.body).toContain("<body><main>Home</main></body>");
    expect(result.body).not.toContain("<!--$v");
  });
});
