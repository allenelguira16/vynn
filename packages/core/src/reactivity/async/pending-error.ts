import type { Source } from "../graph";
import { NotReadyError } from "./not-ready-error";

export class PendingReadError extends NotReadyError {
  constructor(
    promise: Promise<unknown>,
    public readonly source: Source
  ) {
    super(promise);
    this.name = "PendingReadError";
  }
}
