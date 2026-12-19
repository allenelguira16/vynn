// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import {
  $attr,
  $insert,
  $if,
  $on,
  $spread,
  $staticTemplate,
  $template,
  $text,
  getRenderHost,
  INTERNAL_RANGE_END_MARKER,
  INTERNAL_RANGE_START_MARKER,
  isWithinInternalRange,
  removeInternalRangeMarkers,
  resolveElement,
  hasRegisteredOwnerNode,
  disposeNodeOwners,
  withRenderHost,
} from "@vynn/render";
import { createOwner, createStateValue, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { renderToDOM } from "../../src/client/render-to-dom";
import { withHydration } from "../../src/client/hydration";
import { createDOMRenderHost } from "../../src/client/render-host";

describe("@vynn/client RenderHost", () => {
  it("implements node creation, traversal, insertion and removal", () => {
    const host = createDOMRenderHost(document);
    expect(host.nodes.nativeDOM).toBe(true);
    const parent = host.nodes.createElement("main");
    const text = host.nodes.createText("hello");
    const comment = host.nodes.createComment("anchor");

    host.nodes.insertBefore(parent, text, null);
    host.nodes.insertBefore(parent, comment, null);

    expect(host.nodes.kind(parent)).toBe("element");
    expect(host.nodes.kind(text)).toBe("text");
    expect(host.nodes.firstChild(parent)).toBe(text);
    expect(host.nodes.nextSibling(text)).toBe(comment);
    expect(host.nodes.text(parent)).toBe("hello");

    host.nodes.setText(text, "updated");
    expect(host.nodes.text(parent)).toBe("updated");

    host.nodes.remove(comment);
    expect(host.nodes.nextSibling(text)).toBe(null);
  });

  it("routes internal range scanning and marker removal through host operations", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = host.nodes.createElement("main");
    const start = host.nodes.createComment(INTERNAL_RANGE_START_MARKER);
    const content = host.nodes.createElement("span");
    const end = host.nodes.createComment(INTERNAL_RANGE_END_MARKER);
    const previousSibling = vi.spyOn(host.nodes, "previousSibling");
    const remove = vi.spyOn(host.nodes, "remove");

    withRenderHost(owner, host, () => {
      host.nodes.insertBefore(root, start, null);
      host.nodes.insertBefore(root, content, null);
      host.nodes.insertBefore(root, end, null);

      expect(isWithinInternalRange(content as Node)).toBe(true);
      expect(previousSibling).toHaveBeenCalled();

      removeInternalRangeMarkers(root as Node);
      expect(remove).toHaveBeenCalledTimes(2);
      expect(host.nodes.firstChild(root)).toBe(content);
    });

    disposeOwner(owner);
  });

  it("parses and clones HTML templates through host template operations", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const parseFragment = vi.spyOn(host.templates!, "parseFragment");
    const parseDocument = vi.spyOn(host.templates!, "parseDocument");
    const clone = vi.spyOn(host.templates!, "clone");
    let firstDynamic: HTMLElement | undefined;
    let secondDynamic: HTMLElement | undefined;
    let staticRoot: HTMLElement | undefined;
    let documentRoot: HTMLElement | undefined;

    withRenderHost(owner, host, () => {
      const dynamic = $template<HTMLElement>(
        '<article data-host-template="dynamic"><span>dynamic fragment</span></article>',
      );
      firstDynamic = dynamic();
      secondDynamic = dynamic();

      const staticTemplate = $staticTemplate<HTMLElement>(
        '<aside data-host-template="static"><strong>static fragment</strong></aside>',
      );
      staticRoot = staticTemplate();

      const documentTemplate = $template<HTMLElement>(
        '<html><head></head><body><main data-host-template="document">document root</main></body></html>',
      );
      documentRoot = documentTemplate();
    });

    expect(firstDynamic).not.toBe(secondDynamic);
    expect(firstDynamic?.querySelector("span")?.textContent).toBe("dynamic fragment");
    expect(staticRoot?.querySelector("strong")?.textContent).toBe("static fragment");
    expect(documentRoot?.localName).toBe("html");
    expect(parseFragment).toHaveBeenCalledTimes(2);
    expect(parseDocument).toHaveBeenCalledOnce();
    expect(clone).toHaveBeenCalledTimes(4);

    disposeOwner(owner);
  });

  it("normalizes text-embedded template markers through host node operations", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const createComment = vi.spyOn(host.nodes, "createComment");
    const insertBefore = vi.spyOn(host.nodes, "insertBefore");
    let templateRoot: HTMLElement | undefined;

    withRenderHost(owner, host, () => {
      const template = $template<HTMLElement>(
        "<title>Before<!--$vslot-->After</title>",
      );
      templateRoot = template();
    });

    expect(templateRoot?.textContent).toBe("BeforeAfter");
    expect(templateRoot?.childNodes).toHaveLength(3);
    expect(createComment).toHaveBeenCalledWith("$vslot");
    expect(insertBefore).toHaveBeenCalled();

    disposeOwner(owner);
  });

  it("uses host node kind, name and namespace during matching template hydration", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("main");
    root.innerHTML = "<section><div>Server node</div></section>";
    const serverSection = root.firstElementChild;
    const serverDiv = root.querySelector("div");
    const serverText = serverDiv?.firstChild;
    const kind = vi.spyOn(host.nodes, "kind");
    const elementName = vi.spyOn(host.nodes, "elementName");
    const namespace = vi.spyOn(host.nodes, "namespace");

    withRenderHost(owner, host, () => {
      withHydration(() => {
        const template = $template<HTMLElement>("<section><div>Client node</div></section>");
        const hydrated = template();

        expect(hydrated).toBe(serverSection);
      }, root);
    });

    expect(root.querySelector("div")).toBe(serverDiv);
    expect(serverDiv?.firstChild).toBe(serverText);
    expect(kind).toHaveBeenCalled();
    expect(elementName).toHaveBeenCalled();
    expect(namespace).toHaveBeenCalled();

    disposeOwner(owner);
  });

  it("creates missing hydrated template nodes through the installed host", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("main");
    root.innerHTML = "<section></section>";
    const createElement = vi.spyOn(host.nodes, "createElement");
    const createText = vi.spyOn(host.nodes, "createText");
    const insertBefore = vi.spyOn(host.nodes, "insertBefore");

    withRenderHost(owner, host, () => {
      withHydration(() => {
        const template = $template<HTMLElement>("<section><div>Client node</div></section>");
        const hydrated = template();

        expect(hydrated).toBe(root.firstElementChild);
      }, root);
    });

    expect(createElement).toHaveBeenCalledWith("div", "http://www.w3.org/1999/xhtml");
    expect(createText).toHaveBeenCalledWith("Client node");
    expect(insertBefore).toHaveBeenCalled();
    expect(root.querySelector("div")?.textContent).toBe("Client node");

    disposeOwner(owner);
  });

  it("routes conditional branch creation, parking and activation through the host", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const container = host.nodes.createElement("main") as Node;
    const condition = createStateValue(true);
    const createText = vi.spyOn(host.nodes, "createText");
    const createFragment = vi.spyOn(host.nodes, "createFragment");
    const insertBefore = vi.spyOn(host.nodes, "insertBefore");
    const remove = vi.spyOn(host.nodes, "remove");

    const createBranchElement = (tag: string, label: string) => {
      const element = host.nodes.createElement(tag);
      const text = host.nodes.createText(label);
      host.nodes.insertBefore(element, text, null);
      return element as never;
    };

    let rendered: unknown;
    withRenderHost(owner, host, () => {
      runWithOwner(owner, () => {
        rendered = $if(
          () => condition.value,
          () => createBranchElement("strong", "consequent"),
          () => createBranchElement("em", "alternate"),
          { keepAlive: true },
        );
      });

      for (const node of rendered as Node[]) {
        host.nodes.insertBefore(container, node as object, null);
      }

      expect(host.nodes.text(container)).toBe("consequent");
      condition.value = false;
      expect(host.nodes.text(container)).toBe("alternate");
      condition.value = true;
      expect(host.nodes.text(container)).toBe("consequent");
    });

    expect(createText).toHaveBeenCalled();
    expect(createFragment).toHaveBeenCalled();
    expect(insertBefore).toHaveBeenCalled();
    disposeOwner(owner);
    expect(remove).toHaveBeenCalled();
  });

  it("routes dynamic slot insertion and text creation through the installed host", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const insertBefore = vi.spyOn(host.nodes, "insertBefore");
    const createText = vi.spyOn(host.nodes, "createText");
    const remove = vi.spyOn(host.nodes, "remove");

    withRenderHost(owner, host, () => {
      $insert(root, () => "inserted through host");
    });

    expect(root.textContent).toBe("inserted through host");
    expect(insertBefore).toHaveBeenCalled();
    expect(createText).toHaveBeenCalledWith("inserted through host");

    disposeOwner(owner);
    expect(remove).toHaveBeenCalled();
    expect(root.childNodes).toHaveLength(0);
  });

  it("skips structural identity checks for native DOM slot insertion", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("main");
    const isNode = vi.spyOn(host.nodes, "isNode");

    withRenderHost(owner, host, () => {
      $insert(root, () => "native DOM fast path");
    });

    expect(root.textContent).toBe("native DOM fast path");
    expect(isNode).not.toHaveBeenCalled();

    disposeOwner(owner);
  });

  it("removes a trailing dynamic slot marker after the first render", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const marker = document.createComment("$v0");
    root.append(marker);

    withRenderHost(owner, host, () => {
      $insert(root, () => "terminal slot", "0", false);
    });

    expect(root.textContent).toBe("terminal slot");
    expect(root.childNodes).toHaveLength(1);
    expect(root.firstChild).toBeInstanceOf(Text);
    expect(marker.parentNode).toBeNull();

    disposeOwner(owner);
    expect(root.childNodes).toHaveLength(0);
  });

  it("keeps an internal slot marker between adjacent dynamic slots", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const firstMarker = document.createComment("$v0");
    const lastMarker = document.createComment("$v1");
    root.append(firstMarker, lastMarker);

    withRenderHost(owner, host, () => {
      $insert(root, () => "first", "0", false);
      $insert(root, () => "second", "1", false);
    });

    expect(root.textContent).toBe("firstsecond");
    expect(root.childNodes).toHaveLength(3);
    expect(root.childNodes[0]).toBeInstanceOf(Text);
    expect(root.childNodes[1]).toBe(firstMarker);
    expect(root.childNodes[2]).toBeInstanceOf(Text);
    expect(lastMarker.parentNode).toBeNull();

    disposeOwner(owner);
    expect(root.childNodes).toHaveLength(1);
    expect(root.firstChild).toBe(firstMarker);
  });

  it("uses the render computation as the owner for simple anchored output nodes", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const marker = document.createComment("$v0");
    root.append(marker);
    const value = createStateValue("before");

    withRenderHost(owner, host, () => {
      $insert(root, () => value.value, "0", false);
    });

    const text = root.firstChild;
    expect(text).toBeInstanceOf(Text);
    expect(root.textContent).toBe("before");
    expect(hasRegisteredOwnerNode(text as Node)).toBe(true);
    expect(owner.cleanups).toBeUndefined();

    value.value = "updated";
    expect(root.textContent).toBe("updated");

    disposeNodeOwners(text as Node);
    expect(root.childNodes).toHaveLength(0);
    expect(hasRegisteredOwnerNode(text as Node)).toBe(false);

    value.value = "after disposal";
    expect(root.textContent).toBe("");
    disposeOwner(owner);
  });

  it("keeps direct slot ownership when a primitive changes into a DOM node", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const marker = document.createComment("$v0");
    root.append(marker);
    const value = createStateValue<string | Node>("before");

    withRenderHost(owner, host, () => {
      $insert(root, () => value.value, "0", false);
    });

    value.value = document.createElement("strong");
    const element = root.firstChild;
    expect(element).toBeInstanceOf(HTMLElement);
    expect(root.innerHTML).toBe("<strong></strong>");
    expect(hasRegisteredOwnerNode(element as Node)).toBe(true);

    disposeNodeOwners(element as Node);
    expect(root.childNodes).toHaveLength(0);
    expect(hasRegisteredOwnerNode(element as Node)).toBe(false);
    disposeOwner(owner);
  });

  it("disposes direct slot owners when raw HTML replaces their output", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const marker = document.createComment("$v0");
    root.append(marker);
    const value = createStateValue("before");

    withRenderHost(owner, host, () => {
      $insert(root, () => value.value, "0", false);
    });

    withRenderHost(owner, host, () => {
      $attr(root, "html", "<strong>replacement</strong>");
    });

    value.value = "after replacement";
    expect(root.innerHTML).toBe("<strong>replacement</strong>");
    disposeOwner(owner);
  });

  it("keeps direct ownership discoverable while a slot has no output nodes", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const root = document.createElement("div");
    const marker = document.createComment("$v0");
    root.append(marker);
    const value = createStateValue<string | Node[]>("before");

    withRenderHost(owner, host, () => {
      $insert(root, () => value.value, "0", false);
    });

    value.value = [];
    expect(root.textContent).toBe("");
    expect(root.childNodes).toHaveLength(1);
    const emptyAnchor = root.firstChild as Node;
    expect(emptyAnchor).toBeInstanceOf(Comment);
    expect(hasRegisteredOwnerNode(emptyAnchor)).toBe(true);

    withRenderHost(owner, host, () => {
      $attr(root, "html", "<strong>replacement</strong>");
    });

    value.value = "after replacement";
    expect(root.innerHTML).toBe("<strong>replacement</strong>");
    disposeOwner(owner);
  });

  it("routes attribute and property mutations through the installed host", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const input = document.createElement("input");
    const rawHTML = document.createElement("div");
    const setAttribute = vi.spyOn(host.attributes!, "set");
    const getAttribute = vi.spyOn(host.attributes!, "get");
    const getEntries = vi.spyOn(host.attributes!, "entries");
    const getNamespace = vi.spyOn(host.nodes, "namespace");
    const getElementName = vi.spyOn(host.nodes, "elementName");
    const setHTML = vi.spyOn(host.attributes!, "setHTML");
    const hasRawHTML = vi.spyOn(host.attributes!, "hasRawHTML");
    const setProperty = vi.spyOn(host.attributes!, "setProperty");
    const toggle = vi.spyOn(host.attributes!, "toggle");

    withRenderHost(owner, host, () => {
      $attr(input, "title", "host attribute");
      $attr(input, "value", "host property");
      $attr(input, "disabled", true);
    });

    expect(input.getAttribute("title")).toBe("host attribute");
    expect(input.value).toBe("host property");
    expect(input.disabled).toBe(true);
    expect(setAttribute).toHaveBeenCalledWith(input, "title", "host attribute", null);
    expect(setProperty).toHaveBeenCalledWith(input, "value", "host property");
    expect(toggle).toHaveBeenCalledWith(input, "disabled", true);
    expect(host.attributes!.get(input, "title")).toBe("host attribute");
    expect(host.attributes!.entries(input)).toContainEqual(["title", "host attribute"]);
    expect(getAttribute).toHaveBeenCalledWith(input, "title");
    expect(getEntries).toHaveBeenCalledWith(input);
    expect(getNamespace).toHaveBeenCalled();
    expect(getElementName).toHaveBeenCalledWith(input);

    withRenderHost(owner, host, () => {
      $attr(rawHTML, "html", "<b>raw</b>");
    });
    expect(host.attributes!.hasRawHTML(rawHTML)).toBe(true);
    expect(hasRawHTML).toHaveBeenCalledWith(rawHTML);
    expect(setHTML).toHaveBeenCalledWith(rawHTML, "<b>raw</b>");

    withRenderHost(owner, host, () => {
      $attr(rawHTML, "html", null);
    });
    expect(host.attributes!.hasRawHTML(rawHTML)).toBe(false);
    expect(hasRawHTML).toHaveBeenCalledWith(rawHTML);

    disposeOwner(owner);
  });

  it("uses host node creation and identity checks in shared text resolution", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const createText = vi.spyOn(host.nodes, "createText");

    withRenderHost(owner, host, () => {
      const staticText = $text("static host text");
      const dynamicText = resolveElement("dynamic host text")[0];
      const emptyText = resolveElement(null)[0];

      expect(staticText).toBeInstanceOf(Text);
      expect(dynamicText).toBeInstanceOf(Text);
      expect(emptyText).toBeInstanceOf(Text);
      expect(host.nodes.text(staticText as object)).toBe("static host text");
      expect(host.nodes.text(dynamicText as object)).toBe("dynamic host text");
      expect(host.nodes.text(emptyText as object)).toBe("");
      expect(createText).toHaveBeenCalledWith("static host text");
      expect(createText).toHaveBeenCalledWith("dynamic host text");
      expect(createText).toHaveBeenCalledWith("");
    });

    disposeOwner(owner);
  });

  it("routes direct and spread event handlers through the installed host", () => {
    const owner = createOwner(null);
    const host = createDOMRenderHost(document);
    const button = document.createElement("button");
    let directCalls = 0;
    let spreadCalls = 0;

    withRenderHost(owner, host, () => {
      $on(button, "click", () => {
        directCalls++;
      });

      $spread(button, () => ({
        onClick: () => {
          spreadCalls++;
        },
      }));
    });

    button.dispatchEvent(new Event("click"));
    expect(directCalls).toBe(1);
    expect(spreadCalls).toBe(1);

    disposeOwner(owner);
    button.dispatchEvent(new Event("click"));
    expect(directCalls).toBe(1);
    expect(spreadCalls).toBe(1);
  });

  it("installs the DOM host on the application root Owner", () => {
    const root = document.createElement("main");
    let platform: string | undefined;

    const unmount = renderToDOM(() => {
      platform = getRenderHost().platform;
      return document.createTextNode("mounted");
    }, root);

    expect(platform).toBe("client");
    expect(root.textContent).toBe("mounted");
    unmount();
  });
});
