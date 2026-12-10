import type { JSX } from "vynn";

export default function Document(props: { children: JSX.Element }) {
  return (
    <html data-theme="corporate">
      <head>
        <title>Vynn Notes</title>
        <link rel="icon" type="image/svg+xml" href="/vynn-logo.webp" />
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="description" content="A notes app built with Vynn." />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
