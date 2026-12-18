import { getOwner } from "@vynn/reactivity";
import { runWithOwnerScope } from "@vynn/reactivity";
import { getOwnerContext, setOwnerContext } from "@vynn/reactivity";

const TITLE_TEXT_CONTEXT = Symbol.for("vynn.title-text");

export function isCreatingTitleText(): boolean {
  return getOwnerContext<boolean>(TITLE_TEXT_CONTEXT) === true;
}

export function withTitleText<T>(callback: () => T): T {
  if (!getOwner()) return callback();

  return runWithOwnerScope(() => {
    setOwnerContext(TITLE_TEXT_CONTEXT, true);
    return callback();
  });
}
