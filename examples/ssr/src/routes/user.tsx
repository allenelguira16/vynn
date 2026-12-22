import { $params, $search, Link } from "@vynn-new/router";

export default function UserPage() {
  return (
    <>
      <h2 id="route-heading">User profile</h2>
      <p class="route-intro">
        Dynamic route parameter: <strong id="user-id">{$params.id}</strong>
      </p>
      <p id="user-tab">
        Query parameter <code>tab</code>: {String($search.tab ?? "overview")}
      </p>
      <p>
        The same parameter and query values are available during SSR and after hydration.
      </p>
      <Link href="/search?q=router">Open the search route</Link>
    </>
  );
}
