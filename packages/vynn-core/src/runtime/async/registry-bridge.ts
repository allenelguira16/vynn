import type { Owner } from "../../life-cycle/owner";

export type AsyncResourceValue<T = unknown> = {
  found: boolean;
  value: T | undefined;
};

export type AsyncResourceRegistry = {
  hasAsyncResourceValue: (resourceID: string | undefined, owner?: Owner | null) => boolean;
  readAsyncResourceValue: <T = unknown>(
    resourceID: string | undefined,
    owner?: Owner | null,
  ) => AsyncResourceValue<T>;
  writeAsyncResourceValue: (
    resourceID: string | undefined,
    value: unknown,
    owner?: Owner | null,
  ) => void;
  withAsyncHydrationProbe: <T>(callback: () => T) => T;
};

let registry: AsyncResourceRegistry | undefined;
let loading: Promise<AsyncResourceRegistry> | undefined;

export function setAsyncResourceRegistry(value: AsyncResourceRegistry): void {
  registry = value;
}

export function getAsyncResourceRegistry(): AsyncResourceRegistry | undefined {
  return registry;
}

/** Load serialization and hydration support only after an async resource is detected. */
export function loadAsyncResourceRegistry(): Promise<AsyncResourceRegistry> {
  if (registry) return Promise.resolve(registry);

  loading ??= import("./runtime").then(module => {
    module.registerAsyncResourceRegistry();
    if (!registry) {
      throw new Error("[vynn]: Async resource runtime failed to register.");
    }
    return registry;
  });

  return loading;
}

/** Start loading serialization support after a Promise-backed resource is detected. */
export function withAsyncResourceRegistry<T>(promise: PromiseLike<T>): Promise<T> {
  if (!registry) {
    void loadAsyncResourceRegistry().catch(() => {
      // The active render entrypoint owns registry setup. A standalone CSR
      // resource does not need serialization to settle successfully.
    });
  }

  // Never add registry loading to the resource's own settlement timing.
  return Promise.resolve(promise);
}
