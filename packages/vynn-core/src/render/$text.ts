import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText,
  shouldDeferHydrationTextClaim,
} from "../client/hydration-runtime";

import { createDeferredTextClaim } from "./deferred-text-claim";
import { isCreatingTitleText } from "./title-text-context";
import { createSSRText } from "./resolve-node";

/**
 * Creates a text node for static JSX text.
 *
 * Claiming happens immediately, when the fragment is evaluated, so static
 * text cannot be overtaken by a later dynamic child that resolves eagerly.
 */
export function $text(value: string): JSX.Element {
  if (import.meta.env.SSR) {
    return createSSRText(value) as unknown as JSX.Element;
  }

  if (isCreatingTitleText()) return document.createTextNode(value);

  // Private scopes may contain deferred accessors between static text nodes.
  // Resolve those claims in traversal order instead of eagerly skipping over
  // the accessor's server-rendered text.
  if (shouldDeferHydrationTextClaim()) return createDeferredTextClaim(value);

  const hydrating = isHydrationClaimActive();
  const claimed = claimHydrationText();

  if (claimed && (!hydrating || synchronizeHydrationText(claimed, value))) {
    return claimed;
  }

  return document.createTextNode(value);
}
