// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { createStateValue } from "@vynn/reactivity";

import { ParserFallbackControls } from "./parser-fallback.fixture";

describe("parser-sensitive textarea and option hydration", () => {
  it("claims browser-parsed nodes and keeps their text reactive", async () => {
    const value = createStateValue("First");
    const host = document.createElement("div");
    host.innerHTML =
      '<section>' +
      '<textarea>First</textarea>' +
      '<select><option value="First" selected>First</option></select>' +
      '<pre>First</pre>' +
      '<style>:root { --vynn-label: "First"; }</style>' +
      '</section>';

    const serverSection = host.querySelector("section")!;
    const serverTextarea = host.querySelector("textarea")!;
    const serverTextareaText = serverTextarea.firstChild as Text;
    const serverSelect = host.querySelector("select")!;
    const serverOption = host.querySelector("option")!;
    const serverOptionText = serverOption.firstChild as Text;
    const serverPre = host.querySelector("pre")!;
    const serverPreText = serverPre.firstChild as Text;
    const serverStyle = host.querySelector("style")!;
    const serverStyleText = serverStyle.firstChild as Text;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => <ParserFallbackControls value={value} />,
      host,
    );

    expect(host.querySelector("section")).toBe(serverSection);
    expect(host.querySelector("textarea")).toBe(serverTextarea);
    expect(serverTextarea.firstChild).toBe(serverTextareaText);
    expect(serverTextarea.value).toBe("First");
    expect(host.querySelector("select")).toBe(serverSelect);
    expect(host.querySelector("option")).toBe(serverOption);
    expect(serverOption.firstChild).toBe(serverOptionText);
    expect(serverOption.value).toBe("First");
    expect(serverOption.selected).toBe(true);
    // The HTML parser strips the first line feed directly after a <pre> start tag.
    expect(serverPreText.data).toBe("First");
    expect(serverStyle.firstChild).toBe(serverStyleText);
    expect(serverStyleText.data).toBe(':root { --vynn-label: "First"; }');
    expect(warn).not.toHaveBeenCalled();

    value.value = "Second";

    await vi.waitFor(() => {
      expect(serverTextarea.value).toBe("Second");
      expect(serverOption.value).toBe("Second");
      expect(serverOption.textContent).toBe("Second");
      expect(serverPre.textContent).toBe("\nSecond");
      expect(serverStyleText.data).toBe(':root { --vynn-label: "Second"; }');
    });

    expect(serverTextarea.firstChild).toBe(serverTextareaText);
    expect(serverTextareaText.data).toBe("Second");
    expect(serverOption.firstChild).toBe(serverOptionText);
    expect(serverOptionText.data.trim()).toBe("Second");
    expect(serverPre.firstChild).toBe(serverPreText);
    expect(serverPreText.data).toBe("\nSecond");
    expect(serverStyle.firstChild).toBe(serverStyleText);

    unmount();
    warn.mockRestore();

    expect(host.childNodes).toHaveLength(0);
  });
});
