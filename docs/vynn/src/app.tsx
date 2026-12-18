import "./main.css";
import { onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "@vynn/router";

export const App = (props: { url: string }) => {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return <Router router={router} />;
};
