import { createContext } from "@vynn-next/render";
import type { Location, RouterInstance } from "./types.js";

export type RouteContext<TContext = unknown> = {
  readonly router: RouterInstance<TContext>;
  readonly path: string;
};

export const [RouterProvider, useRouter] = createContext<RouterInstance<unknown>>();
export const [RouteProvider, useRouteContext] = createContext<RouteContext<unknown>>();
export const [LocationProvider, useRouterLocation] = createContext<Location>();

export function useRouteLocation(): Location {
  return useRouter().state.location;
}

export const [RouteSearchProvider, useRouteSearch] = createContext<Record<string, unknown>>();
