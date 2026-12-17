import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import vynn from "@vynn/vite";

export default {
  root: dirname(fileURLToPath(import.meta.url)),
  plugins: [
    vynn({
      ssr: true,
      ssrMode: "string",
    }),
  ],
};
