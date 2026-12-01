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
    <p>
      A relative <code>href</code> is resolved against the matched route that renders the link.
      Dynamic route parameters are taken from the current URL, so links work with both nested
      routes and custom or memory history. Prefix a path with <code>/</code> to resolve it from
      the router root.
    </p>
    <CodeBlock
      lang="tsx"
      code={`// Inside the /users/:id route at /users/42
<Link href="settings">Profile settings</Link> // /users/42/settings

// Inside the parent /users route
<Link href="settings">User settings</Link> // /users/settings

// Always resolve from the router root
<Link href="/settings">App settings</Link> // /settings`}
    />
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

    <h2>Pending navigation</h2>
    <p>
      Read <code>router.state.navigation</code> to show a loading indicator while the router
      resolves lazy route modules, runs route guards, or validates route search parameters. The
      state is reactive and exposes the destination while pending.
    </p>
    <CodeBlock
      lang="tsx"
      code={`import type { RouterInstance } from "vynn-router";

export function NavigationStatus(props: { router: RouterInstance }) {
  const navigation = props.router.state.navigation;

  return navigation.status === "pending" ? (
    <div role="status" aria-live="polite">
      Loading {navigation.location?.pathname}...
    </div>
  ) : null;
}`}
    />
    <p>
      The status returns to <code>"idle"</code> after the deepest route is ready to render. A
      newer navigation replaces the pending destination, and cancelled or superseded work cannot
      clear the newer navigation's status.
    </p>

    <h2>Scroll restoration</h2>
    <p>
      The built-in browser history manages the window scroll position automatically. Navigating
      to a different pathname scrolls to the top, while query-only changes preserve the current
      position. A new hash scrolls to its matching element after the destination route has
      rendered, including destinations that wait for lazy modules or asynchronous route guards.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { Link, navigate } from "vynn-router";

export function ArticleNavigation() {
  return (
    <nav>
      <Link href="/articles">All articles</Link>
      <Link href="/articles#comments">Jump to comments</Link>
      <button onClick={() => navigate("/articles?page=2")}>
        Next page
      </button>
    </nav>
  );
}`}
    />
    <p>
      Browser Back and Forward restore saved positions for each history entry, including the
      window and any registered scroll containers. Mark a scrollable element with a unique,
      stable <code>data-vynn-scroll-restoration</code> value to persist its position across
      navigation and reloads.
    </p>
    <CodeBlock
      lang="tsx"
      code={`export function AppLayout(props: PropsWithChildren) {
  return (
    <main
      class="h-screen overflow-auto"
      data-vynn-scroll-restoration="main-content"
    >
      {props.children}
    </main>
  );
}`}
    />
    <p>
      Keep the attribute value unique within the document and unchanged across reloads. New
      pathname navigation resets registered containers to the top; query-only navigation
      preserves their positions. Vynn temporarily sets <code>history.scrollRestoration</code>
      to <code>"manual"</code> while its browser history is active, then restores the previous
      setting when the router is disposed. Unmarked nested scrollable elements are left alone.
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
