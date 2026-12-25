// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { hydrateToDOM, renderToDOM } from "@vynn/client";
import { createStateValue } from "@vynn/reactivity";

import { ConditionalPage } from "./conditional-rendering.fixture";

function createFixtureState() {
  return {
    visible: createStateValue(false),
    label: createStateValue("Open"),
  };
}

describe("compiled conditional JSX branches", () => {
  it("updates the active branch and disposes each previous branch exactly once", async () => {
    const state = createFixtureState();
    const onOpenDestroy = vi.fn();
    const onClosedDestroy = vi.fn();
    const host = document.createElement("div");
    const unmount = renderToDOM(
      () => (
        <ConditionalPage
          visible={state.visible}
          label={state.label}
          onOpenDestroy={onOpenDestroy}
          onClosedDestroy={onClosedDestroy}
        />
      ),
      host,
    );

    const section = host.querySelector("section")!;
    const firstClosed = host.querySelector("em")!;
    expect(section).not.toBeNull();
    expect(firstClosed.textContent).toBe("Closed");

    state.visible.value = true;

    await vi.waitFor(() => {
      expect(host.querySelector("span")?.textContent).toBe("Open");
    });
    const firstOpen = host.querySelector<HTMLSpanElement>("span")!;

    expect(host.querySelector("section")).toBe(section);
    expect(firstClosed.parentNode).toBeNull();
    expect(onClosedDestroy).toHaveBeenCalledOnce();

    state.label.value = "Updated";
    await vi.waitFor(() => expect(firstOpen?.textContent).toBe("Updated"));
    expect(onOpenDestroy).not.toHaveBeenCalled();

    state.visible.value = false;

    await vi.waitFor(() => {
      expect(host.querySelector("em")?.textContent).toBe("Closed");
    });
    const secondClosed = host.querySelector<HTMLElement>("em")!;

    expect(firstOpen?.parentNode).toBeNull();
    expect(secondClosed).not.toBe(firstClosed);
    expect(onOpenDestroy).toHaveBeenCalledOnce();

    unmount();

    expect(host.childNodes).toHaveLength(0);
    expect(onClosedDestroy).toHaveBeenCalledTimes(2);
    expect(onOpenDestroy).toHaveBeenCalledOnce();
  });

  it("hydrates the server branch and keeps the section node across branch changes", async () => {
    const state = createFixtureState();
    const onOpenDestroy = vi.fn();
    const onClosedDestroy = vi.fn();
    const host = document.createElement("div");
    host.innerHTML = '<section><em data-branch="closed">Closed</em><!--$v0--></section>';

    const serverSection = host.querySelector("section")!;
    const serverClosed = host.querySelector("em")!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unmount = hydrateToDOM(
      () => (
        <ConditionalPage
          visible={state.visible}
          label={state.label}
          onOpenDestroy={onOpenDestroy}
          onClosedDestroy={onClosedDestroy}
        />
      ),
      host,
    );

    expect(host.querySelector("section")).toBe(serverSection);
    expect(host.querySelector("em")).toBe(serverClosed);
    expect(warn).not.toHaveBeenCalled();

    state.visible.value = true;

    await vi.waitFor(() => {
      expect(host.querySelector("span")?.textContent).toBe("Open");
    });
    const open = host.querySelector<HTMLSpanElement>("span")!;

    expect(host.querySelector("section")).toBe(serverSection);
    expect(serverClosed.parentNode).toBeNull();
    expect(onClosedDestroy).toHaveBeenCalledOnce();

    state.visible.value = false;

    await vi.waitFor(() => {
      expect(host.querySelector("em")?.textContent).toBe("Closed");
    });
    const closed = host.querySelector<HTMLElement>("em")!;

    expect(open?.parentNode).toBeNull();
    expect(closed).not.toBe(serverClosed);
    expect(onOpenDestroy).toHaveBeenCalledOnce();

    unmount();
    warn.mockRestore();

    expect(host.childNodes).toHaveLength(0);
    expect(onClosedDestroy).toHaveBeenCalledTimes(2);
    expect(onOpenDestroy).toHaveBeenCalledOnce();
  });
});
