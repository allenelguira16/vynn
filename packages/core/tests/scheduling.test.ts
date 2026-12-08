import { describe, expect, it } from "vitest";
import { $effect, $renderEffect } from "../src/reactivity/effect";
import { $state } from "../src/reactivity/state";

describe("effect scheduling", () => {
  it("runs render effects synchronously and user effects after the render pass", async () => {
    const count = $state(0);
    const order: string[] = [];

    const stopRender = $renderEffect(() => {
      order.push("render:" + count.value);
    });
    const stopEffect = $effect(() => {
      order.push("effect:" + count.value);
    });

    expect(order).toEqual(["render:0", "effect:0"]);

    count.value = 1;
    expect(order).toEqual(["render:0", "effect:0", "render:1"]);

    await Promise.resolve();
    expect(order).toEqual(["render:0", "effect:0", "render:1", "effect:1"]);

    stopRender();
    stopEffect();
  });
});
