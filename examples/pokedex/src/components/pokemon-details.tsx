import { Await, Catch, $state, type State } from "vynn";

import {
  formatPokemonId,
  formatPokemonName,
  getPokemonArtwork,
  getPokemonDetails,
  type PokemonData,
} from "../pokemon";

type PokemonDetailsProps = {
  id: number;
  onClose: () => void;
};

export default function PokemonDetails(props: PokemonDetailsProps) {
  // Capture the selected ID for this modal instance. Closing the modal changes
  // the parent's selection to null, but must not retrigger this resource.
  const id = props.id;
  const retry = $state(0);
  const pokemon = $state(async (signal) => {
    void retry.value;
    return getPokemonDetails(id, signal);
  });

  return (
    <div
      class="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-neutral/70 p-3 backdrop-blur-sm sm:p-6"
      role="presentation"
      onClick={props.onClose}
    >
      <section
        class="my-auto max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-base-100 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Pokémon details"
        onClick={(event) => event.stopPropagation()}
      >
        <header class="flex items-center justify-between border-b border-base-300 px-5 py-4">
          <span class="text-sm font-bold uppercase tracking-widest text-primary">Pokémon profile</span>
          <button type="button" class="btn btn-circle btn-ghost btn-sm" onClick={props.onClose} aria-label="Close details">
            ✕
          </button>
        </header>

        <Catch
          fallback={(error, reset) => (
            <div class="p-8 text-center" role="alert">
              <h2 class="text-lg font-bold">Could not load this Pokémon.</h2>
              <p class="mt-2 text-sm text-base-content/60">{error.message}</p>
              <button
                type="button"
                class="btn btn-primary btn-sm mt-4"
                onClick={() => {
                  retry.value += 1;
                  reset();
                }}
              >
                Try again
              </button>
            </div>
          )}
        >
          <Await fallback={<PokemonDetailsLoading />}>
            <PokemonInfo pokemon={pokemon} />
          </Await>
        </Catch>
      </section>
    </div>
  );
}

function PokemonInfo(props: { pokemon: State<PokemonData> }) {
  return (
    <div class="p-5 sm:p-7">
      <div class="grid gap-6 sm:grid-cols-[220px_1fr] sm:items-center">
        <div class="grid aspect-square place-items-center rounded-3xl bg-base-200 p-4">
          <img
            class="max-h-52 w-full object-contain drop-shadow-lg"
            src={getPokemonArtwork(props.pokemon.value)}
            alt={props.pokemon.value.name + " artwork"}
          />
        </div>
        <div>
          <p class="text-sm font-bold tracking-widest text-base-content/40">
            {formatPokemonId(props.pokemon.value.id)}
          </p>
          <h2 class="mt-1 text-3xl font-black capitalize">
            {formatPokemonName(props.pokemon.value.name)}
          </h2>
          <div class="mt-3 flex flex-wrap gap-2">
            {props.pokemon.value.types.map((entry) => (
              <span key={entry.type.name} class="badge badge-primary badge-lg capitalize">
                {entry.type.name}
              </span>
            ))}
          </div>
          <div class="mt-5 grid grid-cols-2 gap-3">
            <div class="rounded-xl bg-base-200 p-3">
              <p class="text-xs font-semibold uppercase tracking-wider text-base-content/50">Height</p>
              <p class="mt-1 text-lg font-bold">{(props.pokemon.value.height / 10).toFixed(1)} m</p>
            </div>
            <div class="rounded-xl bg-base-200 p-3">
              <p class="text-xs font-semibold uppercase tracking-wider text-base-content/50">Weight</p>
              <p class="mt-1 text-lg font-bold">{(props.pokemon.value.weight / 10).toFixed(1)} kg</p>
            </div>
          </div>
        </div>
      </div>

      <section class="mt-8">
        <h3 class="text-sm font-black uppercase tracking-widest">Base stats</h3>
        <div class="mt-4 flex flex-col gap-3">
          {props.pokemon.value.stats.map((stat) => (
            <div key={stat.stat.name} class="grid grid-cols-[88px_36px_1fr] items-center gap-3">
              <span class="text-xs font-semibold capitalize text-base-content/60">
                {stat.stat.name.replaceAll("-", " ")}
              </span>
              <span class="text-right text-xs font-bold tabular-nums">
                {stat.base_stat}
              </span>
              <div class="h-2 overflow-hidden rounded-full bg-base-300">
                <div
                  class="h-full rounded-full bg-primary"
                  style={"width: " + Math.min(100, (stat.base_stat / 255) * 100) + "%"}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section class="mt-8">
        <h3 class="text-sm font-black uppercase tracking-widest">Abilities</h3>
        <div class="mt-3 flex flex-wrap gap-2">
          {props.pokemon.value.abilities.map((entry) => (
            <span key={entry.ability.name} class="badge badge-outline badge-lg capitalize">
              {formatPokemonName(entry.ability.name)}
              {entry.is_hidden ? " · Hidden" : ""}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}

function PokemonDetailsLoading() {
  return (
    <div class="grid gap-6 p-5 sm:grid-cols-[220px_1fr] sm:p-7">
      <div class="aspect-square animate-pulse rounded-3xl bg-base-200" />
      <div class="flex flex-col gap-4 py-4">
        <div class="h-4 w-20 animate-pulse rounded bg-base-200" />
        <div class="h-9 w-48 animate-pulse rounded bg-base-200" />
        <div class="h-6 w-32 animate-pulse rounded bg-base-200" />
        <div class="mt-6 h-20 animate-pulse rounded-2xl bg-base-200" />
      </div>
    </div>
  );
}
