import type { JSX } from "../types/jsx";
import type { PropsWithChildren } from "../types/props";
import { onMount } from "../life-cycle/on-mount";
import { $cmpnt } from "../render/component";
import { $insert } from "../render/insert";

export type PortalProps<E extends Element = Element> = PropsWithChildren<{
  mount: E;
}>;

export const Portal = $cmpnt(function Portal<E extends Element>(
  props: PortalProps<E>
): JSX.Element {
  if (import.meta.env.SSR) {
    // Server output preserves portal children at the declaration location.
    // Client hydration can relocate the managed range into the requested target.
    return props.children ?? null;
  }

  if (!props.mount) return null;
  onMount(() => $insert(props.mount, () => props.children));
  return null;
});
