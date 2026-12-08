import { flushOwnerMounts, type Owner } from "../life-cycle/owner";

let depth = 0;
let rootOwner: Owner | null = null;
let failed = false;

export function beginDOMCommit(owner: Owner | null): void {
  if (depth === 0) {
    rootOwner = owner;
    failed = false;
  }

  depth++;
}

export function endDOMCommit(success: boolean): void {
  if (!success) failed = true;
  if (depth === 0) return;

  depth--;
  if (depth !== 0) return;

  const owner = rootOwner;
  rootOwner = null;

  if (!failed) flushOwnerMounts(owner);
  failed = false;
}
