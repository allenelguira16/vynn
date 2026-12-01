import { CodeBlock } from "../../../../components/code-block";

const NavigationPage = () => (
  <article>
    <p class="mb-3 text-sm font-semibold uppercase tracking-wider text-primary">Routing</p>
    <h1>Navigation</h1>
    <p class="lead">
      Use <code>Link</code> for navigation in your UI, or call <code>navigate()</code> and
      <code>replace()</code> from application code.
    </p>

    <h2>Navigate with Link</h2>
    <p>
      <code>Link</code> renders an anchor and performs client-side navigation for same-origin
      application URLs. It keeps normal browser behavior for modified clicks and links that open
      another browsing context.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { Link } from "vynn-router";

export function Navigation() {
  return (
    <nav>
      <Link href="/" activeClass="font-semibold text-primary">
        Home
      </Link>
      <Link href="/users" exact={false} activeClass="font-semibold text-primary">
        Users
      </Link>
      <Link href="/about" activeClass="font-semibold text-primary">
        About
      </Link>
    </nav>
  );
}`}
    />
    <p>
      Links match the current pathname exactly by default. Set <code>exact=false</code> to keep a
      section link active on nested routes, such as <code>/users/42</code>. The root link still only
      matches <code>/</code>. Active links receive <code>aria-current="page"</code> for an exact
      match or <code>aria-current="location"</code> for a partial match.
    </p>

    <h2>Navigate from code</h2>
    <p>
      Call <code>navigate()</code> to add a history entry, or <code>replace()</code> to replace the
      current one. Both accept a path, query string, and optional hash.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { navigate, replace } from "vynn-router";

function Actions() {
  return (
    <>
      <button onClick={() => navigate("/users/42")}>
        Open user
      </button>
      <button onClick={() => replace("/login")}>
        Replace with login
      </button>
    </>
  );
}`}
    />
    <p>
      When you have a router instance, it also exposes <code>router.navigate()</code> and
      <code>router.replace()</code>. Instance methods are useful when an application has more than
      one router.
    </p>

    <h2>Read the current URL</h2>
    <p>
      <code>$location</code> exposes the current pathname, search string, and hash (including the
      leading <code>#</code>, or an empty string). It is reactive, so bindings that read these
      properties update after navigation.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { $location, $search } from "vynn-router";

export default function CurrentLocation() {
  return (
    <>
      <p>Path: {$location.pathname}</p>
      <p>Query: {$location.search}</p>
      <p>Hash: {$location.hash}</p>
      <p>Tab: {$search.tab ?? "overview"}</p>
      <button onClick={() => { $search.tab = "activity"; }}>
        Show activity
      </button>
      <button onClick={() => { delete $search.tab; }}>
        Clear tab
      </button>
    </>
  );
}`}
    />
    <p>
      Use <code>$params</code> for dynamic path segments and <code>$search</code> for reactive
      query state. Read a key through property access, assign a string or string array to update
      it, and use <code>delete</code> to remove it. Query writes in the same synchronous turn are
      grouped into one history entry. See <a href="/docs/routing/dynamic-routes">Dynamic routes</a>.
    </p>
  </article>
);

export default NavigationPage;
