// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { createContentSlot, dynamicContent, mount, type RenderValue } from "@vynn-next/render";
import { $renderEffectInternal } from "@vynn-new/reactivity";
import { $params, $search } from "../src/params.js";
import { createMemoryHistory } from "../src/history.js";
import { createRouter } from "../src/create-router.js";
import { Router } from "../src/router.js";
import { Link } from "../src/link.js";
import { RouterRedirectSignal } from "../src/redirect.js";
import type { RouterInstance, StandardSchemaV1 } from "../src/types.js";

const text = (value: string) => () => document.createTextNode(value);

function renderRouter(router: RouterInstance) {
  const container = document.createElement("div");
  const root = mount(() => Router({ router }), container);
  return { container, root };
}

describe("VRE2 route lifecycle", () => {
  it("keeps the previous page until an async route guard resolves", async () => {
    let resolve!: () => void;
    const guard = vi.fn(() => new Promise<void>(done => { resolve = done; }));
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const router = createRouter({
      history,
      routes: [
        { path: "/", component: text("Home") },
        { path: "/private", component: text("Private"), beforeLoad: guard }
      ]
    });
    const { container, root } = renderRouter(router);

    expect(container.textContent).toBe("Home");
    router.navigate("/private");

    expect(router.state.navigation.status).toBe("pending");
    // RouteView commits the destination branch before its guard settles.
    expect(container.textContent).toBe("");
    await vi.waitFor(() => expect(guard).toHaveBeenCalledOnce());

    resolve();
    await vi.waitFor(() => expect(container.textContent).toBe("Private"));
    expect(router.state.navigation.status).toBe("idle");

    root.dispose();
    router.dispose();
  });

  it("keeps the shared layout mounted while nested routes navigate", async () => {
    let router!: RouterInstance;
    const layout = ({ children }: { children?: RenderValue }) => {
      const main = document.createElement("main");
      const nav = document.createElement("nav");
      nav.append(Link({ href: "/about", children: "About" }));
      const outlet = document.createElement("section");
      outlet.dataset.outlet = "true";
      const content = createContentSlot(outlet);

      // Simulate a compiler template effect that re-runs when the location
      // changes. The child outlet must belong to the stable route Owner, not
      // to this transient effect computation.
      $renderEffectInternal(() => {
        router.state.location.pathname;
        content.set(() => children ?? null);
      });

      main.append(nav, outlet);
      return main;
    };
    const page = (name: string) => () => {
      const element = document.createElement("p");
      element.dataset.page = name.toLowerCase();
      element.textContent = name;
      return element;
    };
    const history = createMemoryHistory({ initialEntries: ["/"] });
    router = createRouter({
      history,
      routes: [{
        path: "/",
        component: layout,
        children: [
          { path: "/", component: page("Home") },
          { path: "about", component: page("About") }
        ]
      }]
    });
    const { container, root } = renderRouter(router);
    const originalLayout = container.querySelector("main");
    const originalNav = container.querySelector("nav");
    const originalLink = container.querySelector("nav a");
    const originalOutlet = container.querySelector("section[data-outlet]");

    expect(container.querySelector('[data-page="home"]')?.textContent).toBe("Home");
    container.querySelector<HTMLAnchorElement>('a[href="/about"]')!.click();

    await vi.waitFor(() => {
      expect(container.querySelector('[data-page="about"]')?.textContent).toBe("About");
    });
    expect(container.querySelector("main")).toBe(originalLayout);
    expect(container.querySelector("nav")).toBe(originalNav);
    expect(container.querySelector("nav a")).toBe(originalLink);
    expect(container.querySelector("section[data-outlet]")).toBe(originalOutlet);
    expect(container.querySelector('[data-page="home"]')).toBeNull();

    router.navigate("/");
    await vi.waitFor(() => {
      expect(container.querySelector('[data-page="home"]')?.textContent).toBe("Home");
    });
    expect(container.querySelector("main")).toBe(originalLayout);
    expect(container.querySelector("nav")).toBe(originalNav);
    expect(container.querySelector("nav a")).toBe(originalLink);
    expect(container.querySelector("section[data-outlet]")).toBe(originalOutlet);

    root.dispose();
    router.dispose();
  });

  it("handles a guard redirect as router control flow without rejecting its resource", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const router = createRouter({
      history,
      routes: [
        { path: "/", component: text("Home") },
        {
          path: "/private",
          component: text("Private"),
          beforeLoad: () => {
            throw new RouterRedirectSignal("/about", 302);
          }
        },
        { path: "/about", component: text("About") }
      ]
    });
    const { container, root } = renderRouter(router);

    router.navigate("/private");
    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe("/about");
      expect(container.textContent).toBe("About");
    });
    expect(router.state.navigation.status).toBe("idle");

    root.dispose();
    router.dispose();
  });

  it("aborts a route guard when its route Owner is replaced", async () => {
    let signal: AbortSignal | undefined;
    let resolve!: () => void;
    const guard = vi.fn(({ signal: current }: { signal: AbortSignal }) => {
      signal = current;
      return new Promise<void>(done => { resolve = done; });
    });
    const history = createMemoryHistory();
    const router = createRouter({
      history,
      routes: [
        { path: "/", component: text("Home") },
        { path: "/slow", component: text("Slow"), beforeLoad: guard },
        { path: "/done", component: text("Done") }
      ]
    });
    const { container, root } = renderRouter(router);

    router.navigate("/slow");
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal?.aborted).toBe(false);

    router.navigate("/done");
    expect(signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(container.textContent).toBe("Done"));

    resolve();
    await Promise.resolve();
    expect(container.textContent).toBe("Done");
    root.dispose();
    router.dispose();
  });

  it("runs nested guards from parent to child", async () => {
    let releaseParent!: () => void;
    let releaseChild!: () => void;
    const order: string[] = [];
    const parentGuard = vi.fn(async () => {
      order.push("parent");
      await new Promise<void>(done => { releaseParent = done; });
    });
    const childGuard = vi.fn(async () => {
      order.push("child");
      await new Promise<void>(done => { releaseChild = done; });
    });
    const history = createMemoryHistory({ initialEntries: ["/private"] });
    const router = createRouter({
      history,
      routes: [{
        path: "/",
        component: ({ children }) => children ?? null,
        beforeLoad: parentGuard,
        children: [{
          path: "private",
          component: text("Private"),
          beforeLoad: childGuard
        }]
      }]
    });
    const { container, root } = renderRouter(router);

    await vi.waitFor(() => expect(parentGuard).toHaveBeenCalledOnce());
    expect(childGuard).not.toHaveBeenCalled();
    expect(order).toEqual(["parent"]);

    releaseParent();
    await vi.waitFor(() => expect(childGuard).toHaveBeenCalledOnce());
    expect(order).toEqual(["parent", "child"]);

    releaseChild();
    await vi.waitFor(() => expect(container.textContent).toBe("Private"));
    expect(router.state.navigation.status).toBe("idle");
    root.dispose();
    router.dispose();
  });

  it("does not rerun a route guard for parameter-only navigation", async () => {
    const locations: string[] = [];
    const guard = vi.fn(({ location }: { location: { pathname: string } }) => {
      locations.push(location.pathname);
    });
    const history = createMemoryHistory({ initialEntries: ["/items/1"] });
    const router = createRouter({
      history,
      routes: [{
        path: "/items/:id",
        beforeLoad: guard,
        component: () => dynamicContent(() =>
          document.createTextNode(String($params.id))
        )
      }]
    });
    const { container, root } = renderRouter(router);

    await vi.waitFor(() => expect(container.textContent).toBe("1"));
    expect(guard).toHaveBeenCalledOnce();

    router.navigate("/items/2");
    await vi.waitFor(() => expect(container.textContent).toBe("2"));
    expect(guard).toHaveBeenCalledOnce();
    expect(locations).toEqual(["/items/1"]);

    root.dispose();
    router.dispose();
  });

  it("provides Standard Schema output through $search and revalidates query changes", async () => {
    const schema: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "vynn-router-test",
        validate(value) {
          const input = value as Record<string, unknown>;
          return { value: { page: Number(input.page ?? "1"), tags: input.tag ?? "" } };
        }
      }
    };
    const history = createMemoryHistory({ initialEntries: ["/search?page=2&tag=alpha"] });
    const router = createRouter({
      history,
      routes: [{
        path: "/search",
        search: schema,
        component: () => dynamicContent(() =>
          document.createTextNode(String($search.page) + ":" + String($search.tags))
        )
      }]
    });
    const { container, root } = renderRouter(router);

    await vi.waitFor(() => expect(container.textContent).toBe("2:alpha"));
    router.navigate("/search?page=3&tag=beta");
    await vi.waitFor(() => expect(container.textContent).toBe("3:beta"));
    expect(router.state.navigation.status).toBe("idle");

    root.dispose();
    router.dispose();
  });
});
