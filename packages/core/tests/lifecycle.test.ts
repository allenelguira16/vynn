/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { renderToDOM } from "../src/client/render-to-dom";
import { createContext } from "../src/components/provider-context";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { getOwner, type Owner } from "../src/life-cycle/owner";
import { onMount } from "../src/life-cycle/on-mount";
import { $cmpnt } from "../src/render/component";
import { $if } from "../src/render/flow";
import { $insert } from "../src/render/insert";
import { $state } from "../src/reactivity/state";

describe("component lifecycle and context", () => {
  it("runs onMount after its rendered nodes have been inserted and cleans up on disposal", () => {
    const target = document.createElement("main");
    const events: string[] = [];

    const App = $cmpnt(() => {
      onMount(() => {
        events.push("mount:" + target.textContent);
        return () => { events.push("mount-cleanup"); };
      });

      onDestroy(() => { events.push("destroy"); });
      return "mounted";
    });

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("mounted");
    expect(events).toEqual(["mount:mounted"]);

    dispose();

    expect(events).toEqual(["mount:mounted", "mount-cleanup", "destroy"]);
  });

  it("resolves context through the owner tree for lazy child content", () => {
    const [Provider, useValue] = createContext<string>();
    const Child = $cmpnt(() => useValue());
    const target = document.createElement("main");

    const ProviderScope = $cmpnt(() => {
      Provider({ value: "from-provider", children: null });
      return Child();
    });
    const App = () => ProviderScope();

    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("from-provider");
    dispose();
  });

  it("runs onDestroy with the disposing component owner active", () => {
    const target = document.createElement("main");
    let componentOwner: Owner | null = null;
    let destroyOwner: Owner | null = null;

    const App = $cmpnt(() => {
      componentOwner = getOwner();
      onDestroy(() => {
        destroyOwner = getOwner();
      });
      return document.createTextNode("app");
    });

    const dispose = renderToDOM(App, target);
    expect(componentOwner).not.toBeNull();

    dispose();

    expect(destroyOwner).toBe(componentOwner);
  });

  it("runs onMount for a component inserted by a later conditional commit", () => {
    const target = document.createElement("main");
    const visible = $state(false);
    const events: string[] = [];

    const Child = $cmpnt(() => {
      onMount(() => { events.push("mounted"); });
      return document.createTextNode("child");
    });

    const App = $cmpnt(() => {
      const container = document.createElement("section");
      $insert(container, () => $if(() => visible.value, () => Child()));
      return container;
    });

    const dispose = renderToDOM(App, target);
    expect(events).toEqual([]);

    visible.value = true;

    expect(target.textContent).toBe("child");
    expect(events).toEqual(["mounted"]);
    dispose();
  });

  it("runs nested mount callbacks before their parent callback", () => {
    const target = document.createElement("main");
    const order: string[] = [];

    const Child = $cmpnt(() => {
      onMount(() => { order.push("child"); });
      return "child";
    });

    const Parent = $cmpnt(() => {
      onMount(() => { order.push("parent"); });
      return Child();
    });

    const dispose = renderToDOM(Parent, target);

    expect(order).toEqual(["child", "parent"]);
    dispose();
  });
});
