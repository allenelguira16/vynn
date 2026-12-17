import { $state, $store, onMount } from "vynn";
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
      <a
        href="/details"
        onClick={(event) => {
          event.preventDefault();
          (window as Window & { __vynnRouter?: { navigate(to: string): void } })
            .__vynnRouter?.navigate("/details");
        }}
      >
        Details
      </a>
    </main>
  );
}
