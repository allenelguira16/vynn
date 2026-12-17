import { onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "@vynn/router";
import TablePokedex from "./components/table-pokedex";

const routes = toFileRouter("/src/pages");

export default function App(props: { url: string }) {
  const pathname = new URL(props.url, "http://vynn.test").pathname;

  // This route deliberately bypasses @vynn/router. It reproduces the
  // component-root <tr> hydration shape from the standalone PokeDex example.
  if (pathname === "/pokedex-no-router") return <TablePokedex />;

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
