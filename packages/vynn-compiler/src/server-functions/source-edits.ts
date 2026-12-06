import type { SourceEdit } from "./types.ts";

export function applyEdits(source: string, edits: SourceEdit[]): string {
  const sorted = [...edits].sort((left, right) => right.start - left.start);
  let result = source;
  let previousStart = source.length + 1;

  for (const edit of sorted) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > source.length) {
      throw new Error("[Vynn use server] Internal compiler error: invalid source edit.");
    }
    if (edit.end > previousStart) {
      throw new Error(
        "[Vynn use server] A server-marked function contains another server-marked function. Nested server boundaries are not supported yet.",
      );
    }
    result = result.slice(0, edit.start) + edit.content + result.slice(edit.end);
    previousStart = edit.start;
  }

  return result;
}
