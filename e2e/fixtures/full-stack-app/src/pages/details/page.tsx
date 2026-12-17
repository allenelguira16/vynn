import { onMount } from "vynn";

type RouterWindow = Window & {
  __vynnRouter?: {
    navigate(path: string): void;
  };
};

export default function DetailsPage() {
  onMount(() => {
    (window as Window & { __vynnDetailsMounted?: boolean }).__vynnDetailsMounted = true;
  });

  return (
    <main id="details-page">
      <h1>Pokémon details</h1>
      <a
        href="/"
        onClick={event => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) return;

          event.preventDefault();
          (window as RouterWindow).__vynnRouter?.navigate("/");
        }}
      >
        Back to Pokédex
      </a>
    </main>
  );
}
