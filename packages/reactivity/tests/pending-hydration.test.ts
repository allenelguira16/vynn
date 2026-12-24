import { describe, expect, it, vi } from "vitest";

import {
  ASYNC_DATA_SSR_KEY,
  ASYNC_PENDING_STATUS_KEY,
  $effect,
  $store,
  configureReactivityRuntime,
  createOwner,
  disposeOwner,
  getAsyncResourcePendingStatusIDs,
  getAsyncResourceValues,
  getOwner,
  initializeAsyncRuntime,
  isPending,
  runWithOwner,
  type Owner,
  type Store,
} from "../src/index.js";

type PokedexResponse = {
  name: string;
};

describe("async pending hydration status", () => {
  it("keeps a hydrated resource pending until the root hydration barrier releases", async () => {
    const response: PokedexResponse = { name: "metagross-mega" };
    const serverOwner = createOwner(null);
    let resolveServerRequest!: (value: PokedexResponse) => void;
    const serverRequest = new Promise<PokedexResponse>((resolve) => {
      resolveServerRequest = resolve;
    });

    let serverStore!: Store<PokedexResponse>;
    let clientOwner: Owner | undefined;
    let stopEffect: (() => void) | undefined;
    let releaseAfterHydration: (() => void) | undefined;
    let scheduledOwner: Owner | null = null;

    const runAfterHydration = vi.fn((callback: () => void) => {
      scheduledOwner = getOwner();
      releaseAfterHydration = callback;
    });

    try {
      runWithOwner(serverOwner, () => {
        serverStore = $store(() => serverRequest);
        expect(isPending(serverStore)).toBe(true);
      });

      const pendingIDs = getAsyncResourcePendingStatusIDs(serverOwner);
      expect(pendingIDs).toHaveLength(1);

      const resourceID = pendingIDs[0]!;
      resolveServerRequest(response);
      await vi.waitFor(() => {
        expect(getAsyncResourceValues(serverOwner)?.[resourceID]).toEqual(response);
      });

      const serverValues = getAsyncResourceValues(serverOwner) ?? {};
      const hydrationPayload = {
        ...serverValues,
        [ASYNC_PENDING_STATUS_KEY]: pendingIDs,
      };

      vi.stubGlobal("window", {
        [ASYNC_DATA_SSR_KEY]: hydrationPayload,
      });

      clientOwner = createOwner(null);
      let clientStore!: Store<PokedexResponse>;
      const pendingSnapshots: boolean[] = [];

      configureReactivityRuntime({ runAfterHydration });

      runWithOwner(clientOwner, () => {
        initializeAsyncRuntime();

        clientStore = $store(
          () => new Promise<PokedexResponse>(() => {}),
        );

        // Reading a property restores the resolved value from the server
        // payload. Its actual resource state is no longer pending.
        expect(clientStore.name).toBe(response.name);

        stopEffect = $effect(() => {
          pendingSnapshots.push(isPending(clientStore));
        });
      });

      expect(pendingSnapshots).toEqual([true]);
      expect(runAfterHydration).toHaveBeenCalledTimes(1);
      expect(scheduledOwner).toBe(clientOwner);
      expect(releaseAfterHydration).toBeTypeOf("function");

      runWithOwner(clientOwner, releaseAfterHydration!);

      await vi.waitFor(() => {
        expect(pendingSnapshots).toEqual([true, false]);
      });
    } finally {
      stopEffect?.();
      if (clientOwner && !clientOwner.disposed) disposeOwner(clientOwner);
      if (!serverOwner.disposed) disposeOwner(serverOwner);
      configureReactivityRuntime({ runAfterHydration: undefined });
      vi.unstubAllGlobals();
    }
  });
});
