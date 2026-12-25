import { describe, expect, it, vi } from "vitest";
import {
  $computed,
  $effect,
  $renderEffect,
  $renderEffectInternalHandle,
  $state,
  $store,
  batch,
  configureReactivityRuntime,
  node,
  track,
  notify,
  enterAsyncBoundary,
  PendingReadError,
  ASYNC_DATA_SSR_KEY,
  initializeAsyncHydrationRuntime,
  createOwner,
  createComputation,
  executeInitialComputation,
  disposeOwner,
  getOwner,
  getOwnerContext,
  getOwnerContextScope,
  setOwnerContext,
  onMount,
  runOwnerMounts,
  runOwnerTreeMounts,
  onDestroy,
  runWithOwner,
  untrack,
  latest,
  isPending,
  setAsyncOwnerResolver,
  regsterAsyncGetterFromLazy,
  isPromiseFromLazy,
  getAsyncResourceValues
} from "../src/index.js";

describe("unified graph", () => {
  it("uses an async-local Owner fallback for context and child creation", () => {
    const owner = createOwner(null);
    const key = Symbol("async-context");
    setAsyncOwnerResolver(() => owner);

    try {
      expect(getOwner()).toBe(owner);
      setOwnerContext(key, "inherited");
      const child = createOwner();
      expect(child.parent).toBe(owner);
      expect(runWithOwner(child, () => getOwnerContext(key))).toBe("inherited");
      disposeOwner(owner);
    } finally {
      setAsyncOwnerResolver(undefined);
    }
  });

  it("allows an explicit ownerless scope to mask async-local context", () => {
    const owner = createOwner(null);
    const key = Symbol("async-context-mask");
    setAsyncOwnerResolver(() => owner);

    try {
      setOwnerContext(key, "inherited");
      expect(getOwner()).toBe(owner);

      runWithOwner(null, () => {
        expect(getOwner()).toBeNull();
        expect(getOwnerContext(key)).toBeUndefined();
        expect(() => setOwnerContext(key, "leaked")).toThrow(
          "Context values require an active Owner"
        );
        const detached = createOwner();
        expect(detached.parent).toBeNull();
        disposeOwner(detached);
      });

      expect(getOwner()).toBe(owner);
      expect(getOwnerContext(key)).toBe("inherited");
    } finally {
      disposeOwner(owner);
      setAsyncOwnerResolver(undefined);
    }
  });

  it("reconciles dynamic dependencies", () => {
    const chooseLeft = $state(true);
    const left = $state(1);
    const right = $state(10);
    const value = $computed(() => chooseLeft.value ? left.value : right.value);
    const seen: number[] = [];
    const stop = $renderEffect(() => seen.push(value.value));

    left.value = 2;
    chooseLeft.value = false;
    left.value = 3;
    right.value = 11;

    expect(seen).toEqual([1, 2, 10, 11]);
    stop();
  });

  it("settles derived computations before render effects", () => {
    const count = $state(0);
    const doubled = $computed(() => count.value * 2);
    const order: string[] = [];
    const stop = $renderEffect(() => order.push("render:" + doubled.value));

    count.value++;
    expect(order).toEqual(["render:0", "render:2"]);
    stop();
  });


  it("keeps reverse observer slots valid when dependencies are disposed", () => {
    const count = $state(0);
    const seen: string[] = [];
    const stopA = $renderEffect(() => { seen.push("a:" + count.value); });
    const stopB = $renderEffect(() => { seen.push("b:" + count.value); });
    const stopC = $renderEffect(() => { seen.push("c:" + count.value); });

    count.value = 1;
    stopB();
    count.value = 2;
    stopC();
    count.value = 3;

    expect(seen).toHaveLength(9);
    expect(seen.filter(value => value.startsWith("a:"))).toEqual(["a:0", "a:1", "a:2", "a:3"]);
    expect(seen.filter(value => value.startsWith("b:"))).toEqual(["b:0", "b:1"]);
    expect(seen.filter(value => value.startsWith("c:"))).toEqual(["c:0", "c:1", "c:2"]);
    stopA();
  });

  it("reruns an active computation after its async boundary invalidates it", () => {
    const source = node();
    const pending = new Promise<void>(() => {});
    let runs = 0;

    configureReactivityRuntime({
      getAsyncBoundary: () => () => notify(source)
    });

    let stop: (() => void) | undefined;
    try {
      stop = $renderEffect(() => {
        track(source);
        runs++;
        if (runs === 1) throw new PendingReadError(pending, source);
      });

      expect(runs).toBe(2);
    } finally {
      stop?.();
      configureReactivityRuntime({ getAsyncBoundary: () => undefined });
    }
  });

  it("coalesces batched writes", () => {
    const left = $state(0);
    const right = $state(0);
    const sum = $computed(() => left.value + right.value);
    const seen: number[] = [];
    const stop = $renderEffect(() => seen.push(sum.value));

    batch(() => {
      left.value = 2;
      right.value = 3;
    });

    expect(seen).toEqual([0, 5]);
    stop();
  });

  it("runs initial user effects immediately and defers subsequent updates", async () => {
    const count = $state(0);
    const seen: number[] = [];
    const stop = $effect(() => { seen.push(count.value); });

    expect(seen).toEqual([0]);

    count.value = 1;
    expect(seen).toEqual([0]);
    await Promise.resolve();
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it("does not track reads inside untrack", () => {
    const count = $state(0);
    const seen: number[] = [];
    const stop = $renderEffect(() => {
      seen.push(untrack(() => count.value));
    });

    count.value++;
    expect(seen).toEqual([0]);
    stop();
  });

  it("disposes effects and cleanup callbacks with their Owner", async () => {
    const count = $state(0);
    const seen: number[] = [];
    const cleanup = vi.fn();
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      onDestroy(cleanup);
      $renderEffect(() => seen.push(count.value));
    });

    count.value = 1;
    expect(seen).toEqual([0, 1]);
    disposeOwner(owner);
    count.value = 2;
    await Promise.resolve();

    expect(seen).toEqual([0, 1]);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(getOwner()).toBeNull();
  });

  it("tracks nested objects, arrays, and Map entries in stores", () => {
    const store = $store({
      profile: { name: "Ada" },
      items: [1, 2],
      scores: new Map([["math", 10]])
    });
    const seen: unknown[] = [];
    const stop = $renderEffect(() => {
      seen.push(store.profile.name + ":" + store.items.length + ":" + store.scores.get("math"));
    });

    store.profile.name = "Grace";
    store.items.push(3);
    store.scores.set("math", 11);

    expect(seen).toEqual(["Ada:2:10", "Grace:2:10", "Grace:3:10", "Grace:3:11"]);
    stop();
  });

  it("throws a pending read and resolves the resource without stale commits", async () => {
    let finish!: (value: number) => void;
    const value = $state(() => new Promise<number>(resolve => { finish = resolve; }));

    expect(() => value.value).toThrow();
    finish(42);

    await Promise.resolve();
    await Promise.resolve();

    expect(value.value).toBe(42);
  });


  it("tracks async state dependencies across repeated resource runs", async () => {
    const refresh = $state(0);
    const resolvers: Array<(value: number) => void> = [];
    const value = $state(async () => {
      const current = refresh.value;
      return new Promise<number>(resolve => resolvers.push(resolve)).then(() => current);
    });

    expect(() => value.value).toThrow(PendingReadError);
    resolvers.shift()?.(0);
    await vi.waitFor(() => expect(value.value).toBe(0));

    value.value = 99;
    refresh.value = 1;

    expect(value.value).toBe(99);
    expect(isPending(value)).toBe(true);
    expect(latest(refresh)).toBe(1);
    resolvers.shift()?.(1);
    await vi.waitFor(() => expect(value.value).toBe(1));
    expect(isPending(value)).toBe(false);
  });

  it("replays hydrated async initializers to capture client dependencies", async () => {
    vi.stubGlobal("window", {
      [ASYNC_DATA_SSR_KEY]: { "0.": 7 }
    });

    const owner = createOwner(null);
    const refresh = $state(0);
    const resolvers: Array<(value: number) => void> = [];
    let value!: { value: number };

    try {
      runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime(item => item);
        value = $state(async () => {
          const current = refresh.value;
          await new Promise<number>(resolve => { resolvers.push(resolve); });
          return current;
        });
      });

      expect(runWithOwner(owner, () => value.value)).toBe(7);
      resolvers.length = 0;
      refresh.value = 1;

      expect(resolvers).toHaveLength(1);
      expect(runWithOwner(owner, () => value.value)).toBe(7);
      expect(isPending(value)).toBe(true);
      expect(latest(refresh)).toBe(1);

      resolvers.shift()?.(1);
      await vi.waitFor(() => {
        expect(runWithOwner(owner, () => value.value)).toBe(1);
      });
    } finally {
      disposeOwner(owner);
      vi.unstubAllGlobals();
    }
  });

  it("propagates pending dependencies through derived values", async () => {
    let finish!: (value: number) => void;
    const source = $state(() => new Promise<number>(resolve => { finish = resolve; }));
    const derived = $computed(() => source.value + 1);

    expect(() => derived.value).toThrow(PendingReadError);
    finish(9);
    await Promise.resolve();
    await Promise.resolve();

    expect(derived.value).toBe(10);
  });

  it("registers pending reads with the active async boundary", () => {
    let finish!: (value: number) => void;
    const pending = new Promise<number>(resolve => { finish = resolve; });
    const state = $state(() => pending);
    const owner = createOwner(null);
    const captured: Promise<unknown>[] = [];

    runWithOwner(owner, () => {
      enterAsyncBoundary(promise => captured.push(promise));
      expect(() => state.value).toThrow(PendingReadError);
    });

    expect(captured).toEqual([pending]);
    disposeOwner(owner);
    finish(1);
  });

  it("makes each computation an Owner node without changing effect getOwner semantics", () => {
    const parent = createOwner(null);
    const captured: { current: ReturnType<typeof getOwner> } = { current: null };
    let stop: (() => void) | undefined;
    runWithOwner(parent, () => { stop = $renderEffect(() => { captured.current = getOwner(); }); });

    // Effect callbacks keep the legacy public getOwner() contract (the
    // captured parent), while the unified Computation itself is an Owner node
    // attached beneath that parent.
    const computationOwner = parent.children?.find(child => child.kind === "effect") as
      ReturnType<typeof createComputation> | undefined;
    expect(captured.current).toBe(parent);
    expect(computationOwner?.kind).toBe("effect");
    expect(computationOwner?.parent).toBe(parent);
    expect(parent.children ?? []).toContain(computationOwner);
    expect(Object.hasOwn(computationOwner!, "owner")).toBe(false);
    expect(Object.hasOwn(computationOwner!, "callback")).toBe(false);
    expect(computationOwner!.owner).toBe(computationOwner!.parent);
    expect(computationOwner!.identity).toBe(false);
    expect(Object.hasOwn(computationOwner!, "identity")).toBe(false);
    expect(computationOwner!.callback).toBe(computationOwner!.execute);
    stop?.();
    disposeOwner(parent);
  });


  it("disposes computation-owned children and cleanups before rerunning", () => {
    const toggle = $state(true);
    const parent = createOwner(null);
    const cleanup = vi.fn();
    const children: Array<NonNullable<ReturnType<typeof getOwner>>> = [];
    let stop: (() => void) | undefined;
    runWithOwner(parent, () => {
      stop = $renderEffect(() => {
        toggle.value;
        const child = createOwner();
        children.push(child);
        runWithOwner(child, () => onDestroy(cleanup));
      });
    });
    expect(children).toHaveLength(1);
    toggle.value = false;
    expect(children).toHaveLength(2);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(children[0]?.disposed).toBe(true);
    stop?.();
    expect(cleanup).toHaveBeenCalledTimes(2);
    disposeOwner(parent);
  });

  it("runs onMount callbacks and disposes their returned cleanup", () => {
    const owner = createOwner(null);
    const mounted = vi.fn(() => vi.fn());
    runWithOwner(owner, () => {
      onMount(mounted);
    });

    runOwnerMounts(owner);
    expect(mounted).toHaveBeenCalledOnce();
    const cleanup = mounted.mock.results[0]?.value;
    disposeOwner(owner);
    expect(cleanup).toHaveBeenCalledOnce();
  });


  it("mounts committed descendants and dynamically attached Owner scopes", async () => {
    const root = createOwner(null);
    const child = createOwner(root);
    const rootMount = vi.fn();
    const childMount = vi.fn();

    runWithOwner(root, () => onMount(rootMount));
    runWithOwner(child, () => onMount(childMount));
    runOwnerTreeMounts(root);

    expect(rootMount).toHaveBeenCalledOnce();
    expect(childMount).toHaveBeenCalledOnce();

    const late = createOwner(child);
    const lateMount = vi.fn();
    runWithOwner(late, () => onMount(lateMount));

    expect(lateMount).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(lateMount).toHaveBeenCalledOnce();

    runOwnerTreeMounts(root);
    expect(rootMount).toHaveBeenCalledOnce();
    expect(childMount).toHaveBeenCalledOnce();
    expect(lateMount).toHaveBeenCalledOnce();

    disposeOwner(root);
  });

  it("mounts Owner scopes created by a rerunning render computation", () => {
    const root = createOwner(null);
    runOwnerTreeMounts(root);

    const visible = $state(false);
    const mounted = vi.fn();
    let stop: (() => void) | undefined;

    runWithOwner(root, () => {
      stop = $renderEffect(() => {
        if (!visible.value) return;
        const branch = createOwner();
        runWithOwner(branch, () => onMount(mounted));
      });
    });

    expect(mounted).not.toHaveBeenCalled();
    visible.value = true;
    expect(mounted).toHaveBeenCalledOnce();

    stop?.();
    disposeOwner(root);
  });

  it("holds a resolved async dependency update until its new value settles", async () => {
    const count = $state(0);
    const resolvers = new Map<number, (value: number) => void>();
    const doubled = $computed(async () => {
      const current = count.value;
      if (current === 0) return 0;
      return new Promise<number>(resolve => resolvers.set(current, resolve));
    });

    await vi.waitFor(() => expect(doubled.value).toBe(0));
    const seen: string[] = [];
    const stop = $renderEffect(() => {
      seen.push(count.value + ":" + doubled.value);
    });

    count.value = 1;

    expect(count.value).toBe(0);
    expect(doubled.value).toBe(0);
    expect(latest(count)).toBe(1);
    expect(isPending(count)).toBe(true);
    expect(isPending(doubled)).toBe(true);

    resolvers.get(1)?.(2);
    await vi.waitFor(() => expect(count.value).toBe(1));

    expect(doubled.value).toBe(2);
    expect(isPending(count)).toBe(false);
    expect(seen.at(-1)).toBe("1:2");
    stop();
  });

  it("supersedes stale async updates while unrelated writes remain immediate", async () => {
    const query = $state(0);
    const unrelated = $state(0);
    const resolvers = new Map<number, (value: number) => void>();
    const result = $computed(async () => {
      const current = query.value;
      if (current === 0) return 0;
      return new Promise<number>(resolve => resolvers.set(current, resolve));
    });

    await vi.waitFor(() => expect(result.value).toBe(0));

    query.value = 1;
    expect(query.value).toBe(0);
    query.value = 2;
    expect(query.value).toBe(0);
    expect(latest(query)).toBe(2);
    expect(isPending(query)).toBe(true);

    unrelated.value = 9;
    expect(unrelated.value).toBe(9);

    resolvers.get(1)?.(10);
    await Promise.resolve();
    await Promise.resolve();
    expect(query.value).toBe(0);
    expect(result.value).toBe(0);

    resolvers.get(2)?.(20);
    await vi.waitFor(() => expect(query.value).toBe(2));
    expect(result.value).toBe(20);
    expect(isPending(query)).toBe(false);
  });

  it("ignores a rejected async result after its held update is superseded", async () => {
    const source = $state(0);
    const attempts = new Map<number, {
      resolve: (value: number) => void;
      reject: (error: Error) => void;
    }>();

    const result = $computed(async () => {
      const version = source.value;
      if (version === 0) return 0;
      return new Promise<number>((resolve, reject) => {
        attempts.set(version, { resolve, reject });
      });
    });

    await vi.waitFor(() => expect(result.value).toBe(0));

    source.value = 1;
    await vi.waitFor(() => expect(attempts.has(1)).toBe(true));
    source.value = 2;
    await vi.waitFor(() => expect(attempts.has(2)).toBe(true));

    attempts.get(1)!.reject(new Error("obsolete request failed"));
    await Promise.resolve();
    await Promise.resolve();
    expect(source.value).toBe(0);
    expect(result.value).toBe(0);
    expect(isPending(source)).toBe(true);
    expect(isPending(result)).toBe(true);

    attempts.get(2)!.resolve(20);
    await vi.waitFor(() => expect(source.value).toBe(2));
    expect(result.value).toBe(20);
    expect(isPending(source)).toBe(false);
    expect(isPending(result)).toBe(false);
  });

  it("does not rerun a held derived value from a superseded committed store object", async () => {
    const refresh = $state(0);
    let resolveCount!: () => void;
    let resolveDerived!: () => void;
    let derivedRuns = 0;

    const count = $store(async () => {
      const version = refresh.value;
      if (version === 0) return { value: 1 };
      await new Promise<void>(resolve => { resolveCount = resolve; });
      return { value: 0 };
    });
    await vi.waitFor(() => expect(count.value).toBe(1));

    const count2 = $computed(async () => {
      const version = refresh.value;
      const nextCount = count.value;
      derivedRuns++;
      if (version === 0) return nextCount * 2;
      return new Promise<number>(resolve => { resolveDerived = () => resolve(nextCount * 2); });
    });

    await vi.waitFor(() => expect(count2.value).toBe(2));

    refresh.value = 1;
    await vi.waitFor(() => expect(resolveCount).toBeTypeOf("function"));
    resolveCount();
    await vi.waitFor(() => expect(resolveDerived).toBeTypeOf("function"));

    // The visible store still points at the previous committed object while
    // count2 is waiting on the staged replacement.
    expect(count.value).toBe(1);
    count.value = 9;

    expect(count.value).toBe(9);
    expect(count2.value).toBe(2);
    expect(derivedRuns).toBe(2);

    resolveDerived();
    await vi.waitFor(() => expect(count.value).toBe(0));
    expect(count2.value).toBe(0);
    expect(derivedRuns).toBe(2);
  });

  it("restarts held derived work when its staged store dependency changes in place", async () => {
    const refresh = $state(0);
    const shared = { value: 1 };
    let resolveCount!: () => void;
    const derivedResolvers: Array<(value: number) => void> = [];
    let derivedRuns = 0;

    const count = $store(async () => {
      const version = refresh.value;
      if (version === 0) return shared;
      await new Promise<void>(resolve => { resolveCount = resolve; });
      return shared;
    });
    await vi.waitFor(() => expect(count.value).toBe(shared.value));

    const count2 = $computed(async () => {
      const version = refresh.value;
      const nextCount = count.value;
      derivedRuns++;
      const nextValue = nextCount * 2;
      if (version === 0) return nextValue;
      return new Promise<number>(resolve => derivedResolvers.push(resolve));
    });

    await vi.waitFor(() => expect(count2.value).toBe(2));

    refresh.value = 1;
    await vi.waitFor(() => expect(resolveCount).toBeTypeOf("function"));
    resolveCount();
    await vi.waitFor(() => expect(derivedResolvers).toHaveLength(1));

    // The staged result and the visible committed result share this object.
    // Its property notification must restart the speculative computation.
    count.value = 5;
    await vi.waitFor(() => expect(derivedResolvers).toHaveLength(2));
    expect(derivedRuns).toBe(3);
    expect(count2.value).toBe(2);
    expect(isPending(count2)).toBe(true);

    // The obsolete async run is ignored after the staged dependency changed.
    derivedResolvers[0](2);
    await Promise.resolve();
    await Promise.resolve();
    expect(count2.value).toBe(2);
    expect(isPending(count2)).toBe(true);

    derivedResolvers[1](10);
    await vi.waitFor(() => expect(count2.value).toBe(10));
    expect(count.value).toBe(5);
    expect(isPending(count2)).toBe(false);
  });

  it("uses staged dynamic dependencies when deciding whether writes overlap a held update", async () => {
    const chooseLeft = $state(true);
    const left = $state(1);
    const right = $state(2);
    let resolveDerived!: (value: number) => void;
    let derivedRuns = 0;

    const selected = $computed(async () => {
      const current = chooseLeft.value ? left.value : right.value;
      derivedRuns++;
      if (current === 1) return 1;
      return new Promise<number>(resolve => { resolveDerived = resolve; });
    });

    await vi.waitFor(() => expect(selected.value).toBe(1));

    batch(() => {
      chooseLeft.value = false;
      right.value = 3;
    });
    await vi.waitFor(() => expect(resolveDerived).toBeTypeOf("function"));

    // The staged computation has switched to right. A write to left is
    // independent even though the last committed dependency graph used it.
    expect(chooseLeft.value).toBe(true);
    expect(right.value).toBe(2);
    left.value = 9;

    expect(left.value).toBe(9);
    expect(selected.value).toBe(1);
    expect(derivedRuns).toBe(2);

    resolveDerived(6);
    await vi.waitFor(() => expect(chooseLeft.value).toBe(false));
    expect(right.value).toBe(3);
    expect(left.value).toBe(9);
    expect(selected.value).toBe(6);
    expect(derivedRuns).toBe(2);
  });

  it("merges writes to a newly selected dynamic dependency into the held update", async () => {
    const chooseLeft = $state(true);
    const left = $state(1);
    const right = $state(2);
    const resolvers = new Map<string, (value: number) => void>();
    const runs: string[] = [];

    const selected = $computed(async () => {
      const branch = chooseLeft.value ? "left" : "right";
      const current = branch === "left" ? left.value : right.value;
      const key = branch + ":" + current;
      runs.push(key);
      if (key === "left:1") return 1;
      return new Promise<number>(resolve => { resolvers.set(key, resolve); });
    });

    await vi.waitFor(() => expect(selected.value).toBe(1));

    batch(() => {
      chooseLeft.value = false;
      right.value = 3;
    });
    await vi.waitFor(() => expect(resolvers.has("right:3")).toBe(true));

    // The previous dependency is no longer part of the staged graph.
    left.value = 9;
    expect(left.value).toBe(9);
    expect(chooseLeft.value).toBe(true);
    expect(right.value).toBe(2);
    expect(latest(chooseLeft)).toBe(false);
    expect(latest(right)).toBe(3);

    // The newly selected dependency is part of the staged graph, so this
    // write must supersede the pending right:3 run without exposing either
    // staged input to ordinary readers.
    right.value = 4;
    await vi.waitFor(() => expect(resolvers.has("right:4")).toBe(true));
    expect(runs).toEqual(["left:1", "right:3", "right:4"]);
    expect(chooseLeft.value).toBe(true);
    expect(right.value).toBe(2);
    expect(left.value).toBe(9);
    expect(latest(right)).toBe(4);

    resolvers.get("right:3")?.(30);
    await Promise.resolve();
    await Promise.resolve();
    expect(selected.value).toBe(1);
    expect(isPending(selected)).toBe(true);

    resolvers.get("right:4")?.(40);
    await vi.waitFor(() => expect(chooseLeft.value).toBe(false));
    expect(right.value).toBe(4);
    expect(left.value).toBe(9);
    expect(selected.value).toBe(40);
    expect(isPending(selected)).toBe(false);
  });

  it("merges overlapping input writes into the latest held async update", async () => {
    const left = $state(0);
    const right = $state(0);
    const resolvers = new Map<string, (value: number) => void>();

    const combined = $computed(async () => {
      const a = left.value;
      const b = right.value;
      const key = a + ":" + b;
      if (key === "0:0") return 0;
      return new Promise<number>(resolve => { resolvers.set(key, resolve); });
    });

    await vi.waitFor(() => expect(combined.value).toBe(0));

    left.value = 1;
    await vi.waitFor(() => expect(resolvers.has("1:0")).toBe(true));
    expect(left.value).toBe(0);

    // This write touches the same async computation, so it supersedes the
    // first draft and restarts it with both latest inputs.
    right.value = 2;
    await vi.waitFor(() => expect(resolvers.has("1:2")).toBe(true));

    expect(left.value).toBe(0);
    expect(right.value).toBe(0);
    expect(combined.value).toBe(0);

    resolvers.get("1:0")?.(10);
    await Promise.resolve();
    await Promise.resolve();
    expect(left.value).toBe(0);
    expect(right.value).toBe(0);
    expect(combined.value).toBe(0);

    resolvers.get("1:2")?.(12);
    await vi.waitFor(() => expect(left.value).toBe(1));
    expect(right.value).toBe(2);
    expect(combined.value).toBe(12);
  });

  it("commits held inputs on async failure and preserves the last successful value", async () => {
    const source = $state("ready");
    let rejectResult!: (error: Error) => void;
    let resolveRetry!: (value: string) => void;

    const result = $computed(async () => {
      const current = source.value;
      if (current === "ready") return "ready";
      if (current === "retry") {
        return new Promise<string>(resolve => { resolveRetry = resolve; });
      }
      return new Promise<string>((_resolve, reject) => { rejectResult = reject; });
    });

    await vi.waitFor(() => expect(result.value).toBe("ready"));

    source.value = "failed";
    await vi.waitFor(() => expect(rejectResult).toBeTypeOf("function"));

    expect(source.value).toBe("ready");
    expect(latest(source)).toBe("failed");
    expect(isPending(source)).toBe(true);
    expect(result.value).toBe("ready");

    rejectResult(new Error("request failed"));
    await vi.waitFor(() => expect(source.value).toBe("failed"));

    expect(() => result.value).toThrow("request failed");
    expect(latest(result)).toBe("ready");
    expect(isPending(source)).toBe(false);
    expect(isPending(result)).toBe(false);

    // An errored resource can start a fresh held transaction and recover.
    source.value = "retry";
    await vi.waitFor(() => expect(resolveRetry).toBeTypeOf("function"));
    expect(source.value).toBe("failed");
    expect(() => result.value).toThrow("request failed");
    expect(isPending(source)).toBe(true);

    resolveRetry("recovered");
    await vi.waitFor(() => expect(source.value).toBe("retry"));
    expect(result.value).toBe("recovered");
    expect(isPending(result)).toBe(false);
  });

  it("holds every state write in the same batch with an async dependent", async () => {
    const count = $state(0);
    const label = $state("old");
    let resolveUpdate!: (value: number) => void;
    const derived = $computed(async () => {
      const current = count.value;
      if (current === 0) return 0;
      return new Promise<number>(resolve => { resolveUpdate = resolve; });
    });

    await vi.waitFor(() => expect(derived.value).toBe(0));

    batch(() => {
      count.value = 1;
      label.value = "new";
    });

    expect(count.value).toBe(0);
    expect(label.value).toBe("old");
    expect(latest(count)).toBe(1);
    expect(latest(label)).toBe("new");
    expect(isPending(label)).toBe(true);

    resolveUpdate(2);
    await vi.waitFor(() => expect(count.value).toBe(1));
    expect(label.value).toBe("new");
    expect(derived.value).toBe(2);
  });


  it("does not hold a source write while an async resource is on its first load", async () => {
    const key = $state(0);
    const resolvers = new Map<number, (value: number) => void>();
    const value = $computed(async () => {
      const current = key.value;
      return new Promise<number>(resolve => resolvers.set(current, resolve));
    });

    expect(() => value.value).toThrow(PendingReadError);
    key.value = 1;

    expect(key.value).toBe(1);
    expect(isPending(key)).toBe(false);
    expect(() => value.value).toThrow(PendingReadError);

    resolvers.get(1)?.(10);
    await vi.waitFor(() => expect(value.value).toBe(10));
  });

  it("restarts first-load async resources after a held update commits", async () => {
    const key = $state(0);
    let resolveAnchor!: (value: number) => void;
    const anchor = $computed(async () => {
      const current = key.value;
      if (current === 0) return 0;
      return new Promise<number>(resolve => { resolveAnchor = resolve; });
    });
    const attempts = new Map<number, () => void>();
    const firstLoad = $computed(async () => {
      const current = key.value;
      return new Promise<number>(resolve => attempts.set(current, () => resolve(current)));
    });

    await vi.waitFor(() => expect(anchor.value).toBe(0));
    expect(() => firstLoad.value).toThrow(PendingReadError);

    key.value = 1;
    expect(key.value).toBe(0);
    expect(isPending(key)).toBe(true);
    expect(attempts.has(1)).toBe(false);

    resolveAnchor(1);
    await vi.waitFor(() => expect(key.value).toBe(1));
    await vi.waitFor(() => expect(attempts.has(1)).toBe(true));
    expect(() => firstLoad.value).toThrow(PendingReadError);
    attempts.get(1)?.();
    await vi.waitFor(() => expect(firstLoad.value).toBe(1));
  });

  it("holds sync derived values behind a pending async dependency", async () => {
    const key = $state(0);
    let resolveNext!: (value: number) => void;
    const asyncValue = $computed(async () => {
      const current = key.value;
      if (current === 0) return 1;
      return new Promise<number>(resolve => { resolveNext = resolve; });
    });
    const doubled = $computed(() => asyncValue.value * 2);

    await vi.waitFor(() => expect(doubled.value).toBe(2));
    key.value = 1;

    expect(key.value).toBe(0);
    expect(asyncValue.value).toBe(1);
    expect(doubled.value).toBe(2);
    expect(isPending(doubled)).toBe(true);

    resolveNext(5);
    await vi.waitFor(() => expect(key.value).toBe(1));
    expect(asyncValue.value).toBe(5);
    expect(doubled.value).toBe(10);
  });


  it("notifies render effects created during a held update when it commits", async () => {
    const count = $state(0);
    let resolveNext!: (value: number) => void;
    const doubled = $computed(async () => {
      const current = count.value;
      if (current === 0) return 0;
      return new Promise<number>(resolve => { resolveNext = resolve; });
    });

    await vi.waitFor(() => expect(doubled.value).toBe(0));
    count.value = 1;
    expect(count.value).toBe(0);

    const seen: string[] = [];
    const stop = $renderEffect(() => {
      seen.push(count.value + ":" + doubled.value);
    });
    expect(seen).toEqual(["0:0"]);

    resolveNext(2);
    await vi.waitFor(() => expect(count.value).toBe(1));
    expect(seen).toEqual(["0:0", "1:2"]);
    stop();
  });

  it("keeps speculative Owner scopes detached until commit and disposes superseded scopes", async () => {
    const root = createOwner(null);
    const refresh = $state(0);
    const resolvers = new Map<number, () => void>();
    const runs: Array<{
      version: number;
      owner: NonNullable<ReturnType<typeof getOwner>>;
      child: NonNullable<ReturnType<typeof getOwner>>;
    }> = [];
    const destroyed: number[] = [];
    let computationOwner: NonNullable<ReturnType<typeof getOwner>> | null = null;
    let result!: { readonly value: number };

    runWithOwner(root, () => {
      result = $computed(async () => {
        const version = refresh.value;
        const child = createOwner();
        const owner = child.parent!;
        if (version === 0) computationOwner = owner;
        runWithOwner(child, () => onDestroy(() => destroyed.push(version)));
        runs.push({ version, owner, child });

        if (version === 0) return 0;
        await new Promise<void>(resolve => { resolvers.set(version, resolve); });
        return version;
      });
    });

    await vi.waitFor(() => expect(result.value).toBe(0));
    expect(computationOwner).not.toBeNull();
    const initial = runs[0]!;
    expect(initial.owner).toBe(computationOwner);
    expect(initial.child.parent).toBe(computationOwner);
    expect(computationOwner!.children).toContain(initial.child);

    refresh.value = 1;
    await vi.waitFor(() => expect(runs.some(run => run.version === 1)).toBe(true));
    const superseded = runs.find(run => run.version === 1)!;
    expect(superseded.owner).not.toBe(computationOwner);
    expect(superseded.owner.parent).toBe(computationOwner);
    expect(computationOwner!.children).not.toContain(superseded.owner);
    expect(initial.child.disposed).toBe(false);
    expect(destroyed).toEqual([]);

    refresh.value = 2;
    await vi.waitFor(() => expect(runs.some(run => run.version === 2)).toBe(true));
    const latest = runs.find(run => run.version === 2)!;
    expect(superseded.owner.disposed).toBe(true);
    expect(superseded.child.disposed).toBe(true);
    expect(destroyed).toEqual([1]);
    expect(initial.child.disposed).toBe(false);
    expect(computationOwner!.children).not.toContain(latest.owner);

    resolvers.get(1)?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(result.value).toBe(0);

    resolvers.get(2)?.();
    await vi.waitFor(() => expect(result.value).toBe(2));
    expect(initial.child.disposed).toBe(true);
    expect(latest.owner.disposed).toBe(false);
    expect(latest.child.disposed).toBe(false);
    expect(computationOwner!.children).toContain(latest.owner);
    expect(destroyed).toEqual([1, 0]);

    disposeOwner(root);
    expect(latest.owner.disposed).toBe(true);
    expect(latest.child.disposed).toBe(true);
    expect(destroyed).toEqual([1, 0, 2]);
  });

  it("preserves inherited and speculative Owner context across async commits", async () => {
    const root = createOwner(null);
    const inheritedKey = Symbol("inherited");
    const scopedKey = Symbol("speculative");
    const refresh = $state(0);
    const resolvers = new Map<number, () => void>();
    const scopes = new Map<number, {
      owner: NonNullable<ReturnType<typeof getOwner>>;
      child: NonNullable<ReturnType<typeof getOwner>>;
    }>();
    let computationOwner: NonNullable<ReturnType<typeof getOwner>> | null = null;
    let result!: { readonly value: number };

    runWithOwner(root, () => {
      setOwnerContext(inheritedKey, "root-context");
      result = $computed(async () => {
        const version = refresh.value;
        expect(getOwnerContext(inheritedKey)).toBe("root-context");
        if (version === 0) {
          const probe = createOwner();
          computationOwner = probe.parent;
          disposeOwner(probe);
          return 0;
        }

        setOwnerContext(scopedKey, "draft-" + version);
        const child = createOwner();
        const owner = child.parent!;
        scopes.set(version, { owner, child });
        await new Promise<void>(resolve => { resolvers.set(version, resolve); });
        return version;
      });
    });

    await vi.waitFor(() => expect(result.value).toBe(0));
    expect(computationOwner).not.toBeNull();

    refresh.value = 1;
    await vi.waitFor(() => expect(scopes.has(1)).toBe(true));
    const discarded = scopes.get(1)!;
    expect(discarded.owner.parent).toBe(computationOwner);
    expect(runWithOwner(discarded.child, () => getOwnerContext(scopedKey))).toBe("draft-1");
    expect(runWithOwner(discarded.child, () => getOwnerContext(inheritedKey))).toBe("root-context");

    refresh.value = 2;
    await vi.waitFor(() => expect(scopes.has(2)).toBe(true));
    const committed = scopes.get(2)!;
    expect(discarded.owner.disposed).toBe(true);
    expect(discarded.child.disposed).toBe(true);
    expect(runWithOwner(committed.child, () => getOwnerContext(scopedKey))).toBe("draft-2");
    expect(runWithOwner(committed.child, () => getOwnerContext(inheritedKey))).toBe("root-context");

    resolvers.get(1)?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(result.value).toBe(0);
    expect(committed.owner.disposed).toBe(false);

    resolvers.get(2)?.();
    await vi.waitFor(() => expect(result.value).toBe(2));
    expect(committed.owner.parent).toBe(computationOwner);
    expect(computationOwner!.children).toContain(committed.owner);
    expect(computationOwner!.children).not.toContain(discarded.owner);
    expect(runWithOwner(committed.child, () => getOwnerContext(scopedKey))).toBe("draft-2");

    disposeOwner(root);
    expect(committed.owner.disposed).toBe(true);
    expect(committed.child.disposed).toBe(true);
  });

  it("stops a draft rerun when its owner cleanup disposes the computation", async () => {
    const root = createOwner(null);
    const refresh = $state(0);
    let releaseCount!: () => void;
    const count = $computed(async () => {
      const version = refresh.value;
      if (version === 0) return 0;
      await new Promise<void>(resolve => { releaseCount = resolve; });
      return 1;
    });

    await vi.waitFor(() => expect(count.value).toBe(0));

    let computationOwner: NonNullable<ReturnType<typeof getOwner>> | null = null;
    let draftOwner: NonNullable<ReturnType<typeof getOwner>> | null = null;
    let cleanupRuns = 0;
    let combined!: { readonly value: number };

    runWithOwner(root, () => {
      combined = $computed(async () => {
        const version = refresh.value;
        const owner = getOwnerContextScope()!;
        if (version === 0) computationOwner = owner;

        if (version === 1) {
          draftOwner = owner;
          const child = createOwner();
          runWithOwner(child, () => onDestroy(() => {
            cleanupRuns++;
            disposeOwner(computationOwner!);
          }));
        }

        return count.value;
      });
    });

    await vi.waitFor(() => expect(combined.value).toBe(0));
    refresh.value = 1;
    await vi.waitFor(() => expect(releaseCount).toBeTypeOf("function"));

    releaseCount();
    await vi.waitFor(() => expect(computationOwner!.disposed).toBe(true));

    expect(cleanupRuns).toBe(1);
    expect(draftOwner!.disposed).toBe(true);
    expect(refresh.value).toBe(1);

    disposeOwner(root);
  });

  it("runs mounts only for the winning speculative Owner scope", async () => {
    const root = createOwner(null);
    const refresh = $state(0);
    const resolvers = new Map<number, () => void>();
    const owners: Array<{
      version: number;
      owner: NonNullable<ReturnType<typeof getOwner>>;
    }> = [];
    const mounted: number[] = [];
    const unmounted: number[] = [];
    let result!: { readonly value: number };

    runWithOwner(root, () => {
      result = $computed(async () => {
        const version = refresh.value;
        const probe = createOwner();
        const owner = probe.parent!;
        disposeOwner(probe);
        owners.push({ version, owner });
        onMount(() => {
          mounted.push(version);
          return () => unmounted.push(version);
        });

        if (version === 0) return 0;
        await new Promise<void>(resolve => { resolvers.set(version, resolve); });
        return version;
      });
    });

    await vi.waitFor(() => expect(result.value).toBe(0));
    const computationOwner = owners[0]!.owner;
    runOwnerMounts(computationOwner);
    expect(mounted).toEqual([0]);

    refresh.value = 1;
    await vi.waitFor(() => expect(owners.some(item => item.version === 1)).toBe(true));
    const discarded = owners.find(item => item.version === 1)!.owner;
    expect(mounted).toEqual([0]);

    refresh.value = 2;
    await vi.waitFor(() => expect(owners.some(item => item.version === 2)).toBe(true));
    expect(discarded.disposed).toBe(true);
    expect(mounted).toEqual([0]);
    expect(unmounted).toEqual([]);

    resolvers.get(1)?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(result.value).toBe(0);
    expect(mounted).toEqual([0]);

    resolvers.get(2)?.();
    await vi.waitFor(() => expect(result.value).toBe(2));
    expect(mounted).toEqual([0, 2]);
    expect(unmounted).toEqual([0]);

    disposeOwner(root);
    expect(unmounted).toEqual([0, 2]);
  });

  it("keeps function components owner-transparent", () => {
    const owner = createOwner(null);
    let captured: unknown;
    runWithOwner(owner, () => {
      const child = createOwner();
      captured = getOwner();
      disposeOwner(child);
    });
    expect(captured).toBe(owner);
    disposeOwner(owner);
  });

  it("keeps the Owner aliases used by the renderer and lazy ranges", () => {
    const owner = createOwner(null);
    const mounted = vi.fn();

    expect(owner.id).toBe(owner.identityID);

    runWithOwner(owner, () => onMount(mounted));

    expect(owner.mount).toBe(owner.mounts);
    expect(owner.mount).toHaveLength(1);

    runOwnerMounts(owner);
    expect(mounted).toHaveBeenCalledOnce();

    const transparent = createOwner(owner, { identity: false });
    expect(transparent.id).toBeUndefined();
    disposeOwner(owner);
  });

  it("keeps lazy-loaded component modules out of async hydration serialization", async () => {
    const owner = createOwner(null);
    let resolveModule!: (component: () => string) => void;
    const modulePromise = new Promise<() => string>(resolve => {
      resolveModule = resolve;
    });
    const loadComponent = () => modulePromise;
    regsterAsyncGetterFromLazy(loadComponent);

    const component = runWithOwner(owner, () => $computed(loadComponent));
    let pending: PendingReadError | undefined;

    try {
      expect(() => runWithOwner(owner, () => component.value)).toThrow(PendingReadError);
      try {
        runWithOwner(owner, () => component.value);
      } catch (error) {
        if (error instanceof PendingReadError) pending = error;
        else throw error;
      }

      expect(pending).toBeDefined();
      expect(isPromiseFromLazy(pending!.promise)).toBe(true);

      resolveModule(() => "loaded");
      await vi.waitFor(() => {
        expect(runWithOwner(owner, () => component.value)()).toBe("loaded");
      });

      expect(getAsyncResourceValues(owner)).toEqual({});
    } finally {
      disposeOwner(owner);
    }
  });
});


