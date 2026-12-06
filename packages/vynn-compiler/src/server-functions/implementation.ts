import { createCaptureSourceEdits } from "./capture-analysis.ts";
import { applyEdits } from "./source-edits.ts";
import type { CaptureAnalysis } from "./capture-analysis.ts";
import type { AstNode, MarkedFunction, ServerFunctionTarget, SourceEdit } from "./types.ts";

const CREATE_SERVER_REFERENCE = "__vynnCreateServerReference";

function getTypeParametersSource(source: string, fn: AstNode): string {
  const typeParameters = (fn.typeParameters ?? fn.typeParams) as AstNode | undefined;
  if (
    typeParameters &&
    typeof typeParameters.start === "number" &&
    typeof typeParameters.end === "number"
  ) {
    return source.slice(typeParameters.start, typeParameters.end);
  }
  return "";
}

export function makeExtractedImplementation(
  source: string,
  marked: MarkedFunction,
  analysis: CaptureAnalysis,
): string {
  const body = marked.fn.body as AstNode;
  const bodySource = source.slice(body.start, body.end);
  const bodyEdits = createCaptureSourceEdits(
    analysis,
    body.start,
    body.end,
    (capture) => capture.alias,
  );
  bodyEdits.push({
    start: marked.directive.start - body.start,
    end: marked.directive.end - body.start,
    content: "",
  });

  let rewrittenBody = applyEdits(bodySource, bodyEdits);
  const aliases = analysis.captures
    .map(
      (capture, index) =>
        "const " + capture.alias + " = " + analysis.capturesParameter + "[" + index + "];",
    )
    .join("\n");
  if (aliases) {
    rewrittenBody = "{" + "\n" + aliases + "\n" + rewrittenBody.slice(1);
  }

  const typeParameters = getTypeParametersSource(source, marked.fn);
  const params = ((marked.fn.params ?? []) as AstNode[])
    .map((param) => {
      const parameterSource = source.slice(param.start, param.end);
      const parameterEdits = createCaptureSourceEdits(
        analysis,
        param.start,
        param.end,
        (_capture, index) => analysis.capturesParameter + "[" + index + "]",
      );
      return applyEdits(parameterSource, parameterEdits);
    })
    .join(", ");
  const implementationParams = [analysis.capturesParameter, params].filter(Boolean).join(", ");
  const asyncPrefix = marked.fn.async ? "async " : "";

  return (
    "export " +
    asyncPrefix +
    "function " +
    marked.exportName +
    typeParameters +
    "(" +
    implementationParams +
    ") " +
    rewrittenBody
  );
}

export function makeReplacement(
  marked: MarkedFunction,
  target: ServerFunctionTarget,
  analysis: CaptureAnalysis,
): SourceEdit {
  const { fn, parent } = marked;
  const captureProvider =
    ", () => [" + analysis.captures.map((capture) => capture.expression).join(", ") + "]";
  const reference =
    target === "server"
      ? `${CREATE_SERVER_REFERENCE}(${marked.exportName}, ${JSON.stringify(marked.id)}${captureProvider})`
      : `${CREATE_SERVER_REFERENCE}(${JSON.stringify(marked.id)}${captureProvider})`;

  if (fn.type !== "FunctionDeclaration") {
    return { start: fn.start, end: fn.end, content: reference };
  }

  const identifier = fn.id as AstNode | undefined;
  const name = identifier?.name;
  if (typeof name !== "string" || !name) {
    throw new Error(
      "Anonymous function declarations with a directive are not supported. Assign the function a name.",
    );
  }

  if (parent?.type === "ExportNamedDeclaration") {
    return {
      start: parent.start,
      end: parent.end,
      content: `export const ${name} = ${reference};`,
    };
  }

  if (parent?.type === "ExportDefaultDeclaration") {
    return {
      start: parent.start,
      end: parent.end,
      content: `const ${name} = ${reference};\nexport default ${name};`,
    };
  }

  return {
    start: fn.start,
    end: fn.end,
    content: `const ${name} = ${reference};`,
  };
}

/**
 * Transforms function-level "use server" directives without depending on a
 * particular build tool. The build integration supplies its runtime module
 * specifier and chooses either the client or server transform target.
 */
