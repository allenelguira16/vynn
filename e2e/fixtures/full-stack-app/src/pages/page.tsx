import { $state, $store, onMount } from "vynn";
import { Link } from "@vynn/router";

type Pokemon = {
  id: number;
  name: string;
  url: string;
};

function PokemonRow(props: {
  id: number;
  name: string;
  url: string;
  index: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <tr data-pokemon={props.id} data-selected={props.selected ? "true" : "false"}>
      <td>{props.index + 1}</td>
      <td>{props.name}</td>
      <td>{props.url}</td>
      <td>
        <button data-select-pokemon={props.id} onClick={props.onSelect}>
          Select
        </button>
      </td>
    </tr>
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
  const selected = $state<number | null>(null);

  onMount(() => {
    (window as Window & { __vynnPageMounted?: boolean }).__vynnPageMounted = true;
  });

  return (
    <main id="pokedex-page">
      <h1>Full-stack PokeDex</h1>
      <output id="click-count">{clicks.value}</output>
      <output id="item-count">{catalog.results.length}</output>
      <output id="selected-pokemon">{selected.value ?? "none"}</output>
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
      <table>
        <tbody>
          {catalog.results.map(({ id, name, url }, index) => (
            <PokemonRow
              key={id}
              id={id}
              name={name}
              url={url}
              index={index}
              selected={selected.value === id}
              onSelect={() => selected.value = id}
            />
          ))}
        </tbody>
      </table>
      <Link href="/details">Details</Link>
    </main>
  );
}
