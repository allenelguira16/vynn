import { afterEach, describe, expect, it } from "vitest";
import { $computed } from "vynn";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { Router } from "../src/router";
import { $params, $search } from "../src/params";
import { $location } from "../src/location";
import { createRouter } from "../src/create-router";
import type { Route, StandardSchemaV1 } from "../src/types";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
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
    const router = createRouter({
      routes: [{
        path: "/users/:id",
        component: () => {
          const id = $computed(() => $params.id);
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
    const router = createRouter({ routes, history });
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
    const router = createRouter({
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
    const router = createRouter({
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
    const router = createRouter({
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

  it("ignores stale asynchronous search errors and removes keys absent from the new schema output", async () => {
    let rejectOldValidation!: (reason: unknown) => void;
    const schema: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "stale-search",
        validate(value) {
          const input = value as Record<string, unknown>;
          if (input.old === "legacy") {
            return new Promise((_resolve, reject) => {
              rejectOldValidation = reject;
            });
          }

          return Promise.resolve({
            value: { current: String(input.current ?? "") },
          });
        },
      },
    };

    const router = createRouter({
      routes: [{
        path: "/search",
        search: schema,
        component: () => (
          <p>{String($search.old ?? "removed")}:{String($search.current ?? "pending")}</p>
        ),
      }],
      history: createMemoryHistory({ initialEntries: ["/search?old=legacy"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(rejectOldValidation).toBeTypeOf("function");

    router.navigate("/search?current=active");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(host.textContent).toContain("removed:active");

    rejectOldValidation(new Error("stale validation rejected"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(host.textContent).toContain("removed:active");
    router.dispose();
  });

});


describe("route parameter proxy traps", () => {
  let pendingSnapshot: Record<string, unknown> | undefined;

  it("keeps path parameters read-only and ignores non-string reads", () => {
    const params = $params as unknown as Record<PropertyKey, unknown>;

    expect(params[Symbol.iterator]).toBeUndefined();
    expect(() => Reflect.set(params, "id", "updated")).toThrow(
      "Route parameters are read-only.",
    );
    expect(() => Reflect.deleteProperty(params, "id")).toThrow(
      "Route parameters are read-only.",
    );
    expect(() => Reflect.defineProperty(params, "id", { value: "updated" })).toThrow(
      "Route parameters are read-only.",
    );
  });

  it("supports search parameter reflection and rejects unsupported proxy operations", () => {
    const search = $search as unknown as Record<PropertyKey, unknown>;
    const symbol = Symbol("unsupported");

    expect(search[Symbol.toStringTag]).toBe("SearchParams");
    expect(search[symbol]).toBeUndefined();
    expect(Reflect.set(search, symbol, "ignored")).toBe(false);
    expect(Reflect.deleteProperty(search, symbol)).toBe(false);
    expect(symbol in search).toBe(false);
    expect(Reflect.ownKeys(search)).toEqual([]);
    expect(Object.getOwnPropertyDescriptor(search, "missing")).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(search, symbol)).toBeUndefined();
    expect("missing" in search).toBe(false);
    expect(() => Reflect.defineProperty(search, "page", { value: "1" })).toThrow(
      "Use property assignment to update search parameters.",
    );
  });

  it("reflects pending writes synchronously and returns defensive array snapshots", async () => {
    const history = createMemoryHistory({
      initialEntries: ["/search?tab=initial&remove=1&tag=old&tag=older#details"],
    });
    const router = createRouter({
      routes: [{
        path: "/search",
        component: () => (
          <button
            onClick={() => {
              $search.tab = "updated";
              $search.page = "2";

              const nextTags = ["first", "second"];
              $search.tag = nextTags;
              nextTags.push("mutated-input");

              const readTags = $search.tag as string[];
              readTags.push("mutated-read");

              delete $search.remove;

              const descriptorTags = Object.getOwnPropertyDescriptor($search, "tag")
                ?.value as string[];
              const descriptorTab = Object.getOwnPropertyDescriptor($search, "tab")?.value;

              pendingSnapshot = {
                tab: $search.tab,
                page: $search.page,
                tags: ($search.tag as string[]).join(","),
                hasPage: "page" in $search,
                hasRemove: "remove" in $search,
                keys: Reflect.ownKeys($search).map(String).sort(),
                descriptorTags: descriptorTags.join(","),
                descriptorTab,
                missingDescriptor:
                  Object.getOwnPropertyDescriptor($search, "missing") === undefined,
              };
            }}
          >
            Update search
          </button>
        ),
      }],
      history,
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    pendingSnapshot = undefined;
    host.querySelector("button")?.click();

    expect(pendingSnapshot).toEqual({
      tab: "updated",
      page: "2",
      tags: "first,second",
      hasPage: true,
      hasRemove: false,
      keys: ["page", "tab", "tag"],
      descriptorTags: "first,second",
      descriptorTab: "updated",
      missingDescriptor: true,
    });

    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(history.location).toBe(
      "/search?tab=updated&page=2&tag=first&tag=second#details",
    );
    expect(router.state.location.search).toBe(
      "?tab=updated&page=2&tag=first&tag=second",
    );
    router.dispose();
  });

  it("does not navigate when a search write leaves the current URL unchanged", async () => {
    const history = createMemoryHistory({
      initialEntries: ["/search?tab=unchanged"],
    });
    const router = createRouter({
      routes: [{
        path: "/search",
        component: () => (
          <button onClick={() => { $search.tab = "unchanged"; }}>
            Keep search
          </button>
        ),
      }],
      history,
    });
    const host = document.createElement("div");
    document.body.append(host);
    unmount = renderToDOM(() => <Router router={router} />, host);

    host.querySelector("button")?.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(history.entries).toHaveLength(1);
    expect(history.location).toBe("/search?tab=unchanged");
    router.dispose();
  });
});
