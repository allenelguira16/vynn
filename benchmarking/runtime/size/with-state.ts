import { $renderEffect } from "../../../packages/vynn-core/src/reactivity/effect";
import { $state } from "../../../packages/vynn-core/src/reactivity/state";

const count = $state(0);
let rendered = 0;

const stop = $renderEffect(() => {
  rendered = count.value;
});

export function increment(): void {
  count.value++;
}

export function read(): number {
  return rendered;
}

export function dispose(): void {
  stop();
}
