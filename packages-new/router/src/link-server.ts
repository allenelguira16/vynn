import { ssrElement, type SSRChild } from "@vynn-next/server";
import { currentLocation } from "./location.js";
import { useRouteContext } from "./context.js";
import { isActiveRoute, resolveLinkHref, type LinkProps } from "./link.js";

/** Server counterpart of Link; the browser build keeps the DOM/event implementation. */
export function Link(props: LinkProps) {
  const location = currentLocation();
  let routePath = location.pathname;
  try {
    routePath = useRouteContext().path;
  } catch {
    // Links outside a matched route resolve relative to the current URL.
  }

  const exact = props.exact ?? true;
  const active = isActiveRoute(props.href, location, exact, routePath);
  const attributes: Record<string, unknown> = {
    href: resolveLinkHref(props.href, location, routePath),
    ...(props.target ? { target: props.target } : {}),
    ...(props.download !== undefined ? { download: props.download } : {}),
    ...(active
      ? { "aria-current": isActiveRoute(props.href, location, true, routePath) ? "page" : "location" }
      : {}),
    ...([props.class ?? "", active ? props.activeClass ?? "" : ""].filter(Boolean).length
      ? { class: [props.class ?? "", active ? props.activeClass ?? "" : ""].filter(Boolean).join(" ") }
      : {})
  };

  return ssrElement("a", attributes, props.children as unknown as SSRChild);
}
