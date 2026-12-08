import { $renderEffect } from "../../../packages/vynn-core/src/reactivity/effect";

let count = 0;
let rendered = 0;

const stop = $renderEffect(() => {
  rendered = count;
});

export function increment(): void {
  count++;
}

export function read(): number {
  return rendered;
}

export function dispose(): void {
  stop();
}
