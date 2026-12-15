import { afterEach, describe, expect, it } from "vitest";
import { $computed, getOwner, __debugGetOwnerContextScope } from "vynn";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { Router } from "../src/router";
import { $params, $search } from "../src/params";
import { useRoutePath } from "../src/context";
import { $location } from "../src/location";
import { createRouter } from "../src/create-router";
import type { Route, StandardSchemaV1, RouterInstance, RouterOptions } from "../src/types";

let unmount: (() => void) | undefined;
const activeRouters = new Set<{ dispose(): void }>();

function createTestRouter<TContext = undefined>(
  options: RouterOptions<TContext>,
): RouterInstance<TContext> {
  const router = createRouter(options);
  activeRouters.add(router);
  return router;
}

afterEach(() => {
  const cleanup = unmount;
  unmount = undefined;

  try {
    cleanup?.();
  } finally {
    try {
      for (const router of activeRouters) {
        router.dispose();
      }
    } finally {
      activeRouters.clear();
      document.body.replaceChildren();
    }
  }
});

describe("reactive route params and search", () => {
  it("exposes decoded path params and single or repeated query values", () => {
    const routes: Route[] = [
      {
        path: "/users/:id",
        component: () => (
          <p>
            {String($params.id)}:{String($search.tab)}:{Array.isArray($search.tag) ? $search.tag.join(",") : String($search.tag ?? "")}
          </p>
        ),
      },
    ];
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(
      () => <Router url="/users/Allen%20Elguira?tab=posts&tag=solid&tag=vue" routes={routes} />,
      host,
    );

    expect(host.textContent).toBe("Allen Elguira:posts:solid,vue");
  });


  it("reads and tracks path params inside computed getters", () => {
    const router = createTestRouter({
      routes: [{
        path: "/users/:id",
        component: () => {
          const describeOwner = (owner: ReturnType<typeof getOwner>) => {
            const result: Array<{ id?: string; contextSize: number; parent?: string }> = [];
            let current = owner;
            while (current) {
              result.push({
                id: current.id,
                contextSize: current.context?.size ?? 0,
                parent: current.parent?.id,
              });
              current = current.parent;
            }
            return result;
          };
          console.log("[route-debug] before", {
            owner: describeOwner(getOwner()),
            contextScope: __debugGetOwnerContextScope() === undefined
              ? "undefined"
              : __debugGetOwnerContextScope() === null
                ? null
                : describeOwner(__debugGetOwnerContextScope()),
          });
          const id = $computed(() => {
            const scope = __debugGetOwnerContextScope();
            console.log("[route-debug] inside-before-context", {
              scope: scope === undefined ? "undefined" : scope === null ? null : describeOwner(scope),
              owner: getOwner(),
            });
            const path = useRoutePath();
            console.log("[route-debug] inside-after-context", { path });
            return $params.id;
          });
          const node = id as unknown as {
            parent?: ReturnType<typeof getOwner>;
            computedOwner?: ReturnType<typeof getOwner>;
          };
          console.log("[route-debug] computed-owner", {
            parent: describeOwner(node.parent ?? null),
            computedOwner: describeOwner(node.computedOwner ?? null),
          });
          return <p>{String(id.value)}</p>;
        },
      }],
      history: createMemoryHistory({ initialEntries: ["/users/42"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.textContent).toBe("42");

    router.navigate("/users/43");

    expect(host.textContent).toBe("43");
    router.dispose();
  });

  it("updates query keys declaratively and batches synchronous writes into one history entry", async () => {
    const history = createMemoryHistory({
      initialEntries: ["/users/42?tab=profile&remove=1&tag=legacy#details"],
    });
    const routes: Route[] = [
      {
        path: "/users/:id",
        component: () => (
          <>
            <p>
              {$location.hash}:{String($search.tab)}:{String($search.page ?? "1")}:
              {Array.isArray($search.tag) ? $search.tag.join(",") : String($search.tag ?? "")}
            </p>
            <button
              onClick={() => {
                $search.tab = "activity";
                $search.page = "2";
                $search.tag = ["router", "reactivity"];
                delete $search.remove;
              }}
            >
              Update search
            </button>
          </>
        ),
      },
    ];
    const router = createTestRouter({ routes, history });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.textContent).toContain("#details:profile:1:legacy");
    host.querySelector("button")?.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(router.state.location).toEqual({
      pathname: "/users/42",
      search: "?tab=activity&page=2&tag=router&tag=reactivity",
      hash: "#details",
    });
    expect(history.entries).toHaveLength(2);
    expect(history.location).toBe(
      "/users/42?tab=activity&page=2&tag=router&tag=reactivity#details",
    );
    expect(host.textContent).toContain("#details:activity:2:router,reactivity");

    router.dispose();
  });

  it("removes a query key when assigned undefined, an empty array, or deleted", async () => {
    const history = createMemoryHistory({
      initialEntries: ["/users/42?tab=profile&mode=dark&tag=old"],
    });
    const router = createTestRouter({
      routes: [{
        path: "/users/:id",
        component: () => (
          <>
            <p>{String($search.tab)}:{String($search.mode)}:{String($search.tag)}</p>
            <button
              onClick={() => {
                $search.tab = undefined;
                $search.tag = [];
                delete $search.mode;
              }}
            >
              Clear search
            </button>
          </>
        ),
      }],
      history,
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    host.querySelector("button")?.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(router.state.location.search).toBe("");
    expect(host.textContent).toContain("undefined:undefined:undefined");
    router.dispose();
  });

  it("rejects non-string query writes", () => {
    expect(() => {
      ($search as Record<string, unknown>).page = 2;
    }).toThrow("Search parameter values must be strings");
  });

  it("uses a route's Standard Schema output for reads and URL strings for writes", async () => {
    const schema: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate(value) {
          const input = value as Record<string, unknown>;
          const page = input.page === undefined ? "1" : input.page;
          if (typeof page !== "string" || !/^\d+$/.test(page)) {
            return { issues: [{ message: "page must be a positive integer string" }] };
          }
          const tags = input.tag === undefined
            ? []
            : Array.isArray(input.tag)
              ? input.tag
              : [input.tag];

          return {
            value: {
              page: Number(page),
              tags: tags as string[],
            },
          };
        },
      },
    };
    const history = createMemoryHistory({
      initialEntries: ["/products?page=2&tag=solid&tag=vue"],
    });
    const router = createTestRouter({
      routes: [{
        path: "/products",
        search: schema,
        component: () => (
          <>
            <p>{String($search.page)}:{($search.tags as string[]).join(",")}</p>
            <button onClick={() => { $search.page = "3"; }}>
              Next page
            </button>
          </>
        ),
      }],
      history,
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(host.textContent).toContain("2:solid,vue");

    host.querySelector("button")?.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(history.location).toBe("/products?page=3&tag=solid&tag=vue");
    expect(host.textContent).toContain("3:solid,vue");
    router.dispose();
  });

  it("supports asynchronous Standard Schema validators", async () => {
    const schema: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "async-test",
        async validate(value) {
          await Promise.resolve();
          return { value: { q: String((value as Record<string, unknown>).q ?? "") } };
        },
      },
    };
    const router = createTestRouter({
      routes: [{
        path: "/search",
        search: schema,
        component: () => <p>{String($search.q)}</p>,
      }],
      history: createMemoryHistory({ initialEntries: ["/search?q=vynn"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(host.textContent).toContain("vynn");
    router.dispose();
  });

  it("returns undefined for a missing query key outside a matching route", () => {
    expect($params.id).toBeUndefined();
    expect($search.tab).toBeUndefined();
  });
});
