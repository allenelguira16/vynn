import { onMount } from "vynn";
import { Link } from "@vynn/router";

export default function DetailsPage() {
  onMount(() => {
    (window as Window & { __vynnDetailsMounted?: boolean }).__vynnDetailsMounted = true;
  });

  return (
    <main id="details-page">
      <h1>Pokémon details</h1>
      <Link href="/">Back to Pokédex</Link>
    </main>
  );
}
