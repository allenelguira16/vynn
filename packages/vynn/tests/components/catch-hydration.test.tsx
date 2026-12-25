// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { ERROR_BOUNDARY_DATA_SSR_KEY } from "@vynn/render";

import { Catch } from "../../src/components/catch";
import type { JSX } from "../../src/types/jsx";

function UnexpectedClientChild(): JSX.Element {
  throw new Error("The server-rendered fallback should be adopted.");
}

describe("components/Catch hydration", () => {
  it("adopts the server fallback from the serialized error-boundary state", () => {
    const host = document.createElement("div");
    host.innerHTML =
      "<!--eb:0-->Caught: SSR child failed<!--/eb:0-->";
    const serverFallback = host.childNodes[1] as Text;
    const browser = window as unknown as Record<string, unknown>;
    browser[ERROR_BOUNDARY_DATA_SSR_KEY] = [{
      status: "fallback",
      name: "Error",
      message: "SSR child failed",
    }];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => (
        <Catch fallback={(error) => `Caught: ${error.message}`}>
          <UnexpectedClientChild />
        </Catch>
      ),
      host,
    );

    expect(host.textContent).toBe("Caught: SSR child failed");
    expect(host.childNodes[1]).toBe(serverFallback);
    expect(warn).not.toHaveBeenCalled();

    unmount();
    warn.mockRestore();
    delete browser[ERROR_BOUNDARY_DATA_SSR_KEY];

    expect(serverFallback.parentNode).toBeNull();
    expect(host.textContent).toBe("");
  });
});
