declare module "*vynn-ssr-bench/ssr.js" {
  interface SSRBenchmarkNode {
    attributes: Record<string, string>;
    appendChild(child: SSRBenchmarkNode): void;
  }

  export function createSSRNode(type: string): SSRBenchmarkNode;
  export function createSSRText(value: string): SSRBenchmarkNode;
  export function createSSRAsync(
    fallback: () => SSRBenchmarkNode[],
    resolved: () => SSRBenchmarkNode[],
    promises: Promise<unknown>[],
  ): SSRBenchmarkNode;

  export function renderToServer(
    app: () => unknown,
    mode: "sync",
  ): { body: string };
  export function renderToServer(
    app: () => unknown,
    mode: "async",
  ): Promise<{ body: string }>;
}
