import type { JSX } from "vynn";

export default function Document(props: { children: JSX.Element }) {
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
      <body class="min-h-screen">{props.children}</body>
    </html>
  );
}
