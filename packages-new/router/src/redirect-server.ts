import type { RedirectOptions } from "./redirect.js";

/** Server redirect signal represented as an HTTP response for SSR preflight. */
export function redirect(to: string, options: RedirectOptions = {}): never {
  const status = options.status ?? 302;
  if (![301, 302, 303, 307, 308].includes(status)) {
    throw new RangeError("Redirect status must be 301, 302, 303, 307, or 308.");
  }
  throw new Response(null, { status, headers: { Location: to } });
}
