import { $effect, $state, $store, onDestroy, onMount } from "vynn";
import { Template } from "./template";
import { name } from "../utils";

type Pokemon = {
  name: string;
  url: string;
};

type PokeDexData = {
  next: string | null;
  previous: string | null;
  results: Pokemon[];
};

type SortKey = keyof Pokemon;
type SortDirection = "asc" | "desc";

const initialPokemon: Pokemon[] = [
  { name: "Bulbasaur", url: "/pokemon/1" },
  { name: "Ivysaur", url: "/pokemon/2" },
  { name: "Venusaur", url: "/pokemon/3" },
];

async function getPokedex(url: string): Promise<PokeDexData> {
  if (typeof window !== "undefined") {
    const target = window as Window & { __pokedexFetchCalls?: number };
    target.__pokedexFetchCalls = (target.__pokedexFetchCalls ?? 0) + 1;
  }

  return {
    next: url.includes("offset=1100")
      ? "https://pokeapi.co/api/v2/pokemon/?offset=1120&limit=20"
      : null,
    previous: null,
    results: initialPokemon,
  };
}

export default function TablePokedex() {
  const url = $state("https://pokeapi.co/api/v2/pokemon/?offset=1100&limit=20");
  const sortBy = $state<SortKey>(() => "name" as SortKey);
  const sortDirection = $state<SortDirection>(() => "asc" as SortDirection);

  const pokeDex = $store(() => {
    if (typeof window !== "undefined") {
      const target = window as Window & { __pokedexInitializerRuns?: number };
      target.__pokedexInitializerRuns = (target.__pokedexInitializerRuns ?? 0) + 1;
    }

    return getPokedex(url.value);
  });

  const sortOnClick = (key: SortKey) => () => {
    sortDirection.value = sortDirection.value === "asc" ? "desc" : "asc";
    sortBy.value = key;

    pokeDex.results = [...pokeDex.results].sort((a, b) => {
      const cmp = a[sortBy.value].localeCompare(b[sortBy.value]);
      return sortDirection.value === "asc" ? cmp : -cmp;
    });
  };

  const changeUrl = (newUrl: string | null) => {
    if (!newUrl) return;

    url.value = newUrl.replace(/limit=\d+/, "limit=20");
  };

  let el!: HTMLDivElement;

  onMount(() => {
    (window as Window & { __tablePokedexMounted?: boolean }).__tablePokedexMounted = true;
  });

  onDestroy(() => {
    (window as Window & { __tablePokedexDestroyed?: boolean }).__tablePokedexDestroyed = true;
  });

  $effect(() => {
    void pokeDex.results.length;
    if (typeof window !== "undefined") {
      const target = window as Window & { __tablePokedexEffectRuns?: number };
      target.__tablePokedexEffectRuns = (target.__tablePokedexEffectRuns ?? 0) + 1;
    }
  });

  onMount(() => {
    (window as Window & { __tablePokedexRefConnected?: boolean }).__tablePokedexRefConnected =
      el.isConnected;
  });

  return (
    <Template title="PokeDex List">
      <div ref={el}>
        <div class="break-all">Hi {name.firstName}</div>
        <table class="table table-md w-full mx-auto my-2 table-fixed text-center" id="pokedex-table">
          <thead>
            <tr>
              <th class="w-1/3">ID</th>
              <th onClick={sortOnClick("name")} class="select-none cursor-pointer w-1/3 text-center">
                Name
              </th>
              <th onClick={sortOnClick("url")} class="select-none cursor-pointer w-1/3 text-center">
                URL
              </th>
            </tr>
          </thead>
          <tbody>
            {pokeDex.results.map(({ name, url }, index) => (
              <Row name={name} url={url} index={index} key={name} />
            ))}
          </tbody>
        </table>
        <div class="flex gap-4 justify-center">
          <button
            id="previous-page"
            class="btn"
            onClick={() => changeUrl(pokeDex.previous)}
          >
            Previous
          </button>
          <button
            id="next-page"
            class="btn"
            onClick={() => changeUrl(pokeDex.next)}
          >
            Next
          </button>
        </div>
      </div>
    </Template>
  );
}

function Row(props: { name: string; url: string; index: number }) {
  const showUrlOnClick = (url: string) => () => {
    (window as Window & { __lastPokedexURL?: string }).__lastPokedexURL = url;
  };

  return (
    <tr>
      <td class="w-1/3 text-center">{props.index + 1}</td>
      <td class="w-1/3 text-center truncate">{props.name}</td>
      <td class="w-1/3 text-center truncate" onClick={showUrlOnClick(props.url)}>
        {props.url}
      </td>
    </tr>
  );
}
