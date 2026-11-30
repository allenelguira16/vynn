import { $state } from "vynn";

const count = $state(0);

Object.defineProperty(globalThis, "__vynnStateBenchmark", {
  configurable: true,
  value: {
    get value() {
      return count.value;
    },
    set value(next: number) {
      count.value = next;
    },
  },
});
