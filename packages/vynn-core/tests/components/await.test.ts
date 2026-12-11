// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { Await } from "../../src/components/await";
import { renderToDOM } from "../../src/client/render-to-dom";
import { $insert } from "../../src/render/$insert";
import { $for } from "../../src/render/$for";
import { $children } from "../../src/render/render-slot";
import { $state } from "../../src/reactivity/state";
import { $store } from "../../src/reactivity/store";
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
      () => Await({
        fallback: "Loading",
        children: document.createTextNode("Ready"),
      }),
      container,
    );

    expect(container.textContent).toBe("Ready");

    unmount();
    expect(container.textContent).toBe("");
  });

  it("shows the fallback when a child directly reads a pending async store", async () => {
    const container = document.createElement("div");
    let resolveInitial!: (value: { results: Array<{ name: string }> }) => void;
    let initializerCalls = 0;

    const initial = new Promise<{ results: Array<{ name: string }> }>(resolve => {
      resolveInitial = resolve;
    });

    const unmount = renderToDOM(() => {
      const pokeDex = $store(async () => {
        initializerCalls++;
        return initial;
      });

      const props: { fallback: string; children: JSX.Element } = {
        fallback: "Loading",
        get children() {
          return $children(this, () => pokeDex.results.map(({ name }) => {
            const row = document.createElement("span");
            row.textContent = name;
            return row;
          })) as unknown as JSX.Element;
        },
      };

      return Await(props);
    }, container);

    expect(initializerCalls).toBe(1);
    expect(container.textContent).toBe("Loading");

    resolveInitial({ results: [{ name: "bulbasaur" }, { name: "ivysaur" }] });
    await initial;
    await flushUpdates();

    expect(container.textContent).toBe("bulbasaurivysaur");

    unmount();
  });

  it("updates a keyed list when an async store refreshes inside Await", async () => {
    const container = document.createElement("div");
    const revision = $state(0);
    const resolvers: Array<((value: { results: Array<{ id: string; name: string }> }) => void) | undefined> = [];

    const unmount = renderToDOM(() => {
      const pokeDex = $store(async () => {
        const current = revision.value;
        return new Promise<{ results: Array<{ id: string; name: string }> }>(resolve => {
          resolvers[current] = resolve;
        });
      });

      const props: { fallback: string; children: JSX.Element } = {
        fallback: "Loading",
        get children() {
          return $children(this, () =>
            $for(
              () => pokeDex.results,
              item => {
                const row = document.createElement("span");
                $insert(row, () => item.value.name);
                return row;
              },
              item => item.id,
            ) as unknown as JSX.Element,
          ) as unknown as JSX.Element;
        },
      };

      return Await(props);
    }, container);

    expect(container.textContent).toBe("Loading");
    resolvers[0]!({
      results: [
        { id: "1", name: "Bulbasaur" },
        { id: "2", name: "Ivysaur" },
      ],
    });
    await flushUpdates();

    expect(container.textContent).toBe("BulbasaurIvysaur");

    revision.value = 1;
    await flushUpdates();
    expect(resolvers[1]).toBeTypeOf("function");

    resolvers[1]!({
      results: [
        { id: "3", name: "Charmander" },
        { id: "4", name: "Squirtle" },
      ],
    });
    await flushUpdates();

    expect(container.textContent).toBe("CharmanderSquirtle");

    unmount();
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

      return Await({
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

      const outerChildren = (() => Await({
        fallback: "Inner loading",
        children: innerChildren,
      })) as unknown as JSX.Element;

      return Await({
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

      return Await({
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

      return Await({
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

});
