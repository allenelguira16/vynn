import {
  renderToServer,
  type AsyncSSRChunkSource
} from "@vynn-next/server";
import App from "./App";

/**
 * The Vite plugin calls this function for each document request.
 * The request path is passed to the router so deep links select the correct
 * route during SSR instead of always rendering the home route.
 */
export function render(request: Request, mode: "string" | "stream") {
  const requestUrl = new URL(request.url);
  const url = requestUrl.pathname + requestUrl.search;
  const renderApp = () => App({ url }) as unknown as AsyncSSRChunkSource;

  return renderToServer(renderApp, mode, request);
}
