import { parseSync } from "oxc-parser";

import type { Node, NodeOfType } from "../ast.ts";
import {
  addSourceLocations,
  createPositionLookup,
  inferLang,
  isType,
} from "../ast.ts";

export type ParseOptions = {
  lang?: "js" | "jsx" | "ts" | "tsx";
  sourceType?: "module" | "script" | "unambiguous";
};

export type ParsedComment = {
  type: "Line" | "Block";
  value: string;
  start: number;
  end: number;
  loc: {
    start: { line: number; column: number };
    end: { line: number; column: number };
  };
};

export type ParsedModule = {
  program: NodeOfType<"Program">;
  comments: ParsedComment[];
};

/** Parse a Vynn source module and normalize parser data for later passes. */
export function parseVynnModule(
  source: string,
  filename: string,
  options: ParseOptions = {},
): ParsedModule {
  const parsed = parseSync(filename, source, {
    lang: options.lang ?? inferLang(filename),
    sourceType: options.sourceType ?? "module",
    astType: "ts",
    preserveParens: false,
    showSemanticErrors: false,
  });

  const fatal = parsed.errors.filter((error) => error.severity === "Error");
  if (fatal.length > 0) {
    const positionAt = createPositionLookup(source);
    const messages = fatal.map((error) => {
      const label = error.labels[0];
      if (!label) return error.message;

      const position = positionAt(label.start);
      const labelMessage = label.message ? ` (${label.message})` : "";
      return `${position.line}:${position.column + 1}: ${error.message}${labelMessage}`;
    }).join("\n");

    throw new Error(`Oxc failed to parse ${filename}:\n${messages}`);
  }

  const program = parsed.program as unknown as Node;
  if (!isType(program, "Program")) {
    throw new Error(`Oxc returned an invalid program for ${filename}.`);
  }

  addSourceLocations(program, source);
  const positionAt = createPositionLookup(source);
  const comments = parsed.comments.map((comment): ParsedComment => ({
    type: comment.type as "Line" | "Block",
    value: comment.value,
    start: comment.start,
    end: comment.end,
    loc: {
      start: positionAt(comment.start),
      end: positionAt(comment.end),
    },
  }));

  return { program, comments };
}
