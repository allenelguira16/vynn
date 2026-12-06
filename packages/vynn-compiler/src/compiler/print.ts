import { print } from "esrap";
import tsx from "esrap/languages/tsx";

import type { Node } from "../ast.ts";
import type { ParsedComment } from "./parse.ts";

export type PrintOptions = {
  filename: string;
  source: string;
  includeSourceMap: boolean;
  isPureCall?: (node: unknown) => boolean;
};
export type PrintedModule = { code: string; map: unknown | null };

/** Print lowered code and attach pure annotations only to registered factories. */
export function printVynnModule(
  program: Node,
  comments: ParsedComment[],
  options: PrintOptions,
): PrintedModule {
  const language = tsx({
    comments,
    getLeadingComments(node) {
      if (!options.isPureCall?.(node)) return undefined;
      return [{ type: "Block" as const, value: " @__PURE__ " }];
    },
  });

  const output = print(
    program,
    language,
    options.includeSourceMap
      ? { sourceMapSource: options.filename, sourceMapContent: options.source }
      : {},
  );

  return {
    code: output.code,
    // esrap's map getter is lazy. Leave it untouched for the code-only API.
    map: options.includeSourceMap ? output.map : null,
  };
}
