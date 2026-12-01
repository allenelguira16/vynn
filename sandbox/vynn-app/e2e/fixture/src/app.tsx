import { onDestroy, type JSX } from "vynn";
import { createRouter, Router, toFileRouter } from "vynn-router";

import HomePage from "./home-page";

function Document(props: { children: JSX.Element }) {
  return (
    <html lang="en">
      <head>
        <title>Vynn production E2E</title>
        <meta name="description" content="Deterministic Vynn production verification." />
      </head>
      <body>{props.children}</body>
    </html>
  );
}

function RoutedApp(props: { url: string }) {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return <Router router={router} />;
}

export default function App(props: { url: string }) {
  // The non-root-base build tests public asset and server-function prefixes.
  // Router base-path semantics are not part of this fixture's scope.
  const content =
    import.meta.env.BASE_URL === "/" ? <RoutedApp url={props.url} /> : <HomePage />;

  return <Document>{content}</Document>;
}
