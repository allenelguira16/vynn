/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { hydrateToDOM } from "../src/client/hydrate-to-dom";
import { $insert } from "../src/render/insert";
import { $staticTemplate, $template } from "../src/render/template";

describe("hydrateToDOM fallback and slot edge cases", () => {
  it("rejects a missing or invalid mount target", () => {
    expect(() => hydrateToDOM(() => null, null as unknown as Element))
      .toThrow(/requires a DOM mount element/);
    expect(() => hydrateToDOM(() => null, {} as Element))
      .toThrow(/requires a DOM mount element/);
  });

  it("mounts a client template when the target has no server root", () => {
    const host = document.createElement("main");
    const App = () => $template<HTMLElement>("<section><p>client content</p></section>")();

    const dispose = hydrateToDOM(App, host);
    const section = host.firstElementChild;

    expect(section?.localName).toBe("section");
    expect(host.textContent).toBe("client content");

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("replaces an incompatible root element instead of claiming it", () => {
    const host = document.createElement("main");
    host.innerHTML = "<div>server content</div>";
    const staleRoot = host.firstElementChild;

    const App = () => $template<HTMLElement>("<section>client content</section>")();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild?.localName).toBe("section");
    expect(host.firstElementChild).not.toBe(staleRoot);
    expect(host.textContent).toBe("client content");

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("keeps a compatible tree when only ordinary trailing comments remain", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>same text</p><!--application comment--></section>";
    const section = host.firstElementChild;
    const comment = section?.lastChild;

    const App = () => $template<HTMLElement>("<section><p>same text</p></section>")();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(comment?.parentNode).toBe(section);
    expect(host.textContent).toBe("same text");

    dispose();
  });

  it("replaces a tree with an unclaimed Vynn slot marker", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>server</p><!--$vstale--></section>";
    const staleRoot = host.firstElementChild;

    const App = () => $template<HTMLElement>("<section><p>client</p></section>")();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).not.toBe(staleRoot);
    expect(host.innerHTML).toBe("<section><p>client</p></section>");

    dispose();
  });

  it("replaces a tree when the expected dynamic slot marker is missing", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><footer>server footer</footer></section>";
    const staleRoot = host.firstElementChild;

    const App = () => $template<HTMLElement>(
      "<section><!--$v0--><footer>client footer</footer></section>"
    )();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).not.toBe(staleRoot);
    expect(host.textContent).toBe("client footer");

    dispose();
  });

  it("claims empty text markers and preserves their text-node identity", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><!--$0--></section>";
    const section = host.firstElementChild!;
    const marker = section.firstChild;
    let claimedText: Text | null = null;

    const App = () => {
      const root = $template<HTMLElement>("<section><!--$0--></section>")();
      claimedText = root.firstChild as Text;
      return root;
    };
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(section.firstChild).toBe(claimedText);
    expect(section.firstChild).not.toBe(marker);
    expect(section.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(section.firstChild?.nodeValue).toBe("");

    dispose();
  });

  it("reuses existing dynamic slot nodes while hydrating a nested template", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>server row</p><!--$v0--><footer>After</footer></section>";
    const section = host.firstElementChild!;
    const serverRow = section.querySelector("p")!;

    const App = () => {
      const root = $template<HTMLElement>(
        "<section><!--$v0--><footer>After</footer></section>"
      )();
      $insert(root, () => $staticTemplate<HTMLParagraphElement>("<p>client row</p>")(), "0");
      return root;
    };

    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(section.querySelector("p")).toBe(serverRow);
    expect(serverRow.textContent).toBe("client row");
    expect(section.textContent).toBe("client rowAfter");

    dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("matches paired slot start/end markers and claims their server nodes", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>server row</p><!--$v0--><footer>After</footer></section>";
    const section = host.firstElementChild!;
    const serverRow = section.querySelector("p")!;

    const App = () => {
      const root = $template<HTMLElement>(
        "<section><!--$vsstart-0--><!--$v0--><footer>After</footer></section>"
      )();
      $insert(root, () => $staticTemplate<HTMLParagraphElement>("<p>client row</p>")(), "0");
      return root;
    };

    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(section.querySelector("p")).toBe(serverRow);
    expect(serverRow.textContent).toBe("client row");
    expect(section.querySelector("footer")?.textContent).toBe("After");

    dispose();
  });

  it("recognizes legacy Vynn slot markers at the end of the server tree", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><p>server</p><!--vynn:slot:stale--></section>";
    const staleRoot = host.firstElementChild;

    const App = () => $template<HTMLElement>("<section><p>client</p></section>")();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).not.toBe(staleRoot);
    expect(host.textContent).toBe("client");

    dispose();
  });

  it("skips ordinary comments before expected elements and text", () => {
    const host = document.createElement("main");
    host.innerHTML = "<section><!--before element--><p><!--before text-->server<!--after text--></p></section>";
    const section = host.firstElementChild;
    const paragraph = section?.querySelector("p");
    const serverText = paragraph?.childNodes[1];

    const App = () => $template<HTMLElement>("<section><p>client</p></section>")();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(section);
    expect(section?.querySelector("p")).toBe(paragraph);
    expect(paragraph?.childNodes[1]).toBe(serverText);
    expect(paragraph?.textContent).toBe("client");

    dispose();
  });

  it("reuses existing metadata nodes inside a head-named SVG element", () => {
    const host = document.createElement("main");
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    const head = document.createElementNS(namespace, "head");
    const title = document.createElementNS(namespace, "title");
    const meta = document.createElementNS(namespace, "meta");
    const link = document.createElementNS(namespace, "link");
    const content = document.createElementNS(namespace, "g");
    title.textContent = "Server title";
    meta.setAttribute("name", "description");
    link.setAttribute("rel", "icon");
    content.textContent = "server body";
    head.append(title, meta, link, content);
    svg.appendChild(head);
    host.appendChild(svg);

    const App = () => $template<SVGSVGElement>(
      "<svg xmlns='http://www.w3.org/2000/svg'><head><title>Client title</title><meta name='description'><link rel='icon'><g>client body</g></head></svg>"
    )();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(svg);
    expect(svg.firstElementChild).toBe(head);
    expect(head.children[0]).toBe(title);
    expect(head.children[1]).toBe(meta);
    expect(head.children[2]).toBe(link);
    expect(head.children[3]).toBe(content);
    expect(content.textContent).toBe("client body");

    dispose();
  });

  it("skips missing head metadata without advancing the actual child cursor", () => {
    const host = document.createElement("main");
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    const head = document.createElementNS(namespace, "head");
    const content = document.createElementNS(namespace, "g");
    content.textContent = "server body";
    head.appendChild(content);
    svg.appendChild(head);
    host.appendChild(svg);

    const App = () => $template<SVGSVGElement>(
      "<svg xmlns='http://www.w3.org/2000/svg'><head><title>Client title</title><meta name='description'><link rel='icon'><g>client body</g></head></svg>"
    )();
    const dispose = hydrateToDOM(App, host);

    expect(host.firstElementChild).toBe(svg);
    expect(head.children).toHaveLength(1);
    expect(head.firstElementChild).toBe(content);
    expect(content.textContent).toBe("client body");

    dispose();
  });

});
