import { describe, expect, it } from "vitest";

import { getRuntimeContext } from "../../src/runtime/context";
import {
  createComputedNode,
  createComputation,
  deferDependencyCommit,
  execute,
  hasDependency,
  node,
  notify,
  resumeExecution,
  runComputation,
  refreshComputationHeight,
  settleDependencyCommit,
  track,
  type ExecutionContext,
} from "../../src/reactivity/graph";

describe("reactivity graph nodes", () => {
  it("stores computed value and async state on the derived graph node", () => {
    const computed = createComputedNode(() => {}, 0);

    expect(computed.currentValue).toBeUndefined();
    expect(computed.hasValue).toBe(false);
    expect(computed.pending).toBe(false);
    expect(computed.pendingPromise).toBeUndefined();
    expect(computed.error).toBeUndefined();
    expect(computed.hasError).toBe(false);
    expect(computed.version).toBe(0);
    expect(computed.dirty).toBe(true);

    computed.dispose();
  });

  it("uses one node as both a derived computation and its output source", () => {
    const computed = createComputedNode(() => {}, 0);
    const runs: number[] = [];
    const consumer = createComputation(() => {
      runs.push(1);
    }, 1);

    execute(consumer, () => track(computed));

    expect(computed.subscribers?.computation).toBe(consumer);
    expect(consumer.dependencies?.source).toBe(computed);

    notify(computed);

    expect(runs).toEqual([1]);

    consumer.dispose();
    expect(computed.subscribers).toBeNull();
    computed.dispose();
  });

  it("releases disposed callbacks without losing an active execution context", () => {
    const computed = createComputedNode(() => {}, 0);
    const runtimeContext = computed.runtimeContext;
    const execution = execute(computed, current => current);

    computed.dispose();

    expect(computed.callback).toBeUndefined();
    expect(computed.runtimeContext).toBeUndefined();
    expect(execution.runtimeContext).toBe(runtimeContext);

    let resumedContext: ReturnType<typeof getRuntimeContext> | undefined;
    resumeExecution(execution, () => {
      resumedContext = getRuntimeContext();
    });

    expect(resumedContext).toBe(runtimeContext);
  });


  it("clears hasDependencies when a rerun no longer reads any sources", () => {
    const source = node();
    let shouldTrack = true;
    let computation!: ReturnType<typeof createComputation>;

    computation = createComputation(() => {
      execute(computation, () => {
        if (shouldTrack) track(source);
      });
    }, 1);

    runComputation(computation);
    expect(computation.hasDependencies).toBe(true);
    expect(source.subscribers?.computation).toBe(computation);

    shouldTrack = false;
    runComputation(computation);

    expect(computation.hasDependencies).toBe(false);
    expect(computation.dependencies).toBeNull();
    expect(source.subscribers).toBeNull();

    computation.dispose();
  });

  it("reuses dependency links when a computation reruns with the same sources", () => {
    const source = node();
    let computation!: ReturnType<typeof createComputation>;

    computation = createComputation(() => {
      execute(computation, () => track(source));
    }, 1);

    runComputation(computation);
    const firstLink = computation.dependencies;

    expect(firstLink?.source).toBe(source);
    expect(source.subscribers).toBe(firstLink);

    runComputation(computation);

    expect(computation.dependencies).toBe(firstLink);
    expect(computation.dependenciesTail).toBe(firstLink);
    expect(source.subscribers).toBe(firstLink);
    expect(source.subscribersTail).toBe(firstLink);

    computation.dispose();
    expect(source.subscribers).toBeNull();
  });

  it("reuses stable dependencies and removes stale edges after a branch changes", () => {
    const stable = node();
    const previous = node();
    const next = node();
    let usePrevious = true;
    let computation!: ReturnType<typeof createComputation>;

    computation = createComputation(() => {
      execute(computation, () => {
        track(stable);
        track(usePrevious ? previous : next);
        track(stable);
      });
    }, 1);

    runComputation(computation);
    const stableLink = computation.dependencies;
    const previousLink = stableLink?.nextDependency;

    expect(previousLink?.source).toBe(previous);
    expect(previous.subscribers).toBe(previousLink);

    usePrevious = false;
    runComputation(computation);

    const nextLink = stableLink?.nextDependency;
    expect(computation.dependencies).toBe(stableLink);
    expect(computation.dependenciesTail).toBe(nextLink);
    expect(nextLink?.source).toBe(next);
    expect(previous.subscribers).toBeNull();
    expect(next.subscribers).toBe(nextLink);
    expect(stable.subscribers).toBe(stableLink);
    expect(stable.subscribersTail).toBe(stableLink);
    expect(hasDependency(computation, stable)).toBe(true);
    expect(hasDependency(computation, next)).toBe(true);
    expect(hasDependency(computation, previous)).toBe(false);

    runComputation(computation);
    expect(computation.dependencies).toBe(stableLink);
    expect(computation.dependenciesTail).toBe(nextLink);

    computation.dispose();
  });

  it("keeps previous dependency links when a getter throws and prunes them after recovery", () => {
    const oldSource = node();
    const currentSource = node();
    const failure = new Error("getter failed");
    const computation = createComputation(() => {}, 1);

    execute(computation, () => track(oldSource));

    expect(() => execute(computation, () => {
      track(currentSource);
      throw failure;
    })).toThrow(failure);

    expect(oldSource.subscribers?.computation).toBe(computation);
    expect(currentSource.subscribers?.computation).toBe(computation);
    expect(computation.hasDependencies).toBe(true);
    expect(hasDependency(computation, currentSource)).toBe(true);
    expect(hasDependency(computation, oldSource)).toBe(false);

    execute(computation, () => track(currentSource));

    expect(oldSource.subscribers).toBeNull();
    expect(currentSource.subscribers?.computation).toBe(computation);
    expect(computation.hasDependencies).toBe(true);

    computation.dispose();
  });

  it("keeps previous dependency links until an asynchronous pass resolves", async () => {
    const oldSource = node();
    const currentSource = node();
    const computation = createComputation(() => {}, 1);
    let resolve!: () => void;
    const pending = new Promise<void>(done => {
      resolve = done;
    });

    execute(computation, () => track(oldSource));
    execute(computation, () => {
      track(currentSource);
      return pending;
    });

    expect(oldSource.subscribers?.computation).toBe(computation);
    expect(currentSource.subscribers?.computation).toBe(computation);
    expect(computation.hasDependencies).toBe(true);

    resolve();
    await pending;
    await Promise.resolve();

    expect(oldSource.subscribers).toBeNull();
    expect(currentSource.subscribers?.computation).toBe(computation);
    expect(computation.hasDependencies).toBe(true);

    computation.dispose();
  });

  it("keeps previous dependency links when an asynchronous pass rejects", async () => {
    const oldSource = node();
    const currentSource = node();
    const failure = new Error("async getter failed");
    const computation = createComputation(() => {}, 1);
    let reject!: (cause: unknown) => void;
    const pending = new Promise<void>((_resolve, fail) => {
      reject = fail;
    });

    execute(computation, () => track(oldSource));
    execute(computation, () => {
      track(currentSource);
      return pending;
    });

    reject(failure);
    await expect(pending).rejects.toBe(failure);
    await Promise.resolve();

    expect(oldSource.subscribers?.computation).toBe(computation);
    expect(currentSource.subscribers?.computation).toBe(computation);
    expect(computation.hasDependencies).toBe(true);

    computation.dispose();
  });

  it("does not let a superseded async pass trim a newer dependency generation", async () => {
    const oldSource = node();
    const pendingSource = node();
    const currentSource = node();
    const computation = createComputation(() => {}, 1);
    let resolve!: () => void;
    const pending = new Promise<void>(done => {
      resolve = done;
    });

    execute(computation, () => track(oldSource));
    execute(computation, () => {
      track(pendingSource);
      return pending;
    });
    execute(computation, () => track(currentSource));

    expect(oldSource.subscribers).toBeNull();
    expect(pendingSource.subscribers).toBeNull();
    expect(currentSource.subscribers?.computation).toBe(computation);

    resolve();
    await pending;
    await Promise.resolve();

    expect(currentSource.subscribers?.computation).toBe(computation);
    expect(computation.dependencies?.source).toBe(currentSource);

    computation.dispose();
  });

  it("supports manually deferred dependency commits", () => {
    const oldSource = node();
    const currentSource = node();
    const computation = createComputation(() => {}, 1);
    let execution!: ExecutionContext;

    execute(computation, current => {
      execution = current;
      track(oldSource);
    });
    execute(computation, current => {
      execution = current;
      track(currentSource);
      deferDependencyCommit(current);
    });

    expect(oldSource.subscribers?.computation).toBe(computation);
    expect(currentSource.subscribers?.computation).toBe(computation);

    settleDependencyCommit(execution, true);

    expect(oldSource.subscribers).toBeNull();
    expect(currentSource.subscribers?.computation).toBe(computation);

    computation.dispose();
  });

  it("schedules same-priority work by graph height, not notification order", () => {
    const source = node();
    const middle = createComputedNode(() => {}, 0);
    const deep = createComputedNode(() => {}, 0);
    const shallow = createComputedNode(() => {}, 0);
    const runs: string[] = [];

    execute(middle, () => track(source));
    execute(deep, () => {
      track(middle);
      track(source);
    });
    execute(shallow, () => track(source));

    expect(middle.height).toBe(0);
    expect(deep.height).toBe(1);
    expect(shallow.height).toBe(0);

    middle.invalidate = () => runs.push("middle");
    deep.invalidate = () => runs.push("deep");
    shallow.invalidate = () => runs.push("shallow");

    notify(source);

    // The source subscriber list enqueues deep before shallow, but the
    // height buckets still run all height-zero work before height one.
    expect(runs).toEqual(["middle", "shallow", "deep"]);

    middle.dispose();
    deep.dispose();
    shallow.dispose();
  });

  it("updates downstream graph heights when a dependency branch changes", () => {
    const source = node();
    const leaf = createComputedNode(() => {}, 0);
    const branch = createComputedNode(() => {}, 0);
    const downstream = createComputedNode(() => {}, 0);
    let useLeaf = true;

    execute(leaf, () => track(source));
    execute(branch, () => track(useLeaf ? leaf : source));
    execute(downstream, () => track(branch));

    expect(leaf.height).toBe(0);
    expect(branch.height).toBe(1);
    expect(downstream.height).toBe(2);

    useLeaf = false;
    execute(branch, () => track(useLeaf ? leaf : source));

    expect(branch.height).toBe(0);
    expect(downstream.height).toBe(1);

    leaf.dispose();
    branch.dispose();
    downstream.dispose();
  });

  it("repositions queued descendants when an upstream height changes mid-flush", () => {
    const source = node();
    const upstream = createComputedNode(() => {}, 0);
    const downstream = createComputedNode(() => {}, 0);
    const middleBase = createComputedNode(() => {}, 0);
    const middle = createComputedNode(() => {}, 0);
    const deep = createComputedNode(() => {}, 0);
    const runs: string[] = [];

    // Subscribe downstream first so a FIFO scheduler would visit it before
    // the upstream node when the source changes.
    execute(downstream, () => {
      track(upstream);
      track(source);
    });
    execute(middleBase, () => track(source));
    execute(middle, () => track(middleBase));
    execute(deep, () => {
      track(middle);
      track(source);
    });
    execute(upstream, () => track(source));

    expect(downstream.height).toBe(1);
    expect(deep.height).toBe(2);

    upstream.invalidate = () => {
      runs.push("upstream");
      execute(upstream, () => track(deep));
    };
    downstream.invalidate = () => runs.push("downstream");
    middleBase.invalidate = () => runs.push("middle-base");
    middle.invalidate = () => runs.push("middle");
    deep.invalidate = () => runs.push("deep");

    notify(source);

    expect(upstream.height).toBe(3);
    expect(downstream.height).toBe(4);
    expect(runs.indexOf("deep")).toBeLessThan(runs.indexOf("downstream"));

    upstream.dispose();
    downstream.dispose();
    middleBase.dispose();
    middle.dispose();
    deep.dispose();
  });

  it("refreshes descendant heights while a deferred dependency frame stays open", () => {
    const source = node();
    const base = createComputedNode(() => {}, 0);
    const intermediate = createComputedNode(() => {}, 0);
    const streaming = createComputedNode(() => {}, 0);
    const downstream = createComputedNode(() => {}, 0);

    execute(base, () => track(source));
    execute(intermediate, () => track(base));
    let execution!: ExecutionContext;
    execute(streaming, current => {
      execution = current;
      track(source);
      deferDependencyCommit(current);
    });
    execute(downstream, () => track(streaming));

    expect(intermediate.height).toBe(1);
    expect(streaming.height).toBe(0);
    expect(downstream.height).toBe(1);

    resumeExecution(execution, () => track(intermediate));
    expect(streaming.height).toBe(0);

    refreshComputationHeight(streaming);

    expect(streaming.height).toBe(2);
    expect(downstream.height).toBe(3);

    settleDependencyCommit(execution, true);
    expect(streaming.height).toBe(2);
    expect(downstream.height).toBe(3);

    intermediate.dispose();
    base.dispose();
    streaming.dispose();
    downstream.dispose();
  });

  it("allows generator continuations to append dependencies to the same generation", () => {
    const beforeYield = node();
    const afterYield = node();
    const computation = createComputation(() => {}, 1);

    const execution = execute(computation, current => {
      track(beforeYield);
      return current;
    });

    expect(hasDependency(computation, beforeYield)).toBe(true);
    expect(hasDependency(computation, afterYield)).toBe(false);

    resumeExecution(execution, () => {
      track(afterYield);
    });

    expect(hasDependency(computation, beforeYield)).toBe(true);
    expect(hasDependency(computation, afterYield)).toBe(true);
    expect(computation.dependenciesTail?.source).toBe(afterYield);

    computation.dispose();
  });

  it("does not implicitly track reads first performed after a native await", async () => {
    const beforeAwait = node();
    const afterAwait = node();
    const computation = createComputation(() => {}, 1);

    await execute(computation, async () => {
      track(beforeAwait);
      await Promise.resolve();
      track(afterAwait);
    });
    await Promise.resolve();

    expect(hasDependency(computation, beforeAwait)).toBe(true);
    expect(hasDependency(computation, afterAwait)).toBe(false);
    expect(afterAwait.subscribers).toBeNull();

    computation.dispose();
    expect(beforeAwait.subscribers).toBeNull();
  });
});
