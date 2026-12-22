import type {
  Route,
  StandardSchemaIssue,
  StandardSchemaResult
} from "./types.js";

export type SearchValues = Record<string, unknown>;
export type SearchResolution = SearchValues | Promise<SearchValues>;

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
    const messages = issues.map(issue => issue.message).filter(Boolean).join("; ");
    super(messages
      ? `Invalid search parameters for route ${JSON.stringify(routePath)}: ${messages}`
      : `Invalid search parameters for route ${JSON.stringify(routePath)}.`);
    this.name = "SearchValidationError";
    this.routePath = routePath;
    this.issues = issues;
  }
}

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}

function finishValidation(
  routePath: string,
  result: StandardSchemaResult<unknown>
): SearchValues {
  if ("issues" in result && result.issues) {
    throw new SearchValidationError(routePath, result.issues);
  }
  if (result.value === null || typeof result.value !== "object" || Array.isArray(result.value)) {
    throw new TypeError(
      `[Vynn router] Search schema for route ${JSON.stringify(routePath)} must output an object.`
    );
  }
  return result.value as SearchValues;
}

export function resolveSearchValues<TContext = undefined>(
  route: Route<TContext>,
  search: string
): SearchResolution {
  const input = parseSearchValues(search);
  const schema = route.search;
  if (!schema) return input;

  const standard = schema["~standard"];
  if (!standard || standard.version !== 1 || typeof standard.validate !== "function") {
    throw new TypeError(
      `[Vynn router] Search schema for route ${JSON.stringify(route.path)} does not implement Standard Schema v1.`
    );
  }
  const result = standard.validate(input);
  return isPromiseLike(result)
    ? Promise.resolve(result).then(validated => finishValidation(route.path, validated))
    : finishValidation(route.path, result);
}
