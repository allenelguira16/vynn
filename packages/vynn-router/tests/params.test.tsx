import { afterEach, describe, expect, it } from "vitest";
import { renderToDOM } from "vynn/client";

import { createMemoryHistory } from "../src/history";
import { Router } from "../src/router";
import { $params, $search } from "../src/params";
import { createRouter } from "../src/create-router";
import type { Route } from "../src/types";

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

describe("reactive route params and search", () => {
  it("exposes decoded path params and query values inside the matched route", () => {
    const routes: Route[] = [
      {
        path: "/users/:id",
        component: () => <p>{String($params.id) + ":" + String($search.tab)}</p>,
      },
    ];
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router url="/users/Allen%20Elguira?tab=posts" routes={routes} />, host);

    expect(host.textContent).toBe("Allen Elguira:posts");
  });

  it("updates params and search reactively without replacing the route component", () => {
    let renders = 0;
    const component: Route["component"] = () => {
      renders++;
      return <p>{String($params.id) + ":" + String($search.tab)}</p>;
    };
    const routes: Route[] = [{ path: "/users/:id", component }];
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/users/1?tab=profile"] }),
    });
    const host = document.createElement("div");
    document.body.append(host);

    unmount = renderToDOM(() => <Router router={router} />, host);

    expect(host.textContent).toBe("1:profile");
    expect(renders).toBe(1);

    router.navigate("/users/2?tab=activity");

    expect(host.textContent).toBe("2:activity");
    expect(renders).toBe(1);
    router.dispose();
  });

  it("returns undefined outside a matching route and rejects writes", () => {
    expect($params.id).toBeUndefined();
    expect($search.tab).toBeUndefined();
    expect(() => {
      ($params as Record<string, string>).id = "42";
    }).toThrow("Route parameters are read-only");
    expect(() => {
      ($search as Record<string, string>).tab = "posts";
    }).toThrow("Search parameters are read-only");
  });
});
