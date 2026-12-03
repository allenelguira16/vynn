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
        <title>Vynn Pokédex</title>
        <link rel="icon" type="image/webp" href="/vynn-logo.webp" />
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta
          name="description"
          content="Explore Pokémon, search the Pokédex, save favorites, and inspect stats with Vynn."
        />
      </head>
      <body class="min-h-screen">
        <Router router={router} />
      </body>
    </html>
  );
}
