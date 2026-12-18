import { createContext } from "vynn";

import type { Location } from "./types";

export const [LocationProvider, useRouterLocation] = createContext<Location>();

export const [RoutePathProvider, useRoutePath] = createContext<string>();

/** Parsed search output for the route currently providing query context. */
export const [RouteSearchProvider, useRouteSearch] = createContext<Record<string, unknown>>();
