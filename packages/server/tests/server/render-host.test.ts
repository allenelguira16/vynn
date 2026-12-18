import { describe, expect, it, vi } from "vitest";
import {
  createSSRAsync,
  createSSRNode,
  createSSRText,
  getRenderHost,
  resolveElementString,
  withRenderHost,
} from "@vynn/render";
import { createOwner, disposeOwner } from "@vynn/reactivity";
import { createSSRRenderHost } from "../../src/server/render-host";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "@vynn/render";

describe("@vynn/server RenderHost", () => {
  it("implements server node creation, traversal, insertion and removal", () => {
    const host = createSSRRenderHost();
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

  it("routes SSR attributes and raw HTML through the installed host", () => {
    const host = createSSRRenderHost();
    const element = host.nodes.createElement("div");

    host.attributes!.set(element, "title", "server attribute");
    host.attributes!.toggle(element, "hidden", true);
    host.attributes!.setHTML(element, "<strong>server html</strong>");

    expect(host.attributes!.getHTML(element)).toBe("<strong>server html</strong>");
    expect(host.attributes!.hasRawHTML(element)).toBe(true);
    expect(host.attributes!.hasChildren(element)).toBe(false);
    expect(host.attributes!.getHTML(element)).toContain("server html");

    host.attributes!.remove(element, "title");
    host.attributes!.toggle(element, "hidden", false);
    host.attributes!.setProperty(element, "runtimeOnly", true);
    expect(host.attributes!.hasRawHTML(element)).toBe(true);

    host.attributes!.setHTML(element, null);
    expect(host.attributes!.hasRawHTML(element)).toBe(false);
    expect((element as unknown as { attributes: Record<string, string> }).attributes).toEqual({});
  });

  it("uses host node creation in shared SSR text resolution", () => {
    const owner = createOwner(null);
    const host = createSSRRenderHost();
    const createText = vi.spyOn(host.nodes, "createText");

    const nodes = withRenderHost(owner, host, () => resolveElementString("server host text"));

    expect(nodes).toHaveLength(1);
    expect(host.nodes.kind(nodes[0] as object)).toBe("text");
    expect(host.nodes.text(nodes[0] as object)).toBe("server host text");
    expect(createText).toHaveBeenCalledWith("server host text");

    disposeOwner(owner);
  });

  it("isolates concurrent SSR hosts and preserves host context across deferred boundaries", async () => {
    const hosts: ReturnType<typeof getRenderHost>[] = [];

    const render = (value: string) =>
      renderToServer(() => {
        const host = getRenderHost();
        hosts.push(host);

        return createSSRAsync(
          () => [createSSRText("Loading " + value)],
          () => {
            expect(getRenderHost()).toBe(host);
            return [createSSRText("Ready " + value)];
          },
          [Promise.resolve()],
        ) as unknown as JSX.Element;
      }, "string");

    const [first, second] = await Promise.all([
      render("first"),
      render("second"),
    ]);

    expect(hosts).toHaveLength(2);
    expect(hosts[0]).not.toBe(hosts[1]);
    expect(first.body).toContain("Ready first");
    expect(first.body).not.toContain("second");
    expect(second.body).toContain("Ready second");
    expect(second.body).not.toContain("first");
  });

  it("installs a request-local host on the SSR root Owner", async () => {
    const result = await renderToServer(() => {
      expect(getRenderHost().platform).toBe("server");
      return createSSRNode("main") as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<main></main>");
  });
});
