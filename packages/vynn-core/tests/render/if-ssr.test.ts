import { describe, expect, it } from "vitest";

import { NotReadyError } from "../../src/reactivity/async/not-ready-error";
import { $if } from "../../src/render/$if";
import { renderToServer } from "../../src/server/render-to-server";

describe("render/$if.ts server rendering", () => {
  it("renders the consequent when the condition is truthy", async () => {
    const result = await renderToServer(
      () => $if(() => "enabled", () => "consequent", () => "alternate"),
      "string",
    );

    expect(result.body).toBe("consequent");
  });

  it("renders the alternate when the condition is falsy", async () => {
    const result = await renderToServer(
      () => $if(() => 0, () => "consequent", () => "alternate"),
      "string",
    );

    expect(result.body).toBe("alternate");
  });

  it("omits boolean short-circuit values but preserves other falsy values", async () => {
    const booleanResult = await renderToServer(
      () => $if(() => false, () => "unreachable"),
      "string",
    );
    const numericResult = await renderToServer(
      () => $if(() => 0, () => "unreachable"),
      "string",
    );

    expect(booleanResult.body).toBe("");
    expect(numericResult.body).toBe("0");
  });

  it("retries a condition after its pending dependency settles", async () => {
    let ready = false;
    const pending = Promise.resolve().then(() => {
      ready = true;
    });

    const result = await renderToServer(
      () => $if(
        () => {
          if (!ready) throw new NotReadyError(pending);
          return true;
        },
        () => "resolved condition",
        () => "fallback condition",
      ),
      "string",
    );

    expect(result.body).toBe("resolved condition");
  });
});
