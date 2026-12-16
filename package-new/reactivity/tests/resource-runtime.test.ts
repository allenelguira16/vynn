import { describe, expect, it } from "vitest";
import { $computed, $state, $store, createOwner, disposeOwner, isPending, runWithOwner } from "../src";
import { enterAsyncBoundary, reportPendingRead } from "../src/internal";
import {
  allocateResourceID,
  createResourceScopeRunner,
  probeResource,
  readResourceValue,
  withResourceRuntime,
  withResourceScope,
  writeResourceValue,
} from "../src/resource-runtime";

describe("@vynn/reactivity resource runtime", () => {
  it("allocates stable nested IDs from a renderer-provided scope", () => {
    const resource = {};
    const values: Array<[string | undefined, string | undefined]> = [];
    const runtime = { mode: "server" as const, write() {} };

    withResourceRuntime(runtime, () => {
      withResourceScope("root.2", () => {
        const first = allocateResourceID(resource);
        const second = allocateResourceID(resource);
        const sibling = allocateResourceID();
        values.push([first, second]);
        expect(sibling).toBe("root.2.1");
      });
    });

    expect(values).toEqual([["root.2.0", "root.2.0"]]);
  });

  it("keeps owner-independent resource IDs isolated per runtime", () => {
    const resource = {};
    const firstRuntime = { mode: "server" as const, write() {} };
    const secondRuntime = { mode: "server" as const, write() {} };
    let firstID: string | undefined;
    let secondID: string | undefined;

    withResourceRuntime(firstRuntime, () => {
      withResourceScope("request-a", () => {
        firstID = allocateResourceID(resource);
      });
    });
    withResourceRuntime(secondRuntime, () => {
      withResourceScope("request-b", () => {
        secondID = allocateResourceID(resource);
      });
    });

    expect(firstID).toBe("request-a.0");
    expect(secondID).toBe("request-b.0");
    expect(secondID).not.toBe(firstID);
  });

  it("isolates nested runtime entries from an outer resource scope", () => {
    const outer = { mode: "server" as const, write() {} };
    const inner = { mode: "server" as const, write() {} };
    let outerFirst: string | undefined;
    let innerRoot: string | undefined;
    let outerNext: string | undefined;

    withResourceRuntime(outer, () => {
      withResourceScope("outer", () => {
        outerFirst = allocateResourceID();
        withResourceRuntime(inner, () => {
          innerRoot = allocateResourceID();
        });
        outerNext = allocateResourceID();
      });
    });

    expect(outerFirst).toBe("outer.0");
    expect(innerRoot).toBe("root.0");
    expect(outerNext).toBe("outer.1");
  });

  it("preserves a child scope counter across separate generator steps", () => {
    const runtime = { mode: "server" as const, write() {} };
    let resourceID: string | undefined;
    let runStep!: <T>(callback: () => T) => T;

    withResourceRuntime(runtime, () => {
      withResourceScope("root.0", () => {
        resourceID = allocateResourceID();
        runStep = createResourceScopeRunner(resourceID);
      });
    });

    const first = runStep(() => allocateResourceID());
    const second = runStep(() => allocateResourceID());

    expect(first).toBe("root.0.0.0");
    expect(second).toBe("root.0.0.1");
  });

  it("writes only through server adapters and reads only through client adapters", () => {
    const writes = new Map<string, unknown>();
    const server = {
      mode: "server" as const,
      write(id: string, value: unknown) {
        writes.set(id, value);
      },
    };

    withResourceRuntime(server, () => {
      writeResourceValue("root.0", false);
      expect(readResourceValue("root.0")).toEqual({ found: false, value: undefined });
    });
    expect(writes.get("root.0")).toBe(false);

    const client = {
      mode: "client" as const,
      read(id: string) {
        return writes.has(id)
          ? { found: true, value: writes.get(id) }
          : { found: false, value: undefined };
      },
    };
    withResourceRuntime(client, () => {
      expect(readResourceValue("root.0")).toEqual({ found: true, value: false });
      expect(readResourceValue("root.missing")).toEqual({ found: false, value: undefined });
    });
  });

  it("uses the client probe only inside a client runtime", () => {
    let probes = 0;
    const callback = () => {
      probes++;
      return 42;
    };
    expect(probeResource(callback)).toBe(42);
    expect(probes).toBe(1);

    const client = {
      mode: "client" as const,
      read: () => ({ found: false, value: undefined }),
      probe<T>(run: () => T) {
        return run();
      },
    };
    withResourceRuntime(client, () => {
      expect(probeResource(callback)).toBe(42);
    });
    expect(probes).toBe(2);
  });
});


