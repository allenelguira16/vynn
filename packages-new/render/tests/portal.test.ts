// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { createOwner, disposeOwner, runWithOwner } from "@vynn-new/reactivity";
import { template } from "../src/dom/template.js";
import { Portal } from "../src/portal.js";
import { createHydrationCursor, withHydrationCursor } from "../src/hydration/cursor.js";
import { appendValue } from "../src/dom/nodes.js";
import { hydrate, mount } from "../src/mount.js";

describe("VRE2 Portal", () => {
  it("renders into a target and removes only its owned range on disposal", () => {
    const container = document.createElement("div");
    const target = document.createElement("aside");
    target.appendChild(document.createTextNode("Outside"));

    const root = mount(() => {
      const page = document.createElement("main");
      page.appendChild(target);
      const portal = Portal({ mount: target, children: document.createTextNode("Dialog") });
      const fragment = document.createDocumentFragment();
      fragment.append(page, portal);
      return fragment;
    }, container);

    expect(container.querySelector("aside")?.textContent).toBe("OutsideDialog");
    expect(container.querySelector("main")?.childNodes).toHaveLength(1);
    root.dispose();
    expect(target.textContent).toBe("Outside");
    expect(container.childNodes).toHaveLength(0);
  });

  it("excludes portal target ranges from ordinary host-element hydration", () => {
    const container = document.createElement("div");
    container.innerHTML =
      '<aside><!--vynn:portal-content:r.0--><span>Portal child</span>' +
      '<!--/vynn:portal-content:r.0--></aside>';

    const owner = createOwner(null);
    const cursor = createHydrationCursor(container);
    const fragment = withHydrationCursor(cursor, () =>
      runWithOwner(owner, () => template("<aside></aside>").clone())
    );

    expect(fragment.querySelector("aside")?.textContent).toBe("Portal child");
    expect(fragment.querySelectorAll("span")).toHaveLength(1);
    disposeOwner(owner);
  });

  it("removes Portal transport markers on pages without portals", () => {
    const container = document.createElement("div");
    container.innerHTML =
      '<script data-vynn-portal-bootstrap></script>' +
      '<template data-vynn-portal-complete></template>' +
      '<!--vynn-root--><!--/vynn-root-->';

    const root = hydrate(() => null, container);
    expect(container.querySelector("script[data-vynn-portal-bootstrap]")).toBeNull();
    expect(container.querySelector("template[data-vynn-portal-complete]")).toBeNull();
    root.dispose();
  });

  it("hydrates target children independently from the source range", () => {
    const source = document.createElement("div");
    source.innerHTML = "<!--vynn:portal-source:r.0--><!--/vynn:portal-source:r.0-->";
    const target = document.createElement("aside");
    target.innerHTML =
      "<!--vynn:portal-content:r.0--><span>Server dialog</span><!--/vynn:portal-content:r.0-->";

    const owner = createOwner(null);
    const cursor = createHydrationCursor(source);
    const result = withHydrationCursor(cursor, () =>
      runWithOwner(owner, () => Portal({
        mount: target,
        get children() {
          return template("<span>Server dialog</span>").clone();
        }
      }))
    );

    appendValue(source, result);
    expect(source.childNodes).toHaveLength(2);
    expect(target.textContent).toBe("Server dialog");
    expect(target.querySelectorAll("span")).toHaveLength(1);
    disposeOwner(owner);
    expect(target.textContent).toBe("");
  });
});
