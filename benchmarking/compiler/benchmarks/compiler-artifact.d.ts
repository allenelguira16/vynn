declare module "*vynn-compiler-bench/compiler.js" {
  interface VynnSourceMap {
    mappings: string;
  }

  interface VynnTransformResult {
    code: string;
    map: VynnSourceMap | null;
  }

  export function transformVynnOxc(source: string, filename?: string): string;
  export function transformVynnOxcWithMap(
    source: string,
    filename?: string,
  ): VynnTransformResult;
}
