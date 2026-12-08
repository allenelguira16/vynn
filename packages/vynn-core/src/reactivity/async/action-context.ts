import {
  createReactiveTransaction,
  withReactiveTransaction,
  type ReactiveTransaction,
} from "../graph";

export const ACTION_DELETE = Symbol("vynn.action.delete");

export type ActionStateWrite = {
  value: unknown;
  commit: (value: unknown) => void;
};

export type ActionStoreDraft = {
  original: object;
  draft: object;
  clone: (value: object) => object;
  validate: (base: object, original: object, draft: object) => void;
  commit: (base: object, original: object, draft: object) => void;
  optimistic?: boolean;
  notify?: () => void;
};

export type OptimisticActionWrite = {
  value: unknown;
  notify: () => void;
};

export type ActionContextSnapshot = {
  stateWrites: Map<object, ActionStateWrite>;
  storeDrafts: Map<object, ActionStoreDraft>;
  optimisticWrites: Map<object, OptimisticActionWrite>;
};

export type ActionContext = {
  stateWrites: Map<object, ActionStateWrite>;
  storeDrafts: Map<object, ActionStoreDraft>;
  optimisticWrites: Map<object, OptimisticActionWrite>;
  pendingNestedActions: number;
  sequence: number;
  closed: boolean;
  optimisticStoreDepth: number;
  optimisticStoreNotifier?: (target: object) => () => void;
  transaction: ReactiveTransaction;
};

let activeActionContext: ActionContext | undefined;
const activeActionContexts: ActionContext[] = [];
let nextActionSequence = 0;

export function createActionContext(): ActionContext {
  const context: ActionContext = {
    stateWrites: new Map(),
    storeDrafts: new Map(),
    optimisticWrites: new Map(),
    pendingNestedActions: 0,
    sequence: ++nextActionSequence,
    closed: false,
    optimisticStoreDepth: 0,
    transaction: createReactiveTransaction(),
  };
  activeActionContexts.push(context);
  return context;
}

export function getActiveActionContext(): ActionContext | undefined {
  return activeActionContext;
}

export function withActionContext<T>(context: ActionContext, callback: () => T): T {
  const previous = activeActionContext;
  activeActionContext = context;
  try {
    return withReactiveTransaction(context.transaction, callback);
  } finally {
    activeActionContext = previous;
  }
}

/** Returns the highest-priority live optimistic value for a source identity. */
export function readOptimisticActionValue<T>(
  identity: object,
): { found: false } | { found: true; value: T } {
  for (let index = activeActionContexts.length - 1; index >= 0; index--) {
    const write = activeActionContexts[index].optimisticWrites.get(identity);
    if (write) return { found: true, value: write.value as T };
  }
  return { found: false };
}

export function stageOptimisticActionValue<T>(
  identity: object,
  value: T,
  notify: () => void,
): void {
  const context = activeActionContext;
  if (!context || context.closed) {
    throw new Error("[vynn]: Optimistic values can only be written inside an active action().");
  }

  context.optimisticWrites.set(identity, { value, notify });
  notify();
}

export function readActionState<T>(
  identity: object,
): { found: false } | { found: true; value: T } {
  const write = activeActionContext?.stateWrites.get(identity);
  return write
    ? { found: true, value: write.value as T }
    : { found: false };
}

export function stageActionState<T>(
  identity: object,
  value: T,
  commit: (value: T) => void,
): boolean {
  const context = activeActionContext;
  if (!context) return false;

  const previous = context.stateWrites.get(identity);
  if (previous) {
    previous.value = value;
  } else {
    context.stateWrites.set(identity, {
      value,
      commit: next => commit(next as T),
    });
  }
  return true;
}

export function getActionStoreDraft<T extends object>(target: object): T | undefined {
  return activeActionContext?.storeDrafts.get(target)?.draft as T | undefined;
}

/** Reads the active action's draft, or the newest externally visible optimistic store draft. */
export function getActionStoreVisibleDraft<T extends object>(target: object): T | undefined {
  const current = activeActionContext?.storeDrafts.get(target);
  if (current) return current.draft as T;

  for (let index = activeActionContexts.length - 1; index >= 0; index--) {
    const record = activeActionContexts[index].storeDrafts.get(target);
    if (record?.optimistic) return record.draft as T;
  }
  return undefined;
}

