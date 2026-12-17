import { $state, $store, onMount } from "vynn";
import { Link } from "@vynn/router";

type Pokemon = {
  id: number;
  name: string;
  url: string;
};

function PokemonRow(props: Pokemon & { index: number }) {
  return (
    <tr data-pokemon={props.id}>
      <td class="pokemon-index">{props.index + 1}</td>
      <td class="pokemon-name">{props.name}</td>
      <td class="pokemon-url">{props.url}</td>
    </tr>
  );
}

export default function PokeDexPage() {
  const catalog = $store(() => Promise.resolve({
    results: [
      { id: 1, name: "Bulbasaur", url: "/pokemon/1" },
      { id: 2, name: "Ivysaur", url: "/pokemon/2" },
    ],
  }));
  const clicks = $state(0);

  onMount(() => {
    (window as Window & { __vynnPageMounted?: boolean }).__vynnPageMounted = true;
  });

  return (
    <main id="pokedex-page">
      <h1>Full-stack PokeDex</h1>
      <output id="click-count">{clicks.value}</output>
      <button id="increment" onClick={() => clicks.value++}>Increment</button>
      <button id="reverse" onClick={() => catalog.results.reverse()}>Reverse</button>
      <output id="item-count">{catalog.results.length}</output>
      <table>
        <tbody>
          {catalog.results.map((pokemon, index) => (
            <PokemonRow
              id={pokemon.id}
              name={pokemon.name}
              url={pokemon.url}
              index={index}
              key={pokemon.id}
            />
          ))}
        </tbody>
      </table>
      <Link href="/details" id="details-link">Details</Link>
    </main>
  );
}
