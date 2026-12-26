// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { createStateValue } from "@vynn/reactivity";

import { DynamicTitleDocument } from "./dynamic-title.fixture";

describe("dynamic document title hydration", () => {
  it("reuses the RCDATA text node and updates it without exposing slot markers", async () => {
    document.open();
    document.write(
      '<!doctype html><html lang="en">' +
      '<head><title>Welcome First today</title>' +
      '<meta name="description" content="Vynn document"></head>' +
      '<body><main>Home</main></body></html>',
    );
    document.close();

    const serverHTML = document.documentElement;
    const serverHead = document.head;
    const serverTitle = document.title;
    const titleElement = document.querySelector("title")!;
    const serverTitleText = titleElement.firstChild as Text;
    const serverMeta = document.querySelector('meta[name="description"]')!;
    const serverBody = document.body;
    const serverMain = document.querySelector("main")!;
    const title = createStateValue("First");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => <DynamicTitleDocument title={title} />,
      document,
    );

    expect(document.documentElement).toBe(serverHTML);
    expect(document.head).toBe(serverHead);
    expect(document.querySelector("title")).toBe(titleElement);
    expect(titleElement.firstChild).toBe(serverTitleText);
    expect(document.querySelector('meta[name="description"]')).toBe(serverMeta);
    expect(document.body).toBe(serverBody);
    expect(document.querySelector("main")).toBe(serverMain);
    expect(document.title).toBe("Welcome First today");
    expect(warn).not.toHaveBeenCalled();

    title.value = "Second";

    await vi.waitFor(() => {
      expect(document.title).toBe("Welcome Second today");
    });

    expect(titleElement.firstChild).toBe(serverTitleText);
    expect(serverTitleText.data).toBe("Welcome Second today");
    expect(document.title).not.toContain("$v");
    expect(document.head.textContent).not.toContain("$v");
    expect(serverTitle).toBe("Welcome First today");

    unmount();
    warn.mockRestore();

    expect(document.documentElement).toBe(serverHTML);
    expect(document.head).toBe(serverHead);
    expect(document.body.childNodes).toHaveLength(0);
    expect(titleElement.childNodes).toHaveLength(0);
    expect(document.title).toBe("");
  });
});
