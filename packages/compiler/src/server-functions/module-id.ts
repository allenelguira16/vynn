import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";

export const SCRIPT_EXTENSION_RE = /\.(?:[cm]?[jt]sx?)$/i;

export function cleanModuleId(id: string): string {
  return id.split("?", 1)[0].replace(/\\/g, "/");
}

export function inferParserLanguage(id: string): "js" | "jsx" | "ts" | "tsx" {
  if (/\.tsx$/i.test(id)) return "tsx";
  if (/\.(?:ts|mts|cts)$/i.test(id)) return "ts";
  if (/\.jsx$/i.test(id)) return "jsx";
  return "js";
}

export function stableDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 20);
}

export function getModuleKey(root: string, moduleId: string): string {
  const absolute = resolve(moduleId);
  const relativeId = relative(root, absolute).replace(/\\/g, "/");
  if (relativeId === ".." || relativeId.startsWith("../") || isAbsolute(relativeId)) {
    throw new Error(
      `[Vynn use server] Server functions must be declared inside the project root. Received: ${moduleId}`,
    );
  }
  return relativeId;
}
