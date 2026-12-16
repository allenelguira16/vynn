import type { FC, PropsWithChildren } from "vynn-rewrite";

import type { RouterHistory } from "./history";

export type Location = {
  pathname: string;
  search: string;
  /** URL fragment, including the leading #, or an empty string. */
  hash: string;
};

export type StandardSchemaIssue = {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
};

export type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[]; readonly value?: undefined };

/** Structural Standard Schema v1 support; validators remain application dependencies. */
export type StandardSchemaV1<Input = unknown, Output = Input> = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?: {
      readonly input: Input;
      readonly output: Output;
    };
  };
};

export type RouteParams = Readonly<Record<string, string | undefined>>;

export type BeforeLoadContext<TContext = undefined> = {
  /** Dependencies supplied to createRouter(). */
  context: TContext;
  /** The pathname and query string captured when this route view is created. */
  location: Location;
  /** Dynamic and catch-all parameters captured for this route entry. */
  params: RouteParams;
  /** Query parameters captured for this route entry. */
  search: URLSearchParams;
  /** Aborted when the RouteView that owns this guard is disposed. */
  signal: AbortSignal;
};

export type Route<TContext = undefined> = {
  /** A terminal * captures one or more segments; *? captures zero or more. */
  path: string;
  component: FC<PropsWithChildren>;
  beforeLoad?: (context: BeforeLoadContext<TContext>) => unknown;
  /** Validates and transforms this route's URL query parameters. */
  search?: StandardSchemaV1;
  children?: Route<TContext>[];
};

export type RouterNavigationStatus = "idle" | "pending";

export type RouterNavigationState = {
  /** Whether the latest route transition is waiting for asynchronous work. */
  status: RouterNavigationStatus;
  /** Destination being resolved, or null while navigation is idle. */
  location: Location | null;
};

export type RouterState = {
  location: Location;
  /** Reactive status for lazy preloads, route guards, and search validation. */
  navigation: RouterNavigationState;
};

export type RouterOptions<TContext = undefined> = {
  routes: Route<TContext>[];
  /** Initial request URL. Used by the default history implementation. */
  url?: string;
  /** Values made available to each route's beforeLoad context. */
  context?: TContext;
  /** Enables window scroll restoration for the built-in browser history. Defaults to true. */
  scrollRestoration?: boolean;
  /** Custom history. When supplied, its current location takes precedence over url. */
  history?: RouterHistory;
  /** Component rendered when no route matches; SSR responses use status 404. */
  notFound?: FC<PropsWithChildren>;
};

export type RouterInstance<TContext = undefined> = {
  readonly routes: Route<TContext>[];
  readonly context: TContext;
  readonly history: RouterHistory;
  readonly state: RouterState;
  readonly notFound?: FC<PropsWithChildren>;
  navigate(to: string): void;
  replace(to: string): void;
  /** Unsubscribes the router from history and releases its owned history. */
  dispose(): void;
};
