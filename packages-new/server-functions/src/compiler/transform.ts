import { resolve } from "node:path";
import { analyzeServerFunctionCaptures, type CaptureAnalysis } from "./capture-analysis.ts";
import { collectMarkedFunctions, containsNestedMarkedBoundary } from "./marked-functions.ts";
import { cleanModuleId, SCRIPT_EXTENSION_RE } from "./module-id.ts";
import { parseServerFunctionModule } from "./parse.ts";
import { buildScopeAnalysis } from "./scope-analysis.ts";
import { applyEdits } from "./source-edits.ts";
import { makeExtractedImplementation, makeReplacement } from "./implementation.ts";
import type { MarkedFunction, TransformServerFunctionsOptions, TransformServerFunctionsResult } from "./types.ts";

const CREATE_SERVER_REFERENCE = "__vynnCreateServerReference";

/**
 * Transforms function-level "use server" directives without depending on a
 * particular build tool. The build integration supplies its runtime module
 * specifier and chooses either the client or server transform target.
 */
export function transformServerFunctions(
  source: string,
  id: string,
  options: TransformServerFunctionsOptions,
): TransformServerFunctionsResult | null {
  const cleanId = cleanModuleId(id);
  if (!SCRIPT_EXTENSION_RE.test(cleanId) || !source.includes("use server")) return null;

  const moduleId = resolve(options.root, cleanId);
  const program = parseServerFunctionModule(source, cleanId);
  const marked = collectMarkedFunctions(program, options.root, moduleId);
  if (marked.length === 0) return null;

  if (containsNestedMarkedBoundary(marked, program)) {
    throw new Error(
      `[Vynn use server] A server-marked function cannot contain another server-marked function yet (${cleanId}).`,
    );
  }

  const scopeAnalysis = buildScopeAnalysis(program);
  const captureAnalysis = new Map<MarkedFunction, CaptureAnalysis>();
  for (const item of marked) {
    captureAnalysis.set(
      item,
      analyzeServerFunctionCaptures(source, item.fn, item.id.slice("vynn_".length), scopeAnalysis),
    );
  }

  const edits = marked.map((item) =>
    makeReplacement(item, options.target, captureAnalysis.get(item)!),
  );
  let code = applyEdits(source, edits);
  if (options.target === "server") {
    const implementations = marked
      .map((item) => makeExtractedImplementation(source, item, captureAnalysis.get(item)!))
      .join("\n\n");
    code += `\n\n// Vynn extracted server functions\n${implementations}\n`;
  }

  const defaultRuntime =
    options.target === "server" ? "@vynn-new/server-functions/server" : "@vynn-new/server-functions/client";
  const runtimeModule = options.runtimeModule ?? defaultRuntime;
  code =
    `import { createServerReference as ${CREATE_SERVER_REFERENCE} } from ${JSON.stringify(runtimeModule)};\n` +
    code;

  return {
    code,
    map: null,
    functions: marked.map(({ id: functionId, exportName }) => ({
      id: functionId,
      moduleId,
      exportName,
    })),
  };
}
