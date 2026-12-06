import {
  Await,
  Catch,
  Portal,
  $computed,
  $state,
  $store,
  lazy,
  type State,
  type Store,
} from "vynn";

import {
  formatPokemonId,
  formatPokemonName,
  getPokemonCatalog,
  getPokemonSpriteUrl,
  type PokemonCatalog,
} from "../pokemon";

type SortKey = "id" | "name";
type SortDirection = "asc" | "desc";

const PAGE_SIZE = 24;

const LazyPokemonDetails = lazy(() => import("../components/pokemon-details"));

export default function PokedexPage() {
  let portalTarget!: HTMLDivElement;
  const search = $state("");
  const favoritesOnly = $state(false);
  const favorites = $store<number[]>([]);
  const sortKey = $state<SortKey>("id");
  const sortDirection = $state<SortDirection>("asc");
  const currentPage = $state(1);
  const selectedPokemonId = $state<number | null>(null);
  const catalogRetry = $state(0);

  const catalog = $store(async (signal) => {
    void catalogRetry.value;
    return getPokemonCatalog(signal);
  });

  function updateSearch(event: Event) {
    search.value = (event.currentTarget as HTMLInputElement).value;
    currentPage.value = 1;
  }

  function clearSearch() {
    search.value = "";
    currentPage.value = 1;
  }

  function toggleFavoritesOnly() {
    favoritesOnly.value = !favoritesOnly.value;
    currentPage.value = 1;
  }

  function toggleFavorite(id: number) {
    const index = favorites.indexOf(id);

    if (index === -1) favorites.push(id);
    else favorites.splice(index, 1);

    currentPage.value = 1;
  }

  function updateSortKey(event: Event) {
    sortKey.value = (event.currentTarget as HTMLSelectElement).value as SortKey;
    currentPage.value = 1;
  }

  function toggleSortDirection() {
    sortDirection.value = sortDirection.value === "asc" ? "desc" : "asc";
  }

  function closeDetails() {
    selectedPokemonId.value = null;
  }

  return (
    <>
      <div id="pokedex-portal-root" ref={portalTarget} />
      <main class="min-h-screen bg-base-200">
        <div class="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-6 lg:px-8">
          <header class="flex flex-wrap items-center justify-between gap-4">
            <a href="/" class="flex items-center gap-3">
              <span class="grid size-12 place-items-center rounded-2xl bg-primary text-2xl text-primary-content">
                ◈
              </span>
              <span>
                <span class="block text-xs font-bold uppercase tracking-[0.3em] text-primary">
                  Vynn example
                </span>
                <span class="block text-xl font-black tracking-tight">Pokédex</span>
              </span>
            </a>
            <span class="badge badge-outline gap-2 px-3 py-3">Powered by PokéAPI</span>
          </header>

          <section class="overflow-hidden rounded-3xl bg-neutral text-neutral-content shadow-xl">
            <div class="grid gap-8 p-6 sm:p-8 md:grid-cols-[1fr_auto] md:items-center lg:p-10">
              <div class="max-w-2xl">
                <p class="mb-3 text-xs font-bold uppercase tracking-[0.3em] text-primary-content/70">
                  The world of Pokémon
                </p>
                <h1 class="text-4xl font-black tracking-tight sm:text-5xl">
                  Find your next favorite.
                </h1>
                <p class="mt-4 max-w-xl text-sm leading-6 text-neutral-content/75 sm:text-base">
                  Explore the catalogue, search by name or Pokédex number, save favorites, and open
                  any Pokémon to inspect its stats and abilities.
                </p>
              </div>
              <div class="hidden select-none text-8xl opacity-80 md:block" aria-hidden="true">
                ◉
              </div>
            </div>
          </section>

          <section class="flex flex-col gap-4">
            <div class="flex flex-col gap-3 lg:flex-row">
              <label class="input input-bordered flex flex-1 items-center gap-3 bg-base-100">
                <span aria-hidden="true">⌕</span>
                <input
                  type="search"
                  class="grow"
                  placeholder="Search by name or Pokédex number"
                  aria-label="Search Pokémon by name or Pokédex number"
                  value={search.value}
                  onInput={updateSearch}
                />
                {search.value ? (
                  <button type="button" class="btn btn-ghost btn-xs" onClick={clearSearch}>
                    Clear
                  </button>
                ) : null}
              </label>
              <button
                type="button"
                class={favoritesOnly.value ? "btn btn-primary" : "btn btn-outline"}
                onClick={toggleFavoritesOnly}
              >
                <span aria-hidden="true">★</span>
                Favorites ({favorites.length})
              </button>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex items-center gap-2">
                <span class="text-sm font-medium text-base-content/60">Sort by</span>
                <select
                  class="select select-bordered select-sm bg-base-100"
                  value={sortKey.value}
                  onChange={updateSortKey}
                  aria-label="Sort Pokémon"
                >
                  <option value="id">Pokédex number</option>
                  <option value="name">Name</option>
                </select>
                <button type="button" class="btn btn-outline btn-sm" onClick={toggleSortDirection}>
                  {sortDirection.value === "asc" ? "Ascending ↑" : "Descending ↓"}
                </button>
              </div>
              <span class="text-xs text-base-content/50">
                Favorites are kept in memory for this session.
              </span>
            </div>
          </section>

          <Catch
            fallback={(error, reset) => (
              <section
                class="rounded-2xl border border-error/30 bg-base-100 p-8 text-center"
                role="alert"
              >
                <h2 class="text-xl font-bold">The Pokédex could not load.</h2>
                <p class="mt-2 text-sm text-base-content/60">{error.message}</p>
                <button
                  type="button"
                  class="btn btn-primary btn-sm mt-5"
                  onClick={() => {
                    catalogRetry.value += 1;
                    reset();
                  }}
                >
                  Try again
                </button>
              </section>
            )}
          >
            <Await fallback={<LoadingCatalog />}>
              <PokemonCollection
                catalog={catalog}
                search={search}
                favoritesOnly={favoritesOnly}
                favorites={favorites}
                sortKey={sortKey}
                sortDirection={sortDirection}
                currentPage={currentPage}
                onToggleFavorite={toggleFavorite}
                onSelect={(id) => {
                  selectedPokemonId.value = id;
                }}
              />
            </Await>
          </Catch>

          <footer class="border-t border-base-300 py-5 text-center text-xs text-base-content/50">
            Pokémon data provided by PokéAPI. Pokémon and Pokémon character names are trademarks of
            their respective owners.
          </footer>
        </div>
      </main>

      {selectedPokemonId.value !== null ? (
        <Portal mount={portalTarget}>
          <Catch
            fallback={(error, reset) => (
              <div
                class="fixed inset-0 z-50 grid place-items-center bg-neutral/70 p-4 backdrop-blur-sm"
                role="alert"
              >
                <section class="w-full max-w-md rounded-2xl bg-base-100 p-6 text-center shadow-xl">
                  <h2 class="text-lg font-bold">The detail panel could not load.</h2>
                  <p class="mt-2 text-sm text-base-content/60">{error.message}</p>
                  <div class="mt-5 flex justify-center gap-2">
                    <button type="button" class="btn btn-primary btn-sm" onClick={reset}>
                      Try again
                    </button>
                    <button type="button" class="btn btn-ghost btn-sm" onClick={closeDetails}>
                      Close
                    </button>
                  </div>
                </section>
              </div>
            )}
          >
            <Await fallback={<LoadingPokemonDetails />}>
              <LazyPokemonDetails id={selectedPokemonId.value} onClose={closeDetails} />
            </Await>
          </Catch>
        </Portal>
      ) : null}
    </>
  );
}

