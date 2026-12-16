import type { Plugin } from "vite";

const packageAliases = new Map<string, string>([
  ["vynn/jsx-runtime", "vynn-rewrite/jsx-runtime"],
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
 * Resolve the stable consumer-facing Vynn import to the rewrite workspace
 * package while it coexists with the legacy package. If the rewrite alias is
 * not installed, leave the original "vynn" import for normal package
 * resolution. This makes the same plugin usable after the package cutover.
 */
export function vynnPackageResolverPlugin(): Plugin {
  return {
    name: "@vynn/vite:package-resolver",
    enforce: "pre",
    async resolveId(source, importer) {
      const target = source === "vynn" ? "vynn-rewrite" : packageAliases.get(source);
      if (!target) return null;

      return (await this.resolve(target, importer, { skipSelf: true })) ?? null;
    },
  };
}
