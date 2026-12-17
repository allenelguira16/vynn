import { afterEach, describe, expect, it } from "vitest";

import { renderToDOM } from "@vynn/client";
import * as RouterPackage from "../dist/client/index.js";

let cleanup: (() => void) | undefined;
let router: ReturnType<typeof RouterPackage.createRouter> | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  router?.dispose();
  router = undefined;
  document.body.replaceChildren();
});

describe("built client Link", () => {
  it("renders a real anchor through the shared client renderer", () => {
    router = RouterPackage.createRouter({
      routes: [
        {
          path: "/",
          component: () =>
            RouterPackage.Link({
              href: "/next",
              children: "Next page",
            }),
        },
      ],
      history: RouterPackage.createMemoryHistory({ initialEntries: ["/"] }),
    });

    const host = document.createElement("div");
    document.body.append(host);

    cleanup = renderToDOM(() => RouterPackage.Router({ router: router! }), host);

    const link = host.querySelector("a");
    expect(link).not.toBeNull();
    expect(link?.getAttribute("href")).toBe("/next");
    expect(link?.textContent).toBe("Next page");
  });
});