describe("@vynn/reactivity async resource transport", () => {
  it("writes async state, computed, and store values through the server adapter", async () => {
    const values = new Map<string, unknown>();
    const server = {
      mode: "server" as const,
      write(id: string, value: unknown) {
        values.set(id, value);
      },
    };

    withResourceRuntime(server, () => {
      $state(() => Promise.resolve("state value"));
      $computed(() => Promise.resolve("computed value"));
      $store(() => Promise.resolve({ label: "store value" }));
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(values.get("root.0")).toBe("state value");
    expect(values.get("root.1")).toBe("computed value");
    expect(values.get("root.2")).toEqual({ label: "store value" });
  });

  it("revalidates hydrated async state while preserving its snapshot and keeps stores lazy", async () => {
    const values = new Map<string, unknown>([
      ["root.0", "server state"],
      ["root.1", { label: "server store" }],
    ]);
    let stateRuns = 0;
    let storeRuns = 0;
    const client = {
      mode: "client" as const,
      read(id: string) {
        return values.has(id)
          ? { found: true, value: values.get(id) }
          : { found: false, value: undefined };
      },
    };

    let state!: ReturnType<typeof $state<string>>;
    withResourceRuntime(client, () => {
      state = $state(() => {
        stateRuns++;
        return Promise.resolve("client state");
      });
      const store = $store(() => {
        storeRuns++;
        return Promise.resolve({ label: "client store" });
      });

      // The server value remains visible during the first client revalidation.
      expect(state.value).toBe("server state");
      expect(store.label).toBe("server store");
      expect(isPending(state)).toBe(false);
      expect(isPending(store)).toBe(false);
    });

    expect(stateRuns).toBe(1);
    expect(storeRuns).toBe(0);

    await Promise.resolve();
    expect(state.value).toBe("client state");
    expect(isPending(state)).toBe(false);
  });

  it("keeps a hydrated computed snapshot readable while its client getter refreshes", async () => {
    let resolveClient!: (value: number) => void;
    let calls = 0;
    let computed!: ReturnType<typeof $computed<number>>;
    const client = {
      mode: "client" as const,
      read(id: string) {
        return id === "root.0"
          ? { found: true, value: 41 }
          : { found: false, value: undefined };
      },
    };

    withResourceRuntime(client, () => {
      computed = $computed(() => {
        calls++;
        return new Promise<number>(resolve => {
          resolveClient = resolve;
        });
      });

      expect(isPending(computed)).toBe(true);
      expect(computed.value).toBe(41);
    });

    expect(calls).toBe(1);
    resolveClient(42);
    await Promise.resolve();
    expect(computed.value).toBe(42);
  });
});


describe("@vynn/reactivity async boundary reporting", () => {
  it("reports pending reads to the nearest ancestor boundary", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const promise = Promise.resolve();
    const reported: Promise<unknown>[] = [];
    let stop!: () => void;

    runWithOwner(parent, () => {
      stop = enterAsyncBoundary(value => reported.push(value));
    });

    runWithOwner(child, () => {
      expect(reportPendingRead(promise)).toBe(true);
    });

    expect(reported).toEqual([promise]);
    stop();
    disposeOwner(parent);
  });

  it("prefers the nearest nested boundary", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const promise = Promise.resolve();
    const outer: Promise<unknown>[] = [];
    const inner: Promise<unknown>[] = [];

    runWithOwner(parent, () => enterAsyncBoundary(value => outer.push(value)));
    runWithOwner(child, () => enterAsyncBoundary(value => inner.push(value)));
    runWithOwner(child, () => expect(reportPendingRead(promise)).toBe(true));

    expect(inner).toEqual([promise]);
    expect(outer).toEqual([]);
    disposeOwner(parent);
  });
});
