import type { Route, StandardSchemaIssue, StandardSchemaResult, StandardSchemaV1 } from "./types";

import { getRouteSearchSchema } from "./route-meta";

export type SearchValues = Record<string, unknown>;
export type SearchResolution = SearchValues | Promise<SearchValues>;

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

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finishValidation(
  routePath: string,
  result: StandardSchemaResult<unknown>,
): SearchValues {
  if ("issues" in result && result.issues) {
    throw new SearchValidationError(routePath, result.issues);
  }

  if (!isRecord(result.value)) {
    throw new TypeError(
      `[vynn-router] The search schema for route ${JSON.stringify(routePath)} must output an object.`,
    );
  }

  return result.value;
}

function validateSearchValues(
  schema: StandardSchemaV1,
  input: SearchValues,
  routePath: string,
): SearchResolution {
  const standard = schema["~standard"];
  if (!standard || standard.version !== 1 || typeof standard.validate !== "function") {
    throw new TypeError(
      `[vynn-router] The search schema for route ${JSON.stringify(routePath)} does not implement Standard Schema v1.`,
    );
  }

  const result = standard.validate(input);
  return isPromiseLike(result)
    ? Promise.resolve(result).then((validated) => finishValidation(routePath, validated))
    : finishValidation(routePath, result);
}

/** Resolves parsed query values without making synchronous schemas asynchronous. */
export function resolveSearchValues<TContext = undefined>(
  route: Route<TContext>,
  search: string,
): SearchResolution {
  const input = parseSearchValues(search);
  const schema = getRouteSearchSchema(route);

  if (isPromiseLike(schema)) {
    return Promise.resolve(schema).then((resolved) =>
      resolved ? validateSearchValues(resolved, input, route.path) : input,
    );
  }

  return schema ? validateSearchValues(schema, input, route.path) : input;
}
