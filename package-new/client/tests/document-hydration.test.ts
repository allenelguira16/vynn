// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { $insert, $child, $sibling, $template, type Renderable } from "@vynn/render";
import { hydrateToDOM } from "../src/hydrate-to-dom";

afterEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("@vynn/client document hydration", () => {
  it("hydrates Document and App together while preserving the static document shell", () => {
    document.documentElement.innerHTML =
      '<head><title>Static title</title>' +
      '<meta name="description" content="Static description">' +
      '<link rel="icon" href="/static-icon.svg">' +
      '<script type="module" src="/client-entry.js"></script></head>' +
      "<body><main>Server application</main><!--$vapp--></body>";

    const doctype = document.doctype;
    const html = document.documentElement;
    const head = document.head;
    const body = document.body;
    const title = head.querySelector("title")!;
    const titleText = title.firstChild;
    const description = head.querySelector('meta[name="description"]')!;
    const icon = head.querySelector('link[rel="icon"]')!;
    const clientEntry = head.querySelector("script")!;
    const app = body.querySelector("main")!;

    function App() {
      return $template<Element>("<main>Client application</main>")();
    }

    function Document(props: { children: Renderable }) {
      const root = $template<Element>(
        '<html lang="en"><head><title>Static title</title>' +
        '<meta name="description" content="Static description">' +
        '<link rel="icon" href="/static-icon.svg">' +
        '<script type="module" src="/client-entry.js"></script></head>' +
        "<body><!--$vapp--></body></html>",
      )();
      const body = $sibling($child(root));
      $insert(body, () => props.children, "app");
      return root;
    }

    const unmount = hydrateToDOM(
      () => Document({ children: () => App() }),
      document,
    );

    expect(document.doctype).toBe(doctype);
    expect(document.documentElement).toBe(html);
    expect(document.head).toBe(head);
    expect(document.body).toBe(body);
    expect(document.documentElement.lang).toBe("en");
    expect(head.querySelector("title")).toBe(title);
    expect(title.firstChild).toBe(titleText);
    expect(title.textContent).toBe("Static title");
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(head.querySelector("script")).toBe(clientEntry);
    expect(body.querySelector("main")).toBe(app);
    expect(app.textContent).toBe("Client application");

    unmount();

    expect(document.doctype).toBe(doctype);
    expect(document.documentElement).toBe(html);
    expect(document.head).toBe(head);
    expect(document.body).toBe(body);
    expect(head.querySelector("title")).toBe(title);
    expect(head.querySelector('meta[name="description"]')).toBe(description);
    expect(head.querySelector('link[rel="icon"]')).toBe(icon);
    expect(head.querySelector("script")).toBe(clientEntry);
    expect(body.childNodes).toHaveLength(0);
  });
});
