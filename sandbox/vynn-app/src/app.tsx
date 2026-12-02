import "./main.css";
import { $state, onDestroy, onMount } from "vynn";
import { createRouter, Router, toFileRouter } from "vynn-router";

export default function App(props: { url: string }) {
  const counter = $state(0);
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
    scrollRestoration: true,
  });

  onDestroy(() => router.dispose());

  onMount(() => {
    setInterval(() => {
      counter.value++;
    }, 1000);
  });

  return (
    <html>
      <head>
        <title>Vynn SSR Sandbox {counter.value}</title>
        <link rel="icon" type="image/svg+xml" href="/vynn-logo.webp"></link>
        <meta name="description" content="A server-rendered application built with Vynn." />
        <meta property="og:title" content="Vynn SSR Sandbox" />
        <meta property="og:description" content="A server-rendered application built with Vynn." />
        <meta property="og:type" content="website" />
      </head>
      <body>
        <Router router={router} />
      </body>
    </html>
  );
}
