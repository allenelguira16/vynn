import type { Route, StandardSchemaV1 } from "./types";

export const PATHLESS_ROUTE = Symbol("vynn-router.pathless-route");
export const REQUIRE_CHILD_MATCH = Symbol("vynn-router.require-child-match");
export const ROUTE_SEARCH_LOADER = Symbol("vynn-router.route-search-loader");

type RouteSearchLoader = () => Promise<StandardSchemaV1>;

export type InternalRoute<TContext = undefined> = Route<TContext> & {
  [PATHLESS_ROUTE]?: true;
  [REQUIRE_CHILD_MATCH]?: true;
  [ROUTE_SEARCH_LOADER]?: RouteSearchLoader;
};

export function hasRouteSearchSchema<TContext = undefined>(route: Route<TContext>): boolean {
  return route.search !== undefined ||
    typeof (route as InternalRoute)[ROUTE_SEARCH_LOADER] === "function";
}

export async function getRouteSearchSchema<TContext = undefined>(
  route: Route<TContext>,
): Promise<StandardSchemaV1 | undefined> {
  const loader = (route as InternalRoute)[ROUTE_SEARCH_LOADER];
  return loader ? loader() : route.search;
}
