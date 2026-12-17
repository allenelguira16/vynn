// @vitest-environment node

import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import * as RouterPackage from "../dist/server/index.js";

describe("built server Link", () => {
  it("renders an anchor through the shared SSR renderer", async () => {
    const router = RouterPackage.createRouter({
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

    try {
      const result = await renderToServer(
        () => RouterPackage.Router({ router }),
        "string",
      );

      expect(result.body).toContain('<a href="/next"');
      expect(result.body).toContain("Next page");
    } finally {
      router.dispose();
    }
  });
});
