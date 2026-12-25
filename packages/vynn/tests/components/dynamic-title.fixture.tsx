import type { State } from "@vynn/reactivity";

export function DynamicTitleDocument(props: { title: State<string> }) {
  return (
    <html lang="en">
      <head>
        <title>Welcome {props.title.value}<span> today</span></title>
        <meta name="description" content="Vynn document" />
      </head>
      <body>
        <main>Home</main>
      </body>
    </html>
  );
}
