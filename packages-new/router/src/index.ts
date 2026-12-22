export type {
  BeforeLoadContext,
  BrowserHistoryOptions,
  CompiledRoute,
  Location,
  MatchedRoute,
  MemoryHistory,
  MemoryHistoryOptions,
  Route,
  RouteComponent,
  RouteComponentProps,
  RouteParams,
  RouterHistory,
  RouterInstance,
  RouterNavigationState,
  RouterNavigationStatus,
  RouterOptions,
  RouterState,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1
} from "./types.js";

export { createRouter } from "./create-router.js";
export { createBrowserHistory, createMemoryHistory } from "./history.js";
export { findMatch, findRouteBranch, matchRoute } from "./matcher.js";
export { $location, currentLocation, navigate, replace } from "./location.js";
export { $params, $search } from "./params.js";
export { isActiveRoute, Link, resolveLinkHref } from "./link.js";
export { redirect, RouterRedirectSignal, isRouterRedirect } from "./redirect.js";
export type { RedirectOptions, RedirectStatus } from "./redirect.js";
export { Router, RouteOutlet } from "./router.js";

export { parseSearchValues, resolveSearchValues, SearchValidationError } from "./search.js";
export { toFileRouter } from "./file-router.js";
export type { FileRouteModuleMap, FileRouteModuleMetadata } from "./file-router.js";
export {
  prepareRouterForSSR,
  getPreparedSSRRoute,
  getRouterSSRPreparation,
  isSSRRouterRedirected
} from "./ssr.js";
export type { PreparedSSRRoute, PreparedSSRRouter } from "./ssr.js";
