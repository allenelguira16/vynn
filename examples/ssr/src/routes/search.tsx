import { $search, Link } from "@vynn-new/router";

export default function SearchPage() {
  return (
    <>
      <h2 id="route-heading">Search route</h2>
      <p class="route-intro">
        Reactive query value: <strong id="search-query">{String($search.q ?? "empty")}</strong>
      </p>
      <div class="route-links">
        <Link href="?q=router">Set query to router</Link>
        <Link href="?q=streaming">Set query to streaming</Link>
      </div>
      <p>
        Changing only the query string keeps the route mounted and updates the search state.
      </p>
      <Link href="/users/0">Try the guarded user route</Link>
    </>
  );
}
