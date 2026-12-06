import type { JSX } from "../types/jsx";

/**
 * A rootless JSX fragment marker.
 *
 * The Vynn compiler removes this marker and lowers its children into a
 * multi-root template. This function is a transparent fallback for JSX that
 * is evaluated without the Vynn compiler.
 */
export function Fragment(props: { children?: JSX.Element }): JSX.Element {
  return props.children ?? [];
}
