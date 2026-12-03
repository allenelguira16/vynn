# Pokédex

A searchable Pokémon catalogue backed by [PokéAPI](https://pokeapi.co/). The list view keeps the
initial catalogue lightweight and fetches full Pokémon details only when a profile is opened.

## Features

- Search Pokémon by name or Pokédex number.
- Filter the list to session favorites.
- Sort by number or name.
- Paginate the catalogue.
- Open a profile with artwork, types, height, weight, base stats, and abilities.
- Retry failed catalogue or detail requests.

## Vynn concepts

- Async `$store` for loading the catalogue and async `$state` for a selected Pokémon.
- Abort signals passed to fetch requests so obsolete async work can be cancelled.
- `$computed` for filtering, sorting, and pagination.
- `Await` for pending UI and `Catch` for errors and retry controls.
- `lazy()` for loading the details component on demand.
- `Portal` for mounting the profile dialog outside the page layout.

## Run

From the repository root:

```sh
pnpm --filter @vynn-examples/pokedex dev
```

The development server runs on [http://localhost:3000](http://localhost:3000).

Build and preview:

```sh
pnpm --filter @vynn-examples/pokedex build
pnpm --filter @vynn-examples/pokedex preview
```

## Notes

This example needs network access to PokéAPI. Favorites are held in memory for the current
application session and are not persisted. The Vite configuration enables streaming SSR and
automatic hydration; server functions are not enabled because the app does not use server-only
functions.
