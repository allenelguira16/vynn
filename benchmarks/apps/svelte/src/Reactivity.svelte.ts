let count = $state(0);

Object.defineProperty(globalThis, "__svelteStateBenchmark", {
  configurable: true,
  value: {
    get value() {
      return count;
    },
    set value(next: number) {
      count = next;
    },
  },
});
