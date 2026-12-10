import type { JSX } from "vynn";

export default function Document(props: { children: JSX.Element }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Vynn production deployment fixture</title>
      </head>
      <body>{props.children}</body>
    </html>
  );
}
