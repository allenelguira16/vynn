import type { RenderValue } from "@vynn-next/render";

export type Location = {
  pathname: string;
  search: string;
  hash: string;
};

export type RouteParams = Readonly<Record<string, string | undefined>>;

export type StandardSchemaIssue = {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
};

export type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[]; readonly value?: undefined };

export type StandardSchemaV1<Input = unknown, Output = Input> = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?: {
      readonly input: Input;
      readonly output: Output;
    };
  };
};

export type RouteComponentProps = {
  readonly children?: RenderValue;
};

export type RouteComponent = (props: RouteComponentProps) => RenderValue;

export type BeforeLoadContext<TContext = undefined> = {
  context: TContext;
  location: Location;
  params: RouteParams;
  search: URLSearchParams;
  signal: AbortSignal;
};

export type Route<TContext = undefined> = {
  path: string;
  component: RouteComponent;
  beforeLoad?: (context: BeforeLoadContext<TContext>) => unknown;
  search?: StandardSchemaV1;
  children?: Route<TContext>[];
};

export type RouterNavigationStatus = "idle" | "pending";

export type RouterNavigationState = {
  status: RouterNavigationStatus;
  location: Location | null;
};

export type RouterState = {
  location: Location;
  navigation: RouterNavigationState;
};

export type RouterOptions<TContext = undefined> = {
  routes: Route<TContext>[];
  url?: string;
  context?: TContext;
  scrollRestoration?: boolean;
  history?: RouterHistory;
  notFound?: RouteComponent;
};

export type RouterInstance<TContext = undefined> = {
  readonly routes: Route<TContext>[];
  readonly context: TContext;
  readonly history: RouterHistory;
  readonly state: RouterState;
  readonly notFound?: RouteComponent;
  navigate(to: string): void;
  replace(to: string): void;
  dispose(): void;
};

export type RouterHistory = {
  readonly location: string;
  push(to: string): void;
  replace(to: string): void;
  listen(listener: (location: string) => void): () => void;
  /** Called after the destination history entry is committed to the router. */
  onNavigationCommit?(previousLocation: string, nextLocation: string, branchChanged: boolean): void;
  /** Called after the deepest destination route has rendered. */
  onRouteRendered?(): void;
  dispose?(): void;
};

export type MemoryHistoryOptions = {
  initialEntries?: string[];
  initialIndex?: number;
};

export type MemoryHistory = RouterHistory & {
  readonly entries: readonly string[];
  readonly index: number;
  go(delta: number): void;
  back(): void;
  forward(): void;
};

export type BrowserHistoryOptions = {
  scrollRestoration?: boolean;
};

export type MatchedRoute<TContext = undefined> = {
  readonly route: Route<TContext>;
  readonly fullPath: string;
  readonly params: RouteParams;
  readonly node: CompiledRoute<TContext>;
};

export type CompiledRoute<TContext = undefined> = {
  readonly route: Route<TContext>;
  readonly fullPath: string;
  readonly segments: readonly string[];
  readonly children: readonly CompiledRoute<TContext>[];
};
