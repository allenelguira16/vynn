// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { Await } from "../../src/components/await";
import { renderToDOM } from "@vynn/client";
import { $mount, $insert } from "@vynn/render";
import { $state, onDestroy } from "@vynn/reactivity";
import type { JSX } from "../../src/types/jsx";

async function flushUpdates(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("components/await.ts", () => {
  it("renders its children when they do not suspend", () => {
    const container = document.createElement("div");

    const unmount = renderToDOM(
      () => $mount(Await, {
        fallback: "Loading",
        children: document.createTextNode("Ready"),
      }),
      container,
    );

    expect(container.textContent).toBe("Ready");

    unmount();
    expect(container.textContent).toBe("");
  });

  it("shows the fallback until an async state value resolves", async () => {
    const container = document.createElement("div");
    let resolveValue!: (value: string) => void;

    const pendingValue = new Promise<string>((resolve) => {
      resolveValue = resolve;
    });

    const unmount = renderToDOM(() => {
      const value = $state(() => pendingValue);
      const children = (() => {
        const output = document.createElement("span");
        $insert(output, () => value.value);
        return output;
      }) as unknown as JSX.Element;

      return $mount(Await, {
        fallback: "Loading",
        children,
      });
    }, container);

    expect(container.textContent).toBe("Loading");

    resolveValue("Loaded");
    await pendingValue;
    await flushUpdates();

    expect(container.textContent).toBe("Loaded");

    unmount();
  });

  it("shows the inner fallback for a pending nested Await", async () => {
    const container = document.createElement("div");
    let resolveInner!: (value: string) => void;
    const innerPromise = new Promise<string>(resolve => {
      resolveInner = resolve;
    });

    const unmount = renderToDOM(() => {
      const innerValue = $state(() => innerPromise);
      const innerChildren = (() => {
        const output = document.createElement("span");
        $insert(output, () => innerValue.value);
        return output;
      }) as unknown as JSX.Element;

      const outerChildren = (() => $mount(Await, {
        fallback: "Inner loading",
        children: innerChildren,
      })) as unknown as JSX.Element;

      return $mount(Await, {
        fallback: "Outer loading",
        children: outerChildren,
      });
    }, container);

    expect(container.textContent).toBe("Inner loading");

    resolveInner("Inner ready");
    await innerPromise;
    await flushUpdates();

    expect(container.textContent).toBe("Inner ready");
    unmount();
  });

  it("keeps resolved content visible during a refresh unless suspense is enabled", async () => {
    const container = document.createElement("div");
    const revision = $state(0);
    const resolvers: Array<(value: string) => void> = [];

    const unmount = renderToDOM(() => {
      const value = $state(() => {
        const current = revision.value;
        return new Promise<string>(resolve => {
          resolvers[current] = resolve;
        });
      });

      const children = (() => {
        const output = document.createElement("span");
        $insert(output, () => value.value);
        return output;
      }) as unknown as JSX.Element;

      return $mount(Await, {
        fallback: "Loading",
        children,
      });
    }, container);

    expect(container.textContent).toBe("Loading");

    resolvers[0]("First result");
    await flushUpdates();
    expect(container.textContent).toBe("First result");

    revision.value = 1;
    expect(container.textContent).toBe("First result");

    resolvers[1]("Second result");
    await flushUpdates();
    expect(container.textContent).toBe("Second result");

    unmount();
  });

  it("shows the fallback again on refresh when suspense is enabled", async () => {
    const container = document.createElement("div");
    const revision = $state(0);
    const resolvers: Array<(value: string) => void> = [];

    const unmount = renderToDOM(() => {
      const value = $state(() => {
        const current = revision.value;
        return new Promise<string>(resolve => {
          resolvers[current] = resolve;
        });
      });

      const children = (() => {
        const output = document.createElement("span");
        $insert(output, () => value.value);
        return output;
      }) as unknown as JSX.Element;

      return $mount(Await, {
        fallback: "Loading",
        suspense: true,
        children,
      });
    }, container);

    expect(container.textContent).toBe("Loading");

    resolvers[0]("First result");
    await flushUpdates();
    expect(container.textContent).toBe("First result");

    revision.value = 1;
    expect(container.textContent).toBe("Loading");

    resolvers[1]("Second result");
    await flushUpdates();
    expect(container.textContent).toBe("Second result");

    unmount();
  });

  it("disposes a kept-alive resolved child when unmounted during a pending refresh", async () => {
    const container = document.createElement("div");
    const revision = $state(0);
    const resolvers: Array<(value: string) => void> = [];
    const cleanup = vi.fn();

    const Child = () => {
      onDestroy(cleanup);
      const output = document.createElement("span");
      $insert(output, () => value.value);
      return output;
    };

    let value!: ReturnType<typeof $state<string>>;
    const unmount = renderToDOM(() => {
      value = $state(() => {
        const current = revision.value;
        return new Promise<string>((resolve) => {
          resolvers[current] = resolve;
        });
      });

      return $mount(Await, {
        fallback: "Loading",
        suspense: true,
        children: (() => $mount(Child)) as unknown as JSX.Element,
      });
    }, container);

    expect(container.textContent).toBe("Loading");
    expect(resolvers[0]).toBeDefined();

    resolvers[0]!("First result");
    await flushUpdates();
    await vi.waitFor(() => expect(container.textContent).toBe("First result"));
    expect(cleanup).not.toHaveBeenCalled();

    revision.value = 1;
    expect(container.textContent).toBe("Loading");
    expect(resolvers[1]).toBeDefined();

    unmount();

    expect(cleanup).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);

    resolvers[1]!("Late result");
    await flushUpdates();

    expect(container.childNodes).toHaveLength(0);
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