type PokemonCollectionProps = {
  catalog: Store<PokemonCatalog>;
  search: State<string>;
  favoritesOnly: State<boolean>;
  favorites: Store<number[]>;
  sortKey: State<SortKey>;
  sortDirection: State<SortDirection>;
  currentPage: State<number>;
  onToggleFavorite: (id: number) => void;
  onSelect: (id: number) => void;
};

function PokemonCollection(props: PokemonCollectionProps) {
  const matchingPokemon = $computed(() => {
    const query = props.search.value.trim().toLowerCase();
    const favoritesOnly = props.favoritesOnly.value;
    const sortKey = props.sortKey.value;
    const direction = props.sortDirection.value;

    return props.catalog.results
      .filter((pokemon) => {
        const matchesSearch =
          !query || pokemon.name.includes(query) || String(pokemon.id).includes(query);

        return matchesSearch && (!favoritesOnly || props.favorites.includes(pokemon.id));
      })
      .sort((left, right) => {
        const comparison =
          sortKey === "name" ? left.name.localeCompare(right.name) : left.id - right.id;

        return direction === "asc" ? comparison : -comparison;
      });
  });

  const pageCount = $computed(() =>
    Math.max(1, Math.ceil(matchingPokemon.value.length / PAGE_SIZE)),
  );
  const visiblePage = $computed(() => Math.min(props.currentPage.value, pageCount.value));
  const pagePokemon = $computed(() => {
    const start = (visiblePage.value - 1) * PAGE_SIZE;
    return matchingPokemon.value.slice(start, start + PAGE_SIZE);
  });
  const firstResult = $computed(() =>
    matchingPokemon.value.length === 0 ? 0 : (visiblePage.value - 1) * PAGE_SIZE + 1,
  );
  const lastResult = $computed(() =>
    Math.min(visiblePage.value * PAGE_SIZE, matchingPokemon.value.length),
  );

  return (
    <section class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 class="text-2xl font-black tracking-tight">
            {props.favoritesOnly.value ? "Your favorites" : "Pokémon"}
          </h2>
          <p class="mt-1 text-sm text-base-content/60">
            {matchingPokemon.value.length.toLocaleString()} matches from{" "}
            {props.catalog.count.toLocaleString()} entries
          </p>
        </div>
        <span class="badge badge-ghost">
          {matchingPokemon.value.length === 0
            ? "No results"
            : "Showing " + firstResult.value + "–" + lastResult.value}
        </span>
      </div>

      {pagePokemon.value.length > 0 ? (
        <>
          <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-6">
            {pagePokemon.value.map((pokemon) => (
              <li key={pokemon.id}>
                <article class="card relative overflow-hidden border border-base-300 bg-base-100 shadow-sm transition hover:-translate-y-1 hover:shadow-lg">
                  <button
                    type="button"
                    class="absolute right-2 top-2 z-10 btn btn-circle btn-ghost btn-sm text-lg"
                    aria-label={
                      (props.favorites.includes(pokemon.id) ? "Remove " : "Add ") +
                      pokemon.name +
                      " " +
                      "to favorites"
                    }
                    aria-pressed={props.favorites.includes(pokemon.id)}
                    onClick={() => props.onToggleFavorite(pokemon.id)}
                  >
                    {props.favorites.includes(pokemon.id) ? "★" : "☆"}
                  </button>
                  <button
                    type="button"
                    class="flex h-full w-full flex-col items-center p-4 pt-8 text-center"
                    aria-label={"View " + pokemon.name + " details"}
                    onClick={() => props.onSelect(pokemon.id)}
                  >
                    <span class="self-start text-xs font-bold tracking-wider text-base-content/40">
                      {formatPokemonId(pokemon.id)}
                    </span>
                    <img
                      class="my-2 aspect-square w-full max-w-36 object-contain drop-shadow-sm"
                      src={getPokemonSpriteUrl(pokemon.id)}
                      alt={pokemon.name + " artwork"}
                      loading="lazy"
                      onError={(event) => {
                        const image = event.currentTarget as HTMLImageElement;
                        image.onerror = null;
                        image.src =
                          "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/" +
                          pokemon.id +
                          ".png";
                      }}
                    />
                    <span class="mt-1 text-base font-bold capitalize">
                      {formatPokemonName(pokemon.name)}
                    </span>
                    <span class="mt-1 text-[10px] font-semibold uppercase tracking-widest text-primary">
                      View details
                    </span>
                  </button>
                </article>
              </li>
            ))}
          </ul>
          <nav
            class="flex flex-wrap items-center justify-between gap-3 border-t border-base-300 pt-4"
            aria-label="Pokémon pages"
          >
            <p class="text-sm text-base-content/60">
              {firstResult.value}–{lastResult.value} of {matchingPokemon.value.length}
            </p>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                disabled={visiblePage.value <= 1}
                onClick={() => {
                  props.currentPage.value = Math.max(1, visiblePage.value - 1);
                }}
              >
                Previous
              </button>
              <span class="min-w-20 text-center text-sm font-medium">
                Page {visiblePage.value} of {pageCount.value}
              </span>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                disabled={visiblePage.value >= pageCount.value}
                onClick={() => {
                  props.currentPage.value = Math.min(pageCount.value, visiblePage.value + 1);
                }}
              >
                Next
              </button>
            </div>
          </nav>
        </>
      ) : (
        <div class="rounded-2xl border border-dashed border-base-300 bg-base-100 px-6 py-14 text-center">
          <p class="text-2xl" aria-hidden="true">
            ⌕
          </p>
          <h3 class="mt-3 text-lg font-bold">No Pokémon found</h3>
          <p class="mt-1 text-sm text-base-content/60">
            {props.favoritesOnly.value
              ? "You haven't saved any favorites yet, or none match this search."
              : "Try a different name or Pokédex number."}
          </p>
        </div>
      )}
    </section>
  );
}

function LoadingPokemonDetails() {
  return (
    <div
      class="fixed inset-0 z-50 grid place-items-center bg-neutral/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Loading Pokémon details"
    >
      <div class="rounded-2xl bg-base-100 px-6 py-5 text-sm font-medium shadow-xl">
        Loading Pokémon details…
      </div>
    </div>
  );
}

function LoadingCatalog() {
  return (
    <section class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-6">
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index} class="card h-56 animate-pulse border border-base-300 bg-base-100">
          <div class="card-body items-center justify-center gap-4">
            <div class="size-28 rounded-full bg-base-300" />
            <div class="h-4 w-24 rounded bg-base-300" />
            <div class="h-3 w-16 rounded bg-base-200" />
          </div>
        </div>
      ))}
    </section>
  );
}
