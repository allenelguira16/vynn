import type { Location, RouteParams } from "./types.js";

export function normalizePath(path: string): string {
  if (!path || path === "/") return "/";
  const collapsed = path.replace(/\/+/g, "/");
  const withoutTrailingSlash = collapsed.replace(/\/$/, "");
  return withoutTrailingSlash || "/";
}

export function splitPath(path: string): string[] {
  return normalizePath(path).split("/").filter(Boolean);
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function joinRoutePaths(parent: string, child: string): string {
  if (!child || child === "/") return normalizePath(parent || "/");
  if (child.startsWith("/")) {
    return normalizePath((parent === "/" ? "" : parent) + child);
  }
  return normalizePath((parent === "/" ? "" : parent) + "/" + child);
}

export function getRouteParams(path: string, location: Location): RouteParams {
  const pattern = splitPath(path);
  const actual = splitPath(location.pathname);
  const params: Record<string, string | undefined> = Object.create(null) as Record<string, string | undefined>;

  for (let index = 0; index < pattern.length; index++) {
    const segment = pattern[index]!;
    if (segment === "*" || segment === "*?") {
      const rest = actual.slice(index).map(decodeSegment);
      params["*"] = rest.length ? rest.join("/") : undefined;
      return params;
    }

    const value = actual[index];
    if (value === undefined) continue;
    if (segment.startsWith(":")) {
      params[segment.slice(1)] = decodeSegment(value);
    }
  }

  return params;
}

export function resolvePath(to: string, from: Location): Location {
  const base = "http://vynn.local" + from.pathname + from.search + from.hash;
  const target = new URL(to, base);
  return {
    pathname: normalizePath(target.pathname),
    search: target.search,
    hash: target.hash
  };
}

export function serializeLocation(location: Location): string {
  return location.pathname + location.search + location.hash;
}

export function parseLocation(input: string): Location {
  const target = new URL(input, "http://vynn.local");
  return {
    pathname: normalizePath(target.pathname),
    search: target.search,
    hash: target.hash
  };
}
