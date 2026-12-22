export type RedirectStatus = 301 | 302 | 303 | 307 | 308;
export type RedirectOptions = { status?: RedirectStatus };

export class RouterRedirectSignal extends Error {
  readonly to: string;
  readonly status: RedirectStatus;
  constructor(to: string, status: RedirectStatus) {
    super("Vynn router redirect");
    this.name = "RouterRedirectSignal";
    this.to = to;
    this.status = status;
  }
}

export function isRouterRedirect(error: unknown): error is RouterRedirectSignal {
  return error instanceof RouterRedirectSignal;
}

export function redirect(to: string, options: RedirectOptions = {}): never {
  const status = options.status ?? 302;
  if (![301, 302, 303, 307, 308].includes(status)) {
    throw new RangeError("Redirect status must be 301, 302, 303, 307, or 308.");
  }
  if (import.meta.env.SSR) {
    throw new Response(null, { status, headers: { Location: to } });
  }
  throw new RouterRedirectSignal(to, status);
}
