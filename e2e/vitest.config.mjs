import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export default {
  root: dirname(fileURLToPath(import.meta.url)),
  test: {
    include: ["**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    hookTimeout: 240_000,
    testTimeout: 60_000,
  },
};
