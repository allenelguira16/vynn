import "./app.css";
import { onDestroy } from "vynn";
import { createRouter, Router, toFileRouter } from "vynn-router";

export default function App(props: { url: string }) {
  const router = createRouter({
    routes: toFileRouter("/src/pages"),
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return (
    <html data-theme="corporate">
      <head>
        <title>Vynn Todo App</title>
        <link rel="icon" type="image/svg+xml" href="/vynn-logo.webp"></link>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="description" content="Todo app made with vynn" />
      </head>
      <body class="overflow-hidden">
        <Router router={router} />
      </body>
    </html>
  );
}
