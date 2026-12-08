import type { JSX } from "../types/jsx";
import { createSSRText } from "../server/nodes";
import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText
} from "../client/hydration-runtime";

export function $text(value: string): JSX.Element {
  if (import.meta.env.SSR) {
    return createSSRText(value) as unknown as JSX.Element;
  }

  if (isHydrationClaimActive()) {
    const claimed = claimHydrationText();
    if (claimed && synchronizeHydrationText(claimed, value)) return claimed;
  }

  return document.createTextNode(value);
}