export function createActionStoreDraft<T extends object, Draft extends object>(
  target: T,
  createDraft: () => Draft,
  commit: (base: T, original: Draft, draft: Draft) => void,
  clone: (value: Draft) => Draft,
  validate: (base: T, original: Draft, draft: Draft) => void = () => {},
): Draft | undefined {
  const context = activeActionContext;
  if (!context) return undefined;

  const existing = context.storeDrafts.get(target);
  if (existing) {
    if (context.optimisticStoreDepth > 0) {
      existing.optimistic = true;
      existing.notify = context.optimisticStoreNotifier?.(target);
    }
    return existing.draft as Draft;
  }

  const original = createDraft();
  const draft = createDraft();
  context.storeDrafts.set(target, {
    original,
    draft,
    clone: value => clone(value as Draft),
    validate: (base, initial, next) =>
      validate(base as T, initial as Draft, next as Draft),
    commit: (base, initial, next) =>
      commit(base as T, initial as Draft, next as Draft),
    optimistic: context.optimisticStoreDepth > 0,
    notify: context.optimisticStoreDepth > 0
      ? context.optimisticStoreNotifier?.(target)
      : undefined,
  });
  return draft;
}

export function createActionContextSnapshot(context: ActionContext): ActionContextSnapshot {
  return {
    stateWrites: new Map(
      [...context.stateWrites].map(([identity, write]) => [
        identity,
        { value: write.value, commit: write.commit },
      ]),
    ),
    storeDrafts: new Map(
      [...context.storeDrafts].map(([target, record]) => [
        target,
        {
          original: record.clone(record.original),
          draft: record.clone(record.draft),
          clone: record.clone,
          validate: record.validate,
          commit: record.commit,
          optimistic: record.optimistic,
          notify: record.notify,
        },
      ]),
    ),
    optimisticWrites: new Map(context.optimisticWrites),
  };
}

export function restoreActionContext(
  context: ActionContext,
  snapshot: ActionContextSnapshot,
): void {
  const affected = new Map<object, () => void>();
  for (const [identity, write] of context.optimisticWrites) {
    affected.set(identity, write.notify);
  }
  for (const [identity, write] of snapshot.optimisticWrites) {
    affected.set(identity, write.notify);
  }
  const affectedStores = new Map<object, () => void>();
  for (const [target, record] of context.storeDrafts) {
    if (record.optimistic && record.notify) affectedStores.set(target, record.notify);
  }
  for (const [target, record] of snapshot.storeDrafts) {
    if (record.optimistic && record.notify) affectedStores.set(target, record.notify);
  }
  context.stateWrites = snapshot.stateWrites;
  context.storeDrafts = snapshot.storeDrafts;
  context.optimisticWrites = snapshot.optimisticWrites;
  for (const notify of affected.values()) notify();
  for (const notify of affectedStores.values()) notify();
}

/**
 * Ends an action's optimistic layer. A successful newer action supersedes
 * older guesses for the same source; a failed action simply reveals the
 * previous live guess or the latest committed source value.
 */
export function closeActionContext(context: ActionContext, committed: boolean): void {
  if (context.closed) return;

  const affected = new Map<object, () => void>();
  for (const [identity, write] of context.optimisticWrites) {
    affected.set(identity, write.notify);

    if (committed) {
      for (const other of activeActionContexts) {
        if (other === context || other.sequence > context.sequence) continue;
        const previous = other.optimisticWrites.get(identity);
        if (previous) {
          affected.set(identity, previous.notify);
          other.optimisticWrites.delete(identity);
        }
      }
    }
  }

  const affectedStores = new Map<object, () => void>();
  for (const [target, record] of context.storeDrafts) {
    if (!record.optimistic || !record.notify) continue;
    affectedStores.set(target, record.notify);

    if (committed) {
      for (const other of activeActionContexts) {
        if (other === context || other.sequence > context.sequence) continue;
        const previous = other.storeDrafts.get(target);
        if (previous?.optimistic) {
          previous.optimistic = false;
          if (previous.notify) affectedStores.set(target, previous.notify);
        }
      }
    }
  }

  context.closed = true;
  const index = activeActionContexts.indexOf(context);
  if (index !== -1) activeActionContexts.splice(index, 1);

  for (const notify of affected.values()) notify();
  for (const notify of affectedStores.values()) notify();
}

export function commitActionContext(context: ActionContext): void {
  // Validate every store draft before changing any committed state. A failed
  // store commit must never leave earlier $state writes partially published.
  for (const [base, storeDraft] of context.storeDrafts) {
    storeDraft.validate(base, storeDraft.original, storeDraft.draft);
  }

  for (const write of context.stateWrites.values()) {
    write.commit(write.value);
  }

  for (const [base, storeDraft] of context.storeDrafts) {
    storeDraft.commit(base, storeDraft.original, storeDraft.draft);
  }
}
