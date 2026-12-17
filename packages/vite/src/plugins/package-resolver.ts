import type { Plugin } from "vite";

const packageAliases = new Map<string, string>([
  ["vynn/client", "@vynn/client"],
  ["vynn/render", "@vynn/render"],
  ["vynn/server", "@vynn/server"],
  ["vynn/server/node", "@vynn/server/node"],
  ["vynn/server-functions/client", "@vynn/client"],
  ["vynn/server-functions/server", "@vynn/server"],
  ["vynn/router", "@vynn/router"],
  ["vynn-router", "@vynn/router"],
]);

/**
 * Resolve legacy renderer subpaths to their standalone package entry points.
 * The consumer-facing "vynn" package resolves through its own export map.
 */
export function vynnPackageResolverPlugin(): Plugin {
  return {
    name: "@vynn/vite:package-resolver",
    enforce: "pre",
    async resolveId(source, importer) {
      const target = packageAliases.get(source);
      if (!target) return null;

      return (await this.resolve(target, importer, { skipSelf: true })) ?? null;
    },
  };
}
