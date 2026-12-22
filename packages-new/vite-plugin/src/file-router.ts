import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { parseVynnSource } from "@vynn-next/compiler";

type AstNode = Record<string, unknown> & { type?: string; start?: number; end?: number };
type FileMetadata = {
  path: string;
  kind: "page" | "layout" | "not-found";
  beforeLoad: boolean;
  search: boolean;
};
type SourceEdit = { start: number; end: number; replacement: string };

const routeExtension = /\.(?:js|jsx|ts|tsx|mjs|mts)$/i;
const specialExtension = /\.(?:[cm]?[jt]sx?)$/i;
const routeGlob = "**/{page,layout,not-found}.{js,jsx,ts,tsx,mjs,mts}";

function node(value: unknown): AstNode | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as AstNode;
  return typeof candidate.type === "string" ? candidate : undefined;
}

function nameOf(value: unknown): string | undefined {
  const valueNode = node(value);
  if (!valueNode) return undefined;
  if (valueNode.type === "Identifier" && typeof valueNode.name === "string") {
    return valueNode.name;
  }
  if (
    (valueNode.type === "Literal" || valueNode.type === "StringLiteral") &&
    typeof valueNode.value === "string"
  ) return valueNode.value;
  return undefined;
}

function stringOf(value: unknown): string | undefined {
  const valueNode = node(value);
  if (
    valueNode &&
    (valueNode.type === "Literal" || valueNode.type === "StringLiteral") &&
    typeof valueNode.value === "string"
  ) return valueNode.value;
  return undefined;
}

function visitAst(value: unknown, callback: (value: AstNode) => void, seen = new WeakSet<object>()): void {
  const current = node(value);
  if (!current || seen.has(current)) return;
  seen.add(current);
  callback(current);
  for (const [key, child] of Object.entries(current)) {
    if (key === "parent" || key === "loc" || key === "range" || key === "comments" || key === "tokens") {
      continue;
    }
    if (Array.isArray(child)) {
      for (const item of child) visitAst(item, callback, seen);
    } else if (typeof child === "object" && child !== null) {
      visitAst(child, callback, seen);
    }
  }
}

function routeKind(filePath: string): FileMetadata["kind"] | undefined {
  const fileName = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
  if (!routeExtension.test(fileName) || /\.d\.(?:ts|mts|cts)$/i.test(fileName)) return undefined;
  const base = fileName.replace(specialExtension, "");
  return base === "page" || base === "layout" || base === "not-found" ? base : undefined;
}

function inspectExports(source: string, filePath: string): Omit<FileMetadata, "path" | "kind"> & { hasDefault: boolean } {
  const ast = parseVynnSource(source, filePath).ast;
  const body = node(ast);
  const statements = Array.isArray(body?.body) ? body.body : [];
  let hasDefault = false;
  let beforeLoad = false;
  let search = false;

  for (const entry of statements) {
    const statement = node(entry);
    if (!statement) continue;
    if (statement.type === "ExportDefaultDeclaration") {
      hasDefault = true;
      continue;
    }
    if (statement.type !== "ExportNamedDeclaration") continue;

    const declaration = node(statement.declaration);
    if (declaration?.type === "FunctionDeclaration" && nameOf(declaration.id) === "beforeLoad") {
      beforeLoad = true;
    }
    if (declaration?.type === "VariableDeclaration") {
      const declarations = Array.isArray(declaration.declarations) ? declaration.declarations : [];
      for (const item of declarations) {
        const declarator = node(item);
        const declaredName = nameOf(declarator?.id);
        if (declaredName === "beforeLoad") beforeLoad = true;
        if (declaredName === "search") search = true;
      }
    }
    const specifiers = Array.isArray(statement.specifiers) ? statement.specifiers : [];
    for (const item of specifiers) {
      const specifier = node(item);
      const exported = nameOf(specifier?.exported);
      if (exported === "default") hasDefault = true;
      if (exported === "beforeLoad") beforeLoad = true;
      if (exported === "search") search = true;
    }
  }
  return { hasDefault, beforeLoad, search };
}

function within(parent: string, child: string): boolean {
  const relativePath = relative(parent, child);
  return relativePath === "" ||
    (relativePath !== ".." && !relativePath.startsWith(".." + sep) && !isAbsolute(relativePath));
}

function resolveDirectory(directory: string, importer: string, root: string): string {
  const projectRoot = resolve(root);
  const absoluteCandidate = isAbsolute(directory) ? resolve(directory) : undefined;
  let absoluteDirectory: string;

  if (
    absoluteCandidate &&
    existsSync(absoluteCandidate) &&
    within(projectRoot, absoluteCandidate)
  ) {
    absoluteDirectory = absoluteCandidate;
  } else if (directory.startsWith("/")) {
    absoluteDirectory = resolve(projectRoot, "." + directory);
  } else {
    absoluteDirectory = resolve(dirname(importer), directory);
  }

  if (!within(projectRoot, absoluteDirectory)) {
    throw new Error(
      "[Vynn file router] The app directory must be inside the Vite project root: " +
        JSON.stringify(directory)
    );
  }
  if (!existsSync(absoluteDirectory)) {
    throw new Error("[Vynn file router] App directory does not exist: " + absoluteDirectory);
  }
  return absoluteDirectory;
}

