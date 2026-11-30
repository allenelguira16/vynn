import type { Route, StandardSchemaIssue } from "./types";

import { getRouteSearchSchema } from "./route-meta";

export type SearchValues = Record<string, unknown>;

/** Parses each query key as a string, or a string array when it repeats. */
export function parseSearchValues(search: string): SearchValues {
  const params = new URLSearchParams(search);
  const values = Object.create(null) as SearchValues;

  for (const key of params.keys()) {
    if (Object.prototype.hasOwnProperty.call(values, key)) continue;
    const entries = params.getAll(key);
    values[key] = entries.length > 1 ? entries : entries[0];
  }

  return values;
}

export class SearchValidationError extends Error {
  readonly issues: readonly StandardSchemaIssue[];
  readonly routePath: string;

  constructor(routePath: string, issues: readonly StandardSchemaIssue[]) {
    const details = issues.map((issue) => issue.message).filter(Boolean).join("; ");
    super(
      details
        ? `Invalid search parameters for route ${JSON.stringify(routePath)}: ${details}`
        : `Invalid search parameters for route ${JSON.stringify(routePath)}.`,
    );
    this.name = "SearchValidationError";
    this.routePath = routePath;
    this.issues = issues;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Resolves a route schema and returns its validated, transformed query output. */
export async function resolveSearchValues<TContext = undefined>(
  route: Route<TContext>,
  search: string,
): Promise<SearchValues> {
  const input = parseSearchValues(search);
  const schema = await getRouteSearchSchema(route);
  if (!schema) return input;

  const standard = schema["~standard"];
  if (!standard || standard.version !== 1 || typeof standard.validate !== "function") {
    throw new TypeError(
      `[vynn-router] The search schema for route ${JSON.stringify(route.path)} does not implement Standard Schema v1.`,
    );
  }

  const result = await standard.validate(input);
  if ("issues" in result && result.issues) {
    throw new SearchValidationError(route.path, result.issues);
  }

  if (!isRecord(result.value)) {
    throw new TypeError(
      `[vynn-router] The search schema for route ${JSON.stringify(route.path)} must output an object.`,
    );
  }

  return result.value;
}