describe("lazy dependency bookkeeping", () => {
  it("keeps unobserved computation outputs free of observer arrays and uses an inline single dependency", () => {
    const owner = createOwner(null);
    const source = node();
    expect(source.observers).toBeUndefined();
    expect(source.observerSlots).toBeUndefined();
    const computation = runWithOwner(owner, () =>
      createComputation(() => {
        track(source);
      }),
    );

    executeInitialComputation(computation);

    expect(computation.observers).toBeUndefined();
    expect(computation.observerSlots).toBeUndefined();
    expect(computation.dependency0).toBe(source);
    expect(computation.dependencyList).toBeUndefined();
    expect(computation.dependency0).toBe(source);
    expect(computation.dependencyList).toBeUndefined();
    expect(computation.dependencies).toEqual([source]);
    expect(computation.dependencySlots).toEqual([0]);
    expect(Object.hasOwn(computation, "nextChildID")).toBe(false);
    expect(Object.hasOwn(computation, "nextNodeID")).toBe(false);
    expect(source.observer).toBe(computation);
    expect(source.observerSlot).toBe(0);
    expect(source.observers).toBeUndefined();
    expect(source.observerSlots).toBeUndefined();

    disposeOwner(owner);
  });

  it("keeps two source observers inline and promotes only a third subscriber to arrays", () => {
    const source = node();
    const firstOwner = createOwner(null);
    const secondOwner = createOwner(null);
    const thirdOwner = createOwner(null);
    let firstRuns = 0;
    let secondRuns = 0;
    let thirdRuns = 0;

    const first = runWithOwner(firstOwner, () =>
      createComputation(() => {
        track(source);
        firstRuns++;
      }),
    );
    const second = runWithOwner(secondOwner, () =>
      createComputation(() => {
        track(source);
        secondRuns++;
      }),
    );
    const third = runWithOwner(thirdOwner, () =>
      createComputation(() => {
        track(source);
        thirdRuns++;
      }),
    );

    executeInitialComputation(first);
    expect(source.observer).toBe(first);
    expect(source.observer2).toBeUndefined();
    expect(source.observers).toBeUndefined();

    executeInitialComputation(second);
    expect(source.observer).toBe(first);
    expect(source.observerSlot).toBe(0);
    expect(source.observer2).toBe(second);
    expect(source.observerSlot2).toBe(0);
    expect(source.observers).toBeUndefined();
    expect(source.observerSlots).toBeUndefined();

    executeInitialComputation(third);
    expect(source.observer).toBeUndefined();
    expect(source.observer2).toBeUndefined();
    expect(source.observers).toEqual([first, second, third]);
    expect(source.observerSlots).toEqual([0, 0, 0]);

    // Array removal swaps the last observer into the removed position,
    // then demotes the remaining two subscribers back into inline slots.
    disposeOwner(firstOwner);
    expect(source.observers).toBeUndefined();
    expect(source.observer).toBe(third);
    expect(source.observerSlot).toBe(0);
    expect(source.observer2).toBe(second);
    expect(source.observerSlot2).toBe(0);

    notify(source);
    expect(firstRuns).toBe(1);
    expect(secondRuns).toBe(2);
    expect(thirdRuns).toBe(2);

    disposeOwner(secondOwner);
    expect(source.observer).toBe(third);
    expect(source.observer2).toBeUndefined();
    expect(source.observerSlot2).toBeUndefined();

    notify(source);
    expect(secondRuns).toBe(2);
    expect(thirdRuns).toBe(3);

    disposeOwner(thirdOwner);
    expect(source.observer).toBeUndefined();
    expect(source.observerSlot).toBeUndefined();
    expect(source.observer2).toBeUndefined();
    expect(source.observerSlot2).toBeUndefined();
  });

  it("deduplicates dependencies inline and promotes storage only after two sources", () => {
    const owner = createOwner(null);
    const first = node();
    const second = node();
    const third = node();
    const computation = runWithOwner(owner, () =>
      createComputation(() => {
        track(first);
        track(first);
        track(second);
        track(second);
        track(third);
        track(third);
      }),
    );

    executeInitialComputation(computation);

    expect(computation.dependency0).toBeUndefined();
    expect(computation.dependency1).toBeUndefined();
    expect(computation.dependencyList).toEqual([first, second, third]);
    expect(computation.dependencies).toEqual([first, second, third]);
    expect(computation.dependencySlots).toEqual([0, 0, 0]);
    expect(first.observer).toBe(computation);
    expect(first.observerSlot).toBe(0);
    expect(second.observer).toBe(computation);
    expect(second.observerSlot).toBe(1);
    expect(third.observer).toBe(computation);
    expect(third.observerSlot).toBe(2);

    disposeOwner(owner);
  });
});


describe("effect allocation", () => {
  it("does not create AbortControllers for render effects", () => {
    const owner = createOwner(null);
    let stop!: () => void;

    runWithOwner(owner, () => {
      stop = $renderEffect(() => {});
    });

    const effect = owner.children?.find((child) => child.kind === "effect");
    expect(effect).toBeDefined();
    expect(Object.hasOwn(effect!, "controller")).toBe(false);
    expect(Object.hasOwn(effect!, "initialController")).toBe(false);

    stop();
    disposeOwner(owner);
  });
});


describe("internal render-effect allocation", () => {
  it("uses the computation prototype for disposal and exposes the owned computation", () => {
    const owner = createOwner(null);
    let runs = 0;
    let computation!: ReturnType<typeof $renderEffectInternalHandle>;

    runWithOwner(owner, () => {
      computation = $renderEffectInternalHandle(() => {
        runs++;
      });
    });

    expect(runs).toBe(1);
    expect(owner.children).toContain(computation);
    expect(Object.hasOwn(computation, "dispose")).toBe(false);
    expect(typeof computation.dispose).toBe("function");

    computation.dispose();

    expect(computation.disposed).toBe(true);
    expect(owner.children).not.toContain(computation);
    disposeOwner(owner);
  });
});
