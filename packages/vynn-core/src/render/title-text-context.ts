import { getOwner } from "../life-cycle/owner";
import {
  getContext,
  runWithRuntimeContextScope,
  setContext,
} from "../runtime/context";

const TITLE_TEXT_CONTEXT = Symbol.for("vynn.title-text");

export function isCreatingTitleText(): boolean {
  return getContext<boolean>(TITLE_TEXT_CONTEXT) === true;
}

export function withTitleText<T>(callback: () => T): T {
  if (!getOwner()) return callback();

  return runWithRuntimeContextScope(() => {
    setContext(TITLE_TEXT_CONTEXT, true);
    return callback();
  });
}
