import type { Route, StandardSchemaV1 } from "./types.js";

export const PATHLESS_ROUTE = Symbol("vynn.router.pathless");
export const REQUIRE_CHILD_MATCH = Symbol("vynn.router.require-child-match");
export const NOT_FOUND_ROUTE = Symbol("vynn.router.not-found");
export const ROUTE_SEARCH_LOADER = Symbol("vynn.router.search-loader");

export type InternalRoute<TContext = undefined> = Route<TContext> & {
  [PATHLESS_ROUTE]?: true;
  [REQUIRE_CHILD_MATCH]?: true;
  [NOT_FOUND_ROUTE]?: true;
  [ROUTE_SEARCH_LOADER]?: () => Promise<StandardSchemaV1>;
};
