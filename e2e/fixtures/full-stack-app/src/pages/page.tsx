import { $state, $store, onMount } from "vynn";
import { Link } from "@vynn/router";

type Pokemon = {
  id: number;
  name: string;
  url: string;
};

function PokemonRow(props: {
  name: string;
  url: string;
  index: number;
}) {
  return (
    <article className="pokemon">
      <span>{props.index + 1}</span>
      <strong>{props.name}</strong>
      <span>{props.url}</span>
    </article>
  );
}

export default function PokeDexPage() {
  const catalog = $store(() => {
    if (typeof window !== "undefined") {
      const target = window as Window & { __vynnCatalogInitializerRuns?: number };
      target.__vynnCatalogInitializerRuns = (target.__vynnCatalogInitializerRuns ?? 0) + 1;
    }

    return Promise.resolve({
      results: [
        { id: 1, name: "Bulbasaur", url: "/pokemon/1" },
        { id: 2, name: "Ivysaur", url: "/pokemon/2" },
      ] satisfies Pokemon[],
    });
  });
  const clicks = $state(0);

  onMount(() => {
    (window as Window & { __vynnPageMounted?: boolean }).__vynnPageMounted = true;
  });

  return (
    <main id="pokedex-page">
      <h1>Full-stack PokeDex</h1>
      <output id="click-count">{clicks.value}</output>
      <output id="item-count">{catalog.results.length}</output>
      <button id="increment" onClick={() => clicks.value++}>Increment</button>
      <button
        id="add-item"
        onClick={() => catalog.results.push({
          id: 3,
          name: "Venusaur",
          url: "/pokemon/3",
        })}
      >
        Add item
      </button>
      <button id="reverse-items" onClick={() => catalog.results.reverse()}>
        Reverse items
      </button>
      <section id="pokemon-list">
        {catalog.results.map(({ id, name, url }, index) => (
          <PokemonRow
            key={id}
            name={name}
            url={url}
            index={index}
          />
        ))}
      </section>
      <Link href="/details">Details</Link>
    </main>
  );
}
