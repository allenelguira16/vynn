import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText,
} from "../client/hydration-runtime";

import { isCreatingTitleText } from "./title-text-context";
import { createSSRText } from "./resolve-node";
import { getRenderHostOrUndefined } from "../host";
import { createRenderText } from "../dom/node-operations";

/**
 * Creates a text node for static JSX text.
 *
 * Claiming happens immediately, when the fragment is evaluated, so static
 * text cannot be overtaken by a later dynamic child that resolves eagerly.
 */
export function $text(value: string): JSX.Element {
  const hostNodes = getRenderHostOrUndefined()?.nodes;

  if (import.meta.env.SSR) {
    return (hostNodes ? hostNodes.createText(value) : createSSRText(value)) as unknown as JSX.Element;
  }

  const createText = () => createRenderText(value);

  if (isCreatingTitleText()) return createText();

  const hydrating = isHydrationClaimActive();
  const claimed = claimHydrationText();

  if (claimed && (!hydrating || synchronizeHydrationText(claimed, value))) {
    return claimed;
  }

  return createText();
}
