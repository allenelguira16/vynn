import { createContext } from "vynn-rewrite";
import { runWithOwner, type Owner } from "@vynn/reactivity";
import { createContextKey, getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal";

import type { Location } from "./types";

export const [LocationProvider, useRouterLocation] = createContext<Location>();
const RoutePathContext = createContextKey<string>("vynn-router.route-path");
const RouteSearchContext = createContextKey<Record<string, unknown>>("vynn-router.route-search");

export function useRoutePath(): string {
  const path = getOwnerContext(RoutePathContext);
  if (path === undefined) {
    throw new Error("[vynn-router] useRoutePath() must be called inside a route.");
  }
  return path;
}


/** Install the active route path on its persistent route Owner. */
export function setRoutePath(owner: Owner, path: string): void {
  runWithOwner(owner, () => setOwnerContext(RoutePathContext, path));
}

/** Install validated search state on its persistent route Owner. */
export function setRouteSearch(owner: Owner, search: Record<string, unknown>): void {
  runWithOwner(owner, () => setOwnerContext(RouteSearchContext, search));
}

/** Parsed search output for the route currently providing query context. */
export function useRouteSearch(): Record<string, unknown> {
  const search = getOwnerContext(RouteSearchContext);
  if (search === undefined) {
    throw new Error("[vynn-router] useRouteSearch() must be called inside a route with a search schema.");
  }
  return search;
}
