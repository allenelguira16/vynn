import type { Plugin, Rolldown } from "vite";
import {
  transformVynnOxcWithMap,
  type VynnCompilerOptions,
} from "@vynn/compiler";

const JSX_START = String.fromCharCode(60);

/**
 * Compiles router-owned TSX with the same transform used by the application
 * Vite integration. Keep this shared by package builds and tests so their
 * module filtering cannot drift apart.
 */
export function createRouterCompilerPlugin(
  options: VynnCompilerOptions = {},
): Plugin {
  return {
    name: "@vynn/router:jsx",
    enforce: "pre",
    transform(source, id) {
      if (id.includes("node_modules") || id.startsWith("\0")) return null;

      const cleanId = id.split("?", 1)[0];
      if (!/\.(?:[cm]?[jt]sx?)$/i.test(cleanId)) return null;
      if (!source.includes(JSX_START)) return null;

      const result = transformVynnOxcWithMap(source, cleanId, options);
      return {
        code: result.code,
        map: result.map as Rolldown.SourceMapInput | null,
      };
    },
  };
}
