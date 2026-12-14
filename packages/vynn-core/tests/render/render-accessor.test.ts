// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { renderToDOM } from "../../src/client/render-to-dom";
import { createContext } from "../../src/components/provider-context";
import { $cmpnt } from "../../src/render/$cmpnt";
import { $insert } from "../../src/render/$insert";
import { $for } from "../../src/render/$for";
import { $computed } from "../../src/reactivity/computed";
import { $state } from "../../src/reactivity/state";
import { onDestroy } from "../../src/life-cycle/on-destroy";
import { onMount } from "../../src/life-cycle/on-mount";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { NotReadyError } from "../../src/reactivity/async/not-ready-error";
import { $children } from "../../src/render/render-slot";
import type { JSX } from "../../src/types/jsx";

describe("parent-owned render accessors", () => {
  it("disposes a partially initialized component when its render throws", () => {
    const owner = createOwner();
    const cleanup = vi.fn();
    const mount = vi.fn();
    const Broken = $cmpnt(() => {
      onDestroy(cleanup);
      onMount(mount);
      throw new Error("component failed");
    });

    try {
      expect(() => runWithOwner(owner, () => Broken())).toThrow("component failed");
      expect(owner.children ?? []).toHaveLength(0);
      expect(owner.nodeCount).toBe(0);
      expect(cleanup).toHaveBeenCalledOnce();
      expect(mount).not.toHaveBeenCalled();
    } finally {
      disposeOwner(owner);
    }
  });

  it("disposes a partial children tree when its memoized factory suspends", () => {
    const owner = createOwner();
    const cleanup = vi.fn();
    const Child = $cmpnt(() => {
      onDestroy(cleanup);
      return document.createTextNode("partial");
    });
    const pending = new Promise<void>(() => undefined);
    const props = {};
    let children!: () => JSX.Element;

    try {
      runWithOwner(owner, () => {
        children = $children(props, () => {
          Child();
          throw new NotReadyError(pending);
        });
      });

      expect(() => runWithOwner(owner, children)).toThrow(NotReadyError);
      expect(cleanup).toHaveBeenCalledOnce();
      expect(owner.children ?? []).toHaveLength(0);
      expect(owner.nodeCount).toBe(0);
    } finally {
      disposeOwner(owner);
    }
  });

  it("updates a root accessor without allocating a DOM range", () => {
    const container = document.createElement("div");
    const value = $state("first");

    const unmount = renderToDOM(() => () => value.value, container);

    expect(container.childNodes).toHaveLength(1);
    expect(container.textContent).toBe("first");

    const previous = container.firstChild;
    value.value = "second";

    expect(container.childNodes).toHaveLength(1);
    expect(container.textContent).toBe("second");
    expect(container.firstChild).not.toBe(previous);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("retains an element child text node while its accessor changes", () => {
    const container = document.createElement("div");
    const value = $state("first");
    let parent!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      parent = document.createElement("div");
      $insert(parent, () => value.value);
      return parent;
    }, container);

    const text = parent.firstChild;
    expect(parent.textContent).toBe("first");

    value.value = "second";

    expect(parent.textContent).toBe("second");
    expect(parent.firstChild).toBe(text);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reuses its branch Owner across primitive insertion updates", () => {
    const owner = createOwner();
    const element = document.createElement("div");
    const value = $state("first");
    let cleanup!: () => void;

    try {
      runWithOwner(owner, () => {
        cleanup = $insert(element, () => value.value) as () => void;
      });

      const childCount = owner.children?.length ?? 0;
      expect(childCount).toBe(1);

      value.value = "second";
      expect(element.textContent).toBe("second");
      expect(owner.children?.length ?? 0).toBe(childCount);

      value.value = "third";
      expect(element.textContent).toBe("third");
      expect(owner.children?.length ?? 0).toBe(childCount);
    } finally {
      cleanup?.();
      disposeOwner(owner);
    }

    expect(element.childNodes).toHaveLength(0);
  });

  it("preserves provider context while resolving deferred children in an accessor result", () => {
    const container = document.createElement("div");
    const [Provider, useValue] = createContext<string>();
    const Child = $cmpnt(() => document.createTextNode(useValue()));
    let root!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("div");
      $insert(root, () => Provider({
        value: "provided",
        children: [() => Child()],
      }));
      return root;
    }, container);

    expect(root.textContent).toBe("provided");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("preserves provider context for deferred children returned by a component", () => {
    const container = document.createElement("div");
    const [Provider, useValue] = createContext<string>();
    const Child = $cmpnt(() => document.createTextNode(useValue()));
    const Parent = $cmpnt(() =>
      Provider({
        value: "provided",
        children: () => Child(),
      }),
    );

    const unmount = renderToDOM(() => Parent(), container);

    expect(container.textContent).toBe("provided");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("preserves provider context for a lazy child getter rendered by an insertion", () => {
    const container = document.createElement("div");
    const [Provider, useValue] = createContext<string>();
    const Child = $cmpnt(() => document.createTextNode(useValue()));
    const Parent = $cmpnt(() => {
      const root = document.createElement("div");

      $insert(root, () => Provider({
        value: "provided",
        get children() {
          return Child();
        },
      }));

      return root;
    });

    const unmount = renderToDOM(() => Parent(), container);

    expect(container.textContent).toBe("provided");

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("keeps a nested list factory stable while its accessor updates", () => {
    const container = document.createElement("div");
    const items = $state(["first", "second"]);
    const visible = $state(true);
    let factoryRuns = 0;
    let root!: HTMLUListElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("ul");
      $insert(root, () => {
        if (!visible.value) return "hidden";
        factoryRuns++;
        return $for(
          () => items.value,
          item => document.createTextNode(item.value),
        );
      });
      return root;
    }, container);

    expect(root.textContent).toBe("firstsecond");
    expect(factoryRuns).toBe(1);

    items.value = ["updated", "rows", "here"];
    expect(root.textContent).toBe("updatedrowshere");
    expect(factoryRuns).toBe(1);

    visible.value = false;
    expect(root.textContent).toBe("hidden");
    expect(factoryRuns).toBe(1);

    items.value = ["not", "mounted"];
    expect(root.textContent).toBe("hidden");
    expect(factoryRuns).toBe(1);

    visible.value = true;
    expect(root.textContent).toBe("notmounted");
    expect(factoryRuns).toBe(2);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("does not recreate an array-producing child factory while nested content is pending", async () => {
    const container = document.createElement("div");
    let finish!: () => void;
    const value = $computed(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return "ready";
    });
    let factoryRuns = 0;
    let root!: HTMLDivElement;

    const unmount = renderToDOM(() => {
      root = document.createElement("div");
      $insert(root, () => {
        factoryRuns++;
        return [() => document.createTextNode(value.value)];
      });
      return root;
    }, container);

    expect(root.textContent).toBe("");
    expect(factoryRuns).toBe(1);

    finish();
    await vi.waitFor(() => expect(root.textContent).toBe("ready"));
    expect(factoryRuns).toBe(1);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reconciles root arrays returned by a plain accessor", () => {
    const container = document.createElement("div");
    const first = document.createElement("a");
    const second = document.createElement("b");
    const third = document.createElement("i");
    const nodes = $state<Node[]>([first, second]);

    const unmount = renderToDOM(() => () => nodes.value, container);

    expect([...container.childNodes]).toEqual([first, second]);

    nodes.value = [second, third];
    expect([...container.childNodes]).toEqual([second, third]);

    nodes.value = [third, first];
    expect([...container.childNodes]).toEqual([third, first]);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("reconciles multiple dynamic accessors around stable root siblings", () => {
    const container = document.createElement("div");
    const first = $state("left");
    const second = $state("right");
    const staticNode = document.createElement("i");

    const unmount = renderToDOM(
      () => [
        () => first.value,
        staticNode,
        () => second.value,
      ],
      container,
    );

    expect([...container.childNodes]).toHaveLength(3);
    expect(container.textContent).toBe("leftright");

    first.value = "updated-left";
    expect(container.firstChild?.textContent).toBe("updated-left");
    expect(container.childNodes[1]).toBe(staticNode);

    second.value = "updated-right";
    expect(container.lastChild?.textContent).toBe("updated-right");
    expect(container.childNodes[1]).toBe(staticNode);

    unmount();
    expect(container.childNodes).toHaveLength(0);
  });

  it("keeps forwarded child components mounted while nested context state updates", () => {
    const container = document.createElement("div");
    const [NameProvider, useNameContext] = createContext<{ name: string }>();
    let childRuns = 0;
    let childCleanups = 0;
    let setName!: (value: string) => void;
    let input!: HTMLInputElement;

    const Input = $cmpnt(() => {
      childRuns++;
      const context = useNameContext();
      input = document.createElement("input");
      onDestroy(() => childCleanups++);
      return [input, () => context.name];
    });

    const Wrapper = $cmpnt((props: { children: JSX.Element }) => [
      () => props.children,
    ]);

    const Form = $cmpnt((props: { children: JSX.Element }) => {
      const name = $state("Ada");
      setName = (value) => {
        name.value = value;
      };

      return NameProvider({
        value: {
          get name() {
            return name.value;
          },
        },
        get children() {
          return Wrapper({
            get children() {
              return props.children;
            },
          });
        },
      });
    });

    const App = $cmpnt(() =>
      Form({
        get children() {
          return $children(this, () => Input());
        },
      }),
    );

    const unmount = renderToDOM(() => App(), container);
    const mountedInput = container.querySelector("input");

    expect(mountedInput).toBe(input);
    expect(container.textContent).toBe("Ada");
    expect(childRuns).toBe(1);

    setName("Grace");

    expect(container.textContent).toBe("Grace");
    expect(container.querySelector("input")).toBe(mountedInput);
    expect(childRuns).toBe(1);

    setName("Lin");

    expect(container.textContent).toBe("Lin");
    expect(container.querySelector("input")).toBe(mountedInput);
    expect(childRuns).toBe(1);

    unmount();

    expect(container.childNodes).toHaveLength(0);
    expect(childCleanups).toBe(1);
  });

});
