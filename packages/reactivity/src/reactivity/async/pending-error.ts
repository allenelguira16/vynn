import { getRuntimeAsyncBoundary } from "../../runtime-integration";
import { NotReadyError } from "./not-ready-error";
import type { Source } from "../graph";

/** A pending read understood by both the new graph and the host rendering pipeline. */
export class PendingReadError extends NotReadyError {
  constructor(
    promise: Promise<unknown>,
    public readonly source: Source,
    registerBoundary = true,
  ) {
    const boundary = getRuntimeAsyncBoundary();
    super(promise, boundary);
    if (registerBoundary) boundary?.(promise);
    this.name = "PendingReadError";
  }
}
