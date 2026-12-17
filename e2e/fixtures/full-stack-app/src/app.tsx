import { onDestroy } from "vynn";
import { createRouter, Router } from "@vynn/router";

import PokeDexPage from "./pages/page";
import DetailsPage from "./pages/details/page";

export default function App(props: { url: string }) {
  const router = createRouter({
    routes: [
      { path: "/", component: PokeDexPage },
      { path: "/details", component: DetailsPage },
    ],
    url: props.url,
  });

  if (typeof window !== "undefined") {
    (window as Window & { __vynnRouter?: typeof router }).__vynnRouter = router;
  }

  onDestroy(() => router.dispose());

  return <Router router={router} />;
}
