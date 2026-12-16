import type { Route, StandardSchemaV1 } from "./types";

export const PATHLESS_ROUTE = Symbol("vynn-router.pathless-route");
export const REQUIRE_CHILD_MATCH = Symbol("vynn-router.require-child-match");
export const NOT_FOUND_ROUTE = Symbol("vynn-router.not-found-route");
export const ROUTE_SEARCH_LOADER = Symbol("vynn-router.route-search-loader");

type RouteSearchLoader = () => Promise<StandardSchemaV1>;

export type InternalRoute<TContext = undefined> = Route<TContext> & {
  [PATHLESS_ROUTE]?: true;
  [REQUIRE_CHILD_MATCH]?: true;
  [NOT_FOUND_ROUTE]?: true;
  [ROUTE_SEARCH_LOADER]?: RouteSearchLoader;
};

export function isNotFoundRoute<TContext = undefined>(route: Route<TContext>): boolean {
  return (route as InternalRoute<TContext>)[NOT_FOUND_ROUTE] === true;
}

export function hasRouteSearchSchema<TContext = undefined>(route: Route<TContext>): boolean {
  return route.search !== undefined ||
    typeof (route as InternalRoute)[ROUTE_SEARCH_LOADER] === "function";
}

export function getRouteSearchSchema<TContext = undefined>(
  route: Route<TContext>,
): StandardSchemaV1 | undefined | Promise<StandardSchemaV1> {
  const loader = (route as InternalRoute)[ROUTE_SEARCH_LOADER];
  return loader ? loader() : route.search;
}
