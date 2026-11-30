import { createSignal } from "solid-js";

const [read, write] = createSignal(0);

Object.defineProperty(globalThis, "__solidStateBenchmark", {
  configurable: true,
  value: {
    get value() {
      return read();
    },
    set value(next: number) {
      write(next);
    },
  },
});
