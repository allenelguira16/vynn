import { afterEach, describe, expect, it, vi } from "vitest";
import { $computed, isPending, onDestroy, runWithOwner } from "vynn";
import { renderToDOM } from "@vynn/client";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { Router } from "../src/router";
import type { Route, RouterInstance, RouterOptions } from "../src/types";

let unmount: (() => void) | undefined;
let restoreScrollIntoView: (() => void) | undefined;

const activeRouters = new Set<{ dispose(): void }>();

function createTrackedRouter<TContext = undefined>(
  options: RouterOptions<TContext>,
): RouterInstance<TContext> {
  const router = createRouter(options);
  activeRouters.add(router);
  return router;
}

afterEach(() => {
  const cleanupErrors: unknown[] = [];

  try {
    unmount?.();
  } catch (error) {
    cleanupErrors.push(error);
  }
  unmount = undefined;

  for (const router of activeRouters) {
    try {
      router.dispose();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  activeRouters.clear();

  try {
    restoreScrollIntoView?.();
  } catch (error) {
    cleanupErrors.push(error);
  }
  restoreScrollIntoView = undefined;

  document.body.replaceChildren();

  if (cleanupErrors.length === 1) {
    throw cleanupErrors[0];
  }
  if (cleanupErrors.length > 1) {
    throw new AggregateError(cleanupErrors, "Router test cleanup failed.");
  }
});

describe("route outlet reconciliation", () => {
  it("rerenders a fragment when an async computed settles inside a null-Owner read", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });

    function AsyncValue() {
      const value = $computed(async () => {
        await pending;
        return "Ready";
      });

      return (
        <>
          {runWithOwner(null, () => {
            try {
              return value.value;
            } catch (error) {
              if (isPending(value)) return "Pending";
              throw error;
            }
          })}
        </>
      );
    }

    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <AsyncValue />, host);

    expect(host.textContent).toBe("Pending");
    finish();
    await vi.waitFor(() => expect(host.textContent).toBe("Ready"));
  });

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
    const router = createTrackedRouter({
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
    let parentGuardSignal: AbortSignal | undefined;

    const routes: Route[] = [
      {
        path: "/account",
        beforeLoad: async ({ signal }) => {
          parentGuardSignal = signal;
          events.push("parent:guard:start");
          await new Promise<void>((resolve) => {
            finishParentGuard = resolve;
          });
          events.push(signal.aborted ? "parent:guard:complete:aborted" : "parent:guard:complete:active");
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
    const router = createTrackedRouter({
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

    await vi.waitFor(() => expect(events.some((event) => event.startsWith("parent:guard:complete:"))).toBe(true));
    expect(parentGuardSignal?.aborted).toBe(false);
    expect(events).toEqual(["parent:guard:start", "parent:guard:complete:active"]);
    await vi.waitFor(() => expect(host.textContent).toContain("Settings"));
    expect(events).toEqual([
      "parent:guard:start",
      "parent:guard:complete:active",
      "parent:render",
      "child:guard",
      "child:render",
    ]);
    expect(router.state.navigation.status).toBe("idle");
    expect(router.state.navigation.location).toBeNull();

    router.dispose();
  });

  it("keeps the route mounted while async search validation is pending", async () => {
    let validationStarted = false;
    let finishValidation!: () => void;

    const router = createTrackedRouter({
      routes: [
        {
          path: "/search",
          search: {
            "~standard": {
              version: 1,
              vendor: "test",
              validate: () =>
                new Promise((resolve) => {
                  validationStarted = true;
                  finishValidation = () => resolve({ value: { query: "vynn" } });
                }),
            },
          },
          component: () => <p>Search</p>,
        },
      ],
      history: createMemoryHistory({ initialEntries: ["/search?query=vynn"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    await vi.waitFor(() => expect(validationStarted).toBe(true));
    expect(host.textContent).not.toContain("Search");
    expect(router.state.navigation.status).toBe("pending");

    finishValidation();

    await vi.waitFor(() => expect(host.textContent).toContain("Search"));
    expect(router.state.navigation.status).toBe("idle");
    expect(router.state.navigation.location).toBeNull();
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

    const router = createTrackedRouter({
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
    const router = createTrackedRouter({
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
    const router = createTrackedRouter({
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
    restoreScrollIntoView = () => {
      if (descriptor) {
        Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
      } else {
        delete (Element.prototype as Partial<Element>).scrollIntoView;
      }
    };

    const router = createTrackedRouter({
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
  });

  it("renders the configured not-found component when no route matches", () => {
    const routes: Route[] = [{ path: "/", component: () => <p>Home</p> }];
    const router = createTrackedRouter({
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
    const router = createTrackedRouter({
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
});
