import "./app.css";
import { onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "@vynn/router";

export default function App(props: { url: string }) {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return <Router router={router} />;
}
