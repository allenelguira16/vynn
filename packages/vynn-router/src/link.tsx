import type { PropsWithChildren } from "vynn";

import type { Location } from "./types";

import { isServer } from "./environment";
import { currentLocation, navigate } from "./location";
import { useRoutePath } from "./context";
import { matchRoute, normalizePath, toSegments } from "./path";

const ROUTER_ORIGIN = "http://vynn.local";
const EXTERNAL_URL_PATTERN = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/**
 * Resolves a route pattern to the concrete pathname matched by the current URL.
 * Dynamic parameters use their actual URL segments, and catch-all routes include
 * all segments captured by the wildcard.
 */
function getMatchedRoutePath(routePath: string, pathname: string): string {
  const routeSegments = toSegments(routePath);
  const pathnameSegments = toSegments(pathname);
  const matchedSegments: string[] = [];

  for (let index = 0; index < routeSegments.length; index++) {
    const routeSegment = routeSegments[index]!;

    if (routeSegment === "*" || routeSegment === "*?") {
      matchedSegments.push(...pathnameSegments.slice(index));
      break;
    }

    const pathnameSegment = pathnameSegments[index];
    if (pathnameSegment === undefined) break;

    matchedSegments.push(pathnameSegment);
  }

  return matchedSegments.length > 0 ? "/" + matchedSegments.join("/") : "/";
}

/**
 * Resolves a Link destination against the route that renders it.
 *
 * A leading slash is always router-root-relative. Path-relative destinations
 * use the concrete matched route path rather than the browser URL's directory.
 * Query-only and hash-only destinations stay on the current URL.
 */
function resolveLinkHref(href: string, location: Location, routePath: string): string {
  if (EXTERNAL_URL_PATTERN.test(href)) return href;

  const basePath =
    href === "" || href.startsWith("?") || href.startsWith("#")
      ? location.pathname + location.search + location.hash
      : getMatchedRoutePath(routePath, location.pathname).replace(/\/+$/, "") + "/";

  try {
    const target = new URL(href, ROUTER_ORIGIN + basePath);

    if (target.origin !== ROUTER_ORIGIN) return href;

    return normalizePath(target.pathname) + target.search + target.hash;
  } catch {
    return href;
  }
}

/** Checks whether a path matches the current pathname. Exact matching is the default. */
export function isActiveRoute(
  targetPath: string,
  location = currentLocation(),
  exact = true,
  routePath = location.pathname,
): boolean {
  if (EXTERNAL_URL_PATTERN.test(targetPath)) {
    return false;
  }

  const resolvedPath = resolveLinkHref(targetPath, location, routePath);

  try {
    const target = new URL(resolvedPath, ROUTER_ORIGIN);
    if (target.origin !== ROUTER_ORIGIN) return false;

    // The root link should not become active on every route when partial
    // matching is enabled.
    if (target.pathname === "/") {
      return location.pathname === "/";
    }

    return matchRoute(target.pathname, exact, location);
  } catch {
    return false;
  }
}

/** Renders an anchor that navigates through the active Router. */
export function Link(
  props: PropsWithChildren<{
    href: string;
    activeClass?: string;
    class?: string;
    /** Match only this route, or also its nested routes. Defaults to true. */
    exact?: boolean;
    target?: string;
    download?: boolean | string;
  }>,
) {
  props.class ??= "";

  const location: Location = currentLocation();
  let routePath: string;

  try {
    routePath = useRoutePath();
  } catch {
    routePath = location.pathname;
  }

  const exact = props.exact ?? true;

  return (
    <a
      href={resolveLinkHref(props.href, location, routePath)}
      target={props.target}
      download={props.download}
      aria-current={
        isActiveRoute(props.href, location, exact, routePath)
          ? (isActiveRoute(props.href, location, true, routePath) ? "page" : "location")
          : undefined
      }
      class={(
        props.class +
        (isActiveRoute(props.href, location, exact, routePath) ? " " + (props.activeClass ?? "") : "")
      ).trim()}
      onClick={(event) => {
        if (isServer || event.defaultPrevented) return;

        // Preserve native anchor behavior for modified clicks, non-primary
        // buttons, downloads, and links targeting another browsing context.
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          props.download !== undefined ||
          (props.target !== undefined && props.target.toLowerCase() !== "_self")
        ) {
          return;
        }

        let target: URL;
        try {
          target = new URL(
            resolveLinkHref(props.href, location, routePath),
            window.location.href,
          );
        } catch {
          // Leave malformed hrefs to the browser's native anchor handling.
          return;
        }

        // Let the browser handle external URLs and non-HTTP schemes.
        if (
          target.origin !== window.location.origin ||
          (target.protocol !== "http:" && target.protocol !== "https:")
        ) {
          return;
        }

        event.preventDefault();
        navigate(target.pathname + target.search + target.hash, location);
      }}
    >
      {props.children}
    </a>
  );
}
