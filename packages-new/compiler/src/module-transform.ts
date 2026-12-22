import { generateDOMExpression } from "./codegen-dom.js";
import { generateSSRExpression } from "./codegen-ssr.js";
import { lowerJSXNodeToIR } from "./lower.js";
import { parseVynnSource, type VynnSourceLanguage } from "./parse.js";
import type { RenderProgramIR } from "./ir.js";

type ASTRecord = Record<string, unknown>;

export interface VynnModuleTransformOptions {
  readonly runtimeModule?: string;
  readonly runtimeIdentifier?: string;
}

interface SourceEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

function asRecord(value: unknown): ASTRecord | undefined {
  return typeof value === "object" && value !== null
    ? value as ASTRecord
    : undefined;
}

function nodeType(value: unknown): string | undefined {
  const node = asRecord(value);
  return typeof node?.type === "string" ? node.type : undefined;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numericRange(node: unknown): { start: number; end: number } | undefined {
  const record = asRecord(node);
  if (
    !record ||
    typeof record.start !== "number" ||
    typeof record.end !== "number" ||
    record.start < 0 ||
    record.end < record.start
  ) return undefined;

  return { start: record.start, end: record.end };
}

function getIdentifierNames(root: unknown): Set<string> {
  const names = new Set<string>();
  const visited = new WeakSet<object>();

  const visit = (value: unknown): void => {
    const node = asRecord(value);
    if (!node || visited.has(node)) return;
    visited.add(node);

    if (node.type === "Identifier" && typeof node.name === "string") {
      names.add(node.name);
    }

    for (const [key, child] of Object.entries(node)) {
      if (
        key === "parent" ||
        key === "loc" ||
        key === "range" ||
        key === "comments" ||
        key === "tokens"
      ) continue;

      if (Array.isArray(child)) {
        for (const entry of child) visit(entry);
      } else if (typeof child === "object" && child !== null) {
        visit(child);
      }
    }
  };

  visit(root);
  return names;
}

function isDirectiveStatement(value: unknown): boolean {
  const node = asRecord(value);
  if (!node) return false;
  if (node.type === "Directive") return true;
  if (node.type !== "ExpressionStatement") return false;

  const expression = asRecord(node.expression);
  return expression?.type === "Literal" &&
    typeof expression.value === "string";
}

function moduleInsertionOffset(program: unknown, source: string): number {
  const root = asRecord(program);
  const body = list(root?.body);
  let offset = source.startsWith("#!")
    ? Math.max(0, source.indexOf("\n") + 1)
    : 0;

  for (const statement of body) {
    const type = nodeType(statement);
    if (type !== "ImportDeclaration" && !isDirectiveStatement(statement)) break;

    const range = numericRange(statement);
    if (range) offset = Math.max(offset, range.end);
  }

  return offset;
}

function collectJSXRenderExpressions(program: unknown): unknown[] {
  const output = new Map<string, unknown>();
  const visited = new WeakSet<object>();

  const visit = (value: unknown): void => {
    const node = asRecord(value);
    if (!node || visited.has(node)) return;
    visited.add(node);

    if (node.type === "JSXElement" || node.type === "JSXFragment") {
      const range = numericRange(node);
      if (range && range.end > range.start) {
        output.set(range.start + ":" + range.end, node);
      }

      // Lower the complete JSX subtree in one pass. Nested JSX in its
      // children/props belongs to that Render IR and must not become an
      // overlapping source edit of its own.
      return;
    }

    for (const [key, child] of Object.entries(node)) {
      if (
        key === "parent" ||
        key === "loc" ||
        key === "range" ||
        key === "comments" ||
        key === "tokens"
      ) continue;

      if (Array.isArray(child)) {
        for (const entry of child) visit(entry);
      } else if (typeof child === "object" && child !== null) {
        visit(child);
      }
    }
  };

  visit(program);

  return [...output.values()].sort((left, right) => {
    const leftRange = numericRange(left)!;
    const rightRange = numericRange(right)!;
    return leftRange.start - rightRange.start;
  });
}

function applyEdits(source: string, edits: readonly SourceEdit[]): string {
  const ordered = [...edits].sort((left, right) => right.start - left.start);
  let output = source;
  let previousStart = source.length;

  for (const edit of ordered) {
    if (
      edit.start < 0 ||
      edit.end > source.length ||
      edit.end < edit.start ||
      edit.end > previousStart
    ) {
      throw new Error("[Vynn compiler] Overlapping or invalid JSX source edits.");
    }

    output =
      output.slice(0, edit.start) +
      edit.replacement +
      output.slice(edit.end);
    previousStart = edit.start;
  }

  return output;
}

function chooseRuntimeIdentifier(ast: unknown, requested?: string): string {
  const used = getIdentifierNames(ast);

  if (requested) {
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(requested)) {
      throw new TypeError("[Vynn compiler] Invalid runtime identifier: " + requested);
    }
    if (used.has(requested)) {
      throw new Error("[Vynn compiler] Runtime identifier is already used: " + requested);
    }
    return requested;
  }

  let candidate = "$";
  let suffix = 0;
  while (used.has(candidate)) candidate = "$" + ++suffix;
  return candidate;
}

