import type { JSX } from "@vynn/render";

import { initializeAsyncHydrationRuntime } from "@vynn/reactivity";
import { deserializeAsyncHydrationValue } from "@vynn/server-function/serialization";
import { initializeErrorBoundaryContext } from "@vynn/render";
import { type RenderMode, setRenderMode } from "@vynn/render";
import { getSsrModuleContext, initializeSsrModuleContext } from "@vynn/render";
import { createOwner, disposeOwner } from "@vynn/reactivity";
import { withRenderHost } from "@vynn/render";
import { createSSRRenderHost } from "./render-host";
import { resolveString } from "./render-to-server.string";
import { resolveStream } from "./render-to-server.stream";
import {
  getCurrentRequestContext,
  runWithRequestContext,
  setRequestContextOwner,
  type RequestContext,
} from "./request-context";

export interface SsrRenderResult<TBody> {
  readonly body: TBody;
  readonly modules: ReadonlySet<string>;
  /** Request metadata written by server functions during this SSR render. */
  readonly response?: RequestContext["response"];
}

export function renderToServer(
  App: () => JSX.Element,
  mode: "string",
  request?: Request | RequestContext,
): Promise<SsrRenderResult<string>>;
export function renderToServer(
  App: () => JSX.Element,
  mode: "stream",
  request?: Request | RequestContext,
): SsrRenderResult<ReadableStream<Uint8Array>>;
export function renderToServer(
  App: () => JSX.Element,
  mode: RenderMode,
  request?: Request | RequestContext,
):
  | Promise<SsrRenderResult<string>>
  | SsrRenderResult<ReadableStream<Uint8Array>>;
export function renderToServer(
  App: () => JSX.Element,
  mode: RenderMode,
  request?: Request | RequestContext,
) {
  const render = (requestContext?: RequestContext) => {
    // A streaming render can outlive its middleware callback. Give it an
    // independent root Owner and copy the request context onto that Owner.
    const owner = createOwner(null);

    return withRenderHost(owner, createSSRRenderHost(), () => {
      if (requestContext) setRequestContextOwner(requestContext);

      let disposeOnExit = true;

      try {
        setRenderMode(mode);

        initializeSsrModuleContext();
        initializeAsyncHydrationRuntime(deserializeAsyncHydrationValue);
        initializeErrorBoundaryContext();

        const modules = getSsrModuleContext();
        const createResult = <TBody>(body: TBody): SsrRenderResult<TBody> => ({
          body,
          modules,
          ...(requestContext ? { response: requestContext.response } : {}),
        });

        const getNonce = () => requestContext?.response.nonce;

        switch (mode) {
          case "string": {
            const body = resolveString(App, owner, getNonce, requestContext?.signal);
            disposeOnExit = false;

            return body.then((html) => createResult(html)).finally(() => disposeOwner(owner));
          }

          case "stream": {
            const body = resolveStream(
              App,
              () => disposeOwner(owner),
              getNonce,
              requestContext?.signal,
            );
            disposeOnExit = false;

            return createResult(body);
          }

          default: {
            throw new Error("[vynn]: Unsupported SSR render mode: " + String(mode));
          }
        }
      } finally {
        if (disposeOnExit) disposeOwner(owner);
      }
    });
  };

  if (request && "request" in request && "response" in request) {
    return render(request);
  }

  return request
    ? runWithRequestContext(request, render)
    : render(getCurrentRequestContext());
}