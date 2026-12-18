import { parseSync } from "oxc-parser";
import { getDirectiveValue } from "./ast.ts";
import { inferParserLanguage } from "./module-id.ts";
import type { AstNode } from "./types.ts";

/** Parse a server-function module and validate its module-level directives. */
export function parseServerFunctionModule(source: string, moduleId: string): AstNode {
  let parsed: ReturnType<typeof parseSync>;
  try {
    parsed = parseSync(moduleId, source, {
      lang: inferParserLanguage(moduleId),
      sourceType: "module",
      astType: "ts",
      preserveParens: false,
      showSemanticErrors: false,
    } as never);
  } catch (error) {
    throw new Error(
      `[Vynn use server] Could not parse ${moduleId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const diagnostics =
    (
      parsed as unknown as {
        errors?: Array<{ severity?: string | number; message?: string }>;
        diagnostics?: Array<{ severity?: string | number; message?: string }>;
      }
    ).errors ??
    (
      parsed as unknown as {
        diagnostics?: Array<{ severity?: string | number; message?: string }>;
      }
    ).diagnostics ??
    [];
  const fatalErrors = diagnostics.filter(
    (error) => error.severity === "Error" || error.severity === 2 || !("severity" in error),
  );
  if (fatalErrors.length > 0) {
    throw new Error(
      `[Vynn use server] Could not parse ${moduleId}:\n${fatalErrors
        .map((error) => error.message ?? String(error))
        .join("\n")}`,
    );
  }

  const program = parsed.program as unknown as AstNode;
  const body = (program.body ?? []) as AstNode[];
  for (const statement of body) {
    const value = getDirectiveValue(statement);
    if (value === "use server") {
      throw new Error(
        `[Vynn use server] File-level "use server" is not supported yet. Put the directive inside a function body (${moduleId}).`,
      );
    }
    if (value === undefined) break;
  }

  return program;
}
