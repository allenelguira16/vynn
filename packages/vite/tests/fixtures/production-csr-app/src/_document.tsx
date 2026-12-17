import type { JSX } from "vynn";

export default function Document(_props: { children: JSX.Element | null }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Vynn production CSR shell</title>
      </head>
      <body>
        <header>Vynn static CSR document shell</header>
      </body>
    </html>
  );
}
