import { analyzeModule } from "./analyze.ts";
import { parseVynnModule, type ParseOptions } from "./parse.ts";
import { printVynnModule } from "./print.ts";
import { lowerVynnModule } from "./lowering-context.ts";

export type VynnCompilerOptions = ParseOptions;

export type VynnSourceMap = {
  version: number;
  file?: string;
  sourceRoot?: string;
  sources: string[];
  sourcesContent?: Array<string | null>;
  names: string[];
  mappings: string;
  [key: string]: unknown;
};

export type VynnTransformResult = {
  code: string;
  map: VynnSourceMap | null;
};

/** Transform source and return generated code without constructing a source map. */
export function transformVynnOxc(
  source: string,
  filename = "module.tsx",
  options: VynnCompilerOptions = {},
): string {
  return compileVynnOxc(source, filename, options, false).code;
}

/** Transform source and return generated code plus a source map. */
export function transformVynnOxcWithMap(
  source: string,
  filename = "module.tsx",
  options: VynnCompilerOptions = {},
): VynnTransformResult {
  return compileVynnOxc(source, filename, options, true);
}

/**
 * Run the compiler pipeline in explicit phases:
 * parse -> analyze -> lower -> print.
 */
function compileVynnOxc(
  source: string,
  filename: string,
  options: VynnCompilerOptions,
  includeSourceMap: boolean,
): VynnTransformResult {
  const parsed = parseVynnModule(source, filename, options);
  const analysis = analyzeModule(parsed.program);

  if (!analysis.hasJSX) return { code: source, map: null };

  const lowered = lowerVynnModule(parsed.program, filename, analysis);
  const output = printVynnModule(lowered.program, parsed.comments, {
    filename,
    source,
    includeSourceMap,
    isPureCall: lowered.isPureCall,
  });

  return {
    code: output.code,
    map: output.map as VynnSourceMap | null,
  };
}
