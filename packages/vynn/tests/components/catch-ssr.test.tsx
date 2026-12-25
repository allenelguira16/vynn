import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { ERROR_BOUNDARY_DATA_SSR_KEY } from "@vynn/render";

import { Catch } from "../../src/components/catch";

function ThrowingServerChild(): never {
  throw new Error("SSR child failed");
}

describe("components/Catch server rendering", () => {
  it("serializes the selected fallback state for client hydration", async () => {
    const result = await renderToServer(
      () => (
        <Catch fallback={(error) => `Caught: ${error.message}`}>
          <ThrowingServerChild />
        </Catch>
      ),
      "string",
    );

    expect(result.body).toContain(
      "<!--eb:0-->Caught: SSR child failed<!--/eb:0-->",
    );
    expect(result.body).toContain(
      `${ERROR_BOUNDARY_DATA_SSR_KEY}=[{"status":"fallback","message":"SSR child failed","name":"Error"}]`,
    );
  });
});
