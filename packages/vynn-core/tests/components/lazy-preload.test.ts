// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { lazy } from "../../src/components/lazy";
import { renderToDOM } from "../../src/client/render-to-dom";
import type { JSX } from "../../src/types/jsx";

type LazyProps = {
  label: string;
};

type LazyModule = {
  default: (props: LazyProps) => JSX.Element;
};

describe("components/lazy.ts loading failures", () => {
  it("allows a failed module load to be retried by the next preload", async () => {
    const failure = new Error("chunk download failed");
    let loadCount = 0;

    const Lazy = lazy<LazyModule>(() => {
      loadCount++;

      if (loadCount === 1) {
        return Promise.reject(failure);
      }

      return Promise.resolve({
        default: ({ label }) => label,
      });
    });

    // preload is an internal router capability, intentionally absent from the
    // public component type. Exercise it through a narrow test-only cast.
    const preload = (
      Lazy as typeof Lazy & {
        preload: () => Promise<unknown> | undefined;
      }
    ).preload;

    await expect(preload()).rejects.toBe(failure);
    await expect(preload()).resolves.toBeTypeOf("function");

    expect(loadCount).toBe(2);
    expect(preload()).toBeUndefined();
    expect(loadCount).toBe(2);
  });

  it("renders a component synchronously after its module was preloaded", async () => {
    const container = document.createElement("div");
    let loadCount = 0;
    const Lazy = lazy<LazyModule>(() => {
      loadCount++;
      return Promise.resolve({
        default: ({ label }) => document.createTextNode(label),
      });
    });

    const preload = (Lazy as typeof Lazy & {
      preload: () => Promise<unknown> | undefined;
    }).preload;

    await preload();

    const unmount = renderToDOM(() => Lazy({ label: "Preloaded" }), container);

    expect(loadCount).toBe(1);
    expect(container.textContent).toBe("Preloaded");

    unmount();
  });

  it("rejects a missing or non-component named export and allows another attempt", async () => {
    const Lazy = lazy<LazyModule, "default">(
      () => Promise.resolve({ default: 42 } as unknown as LazyModule),
      "default",
    );
    const preload = (Lazy as typeof Lazy & {
      preload: () => Promise<unknown> | undefined;
    }).preload;

    await expect(preload()).rejects.toThrow('lazy() export "default" is not a component.');
    await expect(preload()).rejects.toThrow('lazy() export "default" is not a component.');
  });

});
