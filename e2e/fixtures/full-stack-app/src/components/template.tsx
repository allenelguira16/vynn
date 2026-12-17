import type { JSX } from "vynn";

export function Template(props: { title: string; children?: JSX.Element }) {
  return (
    <main id="table-pokedex-page">
      <h1>{props.title}</h1>
      {props.children}
    </main>
  );
}
