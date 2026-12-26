// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { $state } from "@vynn/reactivity";

import { Await } from "../../src/components/await";

async function flushUpdates(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("components/Await hydration", () => {
  it("claims a resolved server-rendered child after the async value settles", async () => {
    const pending = Promise.resolve("Loaded from the server");
    const message = $state(() => pending);

    await pending;
    await vi.waitFor(() => expect(message.value).toBe("Loaded from the server"));
    await flushUpdates();

    const host = document.createElement("div");
    host.innerHTML = "<span>Loaded from the server<!--$v0--></span>";
    const serverSpan = host.querySelector("span")!;
    const serverText = serverSpan.firstChild;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => (
        <Await fallback="Loading">
          <span>{message.value}</span>
        </Await>
      ),
      host,
    );

    expect(host.querySelector("span")).toBe(serverSpan);
    expect(serverSpan.firstChild).toBe(serverText);
    expect(serverSpan.textContent).toBe("Loaded from the server");
    expect(host.textContent).toBe("Loaded from the server");
    expect(warn).not.toHaveBeenCalled();

    unmount();
    warn.mockRestore();

    expect(host.childNodes).toHaveLength(0);
    expect(serverSpan.parentNode).toBeNull();
  });
});
