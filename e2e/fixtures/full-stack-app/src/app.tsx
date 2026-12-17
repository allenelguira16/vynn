import { onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "@vynn/router";
import TablePokedex from "./components/table-pokedex";

const routes = toFileRouter("/src/pages");

export default function App(props: { url: string }) {
  const requestURL = new URL(props.url, "http://vynn.test");

  // This query flag selects a standalone page before createRouter() runs.
  // Using the fixture's registered root URL keeps this integration test on
  // the Vite SSR request path while exercising the page without a router.
  if (requestURL.searchParams.get("e2e") === "pokedex-no-router") {
    return <TablePokedex />;
  }

  const router = createRouter({
    routes,
    url: props.url,
  });

  if (typeof window !== "undefined") {
    (window as Window & { __vynnRouter?: typeof router }).__vynnRouter = router;
  }

  onDestroy(() => router.dispose());

  return <Router router={router} />;
}
