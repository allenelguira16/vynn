import { hydrate } from "@vynn-next/render";
import App from "./App";

const container = document.querySelector<HTMLElement>("#app");

if (!container) {
  throw new Error("[Vynn Streaming SSR] Missing #app hydration container.");
}

const url = window.location.pathname + window.location.search + window.location.hash;

// The router starts from the same URL that produced the server HTML, then
// owns browser history for all subsequent client-side navigations.
const root = hydrate(() => App({ url }), container);

if (import.meta.hot) {
  import.meta.hot.dispose(() => root.dispose());
}
