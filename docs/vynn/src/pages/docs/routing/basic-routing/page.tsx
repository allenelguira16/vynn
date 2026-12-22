import { CodeBlock } from "../../../../components/code-block";

const BasicRoutingPage = () => (
  <article>
    <p class="mb-3 text-sm font-semibold uppercase tracking-wider text-primary">Routing</p>
    <h1>Basic routing</h1>
    <p class="lead">
      Define routes as objects with a <code>path</code> and a <code>component</code>. Pass the route
      list to <code>Router</code> to render the page that matches the current URL.
    </p>

    <h2>Define a route list</h2>
    <CodeBlock
      lang="ts"
      code={`import { Router, type Route } from "@vynn/router";

import { HomePage } from "./pages/home";
import { AboutPage } from "./pages/about";

const routes: Route[] = [
  { path: "/", component: HomePage },
  { path: "/about", component: AboutPage },
];

export function App(props: { url: string }) {
  return <Router routes={routes} url={props.url} />;
}`}
    />
    <p>
      <code>url</code> supplies the initial request URL. In an app rendered by the Vynn Vite plugin,
      the root component receives it as <code>props.url</code>. Passing it to the router keeps the
      server render aligned with the requested page.
    </p>

    <h2>Nest routes under a layout</h2>
    <p>
      A route can have <code>children</code>. Its component becomes the parent for those routes and
      must render <code>props.children</code> where the matched child should appear.
    </p>
    <CodeBlock
      lang="ts"
      code={`import type { PropsWithChildren } from "vynn";
import { Router, type Route } from "@vynn/router";

import { HomePage } from "./pages/home";
import { AboutPage } from "./pages/about";

function AppLayout({ children }: PropsWithChildren) {
  return (
    <div>
      <header>My application</header>
      <main>{children}</main>
    </div>
  );
}

const routes: Route[] = [
  {
    path: "/",
    component: AppLayout,
    children: [
      { path: "/", component: HomePage },
      { path: "about", component: AboutPage },
    ],
  },
];

export function App(props: { url: string }) {
  return <Router routes={routes} url={props.url} />;
}`}
    />
    <p>
      The parent path is combined with each child path. Here, the child route <code>about</code>
      resolves to <code>/about</code>. A child path of <code>/</code> represents the parent's index
      page.
    </p>

    <h2>Handle unmatched URLs</h2>
    <p>
      Pass a <code>notFound</code> component to <code>Router</code> for a router-wide fallback.
      When no route matches, Vynn renders that component and returns HTTP <code>404</code> during
      server rendering. Client-side navigation renders the same fallback without a full-page
      reload.
    </p>
    <CodeBlock
      lang="tsx"
      code={`import { Router } from "@vynn/router";

function NotFoundPage() {
  return <h1>Page not found</h1>;
}

export function App(props: { url: string }) {
  return <Router routes={routes} url={props.url} notFound={NotFoundPage} />;
}`}
    />

    <h2>Use a router instance when you need it</h2>
    <p>
      The direct <code>Router</code> form is enough when the component only needs to render routes.
      Use <code>createRouter()</code> when application code also needs the router instance for
      imperative navigation or to inspect its reactive state.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { onDestroy } from "vynn";
import { createRouter, Router } from "@vynn/router";

export function App(props: { url: string }) {
  const router = createRouter({
    routes,
    url: props.url,
  });

  onDestroy(() => router.dispose());

  return <Router router={router} />;
}`}
    />
    <p>
      A router created for an application owns its history subscription. Dispose it when the
      application owner is destroyed. Create a separate router instance for each server request.
    </p>

    <h2>Validate query parameters with a schema</h2>
    <p>
      A route can declare a Standard Schema-compatible validator. Zod, Valibot, and other
      compatible libraries can validate URL input, apply defaults, and transform values exposed
      through <code>$search</code>.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { z } from "zod";
import { $search, type Route } from "@vynn/router";

const productSearch = z.object({
  page: z.coerce.number().int().min(1).default(1),
  category: z.enum(["books", "games"]).optional(),
});

const routes: Route[] = [
  {
    path: "/products",
    component: ProductsPage,
    search: productSearch,
  },
];

function ProductsPage() {
  return <p>Page: {$search.page}</p>;
}`}
    />
    <p>
      The schema validates URL string input and exposes its parsed output through
      <code>$search</code>. Assign URL-compatible strings or string arrays to update query
      parameters; schema transformations are one-way and are not automatically reversed. Invalid input
      raises a <code>SearchValidationError</code>. A <code>Catch</code> boundary can render a custom
      fallback, and synchronous validation failures set the HTTP response status to
      <code>400</code> before streaming begins. Asynchronous validation errors use the same error
      boundary, but a response status cannot be changed after streaming has started.
    </p>

    <h2>Provide custom history</h2>
    <p>
      By default, <code>createRouter()</code> uses browser history in the browser and an in-memory
      history during server rendering. Pass a <code>RouterHistory</code> implementation through
      <code>history</code> when you need to control navigation yourself. Vynn exports
      <code>createMemoryHistory()</code> for tests, embedded routers, and custom server flows.
    </p>
    <CodeBlock
      lang="ts"
      code={`import { createMemoryHistory, createRouter } from "@vynn/router";

const history = createMemoryHistory({
  initialEntries: ["/", "/users/42"],
});

const router = createRouter({
  routes,
  history,
});

// Memory history also supports go(), back(), and forward().
history.back();`}
    />
  </article>
);

export default BasicRoutingPage;
