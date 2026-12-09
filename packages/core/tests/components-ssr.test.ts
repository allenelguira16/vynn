import { afterEach, describe, expect, it, vi } from "vitest";
import { Await } from "../src/components/await";
import { Catch } from "../src/components/catch";
import { lazy } from "../src/components/lazy";
import { Portal } from "../src/components/portal";
import { onMount } from "../src/life-cycle/on-mount";
import { NotReadyError } from "../src/reactivity/async/not-ready-error";
import { renderToServer } from "../src/server/render-to-server";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("SSR component behavior", () => {
  it("renders Await children immediately when no resource suspends", async () => {
    vi.stubEnv("SSR", true);

    const result = await renderToServer(() => Await({
      children: "ready"
    }));

    expect(result.body).toBe("ready");
  });

  it("renders Await fallback while a pending child resolves", async () => {
    vi.stubEnv("SSR", true);
    let finish!: () => void;
    const pending = new Promise<void>(resolvePromise => { finish = resolvePromise; });
    let ready = false;

    const resultPromise = renderToServer(() => Await({
      fallback: "loading",
      children: (() => {
        if (!ready) throw new NotReadyError(pending);
        return "loaded";
      }) as never
    }));

    ready = true;
    finish();
    const result = await resultPromise;
    expect(result.body).toBe("loaded");
  });

  it("renders a Catch fallback when server children throw", async () => {
    vi.stubEnv("SSR", true);

    const result = await renderToServer(() => Catch({
      children: (() => {
        throw new Error("server child failed");
      }) as never,
      fallback: error => "caught:" + error.message
    }));

    expect(result.body).toBe("caught:server child failed");
  });

  it("registers lazy module identifiers once and resolves named exports", async () => {
    vi.stubEnv("SSR", true);
    let loads = 0;
    const Lazy = lazy(async () => {
      loads++;
      return {
        View: () => "lazy named export"
      };
    }, "View", "chunks/lazy-view.js");

    const result = await renderToServer(() => Await({
      fallback: "loading",
      children: Lazy() as never
    }));

    expect(result.body).toBe("lazy named export");
    expect(result.modules.has("chunks/lazy-view.js")).toBe(true);
    expect(loads).toBe(1);
  });

  it("rejects lazy exports that are not component functions", async () => {
    vi.stubEnv("SSR", true);
    const Lazy = lazy(async () => ({ default: 42 }));

    await expect(renderToServer(() => Await({
      fallback: "loading",
      children: Lazy() as never
    }))).rejects.toThrow(/is not a component/);
  });

  it("keeps Portal children at the declaration location during SSR", async () => {
    vi.stubEnv("SSR", true);
    const result = await renderToServer(() => Portal({
      mount: null as never,
      children: "portal content"
    }));

    expect(result.body).toBe("portal content");
  });

  it("does not execute onMount callbacks during SSR", async () => {
    vi.stubEnv("SSR", true);
    let mounted = false;

    const result = await renderToServer(() => {
      onMount(() => {
        mounted = true;
      });
      return "server output";
    });

    expect(result.body).toBe("server output");
    expect(mounted).toBe(false);
  });
});
