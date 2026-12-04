import { describe, expect, it } from "vitest";

import { resolveSearchValues } from "../src/search";
import { ROUTE_SEARCH_LOADER } from "../src/route-meta";
import type { Route, StandardSchemaV1 } from "../src/types";

function createRoute(search?: StandardSchemaV1): Route {
  return {
    path: "/search",
    component: () => null,
    ...(search ? { search } : {}),
  };
}

function createSchema(validate: StandardSchemaV1["~standard"]["validate"]): StandardSchemaV1 {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate,
    },
  };
}

describe("router search schema validation", () => {
  it("rejects schemas that do not implement Standard Schema v1", () => {
    const route = createRoute({
      "~standard": {
        version: 2,
        vendor: "test",
        validate: () => ({ value: {} }),
      },
    } as unknown as StandardSchemaV1);

    expect(() => resolveSearchValues(route, "?page=2")).toThrow(
      "does not implement Standard Schema v1",
    );
  });

  it("rejects schemas that validate to a non-object output", () => {
    const route = createRoute(createSchema(() => ({
      value: ["not", "an", "object"],
    })));

    expect(() => resolveSearchValues(route, "?page=2")).toThrow(
      "must output an object",
    );
  });

  it("loads and validates an asynchronous route search schema", async () => {
    const route = {
      path: "/search",
      component: () => null,
      [ROUTE_SEARCH_LOADER]: async () => createSchema(input => {
        const params = input as Record<string, string | undefined>;
        return { value: { page: Number(params.page ?? 1) } };
      }),
    } as unknown as Route;

    await expect(resolveSearchValues(route, "?page=3")).resolves.toEqual({ page: 3 });
  });

  it("keeps parsed query values when an asynchronous schema loader resolves empty", async () => {
    const route = {
      path: "/search",
      component: () => null,
      [ROUTE_SEARCH_LOADER]: async () => undefined,
    } as unknown as Route;

    await expect(resolveSearchValues(route, "?page=3&tag=a&tag=b")).resolves.toEqual({
      page: "3",
      tag: ["a", "b"],
    });
  });
});
