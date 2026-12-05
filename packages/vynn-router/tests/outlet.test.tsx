import { afterEach, describe, expect, it, vi } from "vitest";
import { onDestroy } from "vynn";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";
import type { Route } from "../src/types";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

describe("route outlet reconciliation", () => {
  it("keeps a parent layout mounted while switching between child routes", () => {
    let layoutRenders = 0;
    const layout: Route["component"] = (props) => {
      layoutRenders++;
      return <main><h1>Account</h1>{props.children}</main>;
    };
    const routes: Route[] = [
      {
        path: "/",
        component: (props) => <>{props.children}</>,
        children: [
          {
            path: "account",
            component: layout,
            children: [
              { path: "profile", component: () => <p>Profile</p> },
              { path: "settings", component: () => <p>Settings</p> },
            ],
          },
        ],
      },
    ];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/account/profile"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    const initialLayout = host.querySelector("main");

    expect(host.textContent).toContain("Profile");
    expect(layoutRenders).toBe(1);

    router.navigate("/account/settings");

    expect(host.querySelector("main")).toBe(initialLayout);
    expect(host.textContent).toContain("Settings");
    expect(host.textContent).not.toContain("Profile");
    expect(layoutRenders).toBe(1);

    router.dispose();
  });

  it("runs nested route guards from parent to child before rendering each route", async () => {
    const events: string[] = [];
    let finishParentGuard!: () => void;

    const routes: Route[] = [
      {
        path: "/account",
        beforeLoad: async () => {
          events.push("parent:guard:start");
          await new Promise<void>((resolve) => {
            finishParentGuard = resolve;
          });
          events.push("parent:guard:complete");
        },
        component: (props) => {
          events.push("parent:render");
          return <main>{props.children}</main>;
        },
        children: [
          {
            path: "settings",
            beforeLoad: () => {
              events.push("child:guard");
            },
            component: () => {
              events.push("child:render");
              return <p>Settings</p>;
            },
          },
        ],
      },
    ];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/account/settings"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    await vi.waitFor(() => expect(events).toContain("parent:guard:start"));
    expect(router.state.navigation.status).toBe("pending");
    expect(router.state.navigation.location?.pathname).toBe("/account/settings");
    expect(events).toEqual(["parent:guard:start"]);
    expect(host.textContent).not.toContain("Settings");

    finishParentGuard();

    await vi.waitFor(() => expect(host.textContent).toContain("Settings"));
    expect(events).toEqual([
      "parent:guard:start",
      "parent:guard:complete",
      "parent:render",
      "child:guard",
      "child:render",
    ]);
    expect(router.state.navigation.status).toBe("idle");
    expect(router.state.navigation.location).toBeNull();

    router.dispose();
  });

  it("stays pending across a lazy preload and the destination route guard", async () => {
    let finishPreload!: () => void;
    let finishGuard!: () => void;
    let guardStarted = false;

    const lazyDashboard = (() => <p>Dashboard</p>) as Route["component"] & {
      preload?: () => Promise<void>;
    };
    lazyDashboard.preload = () =>
      new Promise<void>((resolve) => {
        finishPreload = resolve;
      });

    const router = createRouter({
      routes: [
        { path: "/", component: () => <p>Home</p> },
        {
          path: "/dashboard",
          beforeLoad: async () => {
            guardStarted = true;
            await new Promise<void>((resolve) => {
              finishGuard = resolve;
            });
          },
          component: lazyDashboard,
        },
      ],
      history: createMemoryHistory(),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    router.navigate("/dashboard");

    expect(router.state.navigation.status).toBe("pending");
    expect(router.state.navigation.location?.pathname).toBe("/dashboard");
    expect(host.textContent).toBe("Home");

    finishPreload();
    await vi.waitFor(() => expect(guardStarted).toBe(true));
    expect(router.state.navigation.status).toBe("pending");
    expect(router.state.navigation.location?.pathname).toBe("/dashboard");

    finishGuard();
    await vi.waitFor(() => expect(host.textContent).toBe("Dashboard"));
    expect(router.state.navigation.status).toBe("idle");
    expect(router.state.navigation.location).toBeNull();

    router.dispose();
  });

  it("aborts a pending route guard when navigation leaves its route", async () => {
    let guardSignal: AbortSignal | undefined;
    let finishGuard!: () => void;

    const routes: Route[] = [
      {
        path: "/protected",
        beforeLoad: ({ signal }) => {
          guardSignal = signal;
          return new Promise<void>((resolve) => {
            finishGuard = resolve;
          });
        },
        component: () => <p>Protected</p>,
      },
      {
        path: "/public",
        component: () => <p>Public</p>,
      },
    ];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/protected"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    await vi.waitFor(() => expect(guardSignal).toBeDefined());
    expect(guardSignal?.aborted).toBe(false);
    expect(router.state.navigation.status).toBe("pending");
    expect(host.textContent).not.toContain("Protected");

    router.navigate("/public");

    expect(guardSignal?.aborted).toBe(true);
    expect(host.textContent).toBe("Public");
    expect(router.state.navigation.status).toBe("idle");

    finishGuard();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(host.textContent).toBe("Public");
    router.dispose();
  });

  it("resets scroll for pathname navigation but preserves it for query-only updates", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const router = createRouter({
      routes: [
        { path: "/first", component: () => <p>First</p> },
        { path: "/second", component: () => <p>Second</p> },
      ],
      url: "/first",
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    router.navigate("/second");

    await vi.waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 0));
    expect(host.textContent).toBe("Second");

    const callsAfterPathChange = scrollTo.mock.calls.length;
    router.navigate("/second?filter=active");
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    expect(scrollTo).toHaveBeenCalledTimes(callsAfterPathChange);
    router.dispose();
    scrollTo.mockRestore();
  });

  it("waits for an asynchronous route guard before scrolling to a hash target", async () => {
    let finishGuard!: () => void;
    let guardStarted = false;
    const scrollIntoView = vi.fn();
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");

    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });

    const router = createRouter({
      routes: [
        { path: "/source", component: () => <p>Source</p> },
        {
          path: "/destination",
          beforeLoad: async () => {
            guardStarted = true;
            await new Promise<void>((resolve) => {
              finishGuard = resolve;
            });
          },
          component: () => <section id="delayed-target">Destination</section>,
        },
      ],
      url: "/source",
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    router.navigate("/destination#delayed-target");

    await vi.waitFor(() => expect(guardStarted).toBe(true));
    expect(host.querySelector("#delayed-target")).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();

    finishGuard();

    await vi.waitFor(() => expect(host.querySelector("#delayed-target")).not.toBeNull());
    await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce());

    router.dispose();
    if (descriptor) {
      Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
    } else {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("renders the configured not-found component when no route matches", () => {
    const routes: Route[] = [{ path: "/", component: () => <p>Home</p> }];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/missing"] }),
      notFound: () => <p>Not found</p>,
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.textContent).toBe("Not found");
    router.dispose();
  });

  it("disposes the outgoing route owner before replacing its DOM", () => {
    let disposed = 0;
    const routes: Route[] = [
      {
        path: "/first",
        component: () => {
          onDestroy(() => disposed++);
          return <p>First</p>;
        },
      },
      { path: "/second", component: () => <p>Second</p> },
    ];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/first"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);
    router.navigate("/second");

    expect(disposed).toBe(1);
    expect(host.textContent).toBe("Second");
    router.dispose();
  });

  it("switches between routes whose root fragments contain nested components", () => {
    const FirstContent = () => <p>First page content</p>;
    const SecondContent = () => <p>Second page content</p>;
    const router = createRouter({
      routes: [
        {
          path: "/first",
          component: () => (
            <>
              <header>First</header>
              <FirstContent />
            </>
          ),
        },
        {
          path: "/second",
          component: () => (
            <>
              <header>Second</header>
              <SecondContent />
            </>
          ),
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/first"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.querySelector("header")?.textContent).toBe("First");
    expect(host.textContent).toContain("First page content");

    expect(() => {
      router.navigate("/second");
    }).not.toThrow();

    expect(host.querySelector("header")?.textContent).toBe("Second");
    expect(host.textContent).toContain("Second page content");
    expect(host.textContent).not.toContain("First page content");

    router.dispose();
  });


  it("keeps fragment layouts and nested route fragments mounted across repeated navigation", () => {
    const FirstContent = () => (
      <>
        <span>First child content</span>
        <i>First extra content</i>
      </>
    );
    const SecondContent = () => (
      <>
        <span>Second child content</span>
        <i>Second extra content</i>
      </>
    );
    const layout: Route["component"] = (props) => (
      <>
        <header>Account layout</header>
        <main>{props.children}</main>
        <footer>Persistent footer</footer>
      </>
    );
    const router = createRouter({
      routes: [
        {
          path: "/account",
          component: layout,
          children: [
            {
              path: "first",
              component: () => (
                <>
                  <h1>First route</h1>
                  <FirstContent />
                </>
              ),
            },
            {
              path: "second",
              component: () => (
                <>
                  <h1>Second route</h1>
                  <SecondContent />
                </>
              ),
            },
          ],
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/account/first"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.textContent).toContain("First route");
    expect(host.textContent).toContain("First child content");
    expect(host.querySelector("header")?.textContent).toBe("Account layout");
    expect(host.querySelector("footer")?.textContent).toBe("Persistent footer");

    router.navigate("/account/second");

    expect(host.textContent).toContain("Second route");
    expect(host.textContent).toContain("Second child content");
    expect(host.textContent).not.toContain("First route");
    expect(host.querySelector("header")?.textContent).toBe("Account layout");
    expect(host.querySelector("footer")?.textContent).toBe("Persistent footer");

    router.navigate("/account/first");

    expect(host.textContent).toContain("First route");
    expect(host.textContent).toContain("First child content");
    expect(host.textContent).not.toContain("Second route");

    router.navigate("/account/second");

    expect(host.textContent).toContain("Second route");
    expect(host.textContent).toContain("Second extra content");
    expect(host.textContent).not.toContain("First route");

    router.dispose();
  });

  it("switches between fragment, element, and fragment route roots", () => {
    const router = createRouter({
      routes: [
        {
          path: "/fragment-one",
          component: () => (
            <>
              <header>Fragment one</header>
              <p>First body</p>
            </>
          ),
        },
        {
          path: "/element",
          component: () => <main>Element route</main>,
        },
        {
          path: "/fragment-two",
          component: () => (
            <>
              <h1>Fragment two</h1>
              <p>Second body</p>
              <small>Trailing node</small>
            </>
          ),
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/fragment-one"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    router.navigate("/element");
    expect(host.textContent).toBe("Element route");
    expect(host.querySelector("main")).not.toBeNull();

    router.navigate("/fragment-two");
    expect(host.textContent).toBe("Fragment twoSecond bodyTrailing node");
    expect(host.querySelector("h1")).not.toBeNull();
    expect(host.querySelector("small")).not.toBeNull();

    router.navigate("/fragment-one");
    expect(host.textContent).toBe("Fragment oneFirst body");
    expect(host.querySelector("header")?.textContent).toBe("Fragment one");
    expect(host.querySelector("small")).toBeNull();

    router.dispose();
  });

});
