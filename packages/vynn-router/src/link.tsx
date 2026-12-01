import type { PropsWithChildren } from "vynn";

import type { Location } from "./types";

import { isServer } from "./environment";
import { currentLocation, navigate } from "./location";
import { matchRoute } from "./path";

/** Checks whether a path matches the current pathname. Exact matching is the default. */
export function isActiveRoute(
  targetPath: string,
  location = currentLocation(),
  exact = true,
): boolean {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(targetPath)) {
    return false;
  }

  // Active state describes the route, not a particular query or fragment.
  // Resolve relative URLs the same way the click handler does, then pass only
  // the pathname to the route matcher.
  const base = "http://vynn.local" + location.pathname + location.search + location.hash;

  try {
    const target = new URL(targetPath, base);
    if (target.origin !== "http://vynn.local") return false;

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
  const exact = props.exact ?? true;

  return (
    <a
      href={props.href}
      target={props.target}
      download={props.download}
      aria-current={
        isActiveRoute(props.href, location, exact)
          ? (isActiveRoute(props.href, location, true) ? "page" : "location")
          : undefined
      }
      class={(
        props.class +
        (isActiveRoute(props.href, location, exact) ? " " + (props.activeClass ?? "") : "")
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

        const target = new URL(props.href, window.location.href);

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
