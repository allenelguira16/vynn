import type { JSX } from "vynn";

export default function Document(props: { children: JSX.Element }) {
  return (
    <html data-theme="corporate">
      <head>
        <title>Vynn Member List</title>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta
          name="description"
          content="An example of keyed component rendering with Vynn."
        />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
