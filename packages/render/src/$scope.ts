import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "@vynn/reactivity";

/**
 * Create a transparent lexical Owner scope for compiler-generated render work.
 * The scope remains attached to its parent Owner and is disposed with it.
 */
export function $scope<T>(callback: () => T): T {
  const parent = getOwner();
  if (!parent) {
    throw new Error("[vynn/render]: $scope() must execute inside a render Owner.");
  }

  const owner = createOwner(parent);
  try {
    return runWithOwner(owner, callback);
  } catch (cause) {
    disposeOwner(owner);
    throw cause;
  }
}
