import {
  createElement,
  appendValue,
  createEventBinding
} from "@vynn-next/render";
import { $renderEffectInternal, untrack } from "@vynn-new/reactivity";
import type { Location, RouteComponentProps } from "./types.js";
import { currentLocation, navigate } from "./location.js";
import { useRouteContext } from "./context.js";
import { matchRoute } from "./matcher.js";
import { resolvePath, serializeLocation } from "./path.js";

export type LinkProps = RouteComponentProps & {
  href: string;
  activeClass?: string;
  class?: string;
  exact?: boolean;
  target?: string;
  download?: boolean | string;
};

const EXTERNAL_URL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

function concreteRoutePath(routePath: string, pathname: string): string {
  const route = routePath.split("/").filter(Boolean);
  const actual = pathname.split("/").filter(Boolean);
  const result: string[] = [];
  for (let index = 0; index < route.length; index++) {
    const part = route[index]!;
    if (part === "*" || part === "*?") {
      result.push(...actual.slice(index));
      break;
    }
    if (actual[index] !== undefined) result.push(actual[index]!);
  }
  return result.length ? "/" + result.join("/") : "/";
}

export function resolveLinkHref(href: string, location: Location, routePath: string): string {
  if (EXTERNAL_URL.test(href)) return href;
  if (href.startsWith("/")) {
    return serializeLocation(resolvePath(href, { pathname: "/", search: "", hash: "" }));
  }
  const base = href === "" || href.startsWith("?") || href.startsWith("#")
    ? location
    : {
        ...location,
        pathname: concreteRoutePath(routePath, location.pathname).replace(/\/+$/, "") + "/"
      };
  return serializeLocation(resolvePath(href, base));
}

export function isActiveRoute(
  targetPath: string,
  location = currentLocation(),
  exact = true,
  routePath = location.pathname
): boolean {
  if (EXTERNAL_URL.test(targetPath)) return false;
  const resolved = resolveLinkHref(targetPath, location, routePath);
  return matchRoute(new URL(resolved, "http://vynn.local").pathname, exact, location);
}

export function Link(props: LinkProps) {
  const anchor = createElement("a") as HTMLAnchorElement;
  const setClick = createEventBinding(anchor, "click");
  setClick((event: Event) => {
    const mouse = event as MouseEvent;
    if (
      import.meta.env.SSR ||
      event.defaultPrevented ||
      mouse.button !== 0 ||
      mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey ||
      props.download !== undefined ||
      (props.target !== undefined && props.target.toLowerCase() !== "_self")
    ) return;

    const location = currentLocation();
    const routePath = untrack(() => {
      try { return useRouteContext().path; } catch { return location.pathname; }
    });
    let target: URL;
    try {
      target = new URL(resolveLinkHref(props.href, location, routePath), window.location.href);
    } catch {
      return;
    }
    if (target.origin !== window.location.origin || !["http:", "https:"].includes(target.protocol)) return;
    event.preventDefault();
    navigate(target.pathname + target.search + target.hash, location);
  });

  $renderEffectInternal(() => {
    const location = currentLocation();
    let routePath = location.pathname;
    try { routePath = useRouteContext().path; } catch {}
    const href = resolveLinkHref(props.href, location, routePath);
    const active = isActiveRoute(props.href, location, props.exact ?? true, routePath);
    anchor.setAttribute("href", href);
    if (props.target) anchor.setAttribute("target", props.target);
    else anchor.removeAttribute("target");
    if (props.download === true) anchor.setAttribute("download", "");
    else if (typeof props.download === "string") anchor.setAttribute("download", props.download);
    else anchor.removeAttribute("download");
    const classes = [props.class ?? "", active ? props.activeClass ?? "" : ""].filter(Boolean).join(" ");
    if (classes) anchor.setAttribute("class", classes);
    else anchor.removeAttribute("class");
    if (active) anchor.setAttribute("aria-current", isActiveRoute(props.href, location, true, routePath) ? "page" : "location");
    else anchor.removeAttribute("aria-current");
  });

  if (props.children !== undefined) appendValue(anchor, props.children);
  return anchor;
}
