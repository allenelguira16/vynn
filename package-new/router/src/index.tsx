export type {
  BeforeLoadContext,
  Location,
  Route,
  RouteParams,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
  RouterInstance,
  RouterOptions,
  RouterNavigationState,
  RouterNavigationStatus,
  RouterState,
} from "./types";

export type {
  BrowserHistoryOptions,
  MemoryHistory,
  MemoryHistoryOptions,
  RouterHistory,
} from "./history";

export { toFileRouter } from "./file-router";
export { createBrowserHistory, createMemoryHistory } from "./history";
export { createRouter } from "./create-router";
export { $location, navigate, replace } from "./location";
export { $params, $search } from "./params";
export { Router } from "./router";
export { isActiveRoute, Link } from "./link";
export { redirect, type RedirectOptions, type RedirectStatus } from "./redirect";
