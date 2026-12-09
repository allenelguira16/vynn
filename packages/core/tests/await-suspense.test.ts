/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { Await } from "../src/components/await";
import { $cmpnt } from "../src/render/component";
import { renderToDOM } from "../src/client/render-to-dom";
import { $computed } from "../src/reactivity/computed";
import { $state } from "../src/reactivity/state";
import { renderToServer } from "../src/server/render-to-server";

afterEach(() => vi.unstubAllEnvs());

describe("Await suspense behavior", () => {
  it("does not replace already-rendered content with fallback unless suspense is enabled", async () => {
    vi.stubEnv("SSR", false);
    const suspend = $state(false);
    let finish!: (value: string) => void;
    const value = $computed(() => {
      if (suspend.value) {
        return new Promise<string>(resolve => { finish = resolve; });
      }
      return "ready";
    });
    const App = $cmpnt(() => Await({
      fallback: document.createTextNode("loading"),
      children: (() => document.createTextNode(value.value)) as never
    }));
    const target = document.createElement("main");
    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("ready");
    suspend.value = true;
    expect(target.textContent).toBe("ready");

    finish("updated");
    await Promise.resolve();
    await Promise.resolve();
    expect(target.textContent).toBe("updated");

    dispose();
  });

  it("shows the fallback for later pending reads when suspense is enabled", async () => {
    vi.stubEnv("SSR", false);
    const suspend = $state(false);
    let finish!: (value: string) => void;
    const value = $computed(() => {
      if (suspend.value) {
        return new Promise<string>(resolve => { finish = resolve; });
      }
      return "ready";
    });
    const App = $cmpnt(() => Await({
      suspense: true,
      fallback: document.createTextNode("loading"),
      children: (() => document.createTextNode(value.value)) as never
    }));
    const target = document.createElement("main");
    const dispose = renderToDOM(App, target);

    expect(target.textContent).toBe("ready");
    suspend.value = true;
    expect(target.textContent).toBe("loading");

    finish("updated");
    await Promise.resolve();
    await Promise.resolve();
    expect(target.textContent).toBe("updated");

    dispose();
  });

  it("rethrows ordinary SSR child errors instead of substituting the fallback", async () => {
    vi.stubEnv("SSR", true);

    await expect(renderToServer(() => Await({
      fallback: "loading",
      children: (() => {
        throw new Error("ordinary render error");
      }) as never
    }))).rejects.toThrow("ordinary render error");
  });
});
