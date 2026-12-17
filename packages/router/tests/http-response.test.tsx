// @vitest-environment node

import { Catch } from "vynn-rewrite";
import { renderToServer } from "@vynn/server";
import { describe, expect, it } from "vitest";

import { createMemoryHistory } from "../src/history";
import { createRouter } from "../src/create-router";
import { toFileRouter } from "../src/file-router";
import { Router } from "../src/router";
import type { StandardSchemaV1 } from "../src/types";

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let html = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  return html + decoder.decode();
}

async function renderRouter(
  router: ReturnType<typeof createRouter>,
  url: string,
) {
  try {
    return await renderToServer(
      () => <Router router={router} />,
      "string",
      new Request(url),
    );
  } finally {
    router.dispose();
  }
}

describe("router HTTP response handling", () => {
  it("returns 404 when the router-wide not-found component is rendered", async () => {
    const router = createRouter({
      routes: [{ path: "/", component: () => <p>Home</p> }],
      history: createMemoryHistory({ initialEntries: ["/missing"] }),
      notFound: () => <h1>Page not found</h1>,
    });

    const result = await renderRouter(router, "https://app.test/missing");

    expect(result.body).toContain("Page not found");
    expect(result.response?.status).toBe(404);
  });

  it("sets the not-found status before streaming SSR starts", async () => {
    const router = createRouter({
      routes: [{ path: "/", component: () => <p>Home</p> }],
      history: createMemoryHistory({ initialEntries: ["/missing"] }),
      notFound: () => <h1>Streaming not found</h1>,
    });

    try {
      const result = renderToServer(
        () => <Router router={router} />,
        "stream",
        new Request("https://app.test/missing"),
      );

      expect(result.response?.status).toBe(404);
      expect(await readStream(result.body)).toContain("Streaming not found");
    } finally {
      router.dispose();
    }
  });

  it("returns 404 for a file-based not-found route", async () => {
    const path = "/src/app/not-found.tsx";
    const routes = toFileRouter(
      "/src/app",
      {
        [path]: async () => ({
          default: () => <h1>File route not found</h1>,
        }),
      },
      [{ path, kind: "not-found", beforeLoad: false, search: false }],
    );
    const router = createRouter({
      routes,
      history: createMemoryHistory({ initialEntries: ["/missing"] }),
    });

    const result = await renderRouter(router, "https://app.test/missing");

    expect(result.body).toContain("File route not found");
    expect(result.response?.status).toBe(404);
  });

  it("returns 400 when a matched route rejects its search parameters", async () => {
    const searchSchema: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: () => ({
          issues: [{ message: "page must be a positive integer" }],
        }),
      },
    };
    const router = createRouter({
      routes: [{
        path: "/products",
        search: searchSchema,
        component: () => <p>Products</p>,
      }],
      history: createMemoryHistory({ initialEntries: ["/products?page=invalid"] }),
    });

    try {
      const result = renderToServer(
        () => (
          <Catch fallback={(error) => <p>Invalid search: {error.message}</p>}>
            <Router router={router} />
          </Catch>
        ),
        "stream",
        new Request("https://app.test/products?page=invalid"),
      );

      expect(result.response?.status).toBe(400);
      expect(await readStream(result.body)).toContain("Invalid search:");
    } finally {
      router.dispose();
    }
  });
});
