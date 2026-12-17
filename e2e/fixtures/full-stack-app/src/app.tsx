import { onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "@vynn/router";

export default function App(props: { url: string }) {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  if (typeof window !== "undefined") {
    (window as Window & { __vynnRouter?: typeof router }).__vynnRouter = router;
  }

  onDestroy(() => router.dispose());

  return <Router router={router} />;
}