function viteDirectory(directory: string, root: string): string {
  const relativePath = relative(resolve(root), directory).replace(/\\/g, "/");
  return relativePath ? "/" + relativePath : "/";
}

function discover(
  directory: string,
  root: string,
  addWatchFile?: (filePath: string) => void
): FileMetadata[] {
  const result: FileMetadata[] = [];
  const visitDirectory = (currentDirectory: string): void => {
    const entries = readdirSync(currentDirectory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name.startsWith("_")) continue;
      const absolutePath = resolve(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith("@")) {
          throw new Error(
            "[Vynn file router] Parallel route slots are not supported yet: " +
              JSON.stringify(entry.name) + "."
          );
        }
        if (/^\(\.{1,3}\)/.test(entry.name)) {
          throw new Error(
            "[Vynn file router] Intercepting route folders are not supported yet: " +
              JSON.stringify(entry.name) + "."
          );
        }
        visitDirectory(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const kind = routeKind(entry.name);
      if (!kind) continue;
      addWatchFile?.(absolutePath);
      const exports = inspectExports(readFileSync(absolutePath, "utf8"), absolutePath);
      if (!exports.hasDefault) {
        throw new Error(
          "[Vynn file router] " + JSON.stringify(absolutePath) +
            " must have a default component export."
        );
      }
      result.push({
        path: "/" + relative(root, absolutePath).replace(/\\/g, "/"),
        kind,
        beforeLoad: exports.beforeLoad,
        search: exports.search
      });
    }
  };
  visitDirectory(directory);
  return result.sort((left, right) => left.path.localeCompare(right.path));
}

export function transformFileRouterCalls(
  source: string,
  id: string,
  root: string,
  addWatchFile?: (filePath: string) => void,
  trackAppDirectory?: (directory: string) => void
): string | null {
  if (!source.includes("toFileRouter")) return null;

  const cleanId = id.split("?")[0]!.replace(/\\/g, "/");
  const ast = parseVynnSource(source, cleanId).ast;
  const importedNames = new Set<string>();
  visitAst(ast, current => {
    if (current.type !== "ImportDeclaration") return;
    if (stringOf(current.source) !== "@vynn-new/router") return;
    const specifiers = Array.isArray(current.specifiers) ? current.specifiers : [];
    for (const item of specifiers) {
      const specifier = node(item);
      if (specifier?.type !== "ImportSpecifier" || nameOf(specifier.imported) !== "toFileRouter") continue;
      const local = nameOf(specifier.local);
      if (local) importedNames.add(local);
    }
  });
  if (importedNames.size === 0) return null;

  const calls: AstNode[] = [];
  visitAst(ast, current => {
    if (current.type !== "CallExpression") return;
    const callee = node(current.callee);
    if (callee?.type === "Identifier" && typeof callee.name === "string" && importedNames.has(callee.name)) {
      calls.push(current);
    }
  });
  if (!calls.length) return null;

  const edits: SourceEdit[] = [];
  for (const call of calls) {
    const args = Array.isArray(call.arguments)
      ? call.arguments.map(node).filter((item): item is AstNode => item !== undefined)
      : [];
    if (args.length !== 1) {
      throw new Error("[Vynn file router] toFileRouter() expects exactly one static directory string.");
    }
    const directory = stringOf(args[0]);
    if (!directory) {
      throw new Error(
        "[Vynn file router] The toFileRouter() directory must be a string literal. " +
          'Use a path such as toFileRouter("/src/app").'
      );
    }
    if (!Number.isInteger(call.start) || !Number.isInteger(call.end) || !Number.isInteger(args[0]!.start)) {
      throw new Error("[Vynn file router] Could not locate the toFileRouter() call in source.");
    }

    const absoluteDirectory = resolveDirectory(directory, cleanId, root);
    trackAppDirectory?.(absoluteDirectory);
    const viteDir = viteDirectory(absoluteDirectory, root);
    const globPrefix = viteDir === "/" ? "" : viteDir;
    const patterns = [
      globPrefix + "/" + routeGlob,
      "!" + globPrefix + "/**/_*/**/{page,layout,not-found}.{js,jsx,ts,tsx,mjs,mts}"
    ];
    const files = discover(absoluteDirectory, resolve(root), addWatchFile);
    edits.push({
      start: call.start as number,
      end: call.end as number,
      replacement:
        source.slice(call.start as number, args[0]!.start as number) +
        JSON.stringify(viteDir) +
        ", import.meta.glob(" + JSON.stringify(patterns) + "), " +
        JSON.stringify(files) + ")"
    });
  }

  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  return output;
}
