import { describe, expect, it } from "vitest";

import {
  ASYNC_DATA_SSR_KEY,
  ASYNC_PENDING_STATUS_KEY,
} from "@vynn/reactivity";
import { Await, $store, isPending } from "vynn";
import type { JSX } from "vynn";
import { renderToServer } from "@vynn/server";

type PokedexResponse = {
  name: string;
};

describe("server async pending status", () => {
  it("serializes pending branch metadata while the resource is unresolved", async () => {
    const request = new Promise<PokedexResponse>(() => {});

    const App = () => {
      const pokedex = $store(() => request);

      // The server chooses the pending branch while the request is unresolved.
      expect(isPending(pokedex)).toBe(true);

      return "Loading Pokedex";
    };

    const { body } = await renderToServer(App, "string");
    expect(body).toContain("Loading Pokedex");

    const assignment = `${ASYNC_DATA_SSR_KEY}=`;
    const assignmentStart = body.indexOf(assignment);
    expect(assignmentStart).toBeGreaterThanOrEqual(0);

    const valueStart = assignmentStart + assignment.length;
    const valueEnd = body.indexOf(";", valueStart);
    const payload = JSON.parse(body.slice(valueStart, valueEnd)) as Record<
      string,
      unknown
    >;

    const pendingIDs = payload[ASYNC_PENDING_STATUS_KEY] as string[];
    expect(pendingIDs).toEqual([expect.any(String)]);
    expect(payload[pendingIDs[0]!]).toBeUndefined();
  });

  it("leaves Await's fallback and streamed patch path unchanged", async () => {
    const response: PokedexResponse = { name: "metagross-mega" };
    let resolveRequest!: (value: PokedexResponse) => void;
    const request = new Promise<PokedexResponse>((resolve) => {
      resolveRequest = resolve;
    });

    const App = () => {
      const pokedex = $store(() => request);
      return Await({
        fallback: "Loading Pokedex",
        children: (() => pokedex.name) as unknown as JSX.Element,
      });
    };

    const { body: stream } = renderToServer(App, "stream");
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    expect(decoder.decode(firstChunk.value)).toContain("Loading Pokedex");

    resolveRequest(response);

    let streamedHTML = "";
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      streamedHTML += decoder.decode(next.value);
    }

    expect(streamedHTML).toContain('<template data-patch="0">');
    expect(streamedHTML).toContain("metagross-mega");
  });
});
