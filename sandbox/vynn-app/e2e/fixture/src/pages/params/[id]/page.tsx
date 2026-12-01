import { $params, $search } from "vynn-router";

export default function ParamsPage() {
  return (
    <main>
      <h1>Dynamic route</h1>
      <p data-testid="route-id">{$params.id}</p>
      <p data-testid="route-source">{$search.source}</p>
    </main>
  );
}
