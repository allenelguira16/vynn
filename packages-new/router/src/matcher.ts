import type { CompiledRoute, Location, MatchedRoute, Route } from "./types.js";
import { NOT_FOUND_ROUTE, REQUIRE_CHILD_MATCH, type InternalRoute } from "./route-meta.js";
import { joinRoutePaths, splitPath } from "./path.js";

type PatternMatch = {
  matched: boolean;
  exact: boolean;
  params: Record<string, string | undefined>;
  score: number[];
};

type Candidate<TContext> = {
  branch: MatchedRoute<TContext>[];
  score: number[];
};

const compiledRouteTrees = new WeakMap<object, readonly CompiledRoute<unknown>[]>();

function compileRoute<TContext>(
  route: Route<TContext>,
  parentPath: string
): CompiledRoute<TContext> {
  const fullPath = joinRoutePaths(parentPath, route.path);
  return {
    route,
    fullPath,
    segments: splitPath(fullPath),
    children: (route.children ?? []).map(child => compileRoute(child, fullPath))
  };
}

export function compileRoutes<TContext = undefined>(
  routes: Route<TContext>[]
): readonly CompiledRoute<TContext>[] {
  const cached = compiledRouteTrees.get(routes);
  if (cached) return cached as unknown as readonly CompiledRoute<TContext>[];
  const result = routes.map(route => compileRoute(route, "/"));
  compiledRouteTrees.set(routes, result as unknown as readonly CompiledRoute<unknown>[]);
  return result;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function matchPattern(
  pattern: readonly string[],
  pathname: readonly string[],
  allowRemainder: boolean,
  allowEmptyCatchAll = false
): PatternMatch {
  const params: Record<string, string | undefined> = Object.create(null) as Record<string, string | undefined>;
  const score: number[] = [];

  for (let index = 0; index < pattern.length; index++) {
    const expected = pattern[index]!;
    const actual = pathname[index];

    if (expected === "*" || expected === "*?") {
      const rest = pathname.slice(index).map(decode);
      if (expected === "*" && rest.length === 0 && !allowEmptyCatchAll) {
        return { matched: false, exact: false, params, score };
      }
      params["*"] = rest.length ? rest.join("/") : undefined;
      score.push(1);
      return {
        matched: true,
        exact: true,
        params,
        score: [...score, rest.length]
      };
    }

    if (actual === undefined) {
      return { matched: false, exact: false, params, score };
    }

    if (expected.startsWith(":")) {
      params[expected.slice(1)] = decode(actual);
      score.push(2);
    } else {
      if (decode(expected) !== decode(actual)) {
        return { matched: false, exact: false, params, score };
      }
      score.push(3);
    }
  }

  const exact = pattern.length === pathname.length;
  return {
    matched: exact || allowRemainder && pathname.length > pattern.length,
    exact,
    params,
    score: [...score, pattern.length]
  };
}

function compareScore(left: readonly number[], right: readonly number[]): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const difference = (left[index] ?? -1) - (right[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

function visit<TContext>(
  nodes: readonly CompiledRoute<TContext>[],
  pathname: readonly string[]
): Candidate<TContext> | undefined {
  let best: Candidate<TContext> | undefined;

  for (const node of nodes) {
    const metadata = node.route as InternalRoute<TContext>;
    const own = matchPattern(
      node.segments,
      pathname,
      node.children.length > 0,
      metadata[NOT_FOUND_ROUTE] === true
    );
    if (!own.matched) continue;

    const descendants = visit(node.children, pathname);
    let candidate: Candidate<TContext> | undefined;

    if (descendants) {
      candidate = {
        branch: [
          {
            route: node.route,
            fullPath: node.fullPath,
            params: descendants.branch[0]?.params ?? own.params,
            node
          },
          ...descendants.branch
        ],
        score: descendants.score
      };
    } else if (own.exact && metadata[REQUIRE_CHILD_MATCH] !== true) {
      const matched: MatchedRoute<TContext> = {
        route: node.route,
        fullPath: node.fullPath,
        params: own.params,
        node
      };
      candidate = { branch: [matched], score: own.score };
    }

    if (
      candidate &&
      (
        !best ||
        compareScore(candidate.score, best.score) > 0 ||
        (
          compareScore(candidate.score, best.score) === 0 &&
          candidate.branch.length < best.branch.length
        )
      )
    ) {
      best = candidate;
    }
  }

  return best;
}

export function findRouteBranch<TContext = undefined>(
  routes: readonly CompiledRoute<TContext>[],
  location: Location
): MatchedRoute<TContext>[] {
  return visit(routes, splitPath(location.pathname))?.branch ?? [];
}

export function findMatch<TContext = undefined>(
  routes: Route<TContext>[],
  location: Location,
  parentPath = "/"
): MatchedRoute<TContext> | undefined {
  const compiled = routes.map(route => compileRoute(route, parentPath));
  return findRouteBranch(compiled, location).at(-1);
}

export function matchRoute(
  targetPath: string,
  exact: boolean,
  location: Location
): boolean {
  const target = splitPath(targetPath);
  const current = splitPath(location.pathname);
  // Root is a route in its own right, not a prefix route for every URL.
  if (target.length === 0) return current.length === 0;
  const result = matchPattern(target, current, !exact);
  return result.matched && (exact ? result.exact : true);
}
