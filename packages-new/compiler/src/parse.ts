import { parseSync } from "oxc-parser";

export type VynnSourceLanguage = "js" | "jsx" | "ts" | "tsx";

export interface ParseDiagnostic {
  readonly severity: "Error" | "Warning";
  readonly message: string;
}

export interface ParsedVynnModule {
  readonly filename: string;
  readonly source: string;
  readonly ast: unknown;
  readonly diagnostics: readonly ParseDiagnostic[];
}

function inferLanguage(filename: string): VynnSourceLanguage {
  if (/\.tsx$/i.test(filename)) return "tsx";
  if (/\.ts$/i.test(filename) || /\.mts$/i.test(filename) || /\.cts$/i.test(filename)) {
    return "ts";
  }
  // JavaScript files in Vynn projects may contain JSX too.
  return "jsx";
}

/** Oxc is the syntax frontend; lowering is deliberately separate from parsing. */
export function parseVynnSource(
  source: string,
  filename = "module.tsx",
  language: VynnSourceLanguage = inferLanguage(filename)
): ParsedVynnModule {
  const parsed = parseSync(filename, source, {
    lang: language,
    sourceType: "module",
    astType: "ts",
    preserveParens: false,
    showSemanticErrors: false
  });

  const diagnostics: ParseDiagnostic[] = parsed.errors.map(error => ({
    severity: error.severity === "Error" ? "Error" : "Warning",
    message: error.message
  }));

  const errors = diagnostics.filter(diagnostic => diagnostic.severity === "Error");
  if (errors.length > 0) {
    throw new SyntaxError(
      "Oxc failed to parse " + filename + ":\n" +
      errors.map(error => error.message).join("\n")
    );
  }

  return {
    filename,
    source,
    ast: parsed.program as unknown,
    diagnostics
  };
}
