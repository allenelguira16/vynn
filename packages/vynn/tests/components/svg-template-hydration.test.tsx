// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM } from "@vynn/client";
import { createStateValue } from "@vynn/reactivity";

import { SVGTemplate } from "./svg-template.fixture";

describe("SVG foreignObject template hydration", () => {
  it("preserves SVG and HTML namespaces while claiming existing nodes", async () => {
    const value = createStateValue("First");
    const host = document.createElement("div");
    host.innerHTML =
      '<svg viewBox="0 0 24 24" data-svg="First">' +
      '<foreignObject>' +
      '<div data-html="First">First<!--$v0--></div>' +
      '<svg><circle cx="2" cy="2" r="1"></circle></svg>' +
      '</foreignObject>' +
      '</svg>';

    const serverSVG = host.querySelector("svg")!;
    const serverForeignObject = host.querySelector("foreignObject")!;
    const serverHTML = serverForeignObject.querySelector("div")!;
    const serverNestedSVG = serverForeignObject.querySelector("svg")!;
    const serverCircle = serverNestedSVG.querySelector("circle")!;
    const serverText = serverHTML.firstChild as Text;
    const serverAnchor = serverHTML.childNodes[1] as Comment;
    expect(serverAnchor.nodeType).toBe(Node.COMMENT_NODE);
    expect(serverAnchor.data).toBe("$v0");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const unmount = hydrateToDOM(
      () => <SVGTemplate value={value} />,
      host,
    );

    expect(host.querySelector("svg")).toBe(serverSVG);
    expect(host.querySelector("foreignObject")).toBe(serverForeignObject);
    expect(serverForeignObject.querySelector("div")).toBe(serverHTML);
    expect(serverForeignObject.querySelector("svg")).toBe(serverNestedSVG);
    expect(serverNestedSVG.querySelector("circle")).toBe(serverCircle);
    expect(serverHTML.firstChild).toBe(serverText);

    expect(serverSVG.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(serverForeignObject.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(serverHTML.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    expect(serverNestedSVG.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(serverCircle.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(warn).not.toHaveBeenCalled();

    value.value = "Second";

    await vi.waitFor(() => {
      expect(serverSVG.getAttribute("data-svg")).toBe("Second");
      expect(serverHTML.getAttribute("data-html")).toBe("Second");
      expect(serverHTML.textContent?.trim()).toBe("Second");
    });

    expect(serverHTML.firstChild).toBe(serverText);
    expect(serverText.data.trim()).toBe("Second");

    unmount();
    warn.mockRestore();

    expect(host.childNodes).toHaveLength(0);
    expect(serverSVG.parentNode).toBeNull();
  });
});
