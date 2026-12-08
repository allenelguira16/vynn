import { track, type Source } from "../graph";

export interface PendingState {
  readonly pendingSource: Source;
  readonly isPending: () => boolean;
  readonly getPromise: () => Promise<unknown> | undefined;
}

const records = new WeakMap<object, PendingState>();

export function registerPendingState(
  value: object,
  record: PendingState
): void {
  records.set(value, record);
}

export function isPending(value: object): boolean {
  const record = records.get(value);
  if (!record) return false;

  track(record.pendingSource);
  const pending = record.isPending();

  return pending;
}

export function getPendingPromise(value: object): Promise<unknown> | undefined {
  return records.get(value)?.getPromise();
}
