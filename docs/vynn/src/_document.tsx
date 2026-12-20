import type { JSX } from "vynn";

export default function Document(props: { children: JSX.Element }) {
  return (
    <html data-theme="corporate" lang="en">
      <head>
        <title>Vynn documentation</title>
        <link rel="icon" type="image/svg+xml" href="/vynn-logo.webp" />
        <meta
          name="description"
          content="Learn Vynn, a TypeScript UI framework built around JSX and fine-grained reactivity."
        />
        <meta property="og:title" content="Vynn documentation" />
        <meta
          property="og:description"
          content="Guides and API references for building applications with Vynn."
        />
        <meta property="og:type" content="website" />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
