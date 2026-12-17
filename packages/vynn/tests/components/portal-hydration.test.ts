// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { PORTAL_END_SSR_MARKER, PORTAL_START_SSR_MARKER } from "@vynn/render/internal/const";
import { hydrateToDOM } from "@vynn/client";
import { Portal } from "../../src/components/portal";
import { $staticTemplate } from "@vynn/render/internal/render/$template";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("components/portal.ts hydration", () => {
  it("reuses server marker ranges and replaces their contents after hydration", () => {
    const container = document.createElement("div");
    container.innerHTML =
      "<main><aside>" +
      "<!--" + PORTAL_START_SSR_MARKER + ":0.-->First from server<!--" + PORTAL_END_SSR_MARKER + ":0.-->" +
      "<!--" + PORTAL_START_SSR_MARKER + ":01-->Second from server<!--" + PORTAL_END_SSR_MARKER + ":01-->" +
      "</aside></main>";
    document.body.append(container);

    const createRoot = $staticTemplate<HTMLElement>(
      "<main><aside>" +
      "<!--" + PORTAL_START_SSR_MARKER + ":0.-->First from server<!--" + PORTAL_END_SSR_MARKER + ":0.-->" +
      "<!--" + PORTAL_START_SSR_MARKER + ":01-->Second from server<!--" + PORTAL_END_SSR_MARKER + ":01-->" +
      "</aside></main>",
    );

    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    const unmount = hydrateToDOM(() => {
      const root = createRoot();
      const mount = root.querySelector("aside")!;

      Portal({ mount, children: "First from client" });
      Portal({ mount, children: "Second from client" });

      return root;
    }, container);

    const mount = container.querySelector("aside")!;
    const comments = Array.from(mount.childNodes).filter(
      (node): node is Comment => node.nodeType === Node.COMMENT_NODE,
    );
    const [firstStart, firstEnd, secondStart, secondEnd] = comments;

    expect(mount.textContent).toBe("First from serverSecond from server");

    while (frames.length > 0) {
      frames.shift()!(0);
    }

    expect(mount.textContent).toBe("First from clientSecond from client");
    expect(mount.childNodes[0]).toBe(firstStart);
    expect(mount.childNodes[2]).toBe(firstEnd);
    expect(mount.childNodes[3]).toBe(secondStart);
    expect(mount.childNodes[5]).toBe(secondEnd);

    unmount();

    expect(firstStart.parentNode).toBeNull();
    expect(firstEnd.parentNode).toBeNull();
    expect(secondStart.parentNode).toBeNull();
    expect(secondEnd.parentNode).toBeNull();
  });
});
