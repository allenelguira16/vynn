const POKE_API = "https://pokeapi.co/api/v2";

type PokemonListResponse = {
  count: number;
  next: string | null;
  results: {
    name: string;
    url: string;
  }[];
};

export type PokemonSummary = {
  id: number;
  name: string;
};

export type PokemonCatalog = {
  count: number;
  results: PokemonSummary[];
};

export type PokemonData = {
  id: number;
  name: string;
  height: number;
  weight: number;
  abilities: {
    is_hidden: boolean;
    ability: { name: string };
  }[];
  types: {
    slot: number;
    type: { name: string };
  }[];
  stats: {
    base_stat: number;
    stat: { name: string };
  }[];
  sprites: {
    front_default: string | null;
    other?: {
      "official-artwork"?: {
        front_default: string | null;
      };
    };
  };
};

async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });

  if (!response.ok) {
    throw new Error("PokéAPI request failed (" + response.status + ").");
  }

  return (await response.json()) as T;
}

function getPokemonId(url: string): number {
  const id = Number(url.split("/").filter(Boolean).pop());

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("PokéAPI returned an invalid Pokémon resource URL.");
  }

  return id;
}

/**
 * Load the complete lightweight Pokémon index.
 *
 * The list endpoint only returns names and resource URLs, so loading the
 * catalogue does not require one request per Pokémon. Detail data is fetched
 * only when a user opens a Pokémon.
 */
export async function getPokemonCatalog(signal: AbortSignal): Promise<PokemonCatalog> {
  const results: PokemonSummary[] = [];
  let count = 0;
  let nextUrl: string | null = POKE_API + "/pokemon/?limit=1000";

  while (nextUrl) {
    signal.throwIfAborted();

    const page: PokemonListResponse = await readJson<PokemonListResponse>(nextUrl, signal);
    count = page.count;

    for (const item of page.results) {
      results.push({
        id: getPokemonId(item.url),
        name: item.name,
      });
    }

    nextUrl = page.next;
  }

  return { count, results };
}

export function getPokemonDetails(id: number, signal: AbortSignal): Promise<PokemonData> {
  return readJson<PokemonData>(POKE_API + "/pokemon/" + id + "/", signal);
}

export function getPokemonSpriteUrl(id: number): string {
  return (
    "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/" +
    id +
    ".png"
  );
}

export function getPokemonArtwork(pokemon: PokemonData): string {
  return (
    pokemon.sprites.other?.["official-artwork"]?.front_default ??
    pokemon.sprites.front_default ??
    getPokemonSpriteUrl(pokemon.id)
  );
}

export function formatPokemonId(id: number): string {
  return "#" + String(id).padStart(4, "0");
}

export function formatPokemonName(name: string): string {
  return name.replaceAll("-", " ");
}