/**
 * Transforms JSX render expressions in a complete source module while
 * retaining surrounding imports, declarations, TypeScript annotations,
 * component function bodies, and local lexical references.
 *
 * JSX subtrees are collected wherever they occur in ordinary JavaScript
 * expressions. Each outer JSX subtree is lowered once, while sibling JSX
 * values in objects, arrays, or call arguments become separate source edits.
 */
export function transformVynnModule(
  source: string,
  filename = "module.tsx",
  options: VynnModuleTransformOptions = {},
  language?: VynnSourceLanguage
): string {
  const parsed = parseVynnSource(source, filename, language);
  const roots = collectJSXRenderExpressions(parsed.ast);
  if (roots.length === 0) return source;

  const runtime = chooseRuntimeIdentifier(parsed.ast, options.runtimeIdentifier);
  const used = getIdentifierNames(parsed.ast);
  const runtimeModule = options.runtimeModule ?? "@vynn-next/render";
  const edits: SourceEdit[] = [];
  const templateDeclarations: string[] = [];

  for (let index = 0; index < roots.length; index++) {
    const root = roots[index]!;
    const range = numericRange(root);
    if (!range || range.end > source.length) {
      throw new SyntaxError("[Vynn compiler] JSX node has an invalid source range.");
    }

    const program: RenderProgramIR = lowerJSXNodeToIR(root, source, filename);
    let templatePrefix = runtime + "_template" + index;
    while (program.templates.some(template => used.has(templatePrefix + "_" + template.id))) {
      templatePrefix += "_";
    }

    let variablePrefix = runtime + "_local" + index;
    while ([...used].some(name => name.startsWith(variablePrefix + "_"))) {
      variablePrefix += "_";
    }

    const generated = generateDOMExpression(program, {
      runtimeIdentifier:runtime,
      templatePrefix,
      variablePrefix
    });

    edits.push({
      start:range.start,
      end:range.end,
      replacement:generated.expression
    });
    templateDeclarations.push(...generated.templateDeclarations);
    for (const template of program.templates) {
      used.add(templatePrefix + "_" + template.id);
    }
    used.add(variablePrefix);
  }

  const transformed = applyEdits(source, edits);
  const insertion = moduleInsertionOffset(parsed.ast, source);
  const additions = [
    "import * as " + runtime + " from " + JSON.stringify(runtimeModule) + ";",
    ...templateDeclarations
  ].join("\n") + "\n";

  return transformed.slice(0, insertion) + additions + transformed.slice(insertion);
}


/**
 * Transforms the same source-module JSX expressions into lazy SSR generators.
 * Every transformed component returns an Iterable<string>, so parent
 * components and renderToServer can consume nested output without an SSR VNode
 * tree. The original module's imports, types, and lexical references remain.
 */
export function transformVynnServerModule(
  source: string,
  filename = "module.tsx",
  options: VynnModuleTransformOptions = {},
  language?: VynnSourceLanguage
): string {
  const parsed = parseVynnSource(source, filename, language);
  const roots = collectJSXRenderExpressions(parsed.ast);
  if (roots.length === 0) return source;

  const runtime = chooseRuntimeIdentifier(parsed.ast, options.runtimeIdentifier);
  const used = getIdentifierNames(parsed.ast);
  const runtimeModule = options.runtimeModule ?? "@vynn-next/server";
  const edits: SourceEdit[] = [];

  for (let index = 0; index < roots.length; index++) {
    const root = roots[index]!;
    const range = numericRange(root);
    if (!range || range.end > source.length) {
      throw new SyntaxError("[Vynn compiler] JSX node has an invalid source range.");
    }

    const program: RenderProgramIR = lowerJSXNodeToIR(root, source, filename);
    let variablePrefix = runtime + "_ssr_local" + index;
    while ([...used].some(name => name.startsWith(variablePrefix + "_"))) {
      variablePrefix += "_";
    }

    const generated = generateSSRExpression(program, {
      runtimeIdentifier:runtime,
      variablePrefix
    });

    edits.push({
      start:range.start,
      end:range.end,
      replacement:generated
    });
    used.add(variablePrefix);
  }

  const transformed = applyEdits(source, edits);
  const insertion = moduleInsertionOffset(parsed.ast, source);
  const additions = [
    "import * as " + runtime + " from " + JSON.stringify(runtimeModule) + ";"
  ].join("\n") + "\n";

  return transformed.slice(0, insertion) + additions + transformed.slice(insertion);
}
