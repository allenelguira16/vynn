import { $state, $store, onDestroy, onMount } from "vynn";

type Pokemon = {
  name: string;
  url: string;
};

type SortKey = keyof Pokemon;
type SortDirection = "asc" | "desc";

const initialPokemon: Pokemon[] = [
  { name: "Bulbasaur", url: "/pokemon/1" },
  { name: "Ivysaur", url: "/pokemon/2" },
  { name: "Venusaur", url: "/pokemon/3" },
];

export default function TablePokedex() {
  const pokeDex = $store({ results: initialPokemon });
  const sortBy = $state<SortKey>("name");
  const sortDirection = $state<SortDirection>("asc");

  const sortOnClick = (key: SortKey) => () => {
    sortDirection.value = sortDirection.value === "asc" ? "desc" : "asc";
    sortBy.value = key;

    pokeDex.results = [...pokeDex.results].sort((a, b) => {
      const cmp = a[sortBy.value].localeCompare(b[sortBy.value]);
      return sortDirection.value === "asc" ? cmp : -cmp;
    });
  };

  onMount(() => {
    (window as Window & { __tablePokedexMounted?: boolean }).__tablePokedexMounted = true;
  });

  onDestroy(() => {
    (window as Window & { __tablePokedexDestroyed?: boolean }).__tablePokedexDestroyed = true;
  });

  return (
    <main id="table-pokedex-page">
      <h1>PokeDex List</h1>
      <table id="pokedex-table">
        <thead>
          <tr>
            <th>ID</th>
            <th onClick={sortOnClick("name")}>Name</th>
            <th onClick={sortOnClick("url")}>URL</th>
          </tr>
        </thead>
        <tbody>
          {pokeDex.results.map(({ name, url }, index) => (
            <Row name={name} url={url} index={index} key={name} />
          ))}
        </tbody>
      </table>
    </main>
  );
}

function Row(props: { name: string; url: string; index: number }) {
  const showUrlOnClick = (url: string) => () => {
    (window as Window & { __lastPokedexURL?: string }).__lastPokedexURL = url;
  };

  return (
    <tr>
      <td>{props.index + 1}</td>
      <td>{props.name}</td>
      <td onClick={showUrlOnClick(props.url)}>{props.url}</td>
    </tr>
  );
}
